import { createHash } from "node:crypto";
import type { JsonObject, ProducerRef } from "../shared/types.js";
import type { BlobStore } from "../storage/blobs.js";
import type { KnowledgeDatabase } from "../storage/database.js";
import type { ArtifactDescriptor, FetchedArtifact, SourceProvider, SourceSyncResult } from "../sources/types.js";
import { CoreKnowledgeEmitter } from "./emitter.js";
import { randomId, stableId } from "./ids.js";
import type { Logger } from "./logger.js";
import { validateManifest } from "./validation.js";
import { invalidateArtifactKnowledge } from "./invalidation.js";

async function materialize(fetched: FetchedArtifact, maxBytes: number): Promise<Uint8Array | undefined> {
  if (fetched.content.type === "none") return;
  if (fetched.content.type === "text") return new TextEncoder().encode(fetched.content.text);
  if (fetched.content.type === "buffer") {
    if (fetched.content.data.byteLength > maxBytes) throw new Error(`Artifact exceeds ${maxBytes} byte limit`); return fetched.content.data;
  }
  const chunks: Uint8Array[] = []; let total = 0;
  for await (const chunk of fetched.content.stream) { total += chunk.byteLength; if (total > maxBytes) throw new Error(`Artifact exceeds ${maxBytes} byte limit`); chunks.push(chunk); }
  const output = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; } return output;
}

export class SourceManager {
  constructor(private readonly db: KnowledgeDatabase, private readonly blobs: BlobStore, private readonly projectId: string, private readonly logger: Logger) {}

  async sync<TConfig extends JsonObject>(provider: SourceProvider<TConfig>, sourceKey: string, name: string, config: TConfig,
    options: { maxArtifactBytes?: number; signal?: AbortSignal } = {}): Promise<SourceSyncResult> {
    validateManifest(provider.manifest); const controller = new AbortController(), signal = options.signal ?? controller.signal;
    const sourceId = stableId(this.projectId, "source", provider.manifest.id, sourceKey), started = new Date().toISOString();
    this.upsertSource(sourceId, provider, name, sourceKey, config, "syncing", started);
    const result: SourceSyncResult = { sourceId, discovered: 0, fetched: 0, unchanged: 0, deleted: 0, failed: 0, status: "ready" };
    const seen = new Set<string>(), executionId = randomId();
    const producer: ProducerRef = { pluginId: provider.manifest.id, pluginVersion: provider.manifest.version, component: "source-provider", executionId };
    const emit = new CoreKnowledgeEmitter(this.db, this.blobs, this.projectId, producer);
    try {
      const connection = await provider.testConnection?.(config, signal); if (connection && !connection.ok) throw new Error(connection.message ?? "Connection test failed");
      for await (const descriptor of provider.discover(config, signal)) {
        signal.throwIfAborted(); result.discovered++; seen.add(descriptor.uri);
        const prior = this.db.raw.prepare("SELECT * FROM source_artifact_state WHERE source_id=? AND uri=?").get(sourceId, descriptor.uri);
        const cheapFingerprint = await provider.fingerprint?.(descriptor, config, signal);
        if (prior && ((descriptor.revision && prior.revision === descriptor.revision) || (cheapFingerprint && prior.fingerprint === cheapFingerprint))) {
          this.db.raw.prepare("UPDATE source_artifact_state SET last_seen_at=? WHERE source_id=? AND uri=?").run(started, sourceId, descriptor.uri); result.unchanged++; continue;
        }
        try {
          const fetched = await provider.fetch(descriptor, config, signal), bytes = await materialize(fetched, options.maxArtifactBytes ?? 25 * 1024 * 1024);
          const fingerprint = bytes ? createHash("sha256").update(bytes).digest("hex") : cheapFingerprint;
          if (prior?.fingerprint && fingerprint === prior.fingerprint) {
            this.db.raw.prepare("UPDATE source_artifact_state SET revision=?, last_seen_at=? WHERE source_id=? AND uri=?").run(descriptor.revision ?? null, started, sourceId, descriptor.uri); result.unchanged++; continue;
          }
          if (prior?.artifact_id) invalidateArtifactKnowledge(this.db, String(prior.artifact_id), false);
          const ref = await emit.emitArtifact({ sourceId, artifactType: descriptor.artifactType, uri: descriptor.uri,
            ...(descriptor.externalId ? { externalId: descriptor.externalId } : {}), ...(descriptor.name ? { name: descriptor.name } : {}),
            ...(descriptor.mediaType ? { mediaType: descriptor.mediaType } : {}), ...(bytes ? { content: bytes } : {}), metadata: { ...descriptor.metadata, ...fetched.metadata, observedAt: fetched.observedAt } });
          this.db.raw.prepare("UPDATE artifacts SET revision=?, fetched_at=?, observed_at=? WHERE id=?").run(descriptor.revision ?? null, started, fetched.observedAt, ref.id);
          this.db.raw.prepare("INSERT INTO source_artifact_state(source_id, uri, artifact_id, external_id, revision, fingerprint, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(source_id,uri) DO UPDATE SET artifact_id=excluded.artifact_id, external_id=excluded.external_id, revision=excluded.revision, fingerprint=excluded.fingerprint, last_seen_at=excluded.last_seen_at")
            .run(sourceId, descriptor.uri, ref.id, descriptor.externalId ?? null, descriptor.revision ?? null, fingerprint ?? null, started); result.fetched++;
        } catch (error) { if (prior) this.db.raw.prepare("UPDATE source_artifact_state SET last_seen_at=? WHERE source_id=? AND uri=?").run(started, sourceId, descriptor.uri); result.failed++; result.status = "degraded"; this.diagnostic(provider.manifest.id, descriptor.uri, error); }
      }
      const stale = this.db.raw.prepare("SELECT uri, artifact_id FROM source_artifact_state WHERE source_id=? AND last_seen_at<>?").all(sourceId, started);
      for (const row of stale) { invalidateArtifactKnowledge(this.db, String(row.artifact_id), true); this.db.raw.prepare("DELETE FROM source_artifact_state WHERE source_id=? AND uri=?").run(sourceId, String(row.uri)); result.deleted++; }
      const completed = new Date().toISOString();
      this.db.raw.prepare("UPDATE sources SET status=?, last_sync_at=?, last_successful_sync_at=?, updated_at=?, error=NULL WHERE id=?")
        .run(result.status, completed, completed, completed, sourceId);
      return result;
    } catch (error) {
      result.status = "unavailable"; const completed = new Date().toISOString(), message = error instanceof Error ? error.message : String(error);
      this.db.raw.prepare("UPDATE sources SET status='unavailable', last_sync_at=?, updated_at=?, error=? WHERE id=?").run(completed, completed, message, sourceId);
      this.diagnostic(provider.manifest.id, sourceKey, error); return result;
    }
  }

  private upsertSource<TConfig extends JsonObject>(id: string, provider: SourceProvider<TConfig>, name: string, configRef: string, config: TConfig, status: string, now: string): void {
    const staleAfterMs = typeof config.staleAfterMs === "number" ? config.staleAfterMs : 7 * 86_400_000;
    this.db.raw.prepare("INSERT INTO sources(id, project_id, provider_id, kind, name, config_ref, status, metadata_json, created_at, updated_at, last_sync_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, status=excluded.status, metadata_json=excluded.metadata_json, updated_at=excluded.updated_at, last_sync_at=excluded.last_sync_at")
      .run(id, this.projectId, provider.manifest.id, provider.sourceKind, name, configRef, status, JSON.stringify({ staleAfterMs }), now, now, now);
  }
  private diagnostic(pluginId: string, target: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error); this.logger.log("warning", "Source operation failed", { pluginId, target, message });
    this.db.raw.prepare("INSERT INTO plugin_diagnostics(id, plugin_id, severity, code, message, metadata_json, created_at) VALUES (?, ?, 'warning', 'source-failure', ?, ?, ?)")
      .run(randomId(), pluginId, message, JSON.stringify({ target }), new Date().toISOString());
  }
}
