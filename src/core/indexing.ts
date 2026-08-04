import { performance } from "node:perf_hooks";
import path from "node:path";
import { getHeapStatistics } from "node:v8";
import { Worker } from "node:worker_threads";
import type { Logger } from "./logger.js";
import { randomId, stableId } from "./ids.js";
import type { ContextFabricRuntime } from "./runtime.js";
import { effectiveWorkerConcurrency, HEAVY_DERIVATION_WORKER_MEMORY_MB, saveConfig } from "./config.js";
import { invalidateArtifactKnowledge } from "./invalidation.js";
import { ABSOLUTE_MAX_FILE_BYTES, DEFAULT_MAX_FILE_BYTES, FilesystemIndexer, type SyncResult } from "../plugins/filesystem.js";
import { StructuredSourceExtractorPlugin } from "../plugins/structured-sources.js";
import { PythonLanguagePlugin } from "../plugins/python-language.js";
import { PhpLanguagePlugin } from "../plugins/php-language.js";
import { JavaScriptResolverPlugin } from "../plugins/javascript-resolver.js";
import { TypeScriptResolverPlugin } from "../plugins/typescript-resolver.js";
import { ProjectIntelligencePlugin } from "../plugins/project-intelligence.js";
import { DesignSystemPlugin } from "../plugins/design-system.js";
import { DomainResolverPlugin } from "../plugins/domain-resolver.js";
import { RuntimeEvidencePlugin } from "../plugins/runtime-evidence.js";
import type { IndexActivitySink, IndexActivityStage } from "./live.js";
import type { JsonObject } from "../shared/types.js";
import type { SourceSyncResult } from "../sources/types.js";
import type { ParallelSourceTask } from "./source-sync-worker.js";

export interface IndexOperationResult extends SyncResult { operationId: string; dependencySources: number; configuredSources: number; embeddings: number }
interface StageProgress { current(): number; total?(): number | undefined; unit: string }
type DerivationPluginId = "structured" | "python" | "php" | "javascript" | "typescript" | "architecture" | "domain" | "runtime" | "design";
interface DerivationTask { stage: string; plugin: DerivationPluginId; table: string; unit: string; pluginConfig?: JsonObject }
interface SourceWorkerLike {
  on(event: "message", listener: (message: Record<string, unknown>) => void): this;
  once(event: "error", listener: (error: Error) => void): this;
  once(event: "exit", listener: (code: number) => void): this;
}
export interface IndexingCoordinatorOptions {
  sourceWorkerFactory?: (task: ParallelSourceTask, memoryMb: number) => SourceWorkerLike;
}
export const DEFAULT_PROJECT_MAX_FILES = 250_000;

/**
 * One orchestration surface for desktop and headless modes (SRS §18, FR-174/182).
 * Providers and plugins still propose knowledge; this core coordinator owns lifecycle.
 */
export class IndexingCoordinator {
  readonly filesystem: FilesystemIndexer;
  private currentOperationId: string | undefined;
  private readonly activeStages = new Set<string>();
  constructor(private readonly runtime: ContextFabricRuntime, rootPath: string, private readonly logger: Logger, private readonly activity?: IndexActivitySink, private readonly options: IndexingCoordinatorOptions = {}) {
    const policy = runtime.config.resourcePolicy, eventsPerSecond = Math.max(1, policy?.activityEventsPerSecond ?? 12);
    const maxFiles = Math.max(1, Math.min(runtime.config.projectSource?.maxFiles ?? DEFAULT_PROJECT_MAX_FILES, 1_000_000));
    const maxFileBytes = Math.max(64 * 1024, Math.min(runtime.config.projectSource?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES, ABSOLUTE_MAX_FILE_BYTES));
    this.filesystem = new FilesystemIndexer(runtime, rootPath, logger, { activity: event => this.emit(event), maxFiles, maxFileBytes, parserIdleMs: policy?.parserIdleMs ?? 3_000, parserMemoryMb: policy?.maxWorkerMemoryMb ? Math.min(192, policy.maxWorkerMemoryMb) : 192, activityIntervalMs: 1_000 / eventsPerSecond });
  }

  async sync(): Promise<IndexOperationResult> {
    return this.operation("project-refresh", async operationId => {
      const emptyFilesystem: SyncResult = { discovered: 0, indexed: 0, unchanged: 0, deleted: 0, diagnostics: [] };
      this.filesystem.resetProgress();
      // TAS §§62–65: Core owns these three bounded lanes. Each side lane has an
      // isolated runtime/SQLite connection; derivation remains behind the join.
      const filesystemTask = this.runtime.config.projectSource?.enabled === false ? Promise.resolve(emptyFilesystem) : this.stage(operationId, "indexing:filesystem-sync", () => this.filesystem.sync(this.runtime.config.projectSource?.ignore ?? []), result => result.discovered, {
        current: () => this.filesystem.progressState().current,
        total: () => this.filesystem.progressState().total,
        unit: "files"
      });
      const dependencyTask = this.stage(operationId, "discovery:dependencies", () => this.hasDependencySources() ? this.runSourceWorker<SyncResult[]>("dependencies") : Promise.resolve([]), results => results.reduce((sum, result) => sum + result.discovered, 0));
      const configuredTask = this.stage(operationId, "discovery:external", () => this.hasConfiguredSources() ? this.runSourceWorker<SourceSyncResult[]>("configured") : Promise.resolve([]), results => results.reduce((sum, result) => sum + result.discovered, 0));
      const lanes = await Promise.allSettled([filesystemTask, dependencyTask, configuredTask] as const);
      const failed = lanes.find((lane): lane is PromiseRejectedResult => lane.status === "rejected");
      if (failed) throw failed.reason;
      const filesystem = (lanes[0] as PromiseFulfilledResult<SyncResult>).value;
      const dependencies = (lanes[1] as PromiseFulfilledResult<SyncResult[]>).value;
      const configured = (lanes[2] as PromiseFulfilledResult<SourceSyncResult[]>).value;
      if (this.runtime.config.projectSource?.enabled !== false) {
        // The filesystem stage includes fingerprinting, parsing, extraction, and
        // persistence. Record discovery separately so dashboards do not label the
        // entire indexing duration as directory discovery.
        this.metric(operationId, "discovery", filesystem.discovered, filesystem.timings?.discoveryMs ?? 0, "completed", { measuredWithin: "indexing:filesystem-sync" });
      }
      const changed = filesystem.indexed + filesystem.deleted + dependencies.reduce((sum, result) => sum + result.indexed + result.deleted, 0) + configured.reduce((sum, result) => sum + result.fetched + result.deleted, 0);
      if (changed > 0 || !this.derivationsCurrent()) await this.derive(operationId);
      else this.emit({ operationId, stage: "enrichment", action: "checking", label: "derivation-cache", detail: "No artifact or plugin-version changes; extraction, resolution, and enrichment remain current" });
      const embeddings = await this.stage(operationId, "enrichment:embeddings", () => this.runtime.embeddings.indexAll(), result => result.indexed);
      return { ...filesystem, operationId, dependencySources: dependencies.length, configuredSources: configured.length, embeddings: embeddings.indexed };
    });
  }

  async reindexArtifact(artifactId: string): Promise<IndexOperationResult> {
    const artifact = this.runtime.database.raw.prepare("SELECT id,source_id FROM artifacts WHERE id=? AND deleted_at IS NULL").get(artifactId);
    if (!artifact) throw new Error(`Unknown active artifact: ${artifactId}`);
    const file = this.runtime.database.raw.prepare("SELECT source_id FROM file_index_state WHERE artifact_id=?").get(artifactId);
    if (file) this.runtime.database.raw.prepare("UPDATE file_index_state SET extractor_version='' WHERE artifact_id=?").run(artifactId);
    else this.runtime.database.raw.prepare("UPDATE source_artifact_state SET revision=NULL,fingerprint=NULL WHERE artifact_id=?").run(artifactId);
    return this.sync();
  }

  async reindexSource(sourceId: string): Promise<IndexOperationResult> {
    if (!this.runtime.database.raw.prepare("SELECT id FROM sources WHERE id=?").get(sourceId)) throw new Error(`Unknown source: ${sourceId}`);
    this.runtime.database.raw.prepare("UPDATE file_index_state SET extractor_version='' WHERE source_id=?").run(sourceId);
    this.runtime.database.raw.prepare("UPDATE source_artifact_state SET revision=NULL,fingerprint=NULL WHERE source_id=?").run(sourceId);
    return this.sync();
  }

  async rebuild(): Promise<IndexOperationResult> {
    this.resetDerivedKnowledge();
    return this.sync();
  }

  async setSourceEnabled(sourceId: string, enabled: boolean): Promise<void> {
    const source = this.runtime.database.raw.prepare("SELECT id,kind,provider_id,config_ref FROM sources WHERE id=?").get(sourceId);
    if (!source) throw new Error(`Unknown source: ${sourceId}`);
    if (String(source.provider_id) === "context.filesystem" && String(source.kind) === "filesystem") this.runtime.config.projectSource = { ...(this.runtime.config.projectSource ?? { enabled: true }), enabled };
    else if (String(source.kind) === "dependency") {
      const absolute = path.resolve(String(source.config_ref));
      const configured = this.runtime.config.dependencySources?.find(item => path.resolve(this.runtime.config.project.rootPath, item.path) === absolute);
      if (!configured) throw new Error(`Dependency source config is unavailable: ${sourceId}`); configured.enabled = enabled;
    } else {
      const configured = this.runtime.config.sources?.find(item => item.id === String(source.config_ref));
      if (!configured) throw new Error(`Source config is unavailable: ${sourceId}`); configured.enabled = enabled;
    }
    await saveConfig(this.runtime.config);
    this.runtime.database.raw.prepare("UPDATE sources SET status=?,updated_at=? WHERE id=?").run(enabled ? "ready" : "disabled", new Date().toISOString(), sourceId);
  }

  async removeSource(sourceId: string): Promise<void> {
    const source = this.runtime.database.raw.prepare("SELECT id,kind,provider_id,config_ref FROM sources WHERE id=?").get(sourceId);
    if (!source) throw new Error(`Unknown source: ${sourceId}`);
    if (String(source.provider_id) === "context.filesystem" && String(source.kind) === "filesystem") this.runtime.config.projectSource = { ...(this.runtime.config.projectSource ?? { enabled: true }), enabled: false };
    else if (String(source.kind) === "dependency") {
      const absolute = path.resolve(String(source.config_ref));
      this.runtime.config.dependencySources = (this.runtime.config.dependencySources ?? []).filter(item => path.resolve(this.runtime.config.project.rootPath, item.path) !== absolute);
    } else this.runtime.config.sources = (this.runtime.config.sources ?? []).filter(item => item.id !== String(source.config_ref));
    await saveConfig(this.runtime.config);
    this.purgeSource(sourceId);
  }

  close(): void { this.filesystem.close(); }

  private async derive(operationId: string): Promise<void> {
    const concurrency = this.effectiveConcurrency();
    await this.runDerivationGroup(operationId, [
      { stage: "extraction:structured", plugin: "structured", table: "observations", unit: "observations" },
      { stage: "extraction:python", plugin: "python", table: "observations", unit: "observations" },
      { stage: "extraction:php", plugin: "php", table: "entities", unit: "entities" },
      { stage: "resolution:javascript", plugin: "javascript", table: "relationships", unit: "relationships" },
      { stage: "resolution:typescript", plugin: "typescript", table: "relationships", unit: "relationships" }
    ], concurrency);
    const architecture = Array.from({ length: concurrency }, (_, shardIndex): DerivationTask => ({ stage: `enrichment:architecture ${shardIndex + 1}/${concurrency}`, plugin: "architecture", table: "claims", unit: "claims", pluginConfig: { shardIndex, shardCount: concurrency } }));
    await this.runDerivationGroup(operationId, [
      { stage: "enrichment:runtime", plugin: "runtime", table: "runtime_aggregates", unit: "runtime edges", pluginConfig: (this.runtime.config.pluginConfig["context.runtime-evidence"] ?? {}) as JsonObject },
      ...architecture
    ], concurrency);
    await this.runDerivationGroup(operationId, [{ stage: "enrichment:domain", plugin: "domain", table: "concept_mappings", unit: "concept mappings" }], concurrency);
    // Design refinement is a 4 GiB resource class and runs alone so its heap
    // reservation cannot stack with another enrichment isolate (TAS §121).
    await this.runDerivationGroup(operationId, [{ stage: "enrichment:design", plugin: "design", table: "relationships", unit: "relationships" }], 1);
  }

  private effectiveConcurrency(): number {
    return effectiveWorkerConcurrency(this.runtime.config);
  }

  private hasDependencySources(): boolean { return Boolean(this.runtime.config.dependencySources?.some(source => source.enabled)); }
  private hasConfiguredSources(): boolean { return Boolean(this.runtime.config.sources?.some(source => source.enabled)); }

  private runSourceWorker<T>(task: ParallelSourceTask): Promise<T> {
    const memoryMb = task === "dependencies" ? 512 : 256;
    const worker = this.options.sourceWorkerFactory?.(task, memoryMb) ?? new Worker(new URL("./source-sync-worker.js", import.meta.url), {
      name: `context-fabric-source-${task}`,
      workerData: { config: this.runtime.config, task, memoryMb },
      resourceLimits: { maxOldGenerationSizeMb: memoryMb }
    });
    return new Promise((resolve, reject) => {
      let result: T | undefined, reportedError: Error | undefined, workerError: Error | undefined;
      worker.on("message", message => { if (message.ok) result = message.result as T; else reportedError = new Error(String(message.error)); });
      worker.once("error", error => { workerError = error; });
      worker.once("exit", code => {
        const error = reportedError ?? workerError ?? (result === undefined ? new Error(`${task} source worker exited ${code} without a result`) : code !== 0 ? new Error(`${task} source worker exited ${code}`) : undefined);
        if (error) reject(error); else resolve(result!);
      });
    });
  }

  private async runDerivationGroup(operationId: string, tasks: DerivationTask[], concurrency: number): Promise<void> {
    const queue = [...tasks], memoryRetries: DerivationTask[] = []; let failure: unknown;
    const runners = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (!failure) {
        const task = queue.shift(); if (!task) return;
        try {
          await this.stage(operationId, task.stage, () => this.runDerivationWorker(task, concurrency), () => this.count(task.table), this.tableProgress(task.table, task.unit));
        } catch (error) { if (this.isWorkerOutOfMemory(error)) memoryRetries.push(task); else failure = error; }
      }
    });
    await Promise.all(runners);
    // R-012 contingency: retry an isolate OOM only after the parallel pool has
    // drained, with the entire bounded indexing budget available to that task.
    for (const task of memoryRetries) {
      if (failure) break;
      this.emit({ operationId, stage: task.stage.split(":")[0] as IndexActivityStage, action: "checking", label: task.stage, detail: "Worker memory ceiling reached · retrying alone with a larger heap" });
      try { await this.stage(operationId, task.stage, () => this.runDerivationWorker(task, 1, 4_096), () => this.count(task.table), this.tableProgress(task.table, task.unit)); }
      catch (error) { failure = error; }
    }
    if (failure) {
      const now = new Date().toISOString(), pluginIds = [...new Set(tasks.map(task => this.pluginRegistryId(task.plugin)))];
      for (const pluginId of pluginIds) this.runtime.database.raw.prepare("UPDATE plugin_registry SET status='failed',updated_at=? WHERE plugin_id=?").run(now, pluginId);
      throw failure;
    }
  }

  private runDerivationWorker(task: DerivationTask, concurrency: number, minimumMemoryMb = HEAVY_DERIVATION_WORKER_MEMORY_MB): Promise<void> {
    const configuredMemory = this.runtime.config.resourcePolicy?.maxWorkerMemoryMb ?? 256;
    // TAS §121: derivation/compiler isolates are heavier than generic parser workers.
    const resourceClassMemoryMb = task.plugin === "design" ? 4_096 : minimumMemoryMb;
    const maxOldGenerationSizeMb = Math.min(4_096, Math.max(resourceClassMemoryMb, configuredMemory));
    const worker = new Worker(new URL("./derivation-worker.js", import.meta.url), { name: `context-fabric-${task.plugin}`, workerData: { config: this.runtime.config, plugin: task.plugin, ...(task.pluginConfig ? { pluginConfig: task.pluginConfig } : {}) }, resourceLimits: { maxOldGenerationSizeMb } });
    return new Promise((resolve, reject) => {
      let result: { ok: boolean; error?: string } | undefined, workerError: Error | undefined;
      worker.once("message", message => { result = message as { ok: boolean; error?: string }; });
      worker.once("error", error => { workerError = error; });
      worker.once("exit", code => { if (workerError) reject(workerError); else if (!result?.ok) reject(new Error(result?.error ?? `${task.plugin} worker exited ${code} without a result`)); else if (code !== 0) reject(new Error(`${task.plugin} worker exited with code ${code}`)); else resolve(); });
    });
  }

  private isWorkerOutOfMemory(error: unknown): boolean {
    return (error as NodeJS.ErrnoException | undefined)?.code === "ERR_WORKER_OUT_OF_MEMORY" || /heap out of memory|reaching memory limit/i.test(error instanceof Error ? error.message : String(error));
  }

  private pluginRegistryId(plugin: DerivationPluginId): string {
    return ({ structured: "context.structured-sources", python: "context.language-python", php: "context.language-php", javascript: "context.javascript-resolver", typescript: "context.typescript-resolver", architecture: "context.project-intelligence", domain: "context.domain-resolver", runtime: "context.runtime-evidence", design: "context.design-system" })[plugin];
  }

  private async operation<T>(type: string, work: (operationId: string) => Promise<T>): Promise<T> {
    const operationId = randomId(), now = new Date().toISOString(), started = performance.now();
    this.runtime.database.raw.prepare("INSERT INTO jobs(id,type,plugin_id,priority,status,payload_json,created_at,updated_at) VALUES (?,?, 'core.indexing',10,'running','{}',?,?)").run(operationId, type, now, now);
    this.currentOperationId = operationId; this.emit({ stage: "operation", action: "started", label: type });
    const heartbeat = this.activity ? setInterval(() => {
      const elapsedSeconds = Math.max(1, Math.round((performance.now() - started) / 1_000));
      const phases = [...this.activeStages];
      const phase = phases.length ? `${phases.slice(0, 3).join(", ")}${phases.length > 3 ? ` +${phases.length - 3} more` : ""}` : "preparing next phase";
      this.emit({ operationId, stage: "operation", action: "checking", label: type, detail: `${phase} · ${elapsedSeconds}s elapsed` });
    }, 1_000) : undefined;
    heartbeat?.unref();
    try { const result = await work(operationId); this.runtime.database.raw.prepare("UPDATE jobs SET status='completed',updated_at=? WHERE id=?").run(new Date().toISOString(), operationId); this.emit({ stage: "operation", action: "completed", label: type, graphChanged: true }); return result; }
    catch (error) { const message = error instanceof Error ? error.message : String(error); this.runtime.database.raw.prepare("UPDATE jobs SET status='failed',payload_json=?,updated_at=? WHERE id=?").run(JSON.stringify({ error: message }), new Date().toISOString(), operationId); this.emit({ stage: "operation", action: "failed", label: type, detail: message }); throw error; }
    finally { if (heartbeat) clearInterval(heartbeat); this.activeStages.clear(); this.currentOperationId = undefined; }
  }

  private async stage<T>(operationId: string, stage: string, work: () => Promise<T>, count: (result: T) => number, progress?: StageProgress): Promise<T> {
    const started = performance.now(), activityStage = stage.split(":")[0] as IndexActivityStage, baseline = progress?.current() ?? 0; this.assertMemoryBudget(stage);
    this.activeStages.add(stage);
    const initialTotal = progress?.total?.();
    this.emit({ operationId, stage: activityStage, action: "started", label: stage, detail: progress ? `${baseline.toLocaleString()} ${progress.unit} already indexed · preparing stage` : "Preparing stage", ...(progress ? { progress: { current: baseline, ...(initialTotal !== undefined ? { total: initialTotal } : {}), unit: progress.unit } } : {}) });
    const heartbeat = this.activity ? setInterval(() => {
      const elapsedSeconds = Math.max(1, Math.round((performance.now() - started) / 1_000)), memory = process.memoryUsage(), current = progress?.current(), total = progress?.total?.(), added = current === undefined ? undefined : Math.max(0, current - baseline);
      const output = current === undefined ? "processing" : `${current.toLocaleString()} ${progress!.unit} total${added ? ` · +${added.toLocaleString()} this stage` : " · scanning evidence"}`;
      this.emit({ operationId, stage: activityStage, action: "checking", label: stage, detail: `${output} · ${elapsedSeconds}s elapsed · ${Math.round(memory.rss / 1_048_576)} MiB RSS · ${Math.round(memory.heapUsed / 1_048_576)} MiB heap`, ...(current !== undefined ? { progress: { current, ...(total !== undefined ? { total } : {}), unit: progress!.unit } } : {}) });
    }, 1_000) : undefined;
    heartbeat?.unref();
    try { const result = await work(), items = count(result); this.assertMemoryBudget(stage); this.metric(operationId, stage, items, performance.now() - started, "completed", {}); this.emit({ operationId, stage: activityStage, action: "completed", label: stage, detail: `${items} items`, graphChanged: items > 0 && activityStage !== "discovery" }); return result; }
    catch (error) { const message = error instanceof Error ? error.message : String(error); this.metric(operationId, stage, 0, performance.now() - started, "failed", { error: message }); this.emit({ operationId, stage: activityStage, action: "failed", label: stage, detail: message }); throw error; }
    finally { if (heartbeat) clearInterval(heartbeat); this.activeStages.delete(stage); }
  }

  private assertMemoryBudget(stage: string): void {
    const used = process.memoryUsage().heapUsed, limit = getHeapStatistics().heap_size_limit; if (used < limit * .90) return;
    throw new Error(`Memory budget reached before completing ${stage}: ${Math.round(used / 1_048_576)}/${Math.round(limit / 1_048_576)} MiB. Progress is durable; refresh again to resume.`);
  }

  private emit(event: Parameters<IndexActivitySink>[0]): void {
    const operationId = event.operationId ?? this.currentOperationId;
    this.activity?.({ ...event, ...(operationId ? { operationId } : {}) });
  }

  private metric(operationId: string, stage: string, itemCount: number, durationMs: number, status: string, metadata: Record<string, unknown>): void {
    this.runtime.database.raw.prepare("INSERT INTO pipeline_metrics(id,operation_id,stage,item_count,duration_ms,status,metadata_json,recorded_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(randomId(), operationId, stage, itemCount, durationMs, status, JSON.stringify(metadata), new Date().toISOString());
  }

  private count(table: string): number { return Number(this.runtime.database.raw.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count ?? 0); }
  private tableProgress(table: string, unit: string): StageProgress { return { current: () => this.count(table), unit }; }

  private derivationsCurrent(): boolean {
    const plugins = [new StructuredSourceExtractorPlugin(), new PythonLanguagePlugin(), new PhpLanguagePlugin(), new JavaScriptResolverPlugin(), new TypeScriptResolverPlugin(), new ProjectIntelligencePlugin(), new DesignSystemPlugin(), new DomainResolverPlugin(), new RuntimeEvidencePlugin()];
    for (const plugin of plugins) {
      const row = this.runtime.database.raw.prepare("SELECT manifest_json,status FROM plugin_registry WHERE plugin_id=?").get(plugin.manifest.id);
      if (!row || String(row.status) !== "active") return false;
      try { if (String((JSON.parse(String(row.manifest_json)) as { version?: string }).version) !== plugin.manifest.version) return false; } catch { return false; }
    }
    return true;
  }

  private purgeSource(sourceId: string): void {
    const artifactIds = this.runtime.database.raw.prepare("SELECT id FROM artifacts WHERE source_id=?").all(sourceId).map(row => String(row.id));
    for (const artifactId of artifactIds) invalidateArtifactKnowledge(this.runtime.database, artifactId, true);
    this.runtime.database.transaction(() => {
      this.runtime.database.raw.prepare("DELETE FROM source_artifact_state WHERE source_id=?").run(sourceId);
      this.runtime.database.raw.prepare("DELETE FROM file_index_state WHERE source_id=?").run(sourceId);
      this.runtime.database.raw.prepare("DELETE FROM sources WHERE id=?").run(sourceId);
    });
  }

  private resetDerivedKnowledge(): void {
    const artifactIds = this.runtime.database.raw.prepare("SELECT id FROM artifacts").all().map(row => String(row.id));
    for (const artifactId of artifactIds) invalidateArtifactKnowledge(this.runtime.database, artifactId, true);
    this.runtime.database.transaction(() => {
      this.runtime.database.raw.exec(`
        DELETE FROM source_artifact_state; DELETE FROM file_index_state; DELETE FROM symbol_references;
        DELETE FROM fts_artifacts; DELETE FROM artifact_versions; DELETE FROM artifacts; DELETE FROM sources;
        DELETE FROM observations; DELETE FROM derivation_edges; DELETE FROM runtime_aggregates;
        DELETE FROM embedding_records; DELETE FROM fts_entities; DELETE FROM entity_provenance; DELETE FROM entities;
        DELETE FROM relationships WHERE status<>'human';
        DELETE FROM fts_claims; DELETE FROM claims WHERE record_json NOT LIKE '%\"component\":\"human\"%';
        DELETE FROM concept_mappings WHERE producer_json NOT LIKE '%\"component\":\"human\"%';
        DELETE FROM fts_concepts WHERE concept_id IN (SELECT id FROM concepts WHERE record_json NOT LIKE '%\"component\":\"human\"%');
        DELETE FROM concepts WHERE record_json NOT LIKE '%\"component\":\"human\"%';
        DELETE FROM conflicts; DELETE FROM knowledge_gaps;
      `);
    });
  }
}
