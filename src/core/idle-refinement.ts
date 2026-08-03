import type { BlobStore } from "../storage/blobs.js";
import type { KnowledgeDatabase } from "../storage/database.js";
import { CoreKnowledgeEmitter } from "./emitter.js";

export interface IdleRefinementResult {
  task: "package-containment";
  label: string;
  examined: number;
  changed: number;
  converged: boolean;
}

interface RefinementCursor { updatedAt: string; id: string }
interface PackageRow { id: string; path: string }

const normalizedPath = (value: string): string => value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");

/**
 * Performs one small deterministic graph improvement while the main pipeline is
 * idle. Each call is cursor-bounded and evidence-backed; it never recursively
 * schedules more work (R-100) or promotes a learned rule (R-046).
 */
export class IdleRefinementService {
  private cursor: RefinementCursor | undefined;
  private packages: PackageRow[] | undefined;
  private converged = false;
  private readonly emitter: CoreKnowledgeEmitter;

  constructor(private readonly db: KnowledgeDatabase, blobs: BlobStore, private readonly projectId: string) {
    this.emitter = new CoreKnowledgeEmitter(db, blobs, projectId, { pluginId: "core.idle-refinement", pluginVersion: "1", component: "enricher" });
    const state = db.raw.prepare("SELECT cursor_updated_at,cursor_id,converged FROM idle_refinement_state WHERE project_id=? AND task='package-containment'").get(projectId);
    if (state?.cursor_updated_at && state?.cursor_id) this.cursor = { updatedAt: String(state.cursor_updated_at), id: String(state.cursor_id) };
    this.converged = Boolean(state?.converged);
  }

  reset(): void { this.cursor = undefined; this.packages = undefined; this.converged = false; this.db.raw.prepare("DELETE FROM idle_refinement_state WHERE project_id=? AND task='package-containment'").run(this.projectId); }

  async refineOne(batchSize = 24): Promise<IdleRefinementResult> {
    const bounded = Math.max(1, Math.min(64, Math.floor(batchSize)));
    if (this.converged) return { task: "package-containment", label: "Package containment is current", examined: 0, changed: 0, converged: true };
    const whereCursor = this.cursor ? "AND (e.updated_at,e.id) < (?,?)" : "", parameters = this.cursor ? [this.projectId, this.cursor.updatedAt, this.cursor.id, bounded] : [this.projectId, bounded];
    const rows = this.db.raw.prepare(`SELECT e.id,e.kind,e.name,e.primary_artifact_id,e.updated_at,a.metadata_json,a.uri,
        EXISTS(SELECT 1 FROM relationships r WHERE r.target_entity_id=e.id AND r.type='core:contains') AS already_contained
      FROM entities e INDEXED BY idx_entities_idle_refinement_cursor JOIN artifacts a ON a.id=e.primary_artifact_id AND a.deleted_at IS NULL
      WHERE e.project_id=? AND e.lifecycle='active' AND e.primary_artifact_id IS NOT NULL
        AND e.kind NOT IN ('core:package','core:application','core:technology')
        ${whereCursor} ORDER BY e.updated_at DESC,e.id DESC LIMIT ?`).all(...parameters);
    if (!rows.length) { this.converged = true; this.persist(); return { task: "package-containment", label: "Package containment is current", examined: 0, changed: 0, converged: true }; }
    const last = rows.at(-1)!; this.cursor = { updatedAt: String(last.updated_at), id: String(last.id) };
    const packages = this.packageRows(); let changed = 0;
    for (const row of rows) {
      if (Boolean(row.already_contained)) continue;
      const metadata = JSON.parse(String(row.metadata_json)) as { relativePath?: unknown }, relativePath = normalizedPath(String(metadata.relativePath ?? row.uri)), directory = relativePath.includes("/") ? relativePath.slice(0, relativePath.lastIndexOf("/")) : "";
      const owner = packages.find(item => item.path === "." || item.path === "" || directory === item.path || directory.startsWith(`${item.path}/`));
      if (!owner || owner.id === String(row.id)) continue;
      await this.emitter.emitRelationship({ type: "core:contains", source: { entityId: owner.id }, target: { entityId: String(row.id) }, status: "inferred", confidence: .98,
        attributes: { refinement: "artifact-package-containment", relativePath }, evidence: [{ kind: "artifact", refId: String(row.primary_artifact_id), explanation: `${String(row.name)} is declared within package ${owner.path || "."}` }] });
      changed++;
    }
    if (rows.length < bounded) this.converged = true; this.persist();
    return { task: "package-containment", label: changed ? `Connected ${changed} entities to owning packages` : `Examined ${rows.length} package candidates`, examined: rows.length, changed, converged: this.converged };
  }

  private packageRows(): PackageRow[] {
    if (this.packages) return this.packages;
    this.packages = this.db.raw.prepare("SELECT id,qualified_name FROM entities WHERE project_id=? AND kind='core:package' AND lifecycle='active' ORDER BY LENGTH(COALESCE(qualified_name,'')) DESC LIMIT 2000").all(this.projectId)
      .map(row => ({ id: String(row.id), path: normalizedPath(String(row.qualified_name ?? ".")) }));
    return this.packages;
  }

  private persist(): void {
    this.db.raw.prepare(`INSERT INTO idle_refinement_state(project_id,task,cursor_updated_at,cursor_id,converged,updated_at) VALUES (?,'package-containment',?,?,?,?)
      ON CONFLICT(project_id,task) DO UPDATE SET cursor_updated_at=excluded.cursor_updated_at,cursor_id=excluded.cursor_id,converged=excluded.converged,updated_at=excluded.updated_at`)
      .run(this.projectId, this.cursor?.updatedAt ?? null, this.cursor?.id ?? null, this.converged ? 1 : 0, new Date().toISOString());
  }
}
