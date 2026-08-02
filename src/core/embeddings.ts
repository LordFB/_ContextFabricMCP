import { createHash } from "node:crypto";
import type { BlobRef } from "../shared/types.js";
import type { BlobStore } from "../storage/blobs.js";
import type { KnowledgeDatabase } from "../storage/database.js";
import { stableId } from "./ids.js";

export interface SemanticHit { id: string; kind: "entity" | "concept"; score: number }
function tokens(text: string): string[] { return text.toLowerCase().replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^a-z0-9_$]+/).filter(value => value.length > 1); }
function hashToken(value: string): number { let hash = 2166136261; for (let index = 0; index < value.length; index++) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 16777619); } return hash >>> 0; }
function vectorize(text: string, dimensions: number): Float32Array { const vector = new Float32Array(dimensions); for (const token of tokens(text)) { const hash = hashToken(token), index = hash % dimensions, sign = hash & 0x80000000 ? -1 : 1; vector[index] = (vector[index] ?? 0) + sign; } let norm = 0; for (const value of vector) norm += value * value; norm = Math.sqrt(norm) || 1; for (let index = 0; index < vector.length; index++) vector[index] = (vector[index] ?? 0) / norm; return vector; }
function dot(left: Float32Array, right: Float32Array): number { let result = 0; for (let index = 0; index < Math.min(left.length, right.length); index++) result += (left[index] ?? 0) * (right[index] ?? 0); return result; }

// TAS §82: embeddings are derived, optional projections. This deterministic
// local feature-hash model proves the channel without making an AI dependency.
export class EmbeddingService {
  readonly model: string; readonly dimensions: number; readonly enabled: boolean;
  constructor(private readonly db: KnowledgeDatabase, private readonly blobs: BlobStore, options: { enabled?: boolean; model?: string; dimensions?: number } = {}) { this.enabled = options.enabled === true; this.model = options.model ?? "context-local-feature-hash-v1"; this.dimensions = Math.max(32, Math.min(options.dimensions ?? 256, 4096)); }
  available(): boolean { return this.enabled && Number(this.db.raw.prepare("SELECT COUNT(*) AS count FROM embedding_records WHERE model=?").get(this.model)?.count ?? 0) > 0; }
  async indexAll(limit = 100_000): Promise<{ indexed: number; unchanged: number }> { let indexed = 0, unchanged = 0;
    if (!this.enabled) return { indexed, unchanged };
    const entityRows = this.db.raw.prepare("SELECT e.id,f.name,f.qualified_name,f.attributes FROM entities e JOIN fts_entities f ON f.entity_id=e.id WHERE e.lifecycle='active' ORDER BY e.id LIMIT ?").all(limit);
    const conceptRows = this.db.raw.prepare("SELECT c.id,f.name,f.aliases,f.description FROM concepts c JOIN fts_concepts f ON f.concept_id=c.id ORDER BY c.id LIMIT ?").all(limit);
    for (const row of [...entityRows.map(row => ({ id: String(row.id), kind: "entity", text: `${row.name} ${row.qualified_name ?? ""} ${row.attributes ?? ""}` })), ...conceptRows.map(row => ({ id: String(row.id), kind: "concept", text: `${row.name} ${row.aliases ?? ""} ${row.description ?? ""}` }))]) { const contentHash = createHash("sha256").update(row.text).digest("hex"), prior = this.db.raw.prepare("SELECT content_hash FROM embedding_records WHERE target_id=? AND ref_kind=? AND model=?").get(row.id, row.kind, this.model); if (prior?.content_hash === contentHash) { unchanged++; continue; } const vector = vectorize(row.text, this.dimensions), bytes = new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength), ref = await this.blobs.put(bytes, "application/x-float32-vector"), id = stableId("embedding", row.id, row.kind, this.model), now = new Date().toISOString(); this.db.raw.prepare("INSERT INTO embedding_records(id,target_id,model,dimensions,vector_ref,created_at,ref_kind,content_hash) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(target_id,ref_kind,model) DO UPDATE SET dimensions=excluded.dimensions,vector_ref=excluded.vector_ref,content_hash=excluded.content_hash,created_at=excluded.created_at").run(id, row.id, this.model, this.dimensions, JSON.stringify(ref), now, row.kind, contentHash); indexed++; }
    return { indexed, unchanged }; }
  async search(text: string, limit = 20): Promise<SemanticHit[]> { if (!this.available() || !text.trim()) return []; const query = vectorize(text, this.dimensions), hits: SemanticHit[] = [];
    for (const row of this.db.raw.prepare("SELECT target_id,ref_kind,dimensions,vector_ref FROM embedding_records WHERE model=? LIMIT 100000").all(this.model)) { if (Number(row.dimensions) !== this.dimensions) continue; try { const ref = JSON.parse(String(row.vector_ref)) as BlobRef, bytes = await this.blobs.get(ref), aligned = Uint8Array.from(bytes), vector = new Float32Array(aligned.buffer, aligned.byteOffset, aligned.byteLength / Float32Array.BYTES_PER_ELEMENT), score = dot(query, vector); if (score > 0) hits.push({ id: String(row.target_id), kind: String(row.ref_kind) as "entity" | "concept", score }); } catch { /* A missing derived vector is skipped and can be rebuilt. */ } }
    return hits.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(limit, 100)));
  }
}
