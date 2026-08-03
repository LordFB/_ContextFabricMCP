import type { Artifact, Entity, JsonObject, PluginManifest, ProducerRef, ProjectDescriptor } from "../shared/types.js";
import type { BlobStore } from "../storage/blobs.js";
import type { KnowledgeDatabase } from "../storage/database.js";
import { CoreKnowledgeEmitter, type KnowledgeEmitter } from "./emitter.js";
import type { Logger } from "./logger.js";
import { randomId } from "./ids.js";
import { validateManifest } from "./validation.js";

export interface PluginInitContext {
  logger: Logger;
  project: Readonly<ProjectDescriptor>;
  config: JsonObject;
  services: {
    emit: KnowledgeEmitter;
    artifacts: { list(options?: ArtifactListOptions): Promise<Array<{ artifact: Artifact; content?: string }>>; scan(options?: ArtifactListOptions): AsyncIterable<{ artifact: Artifact; content?: string }> };
    entities: { forArtifact(artifactId: string): Promise<Entity[]>; primaryByArtifact(kinds?: string[]): Promise<Map<string, Entity>>; list(options?: EntityListOptions): Promise<Entity[]>; scan(options?: EntityListOptions): AsyncIterable<Entity> };
    annotations: { list(): Promise<Array<Record<string, unknown>>> };
    rules: { list(): Promise<Array<Record<string, unknown>>> };
  };
  signal: AbortSignal;
}
export interface ArtifactListOptions { extensions?: string[]; artifactTypes?: string[]; limit?: number; batchSize?: number; maxContentBytes?: number; includeContent?: boolean; shardIndex?: number; shardCount?: number }
export interface EntityListOptions { kinds?: string[]; limit?: number; batchSize?: number; shardIndex?: number; shardCount?: number }
export interface Plugin {
  manifest: PluginManifest;
  initialize?(ctx: PluginInitContext): Promise<void>;
  start?(): Promise<void>;
  stop?(): Promise<void>;
  dispose?(): Promise<void>;
}

export class PluginHost {
  constructor(private readonly db: KnowledgeDatabase, private readonly blobs: BlobStore,
    private readonly project: ProjectDescriptor, private readonly logger: Logger) {}

  async run(plugin: Plugin, config: JsonObject = {}): Promise<void> {
    validateManifest(plugin.manifest);
    const runId = randomId(), now = new Date().toISOString();
    this.db.raw.prepare("INSERT INTO plugin_registry(plugin_id, manifest_json, status, updated_at) VALUES (?, ?, 'active', ?) ON CONFLICT(plugin_id) DO UPDATE SET manifest_json=excluded.manifest_json, status='active', updated_at=excluded.updated_at")
      .run(plugin.manifest.id, JSON.stringify(plugin.manifest), now);
    this.db.raw.prepare("INSERT INTO plugin_runs(id, plugin_id, started_at, status) VALUES (?, ?, ?, 'running')")
      .run(runId, plugin.manifest.id, now);
    const controller = new AbortController();
    const producer: ProducerRef = { pluginId: plugin.manifest.id, pluginVersion: plugin.manifest.version,
      component: plugin.manifest.roles[0] ?? "core", executionId: runId };
    const emit = new CoreKnowledgeEmitter(this.db, this.blobs, this.project.id, producer);
    const artifactScan = async function* (host: PluginHost, options: ArtifactListOptions = {}): AsyncIterable<{ artifact: Artifact; content?: string }> {
      const extensions = options.extensions?.map(value => value.toLowerCase().startsWith(".") ? value.toLowerCase() : `.${value.toLowerCase()}`), artifactTypes = options.artifactTypes ?? [];
      const batchSize = Math.max(16, Math.min(options.batchSize ?? 256, 2_000)), limit = options.limit === undefined ? Number.POSITIVE_INFINITY : Math.max(0, options.limit), shardCount = Math.max(1, Math.floor(options.shardCount ?? 1)), shardIndex = Math.max(0, Math.min(shardCount - 1, Math.floor(options.shardIndex ?? 0)));
      let cursor = 0, yielded = 0;
      while (yielded < limit) {
        const typeSql = artifactTypes.length ? ` AND artifact_type IN (${artifactTypes.map(() => "?").join(",")})` : "";
        const extensionSql = extensions?.length ? ` AND (${extensions.map(() => "LOWER(COALESCE(json_extract(metadata_json, '$.relativePath'),name,uri)) LIKE ?").join(" OR ")})` : "";
        const shardSql = shardCount > 1 ? " AND (rowid % ?) = ?" : "";
        const rows = host.db.raw.prepare(`SELECT rowid AS scan_rowid,* FROM artifacts WHERE project_id=? AND deleted_at IS NULL AND rowid>?${typeSql}${extensionSql}${shardSql} ORDER BY rowid LIMIT ?`).all(host.project.id, cursor, ...artifactTypes, ...(extensions?.map(extension => `%${extension}`) ?? []), ...(shardCount > 1 ? [shardCount, shardIndex] : []), batchSize);
        if (!rows.length) break;
        for (const row of rows) {
          cursor = Number(row.scan_rowid); const metadata = JSON.parse(String(row.metadata_json)) as JsonObject, relative = String(metadata.relativePath ?? row.name ?? row.uri).toLowerCase();
          if (extensions?.length && !extensions.some(extension => relative.endsWith(extension))) continue;
          const artifact = { id: String(row.id), projectId: String(row.project_id), sourceId: String(row.source_id), artifactType: String(row.artifact_type), uri: String(row.uri), discoveredAt: String(row.discovered_at), metadata,
            ...(row.name ? { name: String(row.name) } : {}), ...(row.media_type ? { mediaType: String(row.media_type) } : {}), ...(row.content_hash ? { contentHash: String(row.content_hash) } : {}) } satisfies Artifact;
          const content = options.includeContent !== false && row.content_ref_json ? (await host.blobs.get(JSON.parse(String(row.content_ref_json)))).toString("utf8") : undefined;
          yield content === undefined ? { artifact } : { artifact, content }; if (++yielded >= limit) break;
        }
      }
    };
    const artifacts = {
      scan: (options?: ArtifactListOptions) => artifactScan(this, options),
      list: async (options?: ArtifactListOptions): Promise<Array<{ artifact: Artifact; content?: string }>> => { const output: Array<{ artifact: Artifact; content?: string }> = []; let retainedBytes = 0; const maxContentBytes = Math.max(0, options?.maxContentBytes ?? 64 * 1024 * 1024); for await (const item of artifactScan(this, { ...options, limit: options?.limit ?? 10_000 })) { const bytes = item.content === undefined ? 0 : Buffer.byteLength(item.content); if (retainedBytes + bytes <= maxContentBytes) { output.push(item); retainedBytes += bytes; } else output.push({ artifact: item.artifact }); } return output; }
    };
    const rowEntity = (row: Record<string, unknown>): Entity => ({
      id: String(row.id), projectId: String(row.project_id), kind: String(row.kind), name: String(row.name), attributes: JSON.parse(String(row.attributes_json)) as JsonObject,
      provenance: JSON.parse(String(row.provenance_json)), confidence: Number(row.confidence), lifecycle: String(row.lifecycle) as Entity["lifecycle"], createdAt: String(row.created_at), updatedAt: String(row.updated_at),
      ...(row.qualified_name ? { qualifiedName: String(row.qualified_name) } : {}), ...(row.canonical_key ? { canonicalKey: String(row.canonical_key) } : {}), ...(row.primary_artifact_id ? { primaryArtifactId: String(row.primary_artifact_id) } : {})
    });
    const entityScan = async function* (host: PluginHost, options: EntityListOptions = {}): AsyncIterable<Entity> {
      const kinds = options.kinds ?? [], batchSize = Math.max(16, Math.min(options.batchSize ?? 512, 2_000)), limit = options.limit === undefined ? Number.POSITIVE_INFINITY : Math.max(0, options.limit), shardCount = Math.max(1, Math.floor(options.shardCount ?? 1)), shardIndex = Math.max(0, Math.min(shardCount - 1, Math.floor(options.shardIndex ?? 0))); let cursor = 0, yielded = 0;
      while (yielded < limit) { const kindSql = kinds.length ? ` AND kind IN (${kinds.map(() => "?").join(",")})` : "", shardSql = shardCount > 1 ? " AND (rowid % ?) = ?" : ""; const rows = host.db.raw.prepare(`SELECT rowid AS scan_rowid,* FROM entities WHERE project_id=? AND lifecycle='active' AND rowid>?${kindSql}${shardSql} ORDER BY rowid LIMIT ?`).all(host.project.id, cursor, ...kinds, ...(shardCount > 1 ? [shardCount, shardIndex] : []), batchSize); if (!rows.length) break;
        for (const row of rows) { cursor = Number(row.scan_rowid); yield rowEntity(row); if (++yielded >= limit) break; }
      }
    };
    const entities = {
      forArtifact: async (artifactId: string): Promise<Entity[]> => this.db.raw.prepare("SELECT * FROM entities WHERE primary_artifact_id=?").all(artifactId).map(rowEntity),
      primaryByArtifact: async (kinds: string[] = []): Promise<Map<string, Entity>> => {
        const kindSql = kinds.length ? ` AND kind IN (${kinds.map(() => "?").join(",")})` : "";
        const rows = this.db.raw.prepare(`SELECT * FROM entities WHERE project_id=? AND lifecycle='active' AND primary_artifact_id IS NOT NULL${kindSql}`).all(this.project.id, ...kinds);
        return new Map(rows.map(row => [String(row.primary_artifact_id), rowEntity(row)]));
      },
      scan: (options?: EntityListOptions) => entityScan(this, options),
      list: async (options?: EntityListOptions): Promise<Entity[]> => { const output: Entity[] = []; for await (const item of entityScan(this, { ...options, limit: options?.limit ?? 20_000 })) output.push(item); return output; }
    };
    const annotations = { list: async (): Promise<Array<Record<string, unknown>>> => this.db.raw.prepare("SELECT record_json FROM annotations WHERE project_id=? ORDER BY rowid").all(this.project.id).map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>) };
    const rules = { list: async (): Promise<Array<Record<string, unknown>>> => this.db.raw.prepare("SELECT record_json FROM learned_rules WHERE project_id=? ORDER BY id").all(this.project.id).map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>) };
    try {
      await plugin.initialize?.({ logger: this.logger, project: this.project, config, services: { emit, artifacts, entities, annotations, rules }, signal: controller.signal });
      await plugin.start?.();
      await plugin.stop?.();
      await plugin.dispose?.();
      this.db.raw.prepare("UPDATE plugin_runs SET completed_at=?, status='completed' WHERE id=?").run(new Date().toISOString(), runId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.db.raw.prepare("UPDATE plugin_runs SET completed_at=?, status='failed', diagnostic=? WHERE id=?").run(new Date().toISOString(), message, runId);
      this.db.raw.prepare("UPDATE plugin_registry SET status='failed',updated_at=? WHERE plugin_id=?").run(new Date().toISOString(), plugin.manifest.id);
      this.logger.log("error", "Plugin failed", { pluginId: plugin.manifest.id, runId, message });
      throw error;
    }
  }
}
