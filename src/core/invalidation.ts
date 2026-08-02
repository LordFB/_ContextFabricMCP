import type { KnowledgeDatabase } from "../storage/database.js";

/** Remove only machine-derived knowledge attributable to one artifact; annotations remain separate. */
export function invalidateArtifactKnowledge(db: KnowledgeDatabase, artifactId: string, tombstone: boolean): void {
  db.transaction(() => {
    const affectedIds = db.raw.prepare("SELECT DISTINCT entity_id FROM entity_provenance WHERE artifact_id=?").all(artifactId).map(row => String(row.entity_id));
    db.raw.prepare("DELETE FROM entity_provenance WHERE artifact_id=?").run(artifactId);
    const deleteIds: string[] = [];
    for (const id of affectedIds) {
      const remaining = db.raw.prepare("SELECT artifact_id,producer_json,evidence_json,confidence FROM entity_provenance WHERE entity_id=? ORDER BY confidence DESC").all(id);
      if (!remaining.length) { deleteIds.push(id); continue; }
      const byProducer = new Map<string, { producer: unknown; evidence: unknown[]; confidence: number }>(); for (const row of remaining) { const key = String(row.producer_json), prior = byProducer.get(key), evidence = JSON.parse(String(row.evidence_json)) as unknown[]; byProducer.set(key, { producer: JSON.parse(key), evidence: [...new Map([...(prior?.evidence ?? []), ...evidence].map(item => [JSON.stringify(item), item])).values()], confidence: Math.max(prior?.confidence ?? 0, Number(row.confidence)) }); } const provenance = [...byProducer.values()], primaryArtifactId = String(remaining[0]?.artifact_id);
      db.raw.prepare("UPDATE entities SET primary_artifact_id=?,primary_location_json=NULL,provenance_json=?,confidence=?,updated_at=? WHERE id=?").run(primaryArtifactId, JSON.stringify(provenance), Math.max(...remaining.map(row => Number(row.confidence))), new Date().toISOString(), id);
    }
    const orphanIds = db.raw.prepare("SELECT e.id FROM entities e LEFT JOIN entity_provenance p ON p.entity_id=e.id WHERE e.primary_artifact_id=? GROUP BY e.id HAVING COUNT(p.entity_id)=0").all(artifactId).map(row => String(row.id));
    for (const id of new Set([...deleteIds, ...orphanIds])) {
      db.raw.prepare("DELETE FROM relationships WHERE source_entity_id=? OR target_entity_id=?").run(id, id);
      db.raw.prepare("DELETE FROM fts_entities WHERE entity_id=?").run(id);
      db.raw.prepare("DELETE FROM entities WHERE id=?").run(id);
    }
    db.raw.prepare("DELETE FROM relationships WHERE evidence_json LIKE ?").run(`%${artifactId}%`);
    db.raw.prepare("DELETE FROM observations WHERE subject_json LIKE ? OR evidence_json LIKE ?").run(`%${artifactId}%`, `%${artifactId}%`);
    const claimIds = db.raw.prepare("SELECT id FROM claims WHERE record_json LIKE ?").all(`%${artifactId}%`).map(row => String(row.id));
    for (const id of claimIds) db.raw.prepare("DELETE FROM fts_claims WHERE claim_id=?").run(id);
    db.raw.prepare("DELETE FROM claims WHERE record_json LIKE ?").run(`%${artifactId}%`);
    db.raw.prepare("DELETE FROM concept_mappings WHERE evidence_json LIKE ? AND producer_json NOT LIKE '%\"component\":\"human\"%'").run(`%${artifactId}%`);
    db.raw.prepare("DELETE FROM symbol_references WHERE artifact_id=?").run(artifactId);
    if (tombstone) { db.raw.prepare("UPDATE artifacts SET deleted_at=? WHERE id=?").run(new Date().toISOString(), artifactId); db.raw.prepare("DELETE FROM fts_artifacts WHERE artifact_id=?").run(artifactId); }
  });
}
