import type { KnowledgeDatabase } from "../storage/database.js";
import type { BlobStore } from "../storage/blobs.js";
import type { Annotation, JsonValue } from "../shared/types.js";
import type { KnowledgeControlService } from "./knowledge-control.js";
import { randomId, stableId } from "./ids.js";
import type { EmbeddingService } from "./embeddings.js";

export interface SearchQuery { text: string; limit?: number; kinds?: string[]; confidenceMin?: number; semantic?: boolean }
export interface SearchResult { items: Array<{ id: string; kind: string; name: string; relevance?: number; reason?: string }> }
export interface EntityInspection { entity: Record<string, unknown> | null; relationships: Record<string, unknown>[]; references: Record<string, unknown>[]; concepts: Record<string, unknown>[] }
export interface SourceResult { artifact: Record<string, unknown>; content?: string }
export interface ContextResult {
  mode: "compact" | "standard" | "deep"; consumer: "coding" | "architecture" | "human"; query: string;
  plan: { channels: string[]; dimensions: string[]; semanticAvailable: boolean; maxDepth: number; tokenBudget: number };
  items: SearchResult["items"]; entities: Record<string, unknown>[]; relationships: Record<string, unknown>[]; evidence: SourceResult[];
  unresolved: Record<string, unknown>[]; truncated: boolean; estimatedTokens: number; generatedAt: string;
}
export interface ProjectView {
  packages: Record<string, unknown>[]; applications: Record<string, unknown>[]; technologies: Record<string, unknown>[];
  routes: Record<string, unknown>[]; components: Record<string, unknown>[]; dataModels: Record<string, unknown>[];
  relationships: Record<string, unknown>[]; claims: Record<string, unknown>[];
}
export interface SourceHealth { id: string; name: string; kind: string; providerId: string; status: string; lastSyncAt?: string; lastSuccessfulSyncAt?: string; artifactCount: number; error?: string }
export interface DomainView { concepts: Record<string, unknown>[]; mappings: Record<string, unknown>[]; annotations: Record<string, unknown>[]; conflicts: Record<string, unknown>[]; gaps: Record<string, unknown>[] }
export interface DesignView { components: Record<string, unknown>[]; figmaNodes: Record<string, unknown>[]; tokens: Record<string, unknown>[]; stories: Record<string, unknown>[]; renderedStates: Record<string, unknown>[]; mappings: Record<string, unknown>[]; diagnostics: Record<string, unknown>[] }
export interface RuntimeView { traces: Record<string, unknown>[]; relationships: Record<string, unknown>[]; observations: Record<string, unknown>[] }
export interface TraceView { startId: string; endId?: string; nodes: Record<string, unknown>[]; edges: Record<string, unknown>[]; paths: string[][]; truncated: boolean }
export interface QualityView { metrics: Record<string, number>; rules: Record<string, unknown>[]; gaps: Record<string, unknown>[]; staleAnnotations: Record<string, unknown>[] }
export interface OperationsView { statistics: Record<string, number>; sourceBreakdown: Record<string, number>; jobs: Record<string, unknown>[]; stages: Record<string, unknown>[]; diagnostics: Record<string, unknown>[] }
export interface OverviewView { counts: { applications: number; domains: number; technologies: number; dataModels: number; components: number; tokens: number; runtimeTraces: number; openGaps: number; activeSources: number }; applications: string[]; technologies: string[]; sources: SourceHealth[] }
export interface LiveGraphCursor { updatedAt: string; id: string; phase?: "relationships" | "entities" }
export interface LiveGraphView {
  nodes: Array<{ id: string; kind: string; name: string }>;
  edges: Array<{ id: string; type: string; sourceId: string; targetId: string; status: string; confidence: number }>;
  cursor?: LiveGraphCursor; hasMore: boolean; totals?: { nodes: number; edges: number };
}

export interface KnowledgeApi {
  search(query: SearchQuery): Promise<SearchResult>;
  inspect(entity: { id: string }): Promise<EntityInspection>;
  source(artifact: { id: string }): Promise<SourceResult | null>;
  context(request: { query: string; mode?: "compact" | "standard" | "deep"; consumer?: "coding" | "architecture" | "human" }): Promise<ContextResult>;
  architecture(): Promise<ProjectView>;
  sources(): Promise<SourceHealth[]>;
  domain(): Promise<DomainView>;
  annotate(target: Annotation["target"], type: string, value: JsonValue, author?: string): Promise<Annotation>;
  design(): Promise<DesignView>;
  runtime(): Promise<RuntimeView>;
  trace(request: { startId: string; endId?: string; maxDepth?: number }): Promise<TraceView>;
  saveInvestigation(request: { name: string; query: string; mode?: "compact" | "standard" | "deep"; consumer?: "coding" | "architecture" | "human" }): Promise<{ id: string }>;
  investigations(): Promise<Record<string, unknown>[]>;
  quality(): Promise<QualityView>;
  operations(): Promise<OperationsView>;
  overview(): Promise<OverviewView>;
  liveGraph(limit?: number, before?: LiveGraphCursor): Promise<LiveGraphView>;
}

// Shared by desktop and future MCP adapters; neither may query storage directly (SRS section 18).
export class SqliteKnowledgeApi implements KnowledgeApi {
  constructor(private readonly db: KnowledgeDatabase, private readonly blobs: BlobStore, private readonly control: KnowledgeControlService, private readonly embeddings?: EmbeddingService) {}
  async search(query: SearchQuery): Promise<SearchResult> {
    const started = performance.now();
    const contains = `%${query.text}%`, prefix = `${query.text}%`, limit = Math.min(query.limit ?? 25, 100), exact = this.db.raw.prepare(`SELECT id,kind,name,0 AS rank FROM entities WHERE name=? COLLATE NOCASE OR qualified_name=? COLLATE NOCASE UNION ALL SELECT id,artifact_type AS kind,COALESCE(name,uri) AS name,0 AS rank FROM artifacts WHERE deleted_at IS NULL AND name=? COLLATE NOCASE LIMIT ?`).all(query.text, query.text, query.text, limit), directLookup = exact.length > 0 && limit <= 10 && !/\s/.test(query.text), prefixRows = directLookup ? [] : this.db.raw.prepare(`SELECT id,kind,name,1 AS rank FROM entities WHERE name LIKE ? OR qualified_name LIKE ? UNION ALL SELECT id,artifact_type AS kind,COALESCE(name,uri) AS name,2 AS rank FROM artifacts WHERE deleted_at IS NULL AND name LIKE ? LIMIT ?`).all(prefix, prefix, prefix, limit), named = [...exact, ...prefixRows], namedIds = new Set(named.map(row => String(row.id))), needsBroadSearch = !directLookup && (named.length === 0 || limit > 10 || /\s/.test(query.text)), broad = needsBroadSearch ? this.db.raw.prepare(`SELECT id,kind,name,rank FROM (SELECT id,kind,name,3 AS rank FROM entities WHERE name LIKE ? OR qualified_name LIKE ? UNION ALL SELECT a.id,a.artifact_type AS kind,COALESCE(a.name,a.uri) AS name,4 AS rank FROM artifacts a JOIN fts_artifacts f ON f.artifact_id=a.id WHERE a.deleted_at IS NULL AND (a.name LIKE ? OR f.content LIKE ?)) ORDER BY rank,name LIMIT ?`).all(contains, contains, contains, contains, limit) : [], rows = [...named, ...broad.filter(row => !namedIds.has(String(row.id)))].sort((left, right) => Number(left.rank) - Number(right.rank) || String(left.name).localeCompare(String(right.name))).slice(0, limit);
    const concepts = this.db.raw.prepare("SELECT c.id, c.record_json FROM concepts c JOIN fts_concepts f ON f.concept_id=c.id WHERE f.name LIKE ? OR f.aliases LIKE ? LIMIT ?").all(contains, contains, limit)
      .map(row => { const record = JSON.parse(String(row.record_json)) as { name: string }; return { id: String(row.id), kind: "core:domain-concept", name: record.name }; });
    const items: SearchResult["items"] = [...rows.map(row => ({ id: String(row.id), kind: String(row.kind), name: String(row.name), relevance: 1, reason: "lexical or exact-symbol match" })), ...concepts.map(item => ({ ...item, relevance: .9, reason: "domain concept match" }))], seen = new Set(items.map(item => item.id));
    if (query.semantic !== false && this.embeddings?.available()) for (const hit of await this.embeddings.search(query.text, limit)) { if (seen.has(hit.id)) continue; if (hit.kind === "entity") { const row = this.db.raw.prepare("SELECT id,kind,name FROM entities WHERE id=? AND lifecycle='active'").get(hit.id); if (row) { items.push({ id: String(row.id), kind: String(row.kind), name: String(row.name), relevance: hit.score, reason: `semantic similarity via ${this.embeddings.model}` }); seen.add(hit.id); } } else { const row = this.db.raw.prepare("SELECT record_json FROM concepts WHERE id=?").get(hit.id); if (row) { const record = JSON.parse(String(row.record_json)) as { name: string }; items.push({ id: hit.id, kind: "core:domain-concept", name: record.name, relevance: hit.score, reason: `semantic similarity via ${this.embeddings.model}` }); seen.add(hit.id); } } }
    const result = { items: items.filter(item => (!query.kinds?.length || query.kinds.includes(item.kind)) && (query.confidenceMin === undefined || Number(this.db.raw.prepare("SELECT confidence FROM entities WHERE id=?").get(item.id)?.confidence ?? 1) >= query.confidenceMin)).slice(0, limit) };
    this.queryMetric("query:search", result.items.length, performance.now() - started); return result;
  }
  async overview(): Promise<OverviewView> {
    const scalar = (sql: string): number => Number(this.db.raw.prepare(sql).get()?.count ?? 0), names = (kind: string, limit: number) => this.db.raw.prepare("SELECT name FROM entities WHERE kind=? AND lifecycle='active' ORDER BY updated_at DESC LIMIT ?").all(kind, limit).map(row => String(row.name));
    const sources = await this.sources();
    return { counts: { applications: scalar("SELECT COUNT(*) AS count FROM entities WHERE kind='core:application' AND lifecycle='active'"), domains: scalar("SELECT COUNT(*) AS count FROM concepts"), technologies: scalar("SELECT COUNT(*) AS count FROM entities WHERE kind='core:technology' AND lifecycle='active'"), dataModels: scalar("SELECT COUNT(*) AS count FROM entities WHERE kind IN ('prisma:model','core:table') AND lifecycle='active'"), components: scalar("SELECT COUNT(*) AS count FROM entities WHERE kind='core:component' AND lifecycle='active'"), tokens: scalar("SELECT COUNT(*) AS count FROM entities WHERE kind='core:design-token' AND lifecycle='active'"), runtimeTraces: scalar("SELECT COUNT(DISTINCT trace_id) AS count FROM runtime_aggregates"), openGaps: scalar("SELECT COUNT(*) AS count FROM knowledge_gaps WHERE record_json LIKE '%\"status\":\"open\"%'"), activeSources: sources.filter(source => source.status !== "disabled").length }, applications: names("core:application", 8), technologies: names("core:technology", 12), sources: sources.slice(0, 8) };
  }
  async liveGraph(limit = 256, before?: LiveGraphCursor): Promise<LiveGraphView> {
    // R-014: every renderer transfer remains bounded. The desktop may merge
    // successive pages into its disposable GPU projection without changing the
    // canonical graph or asking SQLite for an uncontrolled full dump.
    const bounded = Math.max(12, Math.min(limit, 4_096)), scanLimit = Math.max(1, Math.floor(bounded / 2));
    if (before?.phase === "entities") {
      const where = before.updatedAt ? "AND (updated_at,id) < (?,?)" : "";
      const parameters = before.updatedAt ? [before.updatedAt, before.id, bounded + 1] : [bounded + 1];
      const fetched = this.db.raw.prepare(`SELECT id,kind,name,updated_at FROM entities WHERE lifecycle='active' ${where} ORDER BY updated_at DESC,id DESC LIMIT ?`).all(...parameters), rows = fetched.slice(0, bounded), last = rows.at(-1), hasMore = fetched.length > bounded;
      return { nodes: rows.map(row => ({ id: String(row.id), kind: String(row.kind), name: String(row.name) })), edges: [], ...(hasMore && last ? { cursor: { updatedAt: String(last.updated_at), id: String(last.id), phase: "entities" as const } } : {}), hasMore };
    }
    const where = before ? "WHERE (r.updated_at,r.id) < (?,?)" : "";
    const parameters = before ? [before.updatedAt, before.id, scanLimit + 1] : [scanLimit + 1];
    const fetched = this.db.raw.prepare(`SELECT r.id,r.type,r.source_entity_id,r.target_entity_id,r.status,r.confidence,r.updated_at,
      source.name AS source_name,source.kind AS source_kind,target.name AS target_name,target.kind AS target_kind
      FROM relationships r INDEXED BY idx_relationships_live_cursor JOIN entities source ON source.id=r.source_entity_id AND source.lifecycle='active' JOIN entities target ON target.id=r.target_entity_id AND target.lifecycle='active'
      ${where} ORDER BY r.updated_at DESC,r.id DESC LIMIT ?`).all(...parameters), rows = fetched.slice(0, scanLimit), nodes = new Map<string, { id: string; kind: string; name: string }>(), edges: LiveGraphView["edges"] = [];
    for (const row of rows) {
      const sourceId = String(row.source_entity_id), targetId = String(row.target_entity_id), needed = Number(!nodes.has(sourceId)) + Number(!nodes.has(targetId));
      if (nodes.size + needed > bounded) continue;
      nodes.set(sourceId, { id: sourceId, kind: String(row.source_kind), name: String(row.source_name) }); nodes.set(targetId, { id: targetId, kind: String(row.target_kind), name: String(row.target_name) });
      edges.push({ id: String(row.id), type: String(row.type), sourceId, targetId, status: String(row.status), confidence: Number(row.confidence) });
    }
    if (!before && nodes.size < bounded) for (const row of this.db.raw.prepare("SELECT id,kind,name FROM entities WHERE lifecycle='active' ORDER BY updated_at DESC LIMIT ?").all(bounded)) { nodes.set(String(row.id), { id: String(row.id), kind: String(row.kind), name: String(row.name) }); if (nodes.size >= bounded) break; }
    const last = rows.at(-1);
    // Totals describe the projection snapshot, so only the first page computes
    // them. Recounting the canonical graph for every cursor page turns bounded
    // progressive rendering into O(pages * graph-size) work (R-014, TAS §117).
    const totals = before ? undefined : {
      nodes: Number(this.db.raw.prepare("SELECT COUNT(*) AS count FROM entities WHERE lifecycle='active'").get()?.count ?? 0),
      edges: Number(this.db.raw.prepare("SELECT COUNT(*) AS count FROM relationships r JOIN entities source ON source.id=r.source_entity_id AND source.lifecycle='active' JOIN entities target ON target.id=r.target_entity_id AND target.lifecycle='active'").get()?.count ?? 0)
    };
    const relationshipHasMore = fetched.length > scanLimit;
    const cursor: LiveGraphCursor = relationshipHasMore && last
      ? { updatedAt: String(last.updated_at), id: String(last.id), phase: "relationships" }
      : { updatedAt: "", id: "", phase: "entities" };
    return { nodes: [...nodes.values()], edges, cursor, hasMore: true, ...(totals ? { totals } : {}) };
  }
  async inspect(entity: { id: string }): Promise<EntityInspection> {
    const row = this.db.raw.prepare("SELECT * FROM entities WHERE id=?").get(entity.id);
    if (!row) return { entity: null, relationships: [], references: [], concepts: [] };
    const relationships = this.db.raw.prepare("SELECT r.*,source.name AS source_name,target.name AS target_name FROM relationships r LEFT JOIN entities source ON source.id=r.source_entity_id LEFT JOIN entities target ON target.id=r.target_entity_id WHERE r.source_entity_id=? OR r.target_entity_id=? LIMIT 200").all(entity.id, entity.id).map(item => ({ ...item, attributes: JSON.parse(String(item.attributes_json)), evidence: JSON.parse(String(item.evidence_json)), producer: JSON.parse(String(item.producer_json)) }));
    const references = this.db.raw.prepare("SELECT ref.*,a.name AS artifact_name,a.uri AS artifact_uri FROM symbol_references ref JOIN artifacts a ON a.id=ref.artifact_id WHERE ref.symbol=? LIMIT 200").all(String(row.name)).map(item => ({ ...item }));
    const concepts = this.db.raw.prepare("SELECT cm.type,cm.confidence,cm.method,cm.state,cm.evidence_json,c.record_json FROM concept_mappings cm JOIN concepts c ON c.id=cm.concept_id WHERE cm.entity_id=? ORDER BY cm.confidence DESC").all(entity.id).map(item => ({ ...JSON.parse(String(item.record_json)) as Record<string, unknown>, mappingType: item.type, mappingConfidence: item.confidence, mappingMethod: item.method, mappingState: item.state, mappingEvidence: JSON.parse(String(item.evidence_json)) }));
    return { entity: { ...row, attributes: JSON.parse(String(row.attributes_json)), provenance: JSON.parse(String(row.provenance_json)), ...(row.primary_location_json ? { primaryLocation: JSON.parse(String(row.primary_location_json)) } : {}) }, relationships, references, concepts };
  }
  async source(artifact: { id: string }): Promise<SourceResult | null> {
    const row = this.db.raw.prepare("SELECT * FROM artifacts WHERE id=? AND deleted_at IS NULL").get(artifact.id);
    if (!row) return null;
    const source = this.db.raw.prepare("SELECT status,last_successful_sync_at,metadata_json FROM sources WHERE id=?").get(String(row.source_id)), metadata = source ? JSON.parse(String(source.metadata_json)) as { staleAfterMs?: number } : {}, stale = Boolean(source?.last_successful_sync_at && Date.now() - Date.parse(String(source.last_successful_sync_at)) > Number(metadata.staleAfterMs ?? 7 * 86_400_000));
    const result: SourceResult = { artifact: { ...row, sourceStatus: stale ? "stale" : String(source?.status ?? "unknown"), stale } };
    if (row.content_ref_json) result.content = (await this.blobs.get(JSON.parse(String(row.content_ref_json)))).toString("utf8");
    return result;
  }
  async context(request: { query: string; mode?: "compact" | "standard" | "deep"; consumer?: "coding" | "architecture" | "human" }): Promise<ContextResult> {
    const started = performance.now();
    const mode = request.mode ?? "compact", consumer = request.consumer ?? "coding", budgets = { compact: 2_000, standard: 8_000, deep: 24_000 }, depths = { compact: 1, standard: 2, deep: 4 }, budget = budgets[mode], maxDepth = depths[mode];
    const terms = [...new Set(request.query.match(/[A-Za-z_$][\w$./:-]*/g)?.filter(term => term.length > 2) ?? [])], dimensions = ["code", "api", "data", "runtime", "design", "domain"];
    const artifactSeeds = this.db.raw.prepare(`SELECT DISTINCT a.id,a.name,a.artifact_type FROM artifacts a JOIN fts_artifacts f ON f.artifact_id=a.id WHERE a.deleted_at IS NULL AND ${terms.length ? terms.map(() => "(a.name LIKE ? OR f.content LIKE ?)").join(" OR ") : "1=1"} ORDER BY CASE WHEN LOWER(COALESCE(a.name,'')) LIKE '%.md' THEN 0 WHEN a.artifact_type LIKE '%document%' OR a.artifact_type='confluence:page' THEN 1 ELSE 2 END,a.name LIMIT 100`).all(...terms.flatMap(term => [`%${term}%`, `%${term}%`])).map(row => String(row.id));
    const seedRows = this.db.raw.prepare(`SELECT id,kind,name,qualified_name,attributes_json,primary_artifact_id,confidence,provenance_json FROM entities WHERE ${terms.length ? terms.map(() => "(name LIKE ? OR qualified_name LIKE ? OR attributes_json LIKE ?)").join(" OR ") : "1=1"} LIMIT 500`).all(...terms.flatMap(term => [`%${term}%`, `%${term}%`, `%${term}%`]));
    const scores = new Map<string, number>(), rows = new Map<string, (typeof seedRows)[number]>(); for (const row of seedRows) { const name = String(row.name).toLowerCase(), exact = terms.some(term => name === term.toLowerCase()), prefix = terms.some(term => name.startsWith(term.toLowerCase())); scores.set(String(row.id), exact ? 120 : prefix ? 100 : 80); rows.set(String(row.id), row); }
    const conceptRows = this.db.raw.prepare(`SELECT cm.entity_id FROM concept_mappings cm JOIN concepts c ON c.id=cm.concept_id JOIN fts_concepts f ON f.concept_id=c.id WHERE cm.state='active' AND (${terms.length ? terms.map(() => "(f.name LIKE ? OR f.aliases LIKE ?)").join(" OR ") : "1=1"}) LIMIT 500`).all(...terms.flatMap(term => [`%${term}%`, `%${term}%`]));
    for (const row of conceptRows) scores.set(String(row.entity_id), Math.max(scores.get(String(row.entity_id)) ?? 0, 90));
    if (this.embeddings?.available()) for (const hit of await this.embeddings.search(request.query, 50)) { if (hit.kind === "entity") scores.set(hit.id, Math.max(scores.get(hit.id) ?? 0, 55 + hit.score * 25)); else for (const mapping of this.db.raw.prepare("SELECT entity_id FROM concept_mappings WHERE concept_id=? AND state='active' LIMIT 100").all(hit.id)) scores.set(String(mapping.entity_id), Math.max(scores.get(String(mapping.entity_id)) ?? 0, 50 + hit.score * 25)); }
    let frontier = [...scores.keys()]; const selectedEdges = new Map<string, Record<string, unknown>>(), priorityTypes = new Set(["core:may-call", "core:observed-call", "core:reads", "core:writes", "core:publishes", "core:consumes", "core:routes-to", "core:depends-on", "core:renders", "context.design:maps-to"]);
    for (let depth = 1; depth <= maxDepth && frontier.length; depth++) { const next: string[] = []; for (const id of frontier.slice(0, 250)) { const edges = this.db.raw.prepare("SELECT * FROM relationships WHERE source_entity_id=? OR target_entity_id=? LIMIT 100").all(id, id); for (const edge of edges) { if (consumer === "coding" && !priorityTypes.has(String(edge.type)) && mode !== "deep") continue; selectedEdges.set(String(edge.id), { ...edge, evidence: JSON.parse(String(edge.evidence_json)), attributes: JSON.parse(String(edge.attributes_json)) }); const neighbor = String(edge.source_entity_id) === id ? String(edge.target_entity_id) : String(edge.source_entity_id), score = 75 - depth * 12 + (priorityTypes.has(String(edge.type)) ? 10 : 0); if ((scores.get(neighbor) ?? 0) < score) { scores.set(neighbor, score); next.push(neighbor); } } } frontier = [...new Set(next)]; }
    const scoredIds = [...scores.keys()];
    for (let offset = 0; offset < scoredIds.length; offset += 500) { const group = scoredIds.slice(offset, offset + 500); if (!group.length) continue; const found = this.db.raw.prepare(`SELECT e.id,e.kind,e.name,e.qualified_name,e.attributes_json,e.primary_artifact_id,e.confidence,e.provenance_json,s.status AS source_status,s.last_successful_sync_at,s.metadata_json AS source_metadata FROM entities e LEFT JOIN artifacts a ON a.id=e.primary_artifact_id LEFT JOIN sources s ON s.id=a.source_id WHERE e.id IN (${group.map(() => "?").join(",")})`).all(...group); for (const row of found) { const id = String(row.id), provenance = JSON.parse(String(row.provenance_json)) as Array<{ evidence?: unknown[] }>, evidenceCount = provenance.reduce((sum, item) => sum + (item.evidence?.length ?? 0), 0), metadata = row.source_metadata ? JSON.parse(String(row.source_metadata)) as { staleAfterMs?: number } : {}, stale = Boolean(row.last_successful_sync_at && Date.now() - Date.parse(String(row.last_successful_sync_at)) > Number(metadata.staleAfterMs ?? 7 * 86_400_000)), unavailable = row.source_status === "unavailable" || row.source_status === "disabled", evidenceBonus = Number(row.confidence) * 10 + Math.min(evidenceCount, 5) * 2, freshnessAdjustment = unavailable ? -20 : stale ? -12 : row.source_status === "ready" ? 3 : 0; scores.set(id, (scores.get(id) ?? 0) + evidenceBonus + freshnessAdjustment); rows.set(id, row); } }
    const rankedIds = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id).slice(0, mode === "compact" ? 20 : mode === "standard" ? 80 : 250);
    for (let offset = 0; offset < rankedIds.length; offset += 500) { const group = rankedIds.slice(offset, offset + 500); if (!group.length) continue; const found = this.db.raw.prepare(`SELECT id,kind,name,qualified_name,attributes_json,primary_artifact_id,confidence,provenance_json FROM entities WHERE id IN (${group.map(() => "?").join(",")})`).all(...group); for (const row of found) rows.set(String(row.id), row); }
    const entities = rankedIds.flatMap(id => { const row = rows.get(id); return row ? [{ id, kind: String(row.kind), name: String(row.name), qualifiedName: row.qualified_name ? String(row.qualified_name) : undefined, attributes: JSON.parse(String(row.attributes_json)), confidence: Number(row.confidence), relevance: scores.get(id), provenance: JSON.parse(String(row.provenance_json)), primaryArtifactId: row.primary_artifact_id ? String(row.primary_artifact_id) : undefined }] : []; });
    const items = entities.map(item => ({ id: String(item.id), kind: String(item.kind), name: String(item.name) })), evidence: SourceResult[] = [], seenArtifacts = new Set<string>(); let characters = JSON.stringify({ items, entities, relationships: [...selectedEdges.values()] }).length, truncated = false;
    for (const artifactId of artifactSeeds) { if (seenArtifacts.has(artifactId)) continue; const source = await this.source({ id: artifactId }); if (!source) continue; const remaining = budget * 4 - characters; if (remaining <= 0) { truncated = true; break; } if (source.content && source.content.length > remaining) { source.content = source.content.slice(0, remaining); truncated = true; } characters += JSON.stringify(source).length; evidence.push(source); seenArtifacts.add(artifactId); }
    for (const entity of entities) { const artifactId = entity.primaryArtifactId; if (!artifactId || seenArtifacts.has(String(artifactId))) continue; seenArtifacts.add(String(artifactId)); const source = await this.source({ id: String(artifactId) }); if (!source) continue; const remaining = budget * 4 - characters; if (remaining <= 0) { truncated = true; break; } if (source.content && source.content.length > remaining) { source.content = source.content.slice(0, remaining); truncated = true; } characters += JSON.stringify(source).length; evidence.push(source); }
    const unresolved = this.db.raw.prepare("SELECT record_json FROM knowledge_gaps ORDER BY id LIMIT 1000").all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>).filter(gap => rankedIds.some(id => JSON.stringify(gap.targetRefs ?? []).includes(id))).slice(0, mode === "compact" ? 10 : 50);
    for (const item of evidence.filter(item => item.artifact.stale === true)) unresolved.push({ type: "stale-evidence", title: `Stale source evidence: ${String(item.artifact.name ?? item.artifact.uri)}`, targetRefs: [{ kind: "artifact", id: item.artifact.id }], status: "open" });
    const relationships = [...selectedEdges.values()].filter(edge => rankedIds.includes(String(edge.source_entity_id)) && rankedIds.includes(String(edge.target_entity_id)));
    characters += JSON.stringify({ relationships, unresolved }).length; if (characters > budget * 4) truncated = true;
    const result: ContextResult = { mode, consumer, query: request.query, plan: { channels: ["lexical", "symbol", "graph", "concept", "semantic-optional"], dimensions, semanticAvailable: this.embeddings?.available() ?? false, maxDepth, tokenBudget: budget }, items, entities, relationships, evidence, unresolved, truncated, estimatedTokens: Math.min(budget, Math.ceil(characters / 4)), generatedAt: new Date().toISOString() };
    this.queryMetric("query:context", result.items.length, performance.now() - started); return result;
  }
  async architecture(): Promise<ProjectView> {
    const entities = (kind: string) => this.db.raw.prepare("SELECT id, kind, name, qualified_name, attributes_json, confidence FROM entities WHERE kind=? AND lifecycle='active' ORDER BY name LIMIT 1000").all(kind).map(row => ({ ...row, attributes: JSON.parse(String(row.attributes_json)) }));
    // Multiple extractors may preserve distinct package identities for the same
    // manifest. The architecture projection prefers the topology producer's
    // representative without merging or deleting canonical entities.
    const packages = this.db.raw.prepare(`SELECT id,kind,name,qualified_name,attributes_json,confidence FROM (
      SELECT id,kind,name,qualified_name,attributes_json,confidence,
        ROW_NUMBER() OVER (PARTITION BY name ORDER BY CASE WHEN provenance_json LIKE '%context.project-intelligence%' THEN 0 ELSE 1 END,id) AS projection_rank
      FROM entities WHERE kind='core:package' AND lifecycle='active'
    ) WHERE projection_rank=1 ORDER BY name LIMIT 1000`).all().map(row => ({ ...row, attributes: JSON.parse(String(row.attributes_json)) }));
    const relationships = this.db.raw.prepare(`SELECT id, type, source_entity_id, target_entity_id, confidence, status, evidence_json FROM relationships
      ORDER BY CASE WHEN type IN ('core:contains','core:depends-on','core:uses') THEN 0 ELSE 1 END,type,id LIMIT 5000`).all().map(row => ({ ...row, evidence: JSON.parse(String(row.evidence_json)) }));
    const claims = this.db.raw.prepare("SELECT record_json FROM claims ORDER BY id LIMIT 5000").all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>);
    return { packages, applications: entities("core:application"), technologies: entities("core:technology"), routes: [...entities("core:route"), ...entities("core:endpoint")],
      components: entities("core:component"), dataModels: [...entities("prisma:model"), ...entities("core:table")], relationships, claims };
  }
  async sources(): Promise<SourceHealth[]> {
    return this.db.raw.prepare(`SELECT s.*, COUNT(a.id) AS artifact_count FROM sources s LEFT JOIN artifacts a ON a.source_id=s.id AND a.deleted_at IS NULL GROUP BY s.id ORDER BY s.name`).all().map(row => { const metadata = JSON.parse(String(row.metadata_json)) as { staleAfterMs?: number }, stale = Boolean(row.last_successful_sync_at && Date.now() - Date.parse(String(row.last_successful_sync_at)) > Number(metadata.staleAfterMs ?? 7 * 86_400_000)); return ({
      id: String(row.id), name: String(row.name), kind: String(row.kind), providerId: String(row.provider_id), status: stale ? "stale" : String(row.status), artifactCount: Number(row.artifact_count),
      ...(row.last_sync_at ? { lastSyncAt: String(row.last_sync_at) } : {}), ...(row.last_successful_sync_at ? { lastSuccessfulSyncAt: String(row.last_successful_sync_at) } : {}), ...(row.error ? { error: String(row.error) } : {})
    }); });
  }
  async domain(): Promise<DomainView> {
    const records = (table: "concepts" | "annotations" | "knowledge_gaps") => this.db.raw.prepare(`SELECT record_json FROM ${table} ORDER BY id LIMIT 5000`).all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>);
    const mappings = this.db.raw.prepare("SELECT * FROM concept_mappings ORDER BY confidence DESC LIMIT 10000").all().map(row => ({ ...row, evidence: JSON.parse(String(row.evidence_json)), producer: JSON.parse(String(row.producer_json)) }));
    const conflicts = this.db.raw.prepare("SELECT * FROM conflicts ORDER BY updated_at DESC LIMIT 5000").all().map(row => ({ ...row, subject: JSON.parse(String(row.subject_json)), claimIds: JSON.parse(String(row.claim_ids_json)) }));
    return { concepts: records("concepts"), mappings, annotations: records("annotations"), conflicts, gaps: records("knowledge_gaps") };
  }
  async annotate(target: Annotation["target"], type: string, value: JsonValue, author?: string): Promise<Annotation> { return this.control.annotate(target, type, value, author); }
  async design(): Promise<DesignView> {
    const entities = (kind: string) => this.db.raw.prepare("SELECT id, kind, name, qualified_name, attributes_json, confidence, primary_artifact_id FROM entities WHERE kind=? AND lifecycle='active' ORDER BY name LIMIT 5000").all(kind).map(row => ({ ...row, attributes: JSON.parse(String(row.attributes_json)) }));
    const mappings = this.db.raw.prepare("SELECT * FROM relationships WHERE type='context.design:maps-to' ORDER BY confidence DESC LIMIT 5000").all().map(row => ({ ...row, evidence: JSON.parse(String(row.evidence_json)), attributes: JSON.parse(String(row.attributes_json)) }));
    const diagnostics = this.db.raw.prepare("SELECT record_json FROM knowledge_gaps ORDER BY id").all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>)
      .filter(item => /component|figma|design token|visual/i.test(String(item.title ?? "")));
    return { components: entities("core:component"), figmaNodes: entities("core:figma-node"), tokens: entities("core:design-token"), stories: entities("core:story"), renderedStates: entities("core:rendered-state"), mappings, diagnostics };
  }
  async runtime(): Promise<RuntimeView> {
    const traces = this.db.raw.prepare(`SELECT trace_id, name, SUM(sample_count) AS sample_count, MIN(first_seen_at) AS first_seen_at, MAX(last_seen_at) AS last_seen_at,
      COUNT(*) AS edge_count, MIN(source_entity_id) AS start_entity_id, MIN(target_entity_id) AS target_entity_id, representative_artifact_id FROM runtime_aggregates GROUP BY trace_id ORDER BY last_seen_at DESC LIMIT 1000`).all().map(row => ({ ...row }));
    const relationships = this.db.raw.prepare(`SELECT r.id, r.type, r.source_entity_id, r.target_entity_id, r.status, r.confidence, r.evidence_json, r.attributes_json,
      s.name AS source_name, t.name AS target_name, COALESCE(SUM(a.sample_count),0) AS retained_sample_count FROM relationships r
      LEFT JOIN runtime_aggregates a ON a.source_entity_id=r.source_entity_id AND a.target_entity_id=r.target_entity_id AND a.relationship_type=r.type
      LEFT JOIN entities s ON s.id=r.source_entity_id LEFT JOIN entities t ON t.id=r.target_entity_id
      WHERE r.type IN ('core:may-call','core:observed-call','core:reads','core:writes','core:publishes','core:consumes') GROUP BY r.id ORDER BY r.type LIMIT 5000`).all()
      .map(row => ({ ...row, evidence: JSON.parse(String(row.evidence_json)), attributes: JSON.parse(String(row.attributes_json)) }));
    const observations = this.db.raw.prepare("SELECT id, type, subject_json, predicate, object_json, evidence_json, confidence, metadata_json, created_at FROM observations WHERE type LIKE 'context.runtime:%' ORDER BY created_at DESC LIMIT 5000").all()
      .map(row => ({ ...row, subject: JSON.parse(String(row.subject_json)), ...(row.object_json ? { object: JSON.parse(String(row.object_json)) } : {}), evidence: JSON.parse(String(row.evidence_json)), metadata: JSON.parse(String(row.metadata_json)) }));
    return { traces, relationships, observations };
  }
  async trace(request: { startId: string; endId?: string; maxDepth?: number }): Promise<TraceView> {
    const maxDepth = Math.max(1, Math.min(request.maxDepth ?? 8, 12)), maxEdges = 1000;
    const rows = this.db.raw.prepare("SELECT id,type,source_entity_id,target_entity_id,status,confidence,evidence_json,attributes_json FROM relationships ORDER BY updated_at DESC LIMIT 50000").all();
    const adjacency = new Map<string, typeof rows>(); for (const row of rows) { const key = String(row.source_entity_id), group = adjacency.get(key) ?? []; group.push(row); adjacency.set(key, group); }
    const queue: Array<{ id: string; path: string[]; depth: number }> = [{ id: request.startId, path: [request.startId], depth: 0 }], seen = new Set([request.startId]), selected = new Map<string, (typeof rows)[number]>(), paths: string[][] = [];
    while (queue.length && selected.size < maxEdges) { const current = queue.shift()!; if (current.depth >= maxDepth) continue;
      for (const edge of adjacency.get(current.id) ?? []) { const target = String(edge.target_entity_id); selected.set(String(edge.id), edge); const path = [...current.path, target];
        if (request.endId && target === request.endId) paths.push(path); if (!seen.has(target)) { seen.add(target); queue.push({ id: target, path, depth: current.depth + 1 }); } if (selected.size >= maxEdges) break; }
    }
    if (!request.endId) paths.push(...queue.slice(0, 25).map(item => item.path));
    const ids = [...seen], nodes: Record<string, unknown>[] = []; if (ids.length) for (let offset = 0; offset < ids.length; offset += 500) { const group = ids.slice(offset, offset + 500), placeholders = group.map(() => "?").join(","); nodes.push(...this.db.raw.prepare(`SELECT id,kind,name,qualified_name,attributes_json,confidence FROM entities WHERE id IN (${placeholders})`).all(...group).map(row => ({ ...row, attributes: JSON.parse(String(row.attributes_json)) }))); }
    const edges = [...selected.values()].map(row => ({ ...row, evidence: JSON.parse(String(row.evidence_json)), attributes: JSON.parse(String(row.attributes_json)) }));
    return { startId: request.startId, ...(request.endId ? { endId: request.endId } : {}), nodes, edges, paths, truncated: selected.size >= maxEdges || queue.length > 0 };
  }
  async saveInvestigation(request: { name: string; query: string; mode?: "compact" | "standard" | "deep"; consumer?: "coding" | "architecture" | "human" }): Promise<{ id: string }> {
    const id = stableId("investigation", request.name, request.query), now = new Date().toISOString(); this.db.raw.prepare("INSERT INTO saved_investigations(id,name,query,mode,consumer,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,query=excluded.query,mode=excluded.mode,consumer=excluded.consumer,updated_at=excluded.updated_at").run(id, request.name, request.query, request.mode ?? "standard", request.consumer ?? "architecture", now, now); return { id };
  }
  async investigations(): Promise<Record<string, unknown>[]> { return this.db.raw.prepare("SELECT * FROM saved_investigations ORDER BY updated_at DESC LIMIT 1000").all().map(row => ({ ...row })); }
  async quality(): Promise<QualityView> {
    const activeEntities = this.db.raw.prepare("SELECT id,name FROM entities WHERE lifecycle='active'").all(), activeIds = new Set(activeEntities.map(row => String(row.id)));
    const claims = this.db.raw.prepare("SELECT record_json FROM claims").all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>);
    const rules: Record<string, unknown>[] = this.db.raw.prepare("SELECT record_json FROM learned_rules ORDER BY id").all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>).map(rule => { const suffix = String((rule.matcher as { filenameSuffix?: unknown } | undefined)?.filenameSuffix ?? ""), affected = claims.filter(claim => (claim.metadata as { ruleId?: unknown } | undefined)?.ruleId === rule.id).map(claim => String((claim.subject as { entityId?: unknown }).entityId ?? "")).filter(Boolean), matcherCount = suffix ? activeEntities.filter(entity => String(entity.name).endsWith(suffix)).length : 0; return { ...rule, affectedEntities: affected, stale: Boolean(suffix && matcherCount === 0), matcherCount }; });
    const gaps: Record<string, unknown>[] = this.db.raw.prepare("SELECT record_json FROM knowledge_gaps ORDER BY id").all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>).map(gap => ({ ...gap, priorityScore: Number(gap.occurrenceCount ?? 1) * Number(gap.confidence ?? 0) * Math.max(1, 101 - Number(gap.priority ?? 50)) })).sort((a, b) => Number(b.priorityScore) - Number(a.priorityScore));
    const annotations = this.control.list().map(annotation => annotation as unknown as Record<string, unknown>), staleAnnotations = annotations.filter(annotation => { const target = annotation.target as { entityId?: string }; return target.entityId && !activeIds.has(target.entityId); });
    const relationships = Number(this.db.raw.prepare("SELECT COUNT(*) AS count FROM relationships").get()?.count ?? 0), evidenced = Number(this.db.raw.prepare("SELECT COUNT(*) AS count FROM relationships WHERE evidence_json<>'[]'").get()?.count ?? 0), openGaps = gaps.filter(gap => gap["status"] === "open").length;
    return { metrics: { activeEntities: activeIds.size, relationships, evidenceCoverage: relationships ? evidenced / relationships : 1, openGaps, verifiedRules: rules.filter(rule => rule["state"] === "verified").length, staleRules: rules.filter(rule => rule.stale).length, staleAnnotations: staleAnnotations.length }, rules, gaps, staleAnnotations };
  }
  async operations(): Promise<OperationsView> {
    const scalar = (sql: string): number => Number(this.db.raw.prepare(sql).get()?.count ?? 0);
    const pageCount = Number(this.db.raw.prepare("PRAGMA page_count").get()?.page_count ?? 0), pageSize = Number(this.db.raw.prepare("PRAGMA page_size").get()?.page_size ?? 0);
    const sourceBreakdown: Record<string, number> = {}; for (const row of this.db.raw.prepare("SELECT s.kind,COUNT(a.id) AS count FROM sources s LEFT JOIN artifacts a ON a.source_id=s.id AND a.deleted_at IS NULL GROUP BY s.kind").all()) sourceBreakdown[String(row.kind)] = Number(row.count);
    const jobs = this.db.raw.prepare("SELECT id,type,status,plugin_id,created_at,updated_at,payload_json FROM jobs ORDER BY updated_at DESC LIMIT 100").all().map(row => ({ ...row, payload: JSON.parse(String(row.payload_json)) }));
    const stages = this.db.raw.prepare("SELECT stage,COUNT(*) AS samples,SUM(item_count) AS items,ROUND(AVG(duration_ms),2) AS average_ms,ROUND(MAX(duration_ms),2) AS maximum_ms,MAX(recorded_at) AS last_recorded_at FROM pipeline_metrics GROUP BY stage ORDER BY stage").all().map(row => ({ ...row }));
    const diagnostics = this.db.raw.prepare("SELECT plugin_id,severity,code,message,metadata_json,created_at FROM plugin_diagnostics ORDER BY created_at DESC LIMIT 100").all().map(row => ({ ...row, metadata: JSON.parse(String(row.metadata_json)) }));
    return { statistics: { artifacts: scalar("SELECT COUNT(*) AS count FROM artifacts WHERE deleted_at IS NULL"), entities: scalar("SELECT COUNT(*) AS count FROM entities WHERE lifecycle='active'"), relationships: scalar("SELECT COUNT(*) AS count FROM relationships"), claims: scalar("SELECT COUNT(*) AS count FROM claims"), indexBytes: pageCount * pageSize, queuedJobs: scalar("SELECT COUNT(*) AS count FROM jobs WHERE status='queued'"), runningJobs: scalar("SELECT COUNT(*) AS count FROM jobs WHERE status='running'"), completedJobs: scalar("SELECT COUNT(*) AS count FROM jobs WHERE status='completed'"), failedJobs: scalar("SELECT COUNT(*) AS count FROM jobs WHERE status='failed'") }, sourceBreakdown, jobs, stages, diagnostics };
  }
  private queryMetric(stage: string, count: number, durationMs: number): void {
    const operationId = randomId(), now = new Date().toISOString(); this.db.raw.prepare("INSERT INTO pipeline_metrics(id,operation_id,stage,item_count,duration_ms,status,metadata_json,recorded_at) VALUES (?,?,?,?,?,'completed','{}',?)").run(randomId(), operationId, stage, count, durationMs, now);
  }
}
