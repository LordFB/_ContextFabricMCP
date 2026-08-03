import path from "node:path";
import type { Plugin, PluginInitContext } from "../core/plugin.js";
import type { Artifact, EntityRef, Evidence } from "../shared/types.js";

const MAX_SOURCE_BYTES = 2 * 1024 * 1024, MAX_FILES = 250_000, MAX_RELATIONSHIPS = 100_000;
interface PhpFile { artifact: Artifact; relative: string; file: EntityRef; module: EntityRef; namespace: string }
interface PhpDeclaration { name: string; qualified: string; kind: string; ref: EntityRef; artifactId: string; line: number }
const normalize = (value: string) => value.replace(/\\/g, "/").replace(/^\.\//, "");
const ev = (artifact: Artifact, line: number, column: number, explanation: string): Evidence[] => [{ kind: "artifact", artifactFragment: { artifactId: artifact.id, locator: { type: "source-range", start: { line, column }, end: { line, column: column + 1 } } }, explanation }];
const codeLine = (line: string) => line.replace(/\/\*.*?\*\//g, "").replace(/\/\/.*$|#.*$/g, "");

// SRS FR-030..033 / TAS §§42–48: a deterministic, dependency-free PHP
// extractor/resolver. Exact declarations/includes are observed; name-only call
// matching remains inferred and is emitted only when the target is unique.
export class PhpLanguagePlugin implements Plugin {
  readonly manifest = { id: "context.language-php", name: "PHP Language Resolver", version: "0.1.0", apiVersion: "1", roles: ["extractor" as const, "resolver" as const], entrypoint: "dist/plugins/php-language.js" };
  private context?: PluginInitContext;
  async initialize(context: PluginInitContext): Promise<void> { this.context = context; }
  async start(): Promise<void> {
    const ctx = this.context; if (!ctx) throw new Error("Plugin was not initialized");
    const fileEntities = await ctx.services.entities.primaryByArtifact(["core:file"]), files = new Map<string, PhpFile>(), declarations = new Map<string, PhpDeclaration[]>(), callablesByArtifact = new Map<string, PhpDeclaration[]>(); let fileCount = 0;
    for await (const item of ctx.services.artifacts.scan({ extensions: [".php"], batchSize: 128 })) {
      if (fileCount++ >= MAX_FILES) { ctx.logger.log("warning", "PHP resolver reached its file ceiling", { maxFiles: MAX_FILES }); break; }
      if (!item.content || Buffer.byteLength(item.content) > MAX_SOURCE_BYTES) continue;
      const relative = normalize(String(item.artifact.metadata.relativePath ?? item.artifact.name ?? ""));
      const file = fileEntities.get(item.artifact.id); if (!file || !relative) continue;
      const namespace = this.namespace(item.content), moduleName = namespace || relative.replace(/\.php$/i, "").replace(/\//g, "\\");
      const module = await ctx.services.emit.emitEntity({ kind: "core:module", name: moduleName.split("\\").at(-1) ?? moduleName, qualifiedName: moduleName,
        identity: { strategy: "artifact-local", scope: relative, key: `php:module:${moduleName}` }, primaryArtifact: { artifactId: item.artifact.id, locator: { type: "generic", value: "PHP module" } }, attributes: { language: "php", namespace }, evidence: ev(item.artifact, 1, 1, "PHP module"), confidence: 1 });
      await ctx.services.emit.emitRelationship({ type: "core:contains", source: { entityId: file.id }, target: { entityId: module.id }, status: "observed", evidence: ev(item.artifact, 1, 1, "File contains PHP module"), confidence: 1 });
      const phpFile = { artifact: item.artifact, relative, file, module, namespace }; files.set(relative.toLowerCase(), phpFile);
      await this.extractDeclarations(item.content, phpFile, declarations, callablesByArtifact, ctx);
    }
    let relationships = 0;
    for await (const item of ctx.services.artifacts.scan({ extensions: [".php"], batchSize: 128 })) {
      if (!item.content || Buffer.byteLength(item.content) > MAX_SOURCE_BYTES) continue;
      const relative = normalize(String(item.artifact.metadata.relativePath ?? item.artifact.name ?? "")), file = files.get(relative.toLowerCase()); if (!file) continue;
      relationships += await this.resolve(item.content, file, files, declarations, callablesByArtifact.get(item.artifact.id) ?? [], ctx, MAX_RELATIONSHIPS - relationships);
      if (relationships >= MAX_RELATIONSHIPS) { ctx.logger.log("warning", "PHP resolver reached its relationship ceiling", { maxRelationships: MAX_RELATIONSHIPS }); break; }
    }
  }
  private namespace(content: string): string { return content.match(/\bnamespace\s+([A-Za-z_\\][A-Za-z0-9_\\]*)\s*[;{]/)?.[1] ?? ""; }
  private add(map: Map<string, PhpDeclaration[]>, key: string, value: PhpDeclaration): void { const normalized = key.toLowerCase(); const values = map.get(normalized) ?? []; if (!values.some(item => item.ref.id === value.ref.id)) values.push(value); map.set(normalized, values); }
  private async extractDeclarations(content: string, file: PhpFile, declarations: Map<string, PhpDeclaration[]>, callablesByArtifact: Map<string, PhpDeclaration[]>, ctx: PluginInitContext): Promise<void> {
    const lines = content.split(/\r?\n/), classes: Array<{ name: string; depth: number; ref: EntityRef }> = []; let depth = 0;
    for (let index = 0; index < lines.length; index++) {
      const raw = codeLine(lines[index]!), line = index + 1; while (classes.length && depth < classes.at(-1)!.depth) classes.pop();
      const classMatch = raw.match(/\b(?:abstract\s+|final\s+|readonly\s+)*(class|interface|trait|enum)\s+([A-Za-z_]\w*)(?:\s+extends\s+([A-Za-z_\\]\w*(?:\\\w+)*))?(?:\s+implements\s+([^\{]+))?/i);
      if (classMatch) {
        const name = classMatch[2]!, qualified = file.namespace ? `${file.namespace}\\${name}` : name, kind = classMatch[1]!.toLowerCase() === "interface" ? "core:interface" : classMatch[1]!.toLowerCase() === "enum" ? "core:type" : "core:class", evidence = ev(file.artifact, line, Math.max(1, raw.indexOf(name) + 1), `PHP ${classMatch[1]!.toLowerCase()} ${qualified}`);
        const ref = await ctx.services.emit.emitEntity({ kind, name, qualifiedName: qualified, identity: { strategy: "artifact-local", scope: file.relative, key: `php:${kind}:${qualified}` }, primaryArtifact: { artifactId: file.artifact.id, locator: evidence[0]!.artifactFragment!.locator }, attributes: { language: "php", namespace: file.namespace, declaration: classMatch[1]!.toLowerCase(), line }, evidence, confidence: 1 });
        const declaration = { name, qualified, kind, ref, artifactId: file.artifact.id, line }; this.add(declarations, name, declaration); this.add(declarations, qualified, declaration);
        await ctx.services.emit.emitRelationship({ type: "core:contains", source: { entityId: file.module.id }, target: { entityId: ref.id }, status: "observed", evidence, confidence: 1 });
        await ctx.services.emit.emitRelationship({ type: "core:exports", source: { entityId: file.module.id }, target: { entityId: ref.id }, status: "observed", evidence, confidence: 1 });
        for (const parent of [classMatch[3], ...String(classMatch[4] ?? "").split(",")].map(value => value?.trim()).filter((value): value is string => Boolean(value))) {
          const target = await ctx.services.emit.emitEntity({ kind: "core:class", name: parent.split("\\").at(-1)!, qualifiedName: parent, identity: { strategy: "qualified-name", scope: "php", key: parent }, attributes: { language: "php", unresolvedExternal: true }, evidence, confidence: .7 });
          await ctx.services.emit.emitRelationship({ type: classMatch[4]?.includes(parent) ? "core:implements" : "core:extends", source: { entityId: ref.id }, target: { entityId: target.id }, status: "observed", evidence, confidence: 1 });
        }
        classes.push({ name, depth: depth + 1, ref });
      }
      const functionMatch = raw.match(/\bfunction\s+&?\s*([A-Za-z_]\w*)\s*\(([^)]*)\)/i);
      if (functionMatch) {
        const name = functionMatch[1]!, owner = classes.at(-1), kind = owner ? "core:method" : "core:function", qualified = owner ? `${file.namespace ? `${file.namespace}\\` : ""}${owner.name}::${name}` : file.namespace ? `${file.namespace}\\${name}` : name, evidence = ev(file.artifact, line, Math.max(1, raw.indexOf(name) + 1), `PHP ${owner ? "method" : "function"} ${qualified}`);
        const ref = await ctx.services.emit.emitEntity({ kind, name, qualifiedName: qualified, identity: { strategy: "artifact-local", scope: file.relative, key: `php:${kind}:${qualified}` }, primaryArtifact: { artifactId: file.artifact.id, locator: evidence[0]!.artifactFragment!.locator }, attributes: { language: "php", namespace: file.namespace, parameters: functionMatch[2]!.split(",").map(value => value.trim()).filter(Boolean), line, ...(owner ? { container: owner.name } : {}) }, evidence, confidence: 1 });
        const declaration = { name, qualified, kind, ref, artifactId: file.artifact.id, line }; this.add(declarations, name, declaration); this.add(declarations, qualified, declaration); const callables = callablesByArtifact.get(file.artifact.id) ?? []; callables.push(declaration); callablesByArtifact.set(file.artifact.id, callables);
        await ctx.services.emit.emitRelationship({ type: "core:contains", source: { entityId: owner?.ref.id ?? file.module.id }, target: { entityId: ref.id }, status: "observed", evidence, confidence: 1 });
        if (!owner) await ctx.services.emit.emitRelationship({ type: "core:exports", source: { entityId: file.module.id }, target: { entityId: ref.id }, status: "observed", evidence, confidence: 1 });
      }
      depth += (raw.match(/\{/g) ?? []).length - (raw.match(/\}/g) ?? []).length;
    }
  }
  private async resolve(content: string, file: PhpFile, files: Map<string, PhpFile>, declarations: Map<string, PhpDeclaration[]>, callables: PhpDeclaration[], ctx: PluginInitContext, remaining: number): Promise<number> {
    let emitted = 0; const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length && emitted < remaining; index++) {
      const raw = codeLine(lines[index]!), line = index + 1;
      const use = raw.match(/^\s*use\s+(?!function\s|const\s)([A-Za-z_\\][A-Za-z0-9_\\]*)(?:\s+as\s+([A-Za-z_]\w*))?\s*;/i);
      if (use) { const qualified = use[1]!, target = await ctx.services.emit.emitEntity({ kind: "core:module", name: use[2] ?? qualified.split("\\").at(-1)!, qualifiedName: qualified, identity: { strategy: "qualified-name", scope: "php", key: qualified }, attributes: { language: "php", unresolvedExternal: true }, evidence: ev(file.artifact, line, Math.max(1, raw.indexOf(qualified) + 1), `PHP use ${qualified}`), confidence: .8 }); await ctx.services.emit.emitRelationship({ type: "core:imports", source: { entityId: file.module.id }, target: { entityId: target.id }, status: "observed", evidence: ev(file.artifact, line, 1, `PHP use ${qualified}`), confidence: 1 }); emitted++; }
      const include = raw.match(/\b(require|require_once|include|include_once)\s*(?:\(\s*)?(?:__DIR__\s*\.\s*)?['"]([^'"]+)['"]/i);
      if (include) { const target = this.resolveFile(files, file.relative, include[2]!); if (target) { await ctx.services.emit.emitRelationship({ type: "context.php:resolves-include-to", source: { entityId: file.file.id }, target: { entityId: target.file.id }, status: "observed", attributes: { specifier: include[2]!, operation: include[1]!.toLowerCase() }, evidence: ev(file.artifact, line, Math.max(1, raw.indexOf(include[1]!) + 1), `PHP resolved ${include[2]} to ${target.relative}`), confidence: 1 }); emitted++; } }
      const functionDeclaration = /\bfunction\s+&?\s*[A-Za-z_]\w*\s*\([^)]*\)/i.exec(raw), callSource = functionDeclaration ? raw.slice((functionDeclaration.index ?? 0) + functionDeclaration[0].length) : raw;
      for (const match of callSource.matchAll(/(?:(?:[A-Za-z_\\]\w*(?:\\\w+)*)::|->)?([A-Za-z_]\w*)\s*\(/g)) {
        if (emitted >= remaining) break; const name = match[1]!, lower = name.toLowerCase(); if (["if", "for", "foreach", "while", "switch", "catch", "echo", "isset", "empty", "array", "include", "require", "include_once", "require_once"].includes(lower)) continue;
        const targets = declarations.get(lower) ?? []; if (targets.length !== 1) continue; const owner = [...callables].filter(value => value.line <= line).at(-1);
        await ctx.services.emit.emitRelationship({ type: "core:may-call", source: { entityId: owner?.ref.id ?? file.module.id }, target: { entityId: targets[0]!.ref.id }, status: "inferred", evidence: ev(file.artifact, line, (functionDeclaration ? (functionDeclaration.index ?? 0) + functionDeclaration[0].length : 0) + (match.index ?? 0) + 1, `PHP unique-name call resolution for ${name}`), confidence: .85 }); emitted++;
      }
    }
    return emitted;
  }
  private resolveFile(files: Map<string, PhpFile>, from: string, specifier: string): PhpFile | undefined {
    const base = normalize(path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier))); return files.get(base.toLowerCase()) ?? files.get(`${base}.php`.toLowerCase()) ?? files.get(`${base}/index.php`.toLowerCase());
  }
}
