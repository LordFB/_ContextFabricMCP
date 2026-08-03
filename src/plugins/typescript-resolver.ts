import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { Plugin, PluginInitContext } from "../core/plugin.js";
import type { Artifact, Evidence } from "../shared/types.js";

interface DeclarationFact { file: string; name: string; kind: string; container?: string }
interface IndexedArtifact { artifact: Artifact; content: string }
interface ResolutionResult {
  ok: boolean; error?: string;
  imports: Array<{ fromFile: string; toFile: string; specifier: string; line: number; column: number }>;
  calls: Array<{ from: DeclarationFact; to: DeclarationFact; line: number; column: number }>;
}
const GENERATED_CODE = /(?:^|\/)[^/]+\.(?:bundle|min)\.(?:[cm]?js)$/i;
const MAX_BATCH_FILES = 384, MAX_BATCH_BYTES = 24 * 1024 * 1024;

export class TypeScriptResolverPlugin implements Plugin {
  readonly manifest = { id: "context.typescript-resolver", name: "TypeScript Deep Resolver", version: "0.1.1", apiVersion: "1",
    roles: ["resolver" as const], entrypoint: "dist/plugins/typescript-resolver.js" };
  private context?: PluginInitContext;
  async initialize(context: PluginInitContext): Promise<void> { this.context = context; }
  async start(): Promise<void> {
    const ctx = this.context; if (!ctx) throw new Error("Plugin was not initialized");
    const fileEntities = await ctx.services.entities.primaryByArtifact(["core:file"]);
    let artifacts: IndexedArtifact[] = [], contentBytes = 0;
    const flush = async (): Promise<void> => { if (!artifacts.length) return; const batch = artifacts; artifacts = []; contentBytes = 0; try { await this.resolveBatch(ctx, batch, fileEntities); } catch (error) { ctx.logger.log("warning", "TypeScript deep-resolution batch skipped", { files: batch.length, message: error instanceof Error ? error.message : String(error) }); } };
    for await (const item of ctx.services.artifacts.scan({ extensions: [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"] })) {
      const relative = String(item.artifact.metadata.relativePath ?? item.artifact.name ?? "").replace(/\\/g, "/"); if (!item.content || GENERATED_CODE.test(relative)) continue; const bytes = Buffer.byteLength(item.content);
      if (bytes > 2 * 1024 * 1024) { ctx.logger.log("warning", "TypeScript deep resolution skipped oversized source", { relative, bytes }); continue; }
      if (artifacts.length >= MAX_BATCH_FILES || contentBytes + bytes > MAX_BATCH_BYTES) await flush();
      artifacts.push({ artifact: item.artifact, content: item.content }); contentBytes += bytes;
    }
    await flush();
  }
  private async resolveBatch(ctx: PluginInitContext, artifacts: IndexedArtifact[], fileEntities: Map<string, { id: string }>): Promise<void> {
    if (!artifacts.length) return;
    const artifactByRelative = new Map(artifacts.map(item => [String(item.artifact.metadata.relativePath).replace(/\\/g, "/"), item.artifact]));
    const files = artifacts.map(item => ({ fileName: fileURLToPath(item.artifact.uri), relative: String(item.artifact.metadata.relativePath).replace(/\\/g, "/"), content: item.content! }));
    const result = await this.resolve(files); if (!result.ok) throw new Error(result.error ?? "TypeScript resolution failed");
    const sourceFileEntities = new Map<string, string>();
    for (const [relative, artifact] of artifactByRelative) {
      const file = fileEntities.get(artifact.id);
      if (file) sourceFileEntities.set(relative, file.id);
    }
    const ev = (artifact: Artifact, line: number, column: number, explanation: string): Evidence[] => [{ kind: "artifact", artifactFragment: { artifactId: artifact.id,
      locator: { type: "source-range", start: { line, column }, end: { line, column: column + 1 } } }, explanation }];
    for (const item of result.imports) {
      const sourceId = sourceFileEntities.get(item.fromFile), targetId = sourceFileEntities.get(item.toFile), artifact = artifactByRelative.get(item.fromFile);
      if (!sourceId || !targetId || !artifact) continue;
      await ctx.services.emit.emitRelationship({ type: "context.typescript:resolves-import-to", source: { entityId: sourceId }, target: { entityId: targetId }, status: "observed",
        evidence: ev(artifact, item.line, item.column, `TypeScript resolved ${item.specifier} to ${item.toFile}`), attributes: { specifier: item.specifier }, confidence: 1 });
    }
    for (const item of result.calls) {
      const artifact = artifactByRelative.get(item.from.file); if (!artifact) continue;
      const selector = (fact: DeclarationFact) => ({ identity: { strategy: "artifact-local" as const, scope: fact.file, key: `${fact.kind}:${fact.container ? `${fact.container}.` : ""}${fact.name}` }, kind: fact.kind });
      await ctx.services.emit.emitRelationship({ type: "core:may-call", source: selector(item.from), target: selector(item.to), status: "inferred",
        evidence: ev(artifact, item.line, item.column, "TypeScript type checker resolved the call target"), confidence: 1 });
    }
  }
  private resolve(files: Array<{ fileName: string; relative: string; content: string }>): Promise<ResolutionResult> {
    // This short-lived worker must keep its parent indexing worker alive until
    // it posts a result; it is explicitly terminated on every terminal path.
    const worker = new Worker(new URL("./typescript-resolver-worker.js", import.meta.url), { name: "context-fabric-typescript-resolver", resourceLimits: { maxOldGenerationSizeMb: 768 } });
    return new Promise((resolve, reject) => {
      let settled = false; worker.once("message", result => { settled = true; void worker.terminate(); resolve(result as ResolutionResult); });
      worker.once("error", error => { settled = true; void worker.terminate(); reject(error); }); worker.once("exit", code => { if (!settled && code !== 0) reject(new Error(`TypeScript resolver worker exited with code ${code}`)); }); worker.postMessage({ files });
    });
  }
}
