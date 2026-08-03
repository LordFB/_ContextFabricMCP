import type { DatabaseSync } from "node:sqlite";

interface Migration { version: number; name: string; sql: string }

const migrations: Migration[] = [{
  version: 1,
  name: "initial knowledge store",
  sql: `
    CREATE TABLE sources (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, provider_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, config_ref TEXT NOT NULL, status TEXT NOT NULL, metadata_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE artifacts (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_id TEXT NOT NULL, artifact_type TEXT NOT NULL, external_id TEXT, uri TEXT NOT NULL, name TEXT, media_type TEXT, content_hash TEXT, content_ref_json TEXT, size_bytes INTEGER, metadata_json TEXT NOT NULL, discovered_at TEXT NOT NULL, UNIQUE(source_id, uri));
    CREATE TABLE artifact_versions (artifact_id TEXT NOT NULL, content_hash TEXT NOT NULL, revision TEXT, observed_at TEXT NOT NULL, PRIMARY KEY(artifact_id, content_hash));
    CREATE TABLE observations (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, type TEXT NOT NULL, subject_json TEXT NOT NULL, predicate TEXT NOT NULL, object_json TEXT, evidence_json TEXT NOT NULL, producer_json TEXT NOT NULL, confidence REAL NOT NULL, deterministic INTEGER NOT NULL, metadata_json TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE entities (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, qualified_name TEXT, canonical_key TEXT, primary_artifact_id TEXT, primary_location_json TEXT, attributes_json TEXT NOT NULL, provenance_json TEXT NOT NULL, confidence REAL NOT NULL, lifecycle TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE relationships (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, type TEXT NOT NULL, source_entity_id TEXT NOT NULL, target_entity_id TEXT NOT NULL, attributes_json TEXT NOT NULL, confidence REAL NOT NULL, status TEXT NOT NULL, evidence_json TEXT NOT NULL, producer_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE claims (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, record_json TEXT NOT NULL);
    CREATE TABLE concepts (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, record_json TEXT NOT NULL);
    CREATE TABLE annotations (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, record_json TEXT NOT NULL);
    CREATE TABLE knowledge_gaps (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, record_json TEXT NOT NULL);
    CREATE TABLE learned_rules (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, record_json TEXT NOT NULL);
    CREATE TABLE derivation_edges (input_id TEXT NOT NULL, output_id TEXT NOT NULL, producer_id TEXT NOT NULL, PRIMARY KEY(input_id, output_id, producer_id));
    CREATE TABLE plugin_registry (plugin_id TEXT PRIMARY KEY, manifest_json TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE plugin_runs (id TEXT PRIMARY KEY, plugin_id TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT, status TEXT NOT NULL, diagnostic TEXT);
    CREATE TABLE plugin_diagnostics (id TEXT PRIMARY KEY, plugin_id TEXT NOT NULL, severity TEXT NOT NULL, code TEXT NOT NULL, message TEXT NOT NULL, metadata_json TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE jobs (id TEXT PRIMARY KEY, type TEXT NOT NULL, plugin_id TEXT NOT NULL, priority INTEGER NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE job_dependencies (job_id TEXT NOT NULL, depends_on_job_id TEXT NOT NULL, PRIMARY KEY(job_id, depends_on_job_id));
    CREATE TABLE fts_artifacts (artifact_id TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE fts_entities (entity_id TEXT PRIMARY KEY, name TEXT NOT NULL, qualified_name TEXT, attributes TEXT NOT NULL);
    CREATE TABLE fts_concepts (concept_id TEXT PRIMARY KEY, name TEXT NOT NULL, aliases TEXT NOT NULL, description TEXT);
    CREATE TABLE fts_claims (claim_id TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE embedding_records (id TEXT PRIMARY KEY, target_id TEXT NOT NULL, model TEXT NOT NULL, dimensions INTEGER NOT NULL, vector_ref TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE source_sync_state (source_id TEXT PRIMARY KEY, state_json TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX idx_artifacts_source_uri ON artifacts(source_id, uri);
    CREATE INDEX idx_entities_kind_key ON entities(kind, canonical_key);
    CREATE INDEX idx_relationships_source_type ON relationships(source_entity_id, type);
    CREATE INDEX idx_relationships_target_type ON relationships(target_entity_id, type);
  `
}, {
  version: 2,
  name: "filesystem intelligence projections",
  sql: `
    ALTER TABLE artifacts ADD COLUMN deleted_at TEXT;
    CREATE TABLE file_index_state (
      artifact_id TEXT PRIMARY KEY,
      absolute_path TEXT NOT NULL UNIQUE,
      fingerprint TEXT NOT NULL,
      extractor_version TEXT NOT NULL,
      indexed_at TEXT NOT NULL
    );
    CREATE TABLE symbol_references (
      artifact_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      line INTEGER NOT NULL,
      column_number INTEGER NOT NULL,
      kind TEXT NOT NULL,
      PRIMARY KEY(artifact_id, symbol, line, column_number, kind)
    );
    CREATE INDEX idx_symbol_references_symbol ON symbol_references(symbol);
  `
}, {
  version: 3,
  name: "normalized entity provenance",
  sql: `
    CREATE TABLE entity_provenance (
      entity_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      producer_json TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      confidence REAL NOT NULL,
      PRIMARY KEY(entity_id, artifact_id, producer_json)
    );
    CREATE INDEX idx_entity_provenance_artifact ON entity_provenance(artifact_id);
  `
}, {
  version: 4,
  name: "universal source lifecycle",
  sql: `
    ALTER TABLE sources ADD COLUMN last_sync_at TEXT;
    ALTER TABLE sources ADD COLUMN last_successful_sync_at TEXT;
    ALTER TABLE sources ADD COLUMN revision TEXT;
    ALTER TABLE sources ADD COLUMN error TEXT;
    CREATE TABLE source_artifact_state (
      source_id TEXT NOT NULL,
      uri TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      external_id TEXT,
      revision TEXT,
      fingerprint TEXT,
      last_seen_at TEXT NOT NULL,
      PRIMARY KEY(source_id, uri)
    );
    CREATE INDEX idx_source_artifact_state_artifact ON source_artifact_state(artifact_id);
  `
}, {
  version: 5,
  name: "concepts annotations and conflicts",
  sql: `
    CREATE TABLE concept_mappings (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      concept_id TEXT NOT NULL,
      type TEXT NOT NULL,
      confidence REAL NOT NULL,
      evidence_json TEXT NOT NULL,
      producer_json TEXT NOT NULL,
      method TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(entity_id, concept_id, type, producer_json)
    );
    CREATE INDEX idx_concept_mappings_entity ON concept_mappings(entity_id, state);
    CREATE INDEX idx_concept_mappings_concept ON concept_mappings(concept_id, state);
    CREATE TABLE conflicts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      subject_json TEXT NOT NULL,
      claim_type TEXT NOT NULL,
      predicate TEXT NOT NULL,
      claim_ids_json TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `
}, {
  version: 6,
  name: "bounded runtime trace aggregates",
  sql: `
    CREATE TABLE runtime_aggregates (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      trace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      source_entity_id TEXT NOT NULL,
      target_entity_id TEXT NOT NULL,
      relationship_type TEXT NOT NULL,
      sample_count INTEGER NOT NULL,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      representative_artifact_id TEXT NOT NULL,
      producer_json TEXT NOT NULL,
      attributes_json TEXT NOT NULL
    );
    CREATE INDEX idx_runtime_trace ON runtime_aggregates(project_id, trace_id, last_seen_at);
    CREATE INDEX idx_runtime_edge ON runtime_aggregates(source_entity_id, target_entity_id, relationship_type);
  `
}, {
  version: 7,
  name: "saved context investigations",
  sql: `
    CREATE TABLE saved_investigations (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, query TEXT NOT NULL, mode TEXT NOT NULL, consumer TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `
}, {
  version: 8,
  name: "optional reasoning executions",
  sql: `
    CREATE TABLE reasoning_executions (
      id TEXT PRIMARY KEY, dedup_key TEXT NOT NULL UNIQUE, provider_id TEXT NOT NULL, model TEXT, task_type TEXT NOT NULL,
      input_fingerprint TEXT NOT NULL, status TEXT NOT NULL, result_json TEXT, usage_json TEXT NOT NULL,
      error TEXT, created_at TEXT NOT NULL, completed_at TEXT
    );
  `
}, {
  version: 9,
  name: "artifact temporal projections",
  sql: `
    ALTER TABLE artifacts ADD COLUMN revision TEXT;
    ALTER TABLE artifacts ADD COLUMN fetched_at TEXT;
    ALTER TABLE artifacts ADD COLUMN observed_at TEXT;
    CREATE INDEX idx_artifacts_observed_at ON artifacts(source_id, observed_at);
  `
}, {
  version: 10,
  name: "source scoped filesystem state",
  sql: `
    ALTER TABLE file_index_state ADD COLUMN source_id TEXT;
    UPDATE file_index_state SET source_id=(SELECT source_id FROM artifacts WHERE artifacts.id=file_index_state.artifact_id);
    CREATE INDEX idx_file_index_state_source ON file_index_state(source_id, absolute_path);
  `
}, {
  version: 11,
  name: "optional embedding projection metadata",
  sql: `
    ALTER TABLE embedding_records ADD COLUMN ref_kind TEXT NOT NULL DEFAULT 'entity';
    ALTER TABLE embedding_records ADD COLUMN content_hash TEXT;
    CREATE UNIQUE INDEX idx_embedding_target_model ON embedding_records(target_id, ref_kind, model);
  `
}, {
  version: 12,
  name: "pipeline operations and metrics",
  sql: `
    CREATE TABLE pipeline_metrics (
      id TEXT PRIMARY KEY,
      operation_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      item_count INTEGER NOT NULL,
      duration_ms REAL NOT NULL,
      status TEXT NOT NULL,
      metadata_json TEXT NOT NULL,
      recorded_at TEXT NOT NULL
    );
    CREATE INDEX idx_pipeline_metrics_stage_time ON pipeline_metrics(stage, recorded_at);
    CREATE INDEX idx_pipeline_metrics_operation ON pipeline_metrics(operation_id, stage);
  `
}, {
  version: 13,
  name: "interactive named lookup indexes",
  sql: `
    CREATE INDEX idx_entities_name ON entities(name);
    CREATE INDEX idx_entities_qualified_name ON entities(qualified_name);
    CREATE INDEX idx_artifacts_name ON artifacts(name);
  `
}, {
  version: 14,
  name: "case insensitive named lookup indexes",
  sql: `
    DROP INDEX idx_entities_name;
    DROP INDEX idx_entities_qualified_name;
    DROP INDEX idx_artifacts_name;
    CREATE INDEX idx_entities_name_nocase ON entities(name COLLATE NOCASE);
    CREATE INDEX idx_entities_qualified_name_nocase ON entities(qualified_name COLLATE NOCASE);
    CREATE INDEX idx_artifacts_name_nocase ON artifacts(name COLLATE NOCASE);
  `
}, {
  version: 15,
  name: "indexed claim identity",
  sql: `
    ALTER TABLE claims ADD COLUMN claim_type TEXT;
    ALTER TABLE claims ADD COLUMN predicate TEXT;
    ALTER TABLE claims ADD COLUMN subject_key TEXT;
    UPDATE claims SET
      claim_type=json_extract(record_json, '$.claimType'),
      predicate=json_extract(record_json, '$.predicate'),
      subject_key=json_extract(record_json, '$.subject');
    CREATE INDEX idx_claim_identity ON claims(project_id, claim_type, predicate, subject_key);
  `
}, {
  version: 16,
  name: "bounded live graph and idle refinement",
  sql: `
    CREATE INDEX idx_relationships_live_cursor ON relationships(updated_at DESC, id DESC);
    CREATE INDEX idx_entities_lifecycle_updated ON entities(lifecycle, updated_at DESC, id DESC);
    CREATE INDEX idx_entities_idle_refinement_cursor ON entities(project_id, updated_at DESC, id DESC)
      WHERE lifecycle='active' AND primary_artifact_id IS NOT NULL AND kind NOT IN ('core:package','core:application','core:technology');
    CREATE TABLE idle_refinement_state (
      project_id TEXT NOT NULL,
      task TEXT NOT NULL,
      cursor_updated_at TEXT,
      cursor_id TEXT,
      converged INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(project_id, task)
    );
  `
}];

export function migrate(db: DatabaseSync): void {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
  const applied = db.prepare("SELECT version FROM schema_migrations").all().map(row => Number(row.version));
  for (const migration of migrations) {
    if (applied.includes(migration.version)) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)")
        .run(migration.version, migration.name, new Date().toISOString());
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* SQLite may auto-rollback a failed DDL batch. */ }
      throw error;
    }
  }
}
