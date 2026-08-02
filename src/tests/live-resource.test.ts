import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import type { ContextFabricConfig } from "../core/config.js";
import { LiveActivityBuffer, ThrottledActivitySink, type IndexActivityInput } from "../core/live.js";
import { JsonLogger } from "../core/logger.js";
import { ContextFabricRuntime } from "../core/runtime.js";
import { IndexingCoordinator } from "../core/indexing.js";
import { FilesystemIndexer } from "../plugins/filesystem.js";

const temporary = () => mkdtemp(path.join(process.cwd(), ".test-context-fabric-live-"));
async function cleanup(directory: string): Promise<void> {
  try { await rm(directory, { recursive: true, force: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EBUSY") throw error; }
}

test("live activity stays bounded and reports real coalesced work", () => {
  const delivered: IndexActivityInput[] = [], sink = new ThrottledActivitySink(activity => delivered.push(activity), 10_000);
  sink.emit({ stage: "discovery", action: "created", label: "one.ts" });
  sink.emit({ stage: "discovery", action: "created", label: "two.ts" });
  sink.emit({ stage: "discovery", action: "completed", label: "scan complete" }, true);
  assert.equal(delivered.length, 2); assert.equal(delivered[1]?.coalesced, 1);

  const buffer = new LiveActivityBuffer(3);
  buffer.record({ stage: "operation", action: "started", label: "refresh" });
  buffer.record({ stage: "parsing", action: "completed", label: "one.ts" });
  buffer.record({ stage: "persistence", action: "changed", label: "one.ts" });
  buffer.record({ stage: "operation", action: "completed", label: "refresh" });
  const snapshot = buffer.snapshot();
  assert.equal(snapshot.status, "idle"); assert.equal(snapshot.activities.length, 3); assert.equal(snapshot.sequence, 4);
});

test("project discovery obeys its configured hard file ceiling", async () => {
  const directory = await temporary(); for (const name of ["one.txt", "two.txt", "three.txt"]) await writeFile(path.join(directory, name), name);
  const config: ContextFabricConfig = { project: { id: "bounded", name: "Bounded", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 1, pluginConfig: {}, projectSource: { enabled: true, maxFiles: 2 } }, runtime = new ContextFabricRuntime(config), coordinator = new IndexingCoordinator(runtime, directory, new JsonLogger(() => undefined));
  try { const result = await coordinator.filesystem.sync(); assert.equal(result.discovered, 2); assert.ok(result.diagnostics.some(item => item.includes("maxFiles=2"))); }
  finally { coordinator.close(); runtime.close(); await cleanup(directory); }
});

test("files above the absolute 50 MiB ceiling are referenced without reading content", async () => {
  const directory = await temporary(), oversized = path.join(directory, "large-generated.bin"), sizeBytes = 50 * 1024 * 1024 + 1, handle = await open(oversized, "w"); await handle.truncate(sizeBytes); await handle.close();
  const config: ContextFabricConfig = { project: { id: "oversized", name: "Oversized", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 1, pluginConfig: {}, projectSource: { enabled: true, maxFileBytes: 200 * 1024 * 1024 } };
  const runtime = new ContextFabricRuntime(config), coordinator = new IndexingCoordinator(runtime, directory, new JsonLogger(() => undefined)), indexer = coordinator.filesystem;
  try {
    const result = await indexer.sync(); assert.equal(result.indexed, 1); assert.ok(result.diagnostics.some(item => item.includes("maxFileBytes=52428800")));
    const row = runtime.database.raw.prepare("SELECT content_ref_json,metadata_json FROM artifacts WHERE name='large-generated.bin' AND deleted_at IS NULL").get();
    assert.equal(row?.content_ref_json, null); const metadata = JSON.parse(String(row?.metadata_json)) as { sizeBytes: number; contentOmitted: boolean; omissionReason: string };
    assert.equal(metadata.sizeBytes, sizeBytes); assert.equal(metadata.contentOmitted, true); assert.equal(metadata.omissionReason, "max-file-bytes");
    assert.equal((await indexer.sync()).unchanged, 1);
  } finally { coordinator.close(); runtime.close(); await cleanup(directory); }
});

test("shadow parser worker sleeps when idle and Live graph remains bounded", async () => {
  const directory = await temporary(), sourceDirectory = path.join(directory, "src"); await mkdir(sourceDirectory, { recursive: true });
  const liveSource = ["export function liveAction0(value: number) { return value + 1; }"];
  for (let index = 1; index < 36; index++) liveSource.push(`export function liveAction${index}(value: number) { return liveAction${index - 1}(value) + ${index}; }`);
  await writeFile(path.join(sourceDirectory, "live.ts"), `${liveSource.join("\n")}\n`);
  const config: ContextFabricConfig = { project: { id: "live", name: "Live", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 8, pluginConfig: {}, resourcePolicy: { profile: "shadow", maxWorkerMemoryMb: 192, parserIdleMs: 250, activityEventsPerSecond: 12 } };
  const runtime = new ContextFabricRuntime(config), activities: IndexActivityInput[] = [], indexer = new FilesystemIndexer(runtime, directory, new JsonLogger(() => undefined), { parserIdleMs: 250, parserMemoryMb: 128, activity: activity => activities.push(activity), activityIntervalMs: 1 });
  try {
    assert.equal(indexer.resourceState().parserWorkerActive, false, "TypeScript must not be retained before work arrives");
    const result = await indexer.sync(); assert.equal(result.indexed, 1); assert.equal(indexer.resourceState().parserWorkerActive, true);
    assert.ok(activities.some(activity => activity.stage === "parsing" && activity.action === "completed"));
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(indexer.resourceState().parserWorkerActive, false, "parser worker should terminate after the idle window");
    const overview = await runtime.knowledge.overview(), graph = await runtime.knowledge.liveGraph(12);
    assert.ok(overview.counts.activeSources >= 1); assert.ok(graph.nodes.length <= 12); assert.ok(graph.edges.every(edge => graph.nodes.some(node => node.id === edge.sourceId) && graph.nodes.some(node => node.id === edge.targetId)));
    assert.ok(graph.totals.nodes >= graph.nodes.length); assert.ok(graph.totals.edges >= graph.edges.length);
    assert.equal(graph.hasMore, true); assert.ok(graph.cursor);
    const next = await runtime.knowledge.liveGraph(12, graph.cursor);
    assert.ok(next.nodes.length <= 12); assert.notDeepEqual(next.cursor, graph.cursor); assert.ok(next.edges.every(edge => !graph.edges.some(first => first.id === edge.id)));
  } finally { indexer.close(); runtime.close(); await cleanup(directory); }
});
