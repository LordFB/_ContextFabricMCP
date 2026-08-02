import { performance } from "node:perf_hooks";
import path from "node:path";
import { getHeapStatistics } from "node:v8";
import type { Logger } from "./logger.js";
import { randomId, stableId } from "./ids.js";
import type { ContextFabricRuntime } from "./runtime.js";
import { saveConfig } from "./config.js";
import { invalidateArtifactKnowledge } from "./invalidation.js";
import { ABSOLUTE_MAX_FILE_BYTES, DEFAULT_MAX_FILE_BYTES, FilesystemIndexer, type SyncResult } from "../plugins/filesystem.js";
import { syncDependencySources } from "../plugins/dependency-sources.js";
import { syncConfiguredSources } from "../sources/configured.js";
import { StructuredSourceExtractorPlugin } from "../plugins/structured-sources.js";
import { PythonLanguagePlugin } from "../plugins/python-language.js";
import { TypeScriptResolverPlugin } from "../plugins/typescript-resolver.js";
import { ProjectIntelligencePlugin } from "../plugins/project-intelligence.js";
import { DesignSystemPlugin } from "../plugins/design-system.js";
import { DomainResolverPlugin } from "../plugins/domain-resolver.js";
import { RuntimeEvidencePlugin } from "../plugins/runtime-evidence.js";
import type { IndexActivitySink, IndexActivityStage } from "./live.js";

export interface IndexOperationResult extends SyncResult { operationId: string; dependencySources: number; configuredSources: number; embeddings: number }
export const DEFAULT_PROJECT_MAX_FILES = 250_000;

/**
 * One orchestration surface for desktop and headless modes (SRS §18, FR-174/182).
 * Providers and plugins still propose knowledge; this core coordinator owns lifecycle.
 */
export class IndexingCoordinator {
  readonly filesystem: FilesystemIndexer;
  private currentOperationId: string | undefined;
  constructor(private readonly runtime: ContextFabricRuntime, rootPath: string, private readonly logger: Logger, private readonly activity?: IndexActivitySink) {
    const policy = runtime.config.resourcePolicy, eventsPerSecond = Math.max(1, policy?.activityEventsPerSecond ?? 12);
    const maxFiles = Math.max(1, Math.min(runtime.config.projectSource?.maxFiles ?? DEFAULT_PROJECT_MAX_FILES, 1_000_000));
    const maxFileBytes = Math.max(64 * 1024, Math.min(runtime.config.projectSource?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES, ABSOLUTE_MAX_FILE_BYTES));
    this.filesystem = new FilesystemIndexer(runtime, rootPath, logger, { activity: event => this.emit(event), maxFiles, maxFileBytes, parserIdleMs: policy?.parserIdleMs ?? 3_000, parserMemoryMb: policy?.maxWorkerMemoryMb ? Math.min(192, policy.maxWorkerMemoryMb) : 192, activityIntervalMs: 1_000 / eventsPerSecond });
  }

  async sync(): Promise<IndexOperationResult> {
    return this.operation("project-refresh", async operationId => {
      let filesystem: SyncResult = { discovered: 0, indexed: 0, unchanged: 0, deleted: 0, diagnostics: [] };
      if (this.runtime.config.projectSource?.enabled !== false) filesystem = await this.stage(operationId, "discovery", () => this.filesystem.sync(this.runtime.config.projectSource?.ignore ?? []), result => result.discovered);
      const dependencies = await this.stage(operationId, "discovery:dependencies", () => syncDependencySources(this.runtime, this.runtime.config, this.logger), results => results.reduce((sum, result) => sum + result.discovered, 0));
      const configured = await this.stage(operationId, "discovery:external", () => syncConfiguredSources(this.runtime, this.runtime.config, this.logger), results => results.reduce((sum, result) => sum + result.discovered, 0));
      await this.derive(operationId);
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
    await this.stage(operationId, "extraction:structured", () => this.runtime.plugins.run(new StructuredSourceExtractorPlugin()), () => this.count("observations"));
    await this.stage(operationId, "extraction:python", () => this.runtime.plugins.run(new PythonLanguagePlugin()), () => this.count("observations"));
    await this.stage(operationId, "resolution", () => this.runtime.plugins.run(new TypeScriptResolverPlugin()), () => this.count("relationships"));
    await this.stage(operationId, "enrichment:architecture", () => this.runtime.plugins.run(new ProjectIntelligencePlugin()), () => this.count("claims"));
    await this.stage(operationId, "enrichment:design", () => this.runtime.plugins.run(new DesignSystemPlugin()), () => this.count("relationships"));
    await this.stage(operationId, "enrichment:domain", () => this.runtime.plugins.run(new DomainResolverPlugin()), () => this.count("concept_mappings"));
    await this.stage(operationId, "enrichment:runtime", () => this.runtime.plugins.run(new RuntimeEvidencePlugin(), (this.runtime.config.pluginConfig["context.runtime-evidence"] ?? {}) as never), () => this.count("runtime_aggregates"));
  }

  private async operation<T>(type: string, work: (operationId: string) => Promise<T>): Promise<T> {
    const operationId = randomId(), now = new Date().toISOString();
    this.runtime.database.raw.prepare("INSERT INTO jobs(id,type,plugin_id,priority,status,payload_json,created_at,updated_at) VALUES (?,?, 'core.indexing',10,'running','{}',?,?)").run(operationId, type, now, now);
    this.currentOperationId = operationId; this.emit({ stage: "operation", action: "started", label: type });
    try { const result = await work(operationId); this.runtime.database.raw.prepare("UPDATE jobs SET status='completed',updated_at=? WHERE id=?").run(new Date().toISOString(), operationId); this.emit({ stage: "operation", action: "completed", label: type, graphChanged: true }); return result; }
    catch (error) { const message = error instanceof Error ? error.message : String(error); this.runtime.database.raw.prepare("UPDATE jobs SET status='failed',payload_json=?,updated_at=? WHERE id=?").run(JSON.stringify({ error: message }), new Date().toISOString(), operationId); this.emit({ stage: "operation", action: "failed", label: type, detail: message }); throw error; }
    finally { this.currentOperationId = undefined; }
  }

  private async stage<T>(operationId: string, stage: string, work: () => Promise<T>, count: (result: T) => number): Promise<T> {
    const started = performance.now(), activityStage = stage.split(":")[0] as IndexActivityStage; this.assertMemoryBudget(stage); this.emit({ operationId, stage: activityStage, action: "started", label: stage });
    try { const result = await work(), items = count(result); this.assertMemoryBudget(stage); this.metric(operationId, stage, items, performance.now() - started, "completed", {}); this.emit({ operationId, stage: activityStage, action: "completed", label: stage, detail: `${items} items`, graphChanged: items > 0 && activityStage !== "discovery" }); return result; }
    catch (error) { const message = error instanceof Error ? error.message : String(error); this.metric(operationId, stage, 0, performance.now() - started, "failed", { error: message }); this.emit({ operationId, stage: activityStage, action: "failed", label: stage, detail: message }); throw error; }
  }

  private assertMemoryBudget(stage: string): void {
    const used = process.memoryUsage().heapUsed, limit = getHeapStatistics().heap_size_limit; if (used < limit * .82) return;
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
