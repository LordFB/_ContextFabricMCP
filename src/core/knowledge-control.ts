import type { Annotation, JsonValue } from "../shared/types.js";
import type { KnowledgeDatabase } from "../storage/database.js";
import { randomId, stableId } from "./ids.js";

export class KnowledgeControlService {
  constructor(private readonly db: KnowledgeDatabase, private readonly projectId: string) {}
  annotate(target: Annotation["target"], type: string, value: JsonValue, author?: string): Annotation {
    const id = randomId(), now = new Date().toISOString();
    const annotation: Annotation = { id, projectId: this.projectId, target, type, value, ...(author ? { author } : {}), createdAt: now, updatedAt: now };
    this.db.raw.prepare("INSERT INTO annotations(id, project_id, record_json) VALUES (?, ?, ?)").run(id, this.projectId, JSON.stringify(annotation));
    if (type === "same-domain-concept" && "entityId" in target && typeof value === "string") this.mapHumanConcept(target.entityId, value, annotation);
    if (type === "reject-concept-mapping" && typeof value === "string") this.db.raw.prepare("UPDATE concept_mappings SET state='rejected', updated_at=? WHERE id=?").run(now, value);
    if (type === "architecture-role" && "entityId" in target && typeof value === "string") this.createHumanRoleClaim(target.entityId, value, annotation);
    if (type === "resolve-conflict" && typeof value === "string") this.resolveConflict(target, value, now);
    return annotation;
  }
  list(): Annotation[] { return this.db.raw.prepare("SELECT record_json FROM annotations WHERE project_id=? ORDER BY rowid").all(this.projectId).map(row => JSON.parse(String(row.record_json)) as Annotation); }
  setRuleState(ruleId: string, state: "proposed" | "verified" | "disabled" | "rejected", actor = "human"): void {
    const row = this.db.raw.prepare("SELECT record_json FROM learned_rules WHERE id=? AND project_id=?").get(ruleId, this.projectId); if (!row) throw new Error(`Unknown learned rule: ${ruleId}`);
    const record = JSON.parse(String(row.record_json)) as Record<string, unknown>; record.state = state; record.updatedAt = new Date().toISOString(); record.lastReviewedBy = actor;
    this.db.raw.prepare("UPDATE learned_rules SET record_json=? WHERE id=?").run(JSON.stringify(record), ruleId);
  }
  setGapState(gapId: string, state: "open" | "investigating" | "resolved" | "ignored"): void {
    const row = this.db.raw.prepare("SELECT record_json FROM knowledge_gaps WHERE id=? AND project_id=?").get(gapId, this.projectId); if (!row) throw new Error(`Unknown knowledge gap: ${gapId}`);
    const record = JSON.parse(String(row.record_json)) as Record<string, unknown>; record.status = state; record.updatedAt = new Date().toISOString(); this.db.raw.prepare("UPDATE knowledge_gaps SET record_json=? WHERE id=?").run(JSON.stringify(record), gapId);
  }
  private mapHumanConcept(entityId: string, name: string, annotation: Annotation): void {
    const conceptId = stableId(this.projectId, "concept", "domain", name.trim().toLocaleLowerCase()), now = annotation.createdAt;
    const concept = { id: conceptId, projectId: this.projectId, conceptType: "domain", name: name.trim(), aliases: [], confidence: 1, attributes: {}, producer: { pluginId: "core.human", pluginVersion: "1", component: "human" }, evidence: [{ kind: "human", refId: annotation.id }], createdAt: now, updatedAt: now };
    this.db.raw.prepare("INSERT INTO concepts(id, project_id, record_json) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING").run(conceptId, this.projectId, JSON.stringify(concept));
    this.db.raw.prepare("INSERT INTO fts_concepts(concept_id, name, aliases, description) VALUES (?, ?, '[]', NULL) ON CONFLICT(concept_id) DO NOTHING").run(conceptId, name.trim());
    const producer = JSON.stringify({ pluginId: "core.human", pluginVersion: "1", component: "human" }), mappingId = stableId(this.projectId, "concept-mapping", entityId, conceptId, "represents", "human");
    this.db.raw.prepare("INSERT INTO concept_mappings(id, project_id, entity_id, concept_id, type, confidence, evidence_json, producer_json, method, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'represents', 1, ?, ?, 'semantic', 'active', ?, ?) ON CONFLICT(id) DO UPDATE SET state='active', updated_at=excluded.updated_at")
      .run(mappingId, this.projectId, entityId, conceptId, JSON.stringify([{ kind: "human", refId: annotation.id, explanation: "Human concept correction" }]), producer, now, now);
  }
  private createHumanRoleClaim(entityId: string, role: string, annotation: Annotation): void {
    const id = stableId(this.projectId, "claim", "context.architecture:role", entityId, "has-role", role, "human"), now = annotation.createdAt;
    const record = { id, projectId: this.projectId, claimType: "context.architecture:role", subject: { entityId }, predicate: "has-role", object: role, confidence: 1,
      state: "accepted", sourceClass: "human", evidence: [{ kind: "human", refId: annotation.id, explanation: "Human architecture-role correction" }], producer: { pluginId: "core.human", pluginVersion: "1", component: "human" }, createdAt: now, updatedAt: now, metadata: {} };
    this.db.raw.prepare("INSERT INTO claims(id, project_id, record_json, claim_type, predicate, subject_key) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET record_json=excluded.record_json, claim_type=excluded.claim_type, predicate=excluded.predicate, subject_key=excluded.subject_key")
      .run(id, this.projectId, JSON.stringify(record), record.claimType, record.predicate, JSON.stringify(record.subject));
    this.reconcileHumanClaim(record);
    this.learnArchitectureSuffix(entityId, role);
  }
  private reconcileHumanClaim(human: Record<string, unknown>): void {
    const matching = this.db.raw.prepare("SELECT id, record_json FROM claims WHERE project_id=?").all(this.projectId).map(row => ({ id: String(row.id), record: JSON.parse(String(row.record_json)) as Record<string, unknown> }))
      .filter(item => item.record.claimType === human.claimType && item.record.predicate === human.predicate && JSON.stringify(item.record.subject) === JSON.stringify(human.subject) && !["rejected", "superseded"].includes(String(item.record.state)));
    if (new Set(matching.map(item => JSON.stringify(item.record.object))).size < 2) return;
    const now = new Date().toISOString(), id = stableId(this.projectId, "conflict", String(human.claimType), JSON.stringify(human.subject), String(human.predicate));
    for (const item of matching) { item.record.state = item.id === human.id ? "accepted" : "conflicted"; item.record.updatedAt = now; this.db.raw.prepare("UPDATE claims SET record_json=? WHERE id=?").run(JSON.stringify(item.record), item.id); }
    this.db.raw.prepare("INSERT INTO conflicts(id, project_id, subject_json, claim_type, predicate, claim_ids_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?) ON CONFLICT(id) DO UPDATE SET claim_ids_json=excluded.claim_ids_json, status='open', updated_at=excluded.updated_at")
      .run(id, this.projectId, JSON.stringify(human.subject), String(human.claimType), String(human.predicate), JSON.stringify(matching.map(item => item.id)), now, now);
  }
  private learnArchitectureSuffix(entityId: string, role: string): void {
    const entity = this.db.raw.prepare("SELECT name FROM entities WHERE id=?").get(entityId); if (!entity) return;
    const parts = String(entity.name).match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g) ?? []; const suffix = parts.at(-1); if (!suffix || suffix.length < 2) return;
    const supporting: string[] = [];
    for (const row of this.db.raw.prepare("SELECT record_json FROM annotations WHERE project_id=?").all(this.projectId)) {
      const item = JSON.parse(String(row.record_json)) as Annotation; if (item.type !== "architecture-role" || item.value !== role || !("entityId" in item.target)) continue;
      const candidate = this.db.raw.prepare("SELECT name FROM entities WHERE id=?").get(item.target.entityId); if (candidate && String(candidate.name).endsWith(suffix)) supporting.push(item.id);
    }
    const id = stableId(this.projectId, "learned-rule", "architecture-suffix", suffix, role), now = new Date().toISOString();
    const record = { id, projectId: this.projectId, name: `${suffix} means ${role}`, ruleType: "classification", matcher: { filenameSuffix: suffix }, effect: { architectureRole: role },
      confidence: supporting.length >= 2 ? 0.9 : 0.65, state: supporting.length >= 2 ? "verified" : "proposed", evidence: supporting.map(refId => ({ kind: "human", refId })),
      producer: { pluginId: "core.human-learning", pluginVersion: "1", component: "core" }, createdAt: now, updatedAt: now };
    this.db.raw.prepare("INSERT INTO learned_rules(id, project_id, record_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET record_json=excluded.record_json").run(id, this.projectId, JSON.stringify(record));
  }
  private resolveConflict(target: Annotation["target"], winningClaimId: string, now: string): void {
    if (!("claimId" in target)) return;
    const conflict = this.db.raw.prepare("SELECT id, claim_ids_json FROM conflicts WHERE id=? OR claim_ids_json LIKE ?").get(target.claimId, `%${target.claimId}%`); if (!conflict) return;
    for (const claimId of JSON.parse(String(conflict.claim_ids_json)) as string[]) {
      const row = this.db.raw.prepare("SELECT record_json FROM claims WHERE id=?").get(claimId); if (!row) continue; const record = JSON.parse(String(row.record_json)) as Record<string, unknown>;
      record.state = claimId === winningClaimId ? "accepted" : "rejected"; record.updatedAt = now; this.db.raw.prepare("UPDATE claims SET record_json=? WHERE id=?").run(JSON.stringify(record), claimId);
    }
    this.db.raw.prepare("UPDATE conflicts SET status='resolved', updated_at=? WHERE id=?").run(now, String(conflict.id));
  }
}
