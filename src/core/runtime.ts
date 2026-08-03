import path from "node:path";
import { effectiveWorkerConcurrency, type ContextFabricConfig } from "./config.js";
import { JsonLogger, type Logger } from "./logger.js";
import { PluginHost } from "./plugin.js";
import { JobScheduler } from "./scheduler.js";
import { SqliteKnowledgeApi } from "./knowledge-api.js";
import { WorkerInfrastructure } from "./worker.js";
import { BlobStore } from "../storage/blobs.js";
import { KnowledgeDatabase } from "../storage/database.js";
import { SourceManager } from "./source-manager.js";
import { KnowledgeControlService } from "./knowledge-control.js";
import { VisualEvidenceService } from "./visual.js";
import { JsonHttpReasoningProvider, ReasoningManager, type CredentialStore } from "./reasoning.js";
import { MaintenanceService } from "./maintenance.js";
import { EmbeddingService } from "./embeddings.js";

export class ContextFabricRuntime {
  readonly database: KnowledgeDatabase;
  readonly blobs: BlobStore;
  readonly scheduler: JobScheduler;
  readonly workers: WorkerInfrastructure;
  readonly plugins: PluginHost;
  readonly knowledge: SqliteKnowledgeApi;
  readonly sources: SourceManager;
  readonly control: KnowledgeControlService;
  readonly visual: VisualEvidenceService;
  readonly reasoning: ReasoningManager;
  readonly maintenance: MaintenanceService;
  readonly embeddings: EmbeddingService;

  constructor(readonly config: ContextFabricConfig, logger: Logger = new JsonLogger(), credentialStore?: CredentialStore, options: { recoverInterruptedWork?: boolean } = {}) {
    this.database = new KnowledgeDatabase(path.join(config.dataDir, "knowledge.sqlite"));
    if (options.recoverInterruptedWork !== false) {
      const recoveredAt = new Date().toISOString();
      this.database.raw.prepare("UPDATE jobs SET status='failed',payload_json=?,updated_at=? WHERE status='running' AND plugin_id='core.indexing'")
        .run(JSON.stringify({ error: "Previous isolated indexing worker stopped before completion" }), recoveredAt);
      this.database.raw.prepare("UPDATE plugin_runs SET status='failed',completed_at=?,diagnostic=COALESCE(diagnostic,'Previous isolated indexing worker stopped before completion') WHERE status='running'")
        .run(recoveredAt);
    }
    this.blobs = new BlobStore(path.join(config.dataDir, "blobs"));
    const effectiveConcurrency = effectiveWorkerConcurrency(config);
    this.scheduler = new JobScheduler(this.database, effectiveConcurrency);
    this.workers = new WorkerInfrastructure({ maxOldGenerationSizeMb: config.resourcePolicy?.maxWorkerMemoryMb ?? 256, timeoutMs: 30_000 });
    this.plugins = new PluginHost(this.database, this.blobs, config.project, logger);
    this.control = new KnowledgeControlService(this.database, config.project.id);
    this.embeddings = new EmbeddingService(this.database, this.blobs, { enabled: config.embeddings?.enabled === true, ...(config.embeddings?.model ? { model: config.embeddings.model } : {}), ...(config.embeddings?.dimensions ? { dimensions: config.embeddings.dimensions } : {}) });
    this.knowledge = new SqliteKnowledgeApi(this.database, this.blobs, this.control, this.embeddings);
    this.sources = new SourceManager(this.database, this.blobs, config.project.id, logger);
    this.visual = new VisualEvidenceService(this.database, this.blobs, config.project.id);
    this.reasoning = new ReasoningManager(this.database, this.blobs, config.project.id, config.reasoning?.enabled === true, config.reasoning?.preferredProvider);
    for (const provider of config.reasoning?.providers ?? []) this.reasoning.register(new JsonHttpReasoningProvider(provider, fetch, credentialStore));
    this.maintenance = new MaintenanceService(this.database, this.blobs);
  }
  close(): void { this.database.close(); }
}
