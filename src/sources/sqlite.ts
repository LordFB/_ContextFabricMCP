import { DatabaseSync } from "node:sqlite";
import type { JsonObject } from "../shared/types.js";
import type { ArtifactDescriptor, ConnectionTestResult, FetchedArtifact, SourceProvider } from "./types.js";

export interface SqliteSourceConfig extends JsonObject { filePath: string; includeViews?: boolean }
export class SqliteSourceProvider implements SourceProvider<SqliteSourceConfig> {
  readonly manifest = { id: "context.source-sqlite", name: "SQLite Schema Source", version: "0.1.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "dist/sources/sqlite.js" };
  readonly sourceKind = "database"; private readonly records = new Map<string, string>();
  async testConnection(config: SqliteSourceConfig): Promise<ConnectionTestResult> { try { const db = new DatabaseSync(config.filePath, { readOnly: true }); db.close(); return { ok: true }; } catch (error) { return { ok: false, message: String(error) }; } }
  async *discover(config: SqliteSourceConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor> {
    const db = new DatabaseSync(config.filePath, { readOnly: true });
    try {
      const types = config.includeViews ? ["table", "view"] : ["table"];
      const rows = db.prepare(`SELECT name, type, sql FROM sqlite_schema WHERE type IN (${types.map(() => "?").join(",")}) AND name NOT LIKE 'sqlite_%' ORDER BY name`).all(...types);
      for (const row of rows) { signal.throwIfAborted(); const name = String(row.name), columns = db.prepare(`PRAGMA table_info(${JSON.stringify(name)})`).all();
        const content = JSON.stringify({ name, type: row.type, sql: row.sql, columns }); this.records.set(name, content);
        yield { externalId: name, uri: `sqlite://${encodeURIComponent(config.filePath)}/${encodeURIComponent(name)}`, artifactType: "database:schema-object", name, mediaType: "application/json",
          revision: String(row.sql ?? ""), metadata: { databaseType: "sqlite", objectType: String(row.type), filePath: config.filePath } }; }
    } finally { db.close(); }
  }
  async fetch(artifact: ArtifactDescriptor): Promise<FetchedArtifact> { const content = artifact.externalId ? this.records.get(artifact.externalId) : undefined; if (content === undefined) throw new Error(`Schema object not discovered: ${artifact.uri}`);
    return { descriptor: artifact, content: { type: "text", text: content }, observedAt: new Date().toISOString() }; }
  async fingerprint(artifact: ArtifactDescriptor): Promise<string | undefined> { return artifact.revision; }
}
