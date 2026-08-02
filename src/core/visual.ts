import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { PNG } from "pngjs";
import type { JsonObject, ProducerRef } from "../shared/types.js";
import type { BlobStore } from "../storage/blobs.js";
import type { KnowledgeDatabase } from "../storage/database.js";
import { CoreKnowledgeEmitter } from "./emitter.js";

export interface ScreenshotMetadata extends JsonObject { viewport?: string; theme?: string; componentState?: string; route?: string; width?: number; height?: number; rendererVersion?: string }
export interface VisualComparison { exact: boolean; perceptualSimilarity: number; structuralMatch: boolean }
export type RenderOutcome = { ok: true; artifactId: string; entityId: string; exactHash: string; perceptualHash: string } | { ok: false; error: string };

export function perceptualHash(pngBytes: Uint8Array): string {
  const png = PNG.sync.read(Buffer.from(pngBytes)), values: number[] = [];
  for (let row = 0; row < 8; row++) for (let column = 0; column < 8; column++) {
    const x = Math.min(png.width - 1, Math.floor((column + 0.5) * png.width / 8)), y = Math.min(png.height - 1, Math.floor((row + 0.5) * png.height / 8)), offset = (y * png.width + x) * 4;
    values.push((png.data[offset]! * 299 + png.data[offset + 1]! * 587 + png.data[offset + 2]! * 114) / 1000);
  }
  const average = values.reduce((sum, value) => sum + value, 0) / values.length; let bits = 0n;
  for (const value of values) bits = (bits << 1n) | (value >= average ? 1n : 0n); return bits.toString(16).padStart(16, "0");
}
function hamming(left: string, right: string): number { let value = BigInt(`0x${left}`) ^ BigInt(`0x${right}`), count = 0; while (value) { count += Number(value & 1n); value >>= 1n; } return count; }

export class VisualEvidenceService {
  private readonly emit: CoreKnowledgeEmitter;
  constructor(private readonly db: KnowledgeDatabase, blobs: BlobStore, projectId: string) {
    const producer: ProducerRef = { pluginId: "context.renderer-electron", pluginVersion: "0.1.0", component: "renderer" };
    this.emit = new CoreKnowledgeEmitter(db, blobs, projectId, producer);
  }
  async storeScreenshot(sourceId: string, uri: string, name: string, png: Uint8Array, metadata: ScreenshotMetadata = {}): Promise<{ artifactId: string; entityId: string; exactHash: string; perceptualHash: string }> {
    const exactHash = createHash("sha256").update(png).digest("hex"), visualHash = perceptualHash(png);
    const artifact = await this.emit.emitArtifact({ sourceId, artifactType: "rendered:screenshot", uri, name, mediaType: "image/png", content: png, metadata: { ...metadata, exactHash, perceptualHash: visualHash } });
    const entity = await this.emit.emitEntity({ kind: "core:rendered-state", name, qualifiedName: uri, identity: { strategy: "artifact-local", scope: sourceId, key: uri },
      primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: "rendered image" } }, attributes: { ...metadata, exactHash, perceptualHash: visualHash },
      evidence: [{ kind: "artifact", refId: artifact.id, explanation: "Normalized renderer screenshot" }], confidence: 1 });
    return { artifactId: artifact.id, entityId: entity.id, exactHash, perceptualHash: visualHash };
  }
  compare(left: { exactHash: string; perceptualHash: string; metadata?: ScreenshotMetadata }, right: { exactHash: string; perceptualHash: string; metadata?: ScreenshotMetadata }): VisualComparison {
    const structuralKeys = ["viewport", "theme", "componentState", "route", "width", "height"];
    return { exact: left.exactHash === right.exactHash, perceptualSimilarity: 1 - hamming(left.perceptualHash, right.perceptualHash) / 64,
      structuralMatch: structuralKeys.every(key => left.metadata?.[key] === right.metadata?.[key]) };
  }
  async captureWith(sourceId: string, uri: string, name: string, metadata: ScreenshotMetadata, renderer: () => Promise<Uint8Array>): Promise<RenderOutcome> {
    try { return { ok: true, ...await this.storeScreenshot(sourceId, uri, name, await renderer(), metadata) }; }
    catch (error) { const message = error instanceof Error ? error.message : String(error); this.db.raw.prepare("INSERT INTO plugin_diagnostics(id, plugin_id, severity, code, message, metadata_json, created_at) VALUES (lower(hex(randomblob(16))), 'context.renderer-electron', 'warning', 'render-failure', ?, ?, ?)")
      .run(message, JSON.stringify({ uri, ...metadata }), new Date().toISOString()); return { ok: false, error: message }; }
  }
  async captureUrl(sourceId: string, url: string, name: string, metadata: ScreenshotMetadata = {}): Promise<RenderOutcome> {
    const directory = await mkdtemp(path.join(tmpdir(), "context-fabric-render-")), output = path.join(directory, "capture.png");
    const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    try {
      return await this.captureWith(sourceId, `render://${encodeURIComponent(url)}`, name, { ...metadata, route: metadata.route ?? url, rendererVersion: process.versions.electron ?? "external-electron" }, async () => {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(String(electronPath), [packageRoot, `--context-fabric-capture-url=${url}`, `--context-fabric-capture-output=${output}`, `--context-fabric-capture-width=${metadata.width ?? 1280}`, `--context-fabric-capture-height=${metadata.height ?? 720}`], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
          let stderr = ""; child.stderr.on("data", chunk => { stderr += String(chunk); });
          const timer = setTimeout(() => { child.kill(); reject(new Error("Renderer timed out")); }, 30_000);
          child.once("error", error => { clearTimeout(timer); reject(error); }); child.once("exit", code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(stderr || `Renderer exited ${code}`)); });
        }); return readFile(output);
      });
    } finally { await rm(directory, { recursive: true, force: true }).catch(() => undefined); }
  }
}
