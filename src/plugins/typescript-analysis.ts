import ts from "typescript";

export interface SymbolFact { name: string; kind: string; container?: string; line: number; column: number; exported: boolean }
export interface ImportFact { specifier: string; names: string[]; line: number; column: number; syntax?: "esm" | "commonjs" | "dynamic" }
export interface ReferenceFact { symbol: string; line: number; column: number; kind: string }
export interface TypeScriptFacts { symbols: SymbolFact[]; imports: ImportFact[]; references: ReferenceFact[] }

export function analyzeTypeScript(fileName: string, content: string): TypeScriptFacts {
  const kind = fileName.endsWith(".tsx") || fileName.endsWith(".jsx") ? ts.ScriptKind.TSX :
    fileName.endsWith(".js") || fileName.endsWith(".jsx") ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true, kind);
  const symbols: SymbolFact[] = [], imports: ImportFact[] = [], references: ReferenceFact[] = [];
  const location = (node: ts.Node) => { const pos = source.getLineAndCharacterOfPosition(node.getStart(source)); return { line: pos.line + 1, column: pos.character + 1 }; };
  const isExported = (node: ts.Node) => Boolean(ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Export);
  const addSymbol = (name: ts.BindingName | ts.PropertyName | undefined, entityKind: string, node: ts.Node) => {
    if (!name || !ts.isIdentifier(name) && !ts.isStringLiteral(name) && !ts.isNumericLiteral(name)) return;
    const owner = ts.findAncestor(node.parent, candidate => ts.isClassDeclaration(candidate) || ts.isInterfaceDeclaration(candidate));
    const container = owner && "name" in owner && owner.name && ts.isIdentifier(owner.name) ? owner.name.text : undefined;
    symbols.push({ name: name.text, kind: entityKind, ...(container ? { container } : {}), ...location(name), exported: isExported(node) });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node)) addSymbol(node.name, "core:function", node);
    else if (ts.isClassDeclaration(node)) addSymbol(node.name, "core:class", node);
    else if (ts.isInterfaceDeclaration(node)) addSymbol(node.name, "core:interface", node);
    else if (ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) addSymbol(node.name, "core:type", node);
    else if (ts.isMethodDeclaration(node)) addSymbol(node.name, "core:method", node);
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) addSymbol(node.name, "core:symbol", node.parent.parent);
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const names: string[] = [];
      const clause = node.importClause;
      if (clause?.name) names.push(clause.name.text);
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) names.push(...clause.namedBindings.elements.map(x => x.name.text));
      imports.push({ specifier: node.moduleSpecifier.text, names, ...location(node.moduleSpecifier), syntax: "esm" });
    }
    if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]!) && (ts.isIdentifier(node.expression) && node.expression.text === "require" || node.expression.kind === ts.SyntaxKind.ImportKeyword)) {
      const argument = node.arguments[0]!; imports.push({ specifier: argument.text, names: [], ...location(argument), syntax: ts.isIdentifier(node.expression) ? "commonjs" : "dynamic" });
    }
    if (ts.isIdentifier(node)) references.push({ symbol: node.text, ...location(node), kind: "identifier" });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { symbols, imports, references };
}
