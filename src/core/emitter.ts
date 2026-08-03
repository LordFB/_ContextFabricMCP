import type {
  ArtifactCandidate, ArtifactRef, CandidateBatch, ClaimCandidate, ClaimRef, ConceptCandidate, ConceptMappingCandidate, ConceptRef, EntityCandidate, EntityRef, KnowledgeGapCandidate, KnowledgeGapRef, ObservationCandidate,
  ObservationRef, ProducerRef, ProjectId, RelationshipCandidate, RelationshipRef, RuntimeAggregateCandidate, RuntimeAggregateRef, Evidence
} from "../shared/types.js";
import type { BlobStore } from "../storage/blobs.js";
import type { KnowledgeDatabase } from "../storage/database.js";
import type { StatementSync } from "node:sqlite";
import { stableId } from "./ids.js";
import { normalizeConfidence, validateClaimCandidate, validateEntityCandidate, validateObservationCandidate, validateRelationshipCandidate } from "./validation.js";

export interface KnowledgeEmitter {
  emitArtifact(candidate: ArtifactCandidate): Promise<ArtifactRef>;
  emitObservation(candidate: ObservationCandidate): Promise<ObservationRef>;
  emitEntity(candidate: EntityCandidate): Promise<EntityRef>;
  emitRelationship(candidate: RelationshipCandidate): Promise<RelationshipRef>;
  emitClaim(candidate: ClaimCandidate): Promise<ClaimRef>;
  emitConcept(candidate: ConceptCandidate): Promise<ConceptRef>;
  emitConceptMapping(candidate: ConceptMappingCandidate): Promise<RelationshipRef>;
  emitGap(candidate: KnowledgeGapCandidate): Promise<KnowledgeGapRef>;
  emitRuntimeAggregate(candidate: RuntimeAggregateCandidate): Promise<RuntimeAggregateRef>;
  emitBatch(batch: CandidateBatch): Promise<void>;
}

export class CoreKnowledgeEmitter implements KnowledgeEmitter {
  private readonly statements: {
    artifactUpsert: StatementSync; artifactFtsUpsert: StatementSync; entitySelect: StatementSync; entityUpsert: StatementSync;
    entityFtsUpsert: StatementSync; entityProvenanceUpsert: StatementSync; relationshipUpsert: StatementSync;
  };
  constructor(
    private readonly db: KnowledgeDatabase,
    private readonly blobs: BlobStore,
    private readonly projectId: ProjectId,
    private readonly producer: ProducerRef
  ) {
    this.statements = {
      artifactUpsert: db.raw.prepare(`INSERT INTO artifacts(id, project_id, source_id, artifact_type, external_id, uri, name, media_type, content_hash, content_ref_json, size_bytes, metadata_json, discovered_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET artifact_type=excluded.artifact_type, name=excluded.name, media_type=excluded.media_type, content_hash=excluded.content_hash, content_ref_json=excluded.content_ref_json, size_bytes=excluded.size_bytes, metadata_json=excluded.metadata_json`),
      artifactFtsUpsert: db.raw.prepare("INSERT INTO fts_artifacts(artifact_id, content) VALUES (?, ?) ON CONFLICT(artifact_id) DO UPDATE SET content=excluded.content"),
      entitySelect: db.raw.prepare("SELECT attributes_json,provenance_json,confidence,primary_artifact_id,primary_location_json FROM entities WHERE id=?"),
      entityUpsert: db.raw.prepare(`INSERT INTO entities(id, project_id, kind, name, qualified_name, canonical_key, primary_artifact_id, primary_location_json, attributes_json, provenance_json, confidence, lifecycle, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, qualified_name=excluded.qualified_name, primary_artifact_id=excluded.primary_artifact_id, primary_location_json=excluded.primary_location_json, attributes_json=excluded.attributes_json, provenance_json=excluded.provenance_json, confidence=excluded.confidence, lifecycle='active', updated_at=excluded.updated_at`),
      entityFtsUpsert: db.raw.prepare("INSERT INTO fts_entities(entity_id, name, qualified_name, attributes) VALUES (?, ?, ?, ?) ON CONFLICT(entity_id) DO UPDATE SET name=excluded.name, qualified_name=excluded.qualified_name, attributes=excluded.attributes"),
      entityProvenanceUpsert: db.raw.prepare("INSERT INTO entity_provenance(entity_id, artifact_id, producer_json, evidence_json, confidence) VALUES (?, ?, ?, ?, ?) ON CONFLICT(entity_id, artifact_id, producer_json) DO UPDATE SET evidence_json=excluded.evidence_json, confidence=excluded.confidence"),
      relationshipUpsert: db.raw.prepare(`INSERT INTO relationships(id, project_id, type, source_entity_id, target_entity_id, attributes_json, confidence, status, evidence_json, producer_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET attributes_json=excluded.attributes_json, confidence=excluded.confidence, status=excluded.status, evidence_json=excluded.evidence_json, producer_json=excluded.producer_json, updated_at=excluded.updated_at`)
    };
  }

  async emitArtifact(candidate: ArtifactCandidate): Promise<ArtifactRef> {
    const id = stableId(this.projectId, "artifact", candidate.sourceId, candidate.externalId ?? candidate.uri);
    const now = new Date().toISOString();
    const blob = candidate.content ? await this.blobs.put(candidate.content, candidate.mediaType) : undefined;
    this.statements.artifactUpsert.run(id, this.projectId, candidate.sourceId, candidate.artifactType, candidate.externalId ?? null, candidate.uri,
        candidate.name ?? null, candidate.mediaType ?? null, blob?.hash ?? null, blob ? JSON.stringify(blob) : null,
        blob?.sizeBytes ?? null, JSON.stringify(candidate.metadata ?? {}), now);
    if (candidate.content) {
      const text = candidate.mediaType?.startsWith("text/") || candidate.mediaType?.includes("json")
        ? new TextDecoder().decode(candidate.content) : "";
      this.statements.artifactFtsUpsert.run(id, text);
    }
    return { id };
  }

  async emitEntity(candidate: EntityCandidate): Promise<EntityRef> {
    validateEntityCandidate(candidate);
    const id = stableId(this.projectId, candidate.kind, candidate.identity.strategy, candidate.identity.scope ?? "", candidate.identity.key);
    const now = new Date().toISOString();
    const confidence = normalizeConfidence(candidate.confidence);
    const existing = this.statements.entitySelect.get(id), previousProvenance = existing ? JSON.parse(String(existing.provenance_json)) as Array<{ producer: ProducerRef; evidence: Evidence[]; confidence: number }> : [], producerKey = JSON.stringify(this.producer), sameProducer = previousProvenance.find(item => JSON.stringify(item.producer) === producerKey), combinedEvidence = [...new Map([...(sameProducer?.evidence ?? []), ...(candidate.evidence ?? [])].map(item => [JSON.stringify(item), item])).values()], provenance = [...previousProvenance.filter(item => JSON.stringify(item.producer) !== producerKey), { producer: this.producer, evidence: combinedEvidence, confidence: Math.max(confidence, sameProducer?.confidence ?? 0) }], attributes = { ...(existing ? JSON.parse(String(existing.attributes_json)) as Record<string, unknown> : {}), ...(candidate.attributes ?? {}) }, primaryArtifactId = candidate.primaryArtifact?.artifactId ?? (existing?.primary_artifact_id ? String(existing.primary_artifact_id) : null), primaryLocation = candidate.primaryArtifact ? JSON.stringify(candidate.primaryArtifact) : existing?.primary_location_json ? String(existing.primary_location_json) : null;
    this.statements.entityUpsert.run(id, this.projectId, candidate.kind, candidate.name, candidate.qualifiedName ?? null, candidate.identity.key,
        primaryArtifactId, primaryLocation,
        JSON.stringify(attributes), JSON.stringify(provenance), Math.max(confidence, Number(existing?.confidence ?? 0)), now, now);
    this.statements.entityFtsUpsert.run(id, candidate.name, candidate.qualifiedName ?? null, JSON.stringify(attributes));
    const artifactIds = new Set<string>();
    for (const item of candidate.evidence ?? []) {
      if (item.artifactFragment) artifactIds.add(item.artifactFragment.artifactId);
      else if (item.kind === "artifact" && item.refId) artifactIds.add(item.refId);
    }
    if (candidate.primaryArtifact?.artifactId) artifactIds.add(candidate.primaryArtifact.artifactId);
    for (const artifactId of artifactIds) this.statements.entityProvenanceUpsert.run(id, artifactId, JSON.stringify(this.producer), JSON.stringify(candidate.evidence ?? []), confidence);
    return { id };
  }

  async emitObservation(candidate: ObservationCandidate): Promise<ObservationRef> {
    validateObservationCandidate(candidate);
    const payload = JSON.stringify([candidate.type, candidate.subject, candidate.predicate, candidate.object ?? null]);
    const id = stableId(this.projectId, "observation", this.producer.pluginId, payload);
    this.db.raw.prepare(`INSERT INTO observations(id, project_id, type, subject_json, predicate, object_json, evidence_json, producer_json, confidence, deterministic, metadata_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET evidence_json=excluded.evidence_json, confidence=excluded.confidence, metadata_json=excluded.metadata_json`)
      .run(id, this.projectId, candidate.type, JSON.stringify(candidate.subject), candidate.predicate,
        candidate.object === undefined ? null : JSON.stringify(candidate.object), JSON.stringify(candidate.evidence),
        JSON.stringify(this.producer), normalizeConfidence(candidate.confidence), candidate.deterministic === false ? 0 : 1,
        JSON.stringify(candidate.metadata ?? {}), new Date().toISOString());
    return { id };
  }

  async emitRelationship(candidate: RelationshipCandidate): Promise<RelationshipRef> {
    validateRelationshipCandidate(candidate);
    const resolve = (selector: RelationshipCandidate["source"]): string => {
      if ("entityId" in selector) return selector.entityId;
      if ("identity" in selector && selector.kind) return stableId(this.projectId, selector.kind, selector.identity.strategy, selector.identity.scope ?? "", selector.identity.key);
      throw new Error("Milestone 0 relationship selectors require entityId or kind + identity");
    };
    const source = resolve(candidate.source), target = resolve(candidate.target);
    const id = stableId(this.projectId, "relationship", candidate.type, source, target);
    const now = new Date().toISOString();
    this.statements.relationshipUpsert.run(id, this.projectId, candidate.type, source, target, JSON.stringify(candidate.attributes ?? {}),
        normalizeConfidence(candidate.confidence), candidate.status ?? "observed", JSON.stringify(candidate.evidence),
        JSON.stringify(this.producer), now, now);
    return { id };
  }

  async emitClaim(candidate: ClaimCandidate): Promise<ClaimRef> {
    validateClaimCandidate(candidate);
    const now = new Date().toISOString();
    const id = stableId(this.projectId, "claim", candidate.claimType, JSON.stringify(candidate.subject), candidate.predicate,
      JSON.stringify(candidate.object ?? null), this.producer.pluginId);
    const record = { id, projectId: this.projectId, ...candidate, state: "proposed", producer: this.producer, createdAt: now, updatedAt: now, metadata: candidate.metadata ?? {} };
    const subjectKey = JSON.stringify(candidate.subject);
    this.db.raw.prepare("INSERT INTO claims(id, project_id, record_json, claim_type, predicate, subject_key) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET record_json=excluded.record_json, claim_type=excluded.claim_type, predicate=excluded.predicate, subject_key=excluded.subject_key")
      .run(id, this.projectId, JSON.stringify(record), candidate.claimType, candidate.predicate, subjectKey);
    this.db.raw.prepare("INSERT INTO fts_claims(claim_id, content) VALUES (?, ?) ON CONFLICT(claim_id) DO UPDATE SET content=excluded.content")
      .run(id, `${candidate.claimType} ${candidate.predicate} ${JSON.stringify(candidate.object ?? "")}`);
    this.reconcileClaimConflicts(candidate.claimType, subjectKey, candidate.predicate);
    return { id };
  }
  private reconcileClaimConflicts(claimType: string, subjectKey: string, predicate: string): void {
    const matching = this.db.raw.prepare("SELECT id, record_json FROM claims WHERE project_id=? AND claim_type=? AND predicate=? AND subject_key=?")
      .all(this.projectId, claimType, predicate, subjectKey).map(row => ({ id: String(row.id), record: JSON.parse(String(row.record_json)) as Record<string, unknown> }))
      .filter(item => !["rejected", "superseded"].includes(String(item.record.state)));
    if (new Set(matching.map(item => JSON.stringify(item.record.object))).size < 2) return;
    const id = stableId(this.projectId, "conflict", claimType, subjectKey, predicate), now = new Date().toISOString();
    for (const item of matching) { item.record.state = "conflicted"; item.record.updatedAt = now; this.db.raw.prepare("UPDATE claims SET record_json=? WHERE id=?").run(JSON.stringify(item.record), item.id); }
    this.db.raw.prepare("INSERT INTO conflicts(id, project_id, subject_json, claim_type, predicate, claim_ids_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?) ON CONFLICT(id) DO UPDATE SET claim_ids_json=excluded.claim_ids_json, status='open', updated_at=excluded.updated_at")
      .run(id, this.projectId, subjectKey, claimType, predicate, JSON.stringify(matching.map(item => item.id)), now, now);
  }
  async emitConcept(candidate: ConceptCandidate): Promise<ConceptRef> {
    const confidence = normalizeConfidence(candidate.confidence); if (!candidate.name.trim()) throw new Error("Concept name is required");
    const normalized = candidate.name.trim().toLocaleLowerCase(); const id = stableId(this.projectId, "concept", candidate.conceptType, normalized), now = new Date().toISOString();
    const record = { id, projectId: this.projectId, conceptType: candidate.conceptType, name: candidate.name.trim(), aliases: candidate.aliases ?? [],
      ...(candidate.description ? { description: candidate.description } : {}), confidence, attributes: candidate.attributes ?? {}, producer: this.producer, evidence: candidate.evidence ?? [], createdAt: now, updatedAt: now };
    this.db.raw.prepare("INSERT INTO concepts(id, project_id, record_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET record_json=excluded.record_json").run(id, this.projectId, JSON.stringify(record));
    this.db.raw.prepare("INSERT INTO fts_concepts(concept_id, name, aliases, description) VALUES (?, ?, ?, ?) ON CONFLICT(concept_id) DO UPDATE SET name=excluded.name, aliases=excluded.aliases, description=excluded.description")
      .run(id, record.name, JSON.stringify(record.aliases), record.description ?? null); return { id };
  }
  async emitConceptMapping(candidate: ConceptMappingCandidate): Promise<RelationshipRef> {
    if (!candidate.evidence.length) throw new Error("Concept mappings require evidence"); const confidence = normalizeConfidence(candidate.confidence), now = new Date().toISOString();
    const id = stableId(this.projectId, "concept-mapping", candidate.entityId, candidate.conceptId, candidate.type, this.producer.pluginId);
    this.db.raw.prepare("INSERT INTO concept_mappings(id, project_id, entity_id, concept_id, type, confidence, evidence_json, producer_json, method, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?) ON CONFLICT(id) DO UPDATE SET confidence=excluded.confidence, evidence_json=excluded.evidence_json, method=excluded.method, state=CASE WHEN concept_mappings.state='rejected' THEN 'rejected' ELSE 'active' END, updated_at=excluded.updated_at")
      .run(id, this.projectId, candidate.entityId, candidate.conceptId, candidate.type, confidence, JSON.stringify(candidate.evidence), JSON.stringify(this.producer), candidate.method, now, now); return { id };
  }
  async emitGap(candidate: KnowledgeGapCandidate): Promise<KnowledgeGapRef> {
    const id = stableId(this.projectId, "gap", candidate.type, candidate.title, JSON.stringify(candidate.targetRefs)), now = new Date().toISOString();
    const existing = this.db.raw.prepare("SELECT record_json FROM knowledge_gaps WHERE id=?").get(id); const occurrenceCount = existing ? Number((JSON.parse(String(existing.record_json)) as { occurrenceCount?: number }).occurrenceCount ?? 0) + 1 : 1;
    const record = { id, projectId: this.projectId, ...candidate, occurrenceCount, status: "open", producer: this.producer, createdAt: now, updatedAt: now };
    this.db.raw.prepare("INSERT INTO knowledge_gaps(id, project_id, record_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET record_json=excluded.record_json").run(id, this.projectId, JSON.stringify(record)); return { id };
  }

  async emitRuntimeAggregate(candidate: RuntimeAggregateCandidate): Promise<RuntimeAggregateRef> {
    if (!candidate.traceId.trim() || !candidate.relationshipType.includes(":")) throw new Error("Runtime aggregates require a trace ID and namespaced relationship type");
    const now = new Date().toISOString(), first = candidate.firstSeenAt ?? now, last = candidate.lastSeenAt ?? first;
    const id = stableId(this.projectId, "runtime-aggregate", candidate.traceId, candidate.sourceEntityId, candidate.targetEntityId, candidate.relationshipType);
    this.db.raw.prepare(`INSERT INTO runtime_aggregates(id, project_id, trace_id, name, source_entity_id, target_entity_id, relationship_type, sample_count, first_seen_at, last_seen_at, representative_artifact_id, producer_json, attributes_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET sample_count=runtime_aggregates.sample_count+excluded.sample_count, first_seen_at=MIN(runtime_aggregates.first_seen_at,excluded.first_seen_at), last_seen_at=MAX(runtime_aggregates.last_seen_at,excluded.last_seen_at), representative_artifact_id=excluded.representative_artifact_id, producer_json=excluded.producer_json, attributes_json=excluded.attributes_json`)
      .run(id, this.projectId, candidate.traceId, candidate.name ?? candidate.traceId, candidate.sourceEntityId, candidate.targetEntityId, candidate.relationshipType,
        Math.max(1, candidate.sampleCount ?? 1), first, last, candidate.representativeArtifactId, JSON.stringify(this.producer), JSON.stringify(candidate.attributes ?? {}));
    const retentionDays = Math.max(1, Math.min(candidate.retention?.days ?? 30, 3650)), maxTraces = Math.max(1, Math.min(candidate.retention?.maxTraces ?? 1000, 100000));
    const cutoff = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
    this.db.raw.prepare("DELETE FROM runtime_aggregates WHERE project_id=? AND last_seen_at<?").run(this.projectId, cutoff);
    this.db.raw.prepare(`DELETE FROM runtime_aggregates WHERE project_id=? AND trace_id NOT IN (
      SELECT trace_id FROM runtime_aggregates WHERE project_id=? GROUP BY trace_id ORDER BY MAX(last_seen_at) DESC LIMIT ?
    )`).run(this.projectId, this.projectId, maxTraces);
    return { id };
  }

  async emitBatch(batch: CandidateBatch): Promise<void> {
    await this.db.transactionAsync(async () => {
      for (const candidate of batch.entities ?? []) await this.emitEntity(candidate);
      for (const candidate of batch.observations ?? []) await this.emitObservation(candidate);
      for (const candidate of batch.relationships ?? []) await this.emitRelationship(candidate);
      for (const candidate of batch.claims ?? []) await this.emitClaim(candidate);
      for (const candidate of batch.gaps ?? []) await this.emitGap(candidate);
    });
  }
}
