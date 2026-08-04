import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { effectiveWorkerConcurrency, type ContextFabricConfig } from "../core/config.js";
import { LiveActivityBuffer, ThrottledActivitySink, type IndexActivityInput } from "../core/live.js";
import { JsonLogger } from "../core/logger.js";
import { ContextFabricRuntime } from "../core/runtime.js";
import { IndexingCoordinator } from "../core/indexing.js";
import { FilesystemIndexer } from "../plugins/filesystem.js";
import { IdleRefinementService } from "../core/idle-refinement.js";
import { radialSpawnPosition } from "../apps/desktop/radial-spawn.js";
import { GrowableGraphBuffers } from "../apps/desktop/graph-buffers.js";

const temporary = () => mkdtemp(path.join(process.cwd(), ".test-context-fabric-live-"));
async function cleanup(directory: string): Promise<void> {
  try { await rm(directory, { recursive: true, force: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EBUSY") throw error; }
}

test("new graph nodes spawn around one full radial turn by incrementing index", () => {
  const positions = Array.from({ length: 4 }, (_value, index) => radialSpawnPosition(index, 4, 100));
  const rounded = positions.map(([x, y]) => [Math.round(x), Math.round(y)]);
  assert.deepEqual(rounded, [[100, 0], [0, 100], [-100, 0], [0, -100]]);
  assert.deepEqual(radialSpawnPosition(0, 0, 100), [100, 0], "an unknown/empty total must retain a finite spawn position");
});

test("Live graph buffers grow beyond the former working-set cap without losing data", () => {
  const buffers = new GrowableGraphBuffers(16, 16);
  buffers.positions[0] = 42; buffers.links[0] = 7; buffers.degrees[0] = 3;
  buffers.ensurePoints(266_565); buffers.ensureLinks(400_000);
  assert.ok(buffers.pointCapacity >= 266_565); assert.ok(buffers.linkCapacity >= 400_000);
  assert.equal(buffers.positions[0], 42); assert.equal(buffers.links[0], 7); assert.equal(buffers.degrees[0], 3);
});

test("live activity stays bounded and reports real coalesced work", () => {
  const delivered: IndexActivityInput[] = [], sink = new ThrottledActivitySink(activity => delivered.push(activity), 10_000);
  sink.emit({ stage: "discovery", action: "created", label: "one.ts" });
  sink.emit({ stage: "discovery", action: "created", label: "two.ts" });
  sink.emit({ stage: "discovery", action: "completed", label: "scan complete" }, true);
  assert.equal(delivered.length, 2); assert.equal(delivered[1]?.coalesced, 1);

  const lifecycle: IndexActivityInput[] = [], lifecycleSink = new ThrottledActivitySink(activity => lifecycle.push(activity), 10_000);
  lifecycleSink.emit({ stage: "fingerprint", action: "checking", label: "file.ts" });
  lifecycleSink.emit({ stage: "fingerprint", action: "completed", label: "file.ts" });
  assert.deepEqual(lifecycle.map(activity => activity.action), ["checking", "completed"], "a displayed hot-stage row must receive its terminal event");

  const buffer = new LiveActivityBuffer(3);
  buffer.record({ stage: "operation", action: "started", label: "refresh" });
  buffer.record({ stage: "parsing", action: "completed", label: "one.ts" });
  buffer.record({ stage: "persistence", action: "changed", label: "one.ts" });
  buffer.record({ stage: "operation", action: "completed", label: "refresh" });
  const snapshot = buffer.snapshot();
  assert.equal(snapshot.status, "idle"); assert.equal(snapshot.activities.length, 0); assert.equal(snapshot.sequence, 4);
  assert.ok(snapshot.activities.every(activity => ["started", "checking"].includes(activity.action)));
  assert.ok(!snapshot.activities.some(activity => activity.stage === "operation" && activity.label === "refresh"), "completed tasks leave the feed");

  buffer.record({ operationId: "first", stage: "operation", action: "started", label: "refresh" });
  buffer.record({ operationId: "first", stage: "enrichment", action: "checking", label: "architecture", detail: "10s elapsed" });
  buffer.record({ operationId: "second", stage: "operation", action: "started", label: "refresh" });
  assert.equal(buffer.snapshot().activities.length, 1, "a restarted worker supersedes stale in-progress rows");
  buffer.record({ operationId: "second", stage: "enrichment", action: "started", label: "design" });
  buffer.record({ operationId: "second", stage: "operation", action: "checking", label: "refresh", detail: "heartbeat" });
  assert.deepEqual(buffer.snapshot().activities.map(item => item.label), ["design", "refresh"], "heartbeats update rows without changing their stable positions");
  buffer.record({ operationId: "second", stage: "operation", action: "completed", label: "refresh" });
  assert.equal(buffer.snapshot().status, "idle"); assert.equal(buffer.snapshot().activities.length, 0);

  buffer.record({ operationId: "third", stage: "indexing", action: "checking", label: "indexing:filesystem-sync", progress: { current: 25, total: 100, unit: "files" } });
  assert.deepEqual(buffer.snapshot().activities[0]?.progress, { current: 25, total: 100, unit: "files" }, "structured progress survives activity buffering");
});

test("project discovery obeys its configured hard file ceiling", async () => {
  const directory = await temporary(); for (const name of ["one.txt", "two.txt", "three.txt"]) await writeFile(path.join(directory, name), name);
  const activities: IndexActivityInput[] = [], config: ContextFabricConfig = { project: { id: "bounded", name: "Bounded", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 1, pluginConfig: {}, projectSource: { enabled: true, maxFiles: 2 } }, runtime = new ContextFabricRuntime(config), coordinator = new IndexingCoordinator(runtime, directory, new JsonLogger(() => undefined), activity => activities.push(activity));
  try {
    const result = await coordinator.filesystem.sync(); assert.equal(result.discovered, 2); assert.ok(result.diagnostics.some(item => item.includes("maxFiles=2")));
    const scan = activities.filter(activity => activity.label === "Files scanned");
    assert.equal(scan[0]?.action, "started"); assert.equal(scan.at(-1)?.action, "completed");
    assert.ok(scan.slice(1, -1).every(activity => activity.action === "checking")); assert.match(scan.at(-1)?.detail ?? "", /2 files/);
    assert.ok(!activities.some(activity => activity.label === "Scanning project root"), "discovery should update one stable files-scanned row");
  }
  finally { coordinator.close(); runtime.close(); await cleanup(directory); }
});

test("fingerprinting uses bounded memory-aware parallel lanes", async () => {
  const directory = await temporary(), config: ContextFabricConfig = { project: { id: "fingerprint-lanes", name: "Fingerprint lanes", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 4, resourcePolicy: { profile: "performance", indexingWorkerMemoryMb: 4_096 }, pluginConfig: {} };
  const runtime = new ContextFabricRuntime(config), wide = new FilesystemIndexer(runtime, directory, new JsonLogger(() => undefined)), constrained = new FilesystemIndexer(runtime, directory, new JsonLogger(() => undefined), { maxFileBytes: 50 * 1_048_576, fingerprintConcurrency: 32 });
  try {
    assert.equal(wide.resourceState().fingerprintConcurrency, 16);
    runtime.config.resourcePolicy!.indexingWorkerMemoryMb = 512;
    const memoryBounded = new FilesystemIndexer(runtime, directory, new JsonLogger(() => undefined), { maxFileBytes: 50 * 1_048_576, fingerprintConcurrency: 32 });
    try { assert.equal(memoryBounded.resourceState().fingerprintConcurrency, 5); assert.equal(constrained.resourceState().fingerprintConcurrency, 16); }
    finally { memoryBounded.close(); }
  } finally { wide.close(); constrained.close(); runtime.close(); await cleanup(directory); }
});

test("long indexing stages emit useful bounded heartbeat status", async () => {
  const directory = await temporary(), config: ContextFabricConfig = { project: { id: "heartbeat", name: "Heartbeat", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 1, pluginConfig: {}, projectSource: { enabled: false } };
  const runtime = new ContextFabricRuntime(config), activities: IndexActivityInput[] = [], coordinator = new IndexingCoordinator(runtime, directory, new JsonLogger(() => undefined), activity => activities.push(activity));
  try {
    const stage = coordinator as unknown as { stage<T>(operationId: string, label: string, work: () => Promise<T>, count: (result: T) => number, progress: { current(): number; total?(): number | undefined; unit: string }): Promise<T> };
    await stage.stage("heartbeat-operation", "enrichment:heartbeat", async () => { await new Promise(resolve => setTimeout(resolve, 1_100)); return 7; }, result => result, { current: () => 7, unit: "claims" });
    const heartbeat = activities.find(activity => activity.action === "checking" && activity.label === "enrichment:heartbeat");
    assert.ok(heartbeat); assert.match(String(heartbeat.detail), /7 claims total/); assert.match(String(heartbeat.detail), /elapsed/); assert.match(String(heartbeat.detail), /MiB RSS/); assert.match(String(heartbeat.detail), /MiB heap/); assert.deepEqual(heartbeat.progress, { current: 7, unit: "claims" }, "output-count progress must remain structured even when completion cannot be calculated");
  } finally { coordinator.close(); runtime.close(); await cleanup(directory); }
});

test("filesystem, dependency, and configured source stages overlap before derivation", async () => {
  const directory = await temporary(), dependency = path.join(directory, "dependency"); await mkdir(dependency);
  const config: ContextFabricConfig = {
    project: { id: "parallel-sources", name: "Parallel sources", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 2, pluginConfig: {},
    projectSource: { enabled: true }, dependencySources: [{ id: "dep", path: dependency, enabled: true }],
    sources: [{ id: "remote", type: "http", name: "Remote", enabled: true, config: { url: "https://example.invalid" } }]
  };
  const runtime = new ContextFabricRuntime(config), active = new Set<string>(); let maxActive = 0;
  const enter = (name: string): void => { active.add(name); maxActive = Math.max(maxActive, active.size); };
  const leave = (name: string): void => { active.delete(name); };
  const coordinator = new IndexingCoordinator(runtime, directory, new JsonLogger(() => undefined), undefined, { sourceWorkerFactory: task => {
    const worker = new EventEmitter(); enter(task);
    setTimeout(() => {
      const result = task === "dependencies"
        ? [{ discovered: 1, indexed: 0, unchanged: 1, deleted: 0, diagnostics: [] }]
        : [{ sourceId: "remote", discovered: 1, fetched: 0, unchanged: 1, deleted: 0, failed: 0, status: "ready" }];
      worker.emit("message", { ok: true, result }); leave(task); worker.emit("exit", 0);
    }, 60);
    return worker;
  } });
  const filesystem = coordinator.filesystem as unknown as { sync(ignore?: string[]): Promise<{ discovered: number; indexed: number; unchanged: number; deleted: number; diagnostics: string[] }> };
  filesystem.sync = async () => { enter("filesystem"); await new Promise(resolve => setTimeout(resolve, 60)); leave("filesystem"); return { discovered: 1, indexed: 0, unchanged: 1, deleted: 0, diagnostics: [] }; };
  (coordinator as unknown as { derivationsCurrent(): boolean }).derivationsCurrent = () => true;
  try {
    const result = await coordinator.sync();
    assert.equal(maxActive, 3, "all three bounded source lanes should overlap");
    assert.equal(result.dependencySources, 1); assert.equal(result.configuredSources, 1);
  } finally { coordinator.close(); runtime.close(); await cleanup(directory); }
});

test("a failed parallel source lane drains filesystem work before the operation fails", async () => {
  const directory = await temporary(), dependency = path.join(directory, "dependency"); await mkdir(dependency);
  const config: ContextFabricConfig = {
    project: { id: "parallel-source-failure", name: "Parallel source failure", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 2, pluginConfig: {},
    projectSource: { enabled: true }, dependencySources: [{ id: "dep", path: dependency, enabled: true }]
  };
  const runtime = new ContextFabricRuntime(config); let filesystemFinished = false;
  const coordinator = new IndexingCoordinator(runtime, directory, new JsonLogger(() => undefined), undefined, { sourceWorkerFactory: () => {
    const worker = new EventEmitter(); setTimeout(() => { worker.emit("message", { ok: false, error: "dependency lane failed" }); worker.emit("exit", 0); }, 10); return worker;
  } });
  const filesystem = coordinator.filesystem as unknown as { sync(ignore?: string[]): Promise<{ discovered: number; indexed: number; unchanged: number; deleted: number; diagnostics: string[] }> };
  filesystem.sync = async () => { await new Promise(resolve => setTimeout(resolve, 70)); filesystemFinished = true; return { discovered: 1, indexed: 0, unchanged: 1, deleted: 0, diagnostics: [] }; };
  (coordinator as unknown as { derivationsCurrent(): boolean }).derivationsCurrent = () => true;
  try {
    await assert.rejects(() => coordinator.sync(), /dependency lane failed/);
    assert.equal(filesystemFinished, true, "the successful sibling must drain before terminal failure is reported");
  } finally { coordinator.close(); runtime.close(); await cleanup(directory); }
});

test("derivation scheduler reaches but never exceeds configured parallelism", async () => {
  const directory = await temporary();
  const config: ContextFabricConfig = { project: { id: "parallel", name: "Parallel", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 3, pluginConfig: {}, resourcePolicy: { profile: "performance" }, projectSource: { enabled: false } };
  const runtime = new ContextFabricRuntime(config), coordinator = new IndexingCoordinator(runtime, directory, new JsonLogger(() => undefined));
  let active = 0, maximum = 0;
  try {
    const scheduler = coordinator as unknown as {
      runDerivationWorker(task: unknown, concurrency: number): Promise<void>;
      runDerivationGroup(operationId: string, tasks: unknown[], concurrency: number): Promise<void>;
      effectiveConcurrency(): number;
    };
    scheduler.runDerivationWorker = async (_task, concurrency) => {
      assert.equal(concurrency, 3);
      active++; maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, 30));
      active--;
    };
    const tasks = Array.from({ length: 8 }, (_, index) => ({ stage: `enrichment:architecture ${index + 1}/8`, plugin: "architecture", table: "claims", unit: "claims" }));
    assert.equal(scheduler.effectiveConcurrency(), 3);
    await scheduler.runDerivationGroup("parallel-test", tasks, scheduler.effectiveConcurrency());
    assert.equal(maximum, 3, "the queue should fill all configured worker slots without oversubscribing");
    assert.equal(effectiveWorkerConcurrency({ ...config, workerConcurrency: 16 }), 6, "the memory budget must cap a large configured worker ceiling");
    assert.equal(effectiveWorkerConcurrency({ ...config, workerConcurrency: 16, resourcePolicy: { ...config.resourcePolicy!, profile: "shadow" } }), 2);
  } finally { coordinator.close(); runtime.close(); await cleanup(directory); }
});

test("an isolate OOM drains the pool before one larger bounded retry", async () => {
  const directory = await temporary();
  const config: ContextFabricConfig = { project: { id: "oom-retry", name: "OOM retry", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 2, pluginConfig: {}, resourcePolicy: { profile: "performance", indexingWorkerMemoryMb: 3_072 }, projectSource: { enabled: false } };
  const runtime = new ContextFabricRuntime(config), coordinator = new IndexingCoordinator(runtime, directory, new JsonLogger(() => undefined));
  const attempts: Array<{ concurrency: number; minimumMemoryMb?: number }> = [];
  try {
    const scheduler = coordinator as unknown as {
      runDerivationWorker(task: unknown, concurrency: number, minimumMemoryMb?: number): Promise<void>;
      runDerivationGroup(operationId: string, tasks: unknown[], concurrency: number): Promise<void>;
    };
    scheduler.runDerivationWorker = async (_task, concurrency, minimumMemoryMb) => {
      attempts.push({ concurrency, ...(minimumMemoryMb === undefined ? {} : { minimumMemoryMb }) });
      if (concurrency > 1) { const error = new Error("Worker terminated due to reaching memory limit") as NodeJS.ErrnoException; error.code = "ERR_WORKER_OUT_OF_MEMORY"; throw error; }
    };
    await scheduler.runDerivationGroup("oom-test", [{ stage: "enrichment:architecture 1/1", plugin: "architecture", table: "claims", unit: "claims" }], 2);
    assert.deepEqual(attempts, [{ concurrency: 2 }, { concurrency: 1, minimumMemoryMb: 4_096 }]);
  } finally { coordinator.close(); runtime.close(); await cleanup(directory); }
});

test("project operation heartbeat replaces a stale starting state", async () => {
  const directory = await temporary();
  const config: ContextFabricConfig = { project: { id: "operation-heartbeat", name: "Operation heartbeat", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 1, pluginConfig: {}, projectSource: { enabled: false } };
  const runtime = new ContextFabricRuntime(config), activities: IndexActivityInput[] = [], coordinator = new IndexingCoordinator(runtime, directory, new JsonLogger(() => undefined), activity => activities.push(activity));
  try {
    const subject = coordinator as unknown as { operation<T>(type: string, work: (operationId: string) => Promise<T>): Promise<T> };
    await subject.operation("project-refresh", async () => { await new Promise(resolve => setTimeout(resolve, 1_100)); return true; });
    const heartbeat = activities.find(activity => activity.stage === "operation" && activity.action === "checking" && activity.label === "project-refresh");
    assert.ok(heartbeat); assert.match(String(heartbeat.detail), /elapsed/);
  } finally { coordinator.close(); runtime.close(); await cleanup(directory); }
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
    assert.ok(graph.totals); assert.ok(graph.totals.nodes >= graph.nodes.length); assert.ok(graph.totals.edges >= graph.edges.length);
    assert.equal(graph.hasMore, true); assert.ok(graph.cursor);
    const next = await runtime.knowledge.liveGraph(12, graph.cursor);
    assert.ok(next.nodes.length <= 12); assert.equal(next.totals, undefined, "cursor pages must not recount the full graph"); assert.notDeepEqual(next.cursor, graph.cursor); assert.ok(next.edges.every(edge => !graph.edges.some(first => first.id === edge.id)));
  } finally { indexer.close(); runtime.close(); await cleanup(directory); }
});

test("Live graph cursor pages use bounded indexed work at project scale", async () => {
  const directory = await temporary(), runtime = new ContextFabricRuntime({ project: { id: "live-scale", name: "Live Scale", rootPath: directory }, dataDir: path.join(directory, "data"), workerConcurrency: 1, pluginConfig: {} });
  const db = runtime.database.raw, now = new Date().toISOString(), empty = "{}", evidence = "[]", producer = JSON.stringify({ pluginId: "context.live-scale", pluginVersion: "1", component: "fixture" });
  try {
    const insertEntity = db.prepare("INSERT INTO entities(id,project_id,kind,name,qualified_name,canonical_key,attributes_json,provenance_json,confidence,lifecycle,created_at,updated_at) VALUES (?,'live-scale','core:test',?,?,?,?,?,1,'active',?,?)");
    const insertRelationship = db.prepare("INSERT INTO relationships(id,project_id,type,source_entity_id,target_entity_id,attributes_json,confidence,status,evidence_json,producer_json,created_at,updated_at) VALUES (?,'live-scale','core:depends-on',?,?,?,1,'observed',?,?,?,?)");
    db.exec("BEGIN IMMEDIATE");
    try {
      for (let index = 0; index < 25_000; index++) { const id = `entity-${index.toString().padStart(8, "0")}`; insertEntity.run(id, `symbol${index}`, `module#symbol${index}`, id, empty, evidence, now, now); }
      for (let index = 0; index < 25_000; index++) insertRelationship.run(`relationship-${index.toString().padStart(8, "0")}`, `entity-${index.toString().padStart(8, "0")}`, `entity-${((index + 1) % 25_000).toString().padStart(8, "0")}`, empty, evidence, producer, now, now);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT r.id FROM relationships r INDEXED BY idx_relationships_live_cursor
      JOIN entities source ON source.id=r.source_entity_id AND source.lifecycle='active'
      JOIN entities target ON target.id=r.target_entity_id AND target.lifecycle='active'
      ORDER BY r.updated_at DESC,r.id DESC LIMIT 1025`).all().map(row => String(row.detail));
    assert.ok(plan.some(detail => detail.includes("idx_relationships_live_cursor")), `Live graph cursor index missing: ${plan.join("; ")}`);
    assert.ok(!plan.some(detail => detail.includes("TEMP B-TREE")), `Live graph page still sorts the full relation set: ${plan.join("; ")}`);
    const first = await runtime.knowledge.liveGraph(512); assert.equal(first.totals?.nodes, 25_000); assert.equal(first.totals?.edges, 25_000); assert.ok(first.cursor);
    let cursor: { updatedAt: string; id: string } | undefined = first.cursor, pages = 0; const started = performance.now();
    while (cursor && pages < 20) { const page = await runtime.knowledge.liveGraph(512, cursor); assert.equal(page.totals, undefined); cursor = page.cursor; pages++; }
    assert.equal(pages, 20); assert.ok(performance.now() - started < 1_500, "20 indexed Live graph cursor pages exceeded 1.5 seconds");
  } finally { runtime.close(); await cleanup(directory); }
});

test("idle refinement adds bounded evidence-backed package containment and converges", async () => {
  const directory = await temporary(), runtime = new ContextFabricRuntime({ project: { id: "idle-refine", name: "Idle Refine", rootPath: directory }, dataDir: path.join(directory, "data"), workerConcurrency: 1, pluginConfig: {} });
  const db = runtime.database.raw, now = new Date().toISOString(), evidence = "[]";
  try {
    db.prepare("INSERT INTO artifacts(id,project_id,source_id,artifact_type,uri,name,metadata_json,discovered_at) VALUES ('artifact-module','idle-refine','source-files','core:text','file:///src/module.ts','module.ts',?,?)").run(JSON.stringify({ relativePath: "src/module.ts" }), now);
    const insertEntity = db.prepare("INSERT INTO entities(id,project_id,kind,name,qualified_name,canonical_key,primary_artifact_id,attributes_json,provenance_json,confidence,lifecycle,created_at,updated_at) VALUES (?,'idle-refine',?,?,?,?,?,'{}',?,1,'active',?,?)");
    insertEntity.run("package-src", "core:package", "src", "src", "src", null, evidence, now, now);
    for (let index = 0; index < 3; index++) insertEntity.run(`function-${index}`, "core:function", `function${index}`, `src/module#function${index}`, `function${index}`, "artifact-module", evidence, now, now);
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT id FROM entities WHERE project_id='idle-refine' AND lifecycle='active' AND primary_artifact_id IS NOT NULL
      AND kind NOT IN ('core:package','core:application','core:technology') ORDER BY updated_at DESC,id DESC LIMIT 24`).all().map(row => String(row.detail));
    assert.ok(plan.some(detail => detail.includes("idx_entities_idle_refinement_cursor")), `idle refinement cursor index missing: ${plan.join("; ")}`);
    const refinement = new IdleRefinementService(runtime.database, runtime.blobs, "idle-refine"), first = await refinement.refineOne(2), second = await refinement.refineOne(2);
    assert.equal(first.examined, 2); assert.equal(first.changed, 2); assert.equal(first.converged, false);
    assert.equal(second.examined, 1); assert.equal(second.changed, 1); assert.equal(second.converged, true);
    const rows = db.prepare("SELECT status,confidence,evidence_json,producer_json FROM relationships WHERE type='core:contains'").all(); assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.status === "inferred" && Number(row.confidence) === .98 && JSON.parse(String(row.evidence_json)).length === 1 && JSON.parse(String(row.producer_json)).pluginId === "core.idle-refinement"));
    assert.equal((await refinement.refineOne()).changed, 0, "converged idle work must not recursively create more work");
    const resumed = new IdleRefinementService(runtime.database, runtime.blobs, "idle-refine"); assert.equal((await resumed.refineOne()).examined, 0, "restart must retain convergence instead of rescanning the entity graph");
  } finally { runtime.close(); await cleanup(directory); }
});
