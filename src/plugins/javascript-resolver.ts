import path from "node:path";
import type { Plugin, PluginInitContext } from "../core/plugin.js";
import type { Artifact, EntityRef, Evidence } from "../shared/types.js";
import { analyzeTypeScript } from "./typescript-analysis.js";

const JAVASCRIPT_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs"];
const TARGET_EXTENSIONS = ["", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".json"];
const MAX_SOURCE_BYTES = 2 * 1024 * 1024, MAX_FILES = 250_000, MAX_EDGES = 100_000;
interface JavaScriptFile { artifact: Artifact; relative: string; file: EntityRef }
const normalize = (value: string) => value.replace(/\\/g, "/").replace(/^\.\//, "");
const evidence = (artifact: Artifact, line: number, column: number, explanation: string): Evidence[] => [{ kind: "artifact", artifactFragment: { artifactId: artifact.id, locator: { type: "source-range", start: { line, column }, end: { line, column: column + 1 } } }, explanation }];

// SRS FR-032 / TAS §45: JavaScript gets an explicit deterministic resolver.
// It resolves project-local ESM and CommonJS imports independently of compiler
// batch boundaries; package imports remain observed module references.
export class JavaScriptResolverPlugin implements Plugin {
  readonly manifest = { id: "context.javascript-resolver", name: "JavaScript Module Resolver", version: "0.1.0", apiVersion: "1", roles: ["resolver" as const], entrypoint: "dist/plugins/javascript-resolver.js" };
  private context?: PluginInitContext;
  async initialize(context: PluginInitContext): Promise<void> { this.context = context; }
  async start(): Promise<void> {
    const ctx = this.context; if (!ctx) throw new Error("Plugin was not initialized");
    const fileEntities = await ctx.services.entities.primaryByArtifact(["core:file"]), files = new Map<string, JavaScriptFile>(); let discovered = 0, javascriptFiles = 0;
    for await (const item of ctx.services.artifacts.scan({ extensions: JAVASCRIPT_EXTENSIONS, batchSize: 512, includeContent: false })) {
      if (discovered++ >= MAX_FILES) { ctx.logger.log("warning", "JavaScript resolver reached its file-map ceiling", { maxFiles: MAX_FILES }); break; }
      const relative = normalize(String(item.artifact.metadata.relativePath ?? item.artifact.name ?? ""));
      const file = fileEntities.get(item.artifact.id);
      if (relative && file) { files.set(relative.toLowerCase(), { artifact: item.artifact, relative, file }); javascriptFiles++; }
    }
    if (!javascriptFiles) return;
    for await (const item of ctx.services.artifacts.scan({ extensions: [".ts", ".tsx", ".mts", ".cts"], batchSize: 512, includeContent: false })) {
      if (discovered++ >= MAX_FILES) break;
      const relative = normalize(String(item.artifact.metadata.relativePath ?? item.artifact.name ?? ""));
      const file = fileEntities.get(item.artifact.id);
      if (relative && file) files.set(relative.toLowerCase(), { artifact: item.artifact, relative, file });
    }
    let edges = 0;
    for await (const item of ctx.services.artifacts.scan({ extensions: JAVASCRIPT_EXTENSIONS, batchSize: 128 })) {
      if (!item.content || Buffer.byteLength(item.content) > MAX_SOURCE_BYTES) continue;
      const fromRelative = normalize(String(item.artifact.metadata.relativePath ?? item.artifact.name ?? "")), from = files.get(fromRelative.toLowerCase()); if (!from) continue;
      const facts = analyzeTypeScript(fromRelative, item.content);
      for (const imported of facts.imports) {
        if (edges >= MAX_EDGES) { ctx.logger.log("warning", "JavaScript resolver reached its relationship ceiling", { maxEdges: MAX_EDGES }); return; }
        const target = this.resolve(files, fromRelative, imported.specifier); if (!target) continue;
        await ctx.services.emit.emitRelationship({ type: "context.javascript:resolves-import-to", source: { entityId: from.file.id }, target: { entityId: target.file.id }, status: "observed",
          attributes: { specifier: imported.specifier, moduleSystem: imported.syntax ?? "esm" }, evidence: evidence(item.artifact, imported.line, imported.column, `JavaScript resolved ${imported.specifier} to ${target.relative}`), confidence: 1 });
        edges++;
      }
    }
  }
  private resolve(files: Map<string, JavaScriptFile>, from: string, rawSpecifier: string): JavaScriptFile | undefined {
    const specifier = rawSpecifier.split(/[?#]/, 1)[0]!; if (!specifier.startsWith(".")) return;
    const base = normalize(path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier)));
    for (const extension of TARGET_EXTENSIONS) { const direct = files.get(`${base}${extension}`.toLowerCase()); if (direct) return direct; }
    for (const extension of TARGET_EXTENSIONS.slice(1)) { const index = files.get(`${base}/index${extension}`.toLowerCase()); if (index) return index; }
    return undefined;
  }
}
