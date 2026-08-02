import { parentPort } from "node:worker_threads";
import path from "node:path";
import ts from "typescript";

interface InputFile { fileName: string; relative: string; content: string }
interface DeclarationFact { file: string; name: string; kind: string; container?: string }
interface ImportResolution { fromFile: string; toFile: string; specifier: string; line: number; column: number }
interface CallResolution { from: DeclarationFact; to: DeclarationFact; line: number; column: number }
const MAX_IMPORTS = 50_000, MAX_CALLS = 50_000;

function declarationFact(declaration: ts.Declaration, relativeByFile: Map<string, string>): DeclarationFact | undefined {
  const source = declaration.getSourceFile(), file = relativeByFile.get(path.resolve(source.fileName).toLowerCase()); if (!file) return;
  const named = declaration as ts.NamedDeclaration; const name = named.name && ts.isIdentifier(named.name) ? named.name.text : undefined; if (!name) return;
  let kind = "core:symbol";
  if (ts.isFunctionDeclaration(declaration)) kind = "core:function";
  else if (ts.isMethodDeclaration(declaration)) kind = "core:method";
  else if (ts.isClassDeclaration(declaration)) kind = "core:class";
  else if (ts.isInterfaceDeclaration(declaration)) kind = "core:interface";
  else if (ts.isTypeAliasDeclaration(declaration) || ts.isEnumDeclaration(declaration)) kind = "core:type";
  const owner = ts.findAncestor(declaration.parent, node => ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node));
  const container = owner && "name" in owner && owner.name && ts.isIdentifier(owner.name) ? owner.name.text : undefined;
  return { file, name, kind, ...(container ? { container } : {}) };
}

parentPort?.on("message", ({ files }: { files: InputFile[] }) => {
  try {
    const content = new Map(files.map(file => [path.resolve(file.fileName).toLowerCase(), file.content]));
    const relativeByFile = new Map(files.map(file => [path.resolve(file.fileName).toLowerCase(), file.relative]));
    // R-012 / TAS §122: deep resolution is intentionally project-local. The
    // lightweight extractor already records external imports; loading their
    // declaration graphs here makes a small project retain hundreds of MiB.
    const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, jsx: ts.JsxEmit.ReactJSX, allowJs: true, skipLibCheck: true, noLib: true, types: [] };
    const base = ts.createCompilerHost(options, true);
    const normalize = (fileName: string) => path.resolve(fileName).toLowerCase();
    const host: ts.CompilerHost = { ...base,
      fileExists: fileName => content.has(normalize(fileName)),
      readFile: fileName => content.get(normalize(fileName)),
      getSourceFile: (fileName, languageVersion) => { const text = content.get(normalize(fileName)); return text === undefined ? undefined : ts.createSourceFile(fileName, text, languageVersion, true); }
    };
    const program = ts.createProgram(files.map(file => file.fileName), options, host), checker = program.getTypeChecker();
    const imports: ImportResolution[] = [], calls: CallResolution[] = [];
    for (const source of program.getSourceFiles()) {
      const fromFile = relativeByFile.get(normalize(source.fileName)); if (!fromFile) continue;
      const locate = (node: ts.Node) => { const point = source.getLineAndCharacterOfPosition(node.getStart(source)); return { line: point.line + 1, column: point.character + 1 }; };
      const visit = (node: ts.Node): void => {
        if (imports.length >= MAX_IMPORTS && calls.length >= MAX_CALLS) return;
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const symbol = checker.getSymbolAtLocation(node.moduleSpecifier);
          const target = symbol?.declarations?.find(ts.isSourceFile);
          const toFile = target ? relativeByFile.get(normalize(target.fileName)) : undefined;
          if (toFile && imports.length < MAX_IMPORTS) imports.push({ fromFile, toFile, specifier: node.moduleSpecifier.text, ...locate(node.moduleSpecifier) });
        }
        if (ts.isCallExpression(node)) {
          let symbol = checker.getSymbolAtLocation(node.expression); if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
          const targetDeclaration = symbol?.valueDeclaration ?? symbol?.declarations?.[0];
          const owner = ts.findAncestor(node, candidate => ts.isFunctionDeclaration(candidate) || ts.isMethodDeclaration(candidate) || ts.isVariableDeclaration(candidate));
          const from = owner ? declarationFact(owner as ts.Declaration, relativeByFile) : undefined;
          const to = targetDeclaration ? declarationFact(targetDeclaration, relativeByFile) : undefined;
          if (from && to && calls.length < MAX_CALLS) calls.push({ from, to, ...locate(node.expression) });
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    parentPort?.postMessage({ ok: true, imports, calls });
  } catch (error) { parentPort?.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) }); }
});
