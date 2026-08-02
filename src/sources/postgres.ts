import { createHash } from "node:crypto";
import { Client } from "pg";
import type { JsonObject } from "../shared/types.js";
import type { ArtifactDescriptor, ConnectionTestResult, FetchedArtifact, SourceProvider } from "./types.js";

export interface PostgresSourceConfig extends JsonObject { connectionStringEnv: string; schemas?: string[]; includeSystemSchemas?: boolean; includeRowData?: boolean; statementTimeoutMs?: number }
export interface PostgresQueryResult { rows: Array<Record<string, unknown>> }
export interface PostgresClient { connect(): Promise<void>; end(): Promise<void>; query(sql: string, values?: unknown[]): Promise<PostgresQueryResult> }
export type PostgresClientFactory = (config: PostgresSourceConfig) => PostgresClient;

const catalogSql = `
SELECT table_schema AS schema_name, table_name AS object_name,
  CASE table_type WHEN 'VIEW' THEN 'view' ELSE 'table' END AS object_type
FROM information_schema.tables WHERE table_schema = ANY($1)
UNION ALL SELECT schemaname, matviewname, 'materialized-view' FROM pg_matviews WHERE schemaname = ANY($1)
UNION ALL SELECT routine_schema, routine_name, CASE routine_type WHEN 'PROCEDURE' THEN 'procedure' ELSE 'function' END FROM information_schema.routines WHERE routine_schema = ANY($1)
UNION ALL SELECT trigger_schema, trigger_name, 'trigger' FROM information_schema.triggers WHERE trigger_schema = ANY($1)
ORDER BY 1,3,2`;
const columnsSql = `SELECT table_schema AS schema_name, table_name AS object_name, column_name AS name, data_type AS type,
  CASE is_nullable WHEN 'NO' THEN 1 ELSE 0 END AS notnull, 0 AS pk, ordinal_position
FROM information_schema.columns WHERE table_schema = ANY($1) ORDER BY table_schema,table_name,ordinal_position`;
const constraintsSql = `SELECT tc.table_schema AS schema_name, tc.table_name AS object_name, tc.constraint_name AS name, tc.constraint_type AS type,
  kcu.column_name, ccu.table_schema AS referenced_schema, ccu.table_name AS referenced_table, ccu.column_name AS referenced_column
FROM information_schema.table_constraints tc LEFT JOIN information_schema.key_column_usage kcu USING (constraint_catalog,constraint_schema,constraint_name)
LEFT JOIN information_schema.constraint_column_usage ccu USING (constraint_catalog,constraint_schema,constraint_name)
WHERE tc.table_schema = ANY($1) ORDER BY tc.table_schema,tc.table_name,tc.constraint_name`;
const indexesSql = `SELECT schemaname AS schema_name, tablename AS object_name, indexname AS name, indexdef AS definition FROM pg_indexes WHERE schemaname = ANY($1) ORDER BY schemaname,tablename,indexname`;
const commentsSql = `SELECT n.nspname AS schema_name,c.relname AS object_name,obj_description(c.oid) AS comment FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY($1) AND obj_description(c.oid) IS NOT NULL`;

export class PostgresSourceProvider implements SourceProvider<PostgresSourceConfig> {
  readonly manifest = { id: "context.source-postgres", name: "PostgreSQL Schema Source", version: "0.1.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "dist/sources/postgres.js" };
  readonly sourceKind = "database"; private readonly records = new Map<string, string>();
  constructor(private readonly factory: PostgresClientFactory = config => { const connectionString = process.env[config.connectionStringEnv]; if (!connectionString) throw new Error(`PostgreSQL credential environment variable ${config.connectionStringEnv} is not set`); return new Client({ connectionString, statement_timeout: config.statementTimeoutMs ?? 10_000, application_name: "context-fabric", ssl: connectionString.includes("sslmode=disable") ? false : undefined }) as unknown as PostgresClient; }) {}
  async testConnection(config: PostgresSourceConfig, signal: AbortSignal): Promise<ConnectionTestResult> { let client: PostgresClient | undefined; try { signal.throwIfAborted(); client = this.factory(config); await client.connect(); const result = await client.query("SELECT current_database() AS database, current_setting('server_version') AS version"); return { ok: true, metadata: { database: String(result.rows[0]?.database ?? ""), version: String(result.rows[0]?.version ?? ""), rowDataEnabled: config.includeRowData === true } }; } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) }; } finally { await client?.end().catch(() => undefined); } }
  async *discover(config: PostgresSourceConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor> { signal.throwIfAborted(); const client = this.factory(config); await client.connect(); try { const schemas = config.schemas?.length ? config.schemas : config.includeSystemSchemas ? ["public", "pg_catalog", "information_schema"] : ["public"], [databaseInfo, objects, columns, constraints, indexes, comments] = await Promise.all([client.query("SELECT current_database() AS database, current_setting('server_version') AS version"), client.query(catalogSql, [schemas]), client.query(columnsSql, [schemas]), client.query(constraintsSql, [schemas]), client.query(indexesSql, [schemas]), client.query(commentsSql, [schemas])]), database = String(databaseInfo.rows[0]?.database ?? "");
      const columnsByObject = new Map<string, unknown[]>(), constraintsByObject = new Map<string, unknown[]>(), indexesByObject = new Map<string, unknown[]>(), commentsByObject = new Map<string, string>(); const key = (row: Record<string, unknown>) => `${row.schema_name}.${row.object_name}`;
      for (const row of columns.rows) { const values = columnsByObject.get(key(row)) ?? []; values.push({ name: row.name, type: row.type, notnull: Number(row.notnull), pk: Number(row.pk), ordinalPosition: Number(row.ordinal_position) }); columnsByObject.set(key(row), values); }
      for (const row of constraints.rows) { const values = constraintsByObject.get(key(row)) ?? []; values.push({ name: row.name, type: row.type, column: row.column_name, referencedSchema: row.referenced_schema, referencedTable: row.referenced_table, referencedColumn: row.referenced_column }); constraintsByObject.set(key(row), values); }
      for (const row of indexes.rows) { const values = indexesByObject.get(key(row)) ?? []; values.push({ name: row.name, definition: row.definition }); indexesByObject.set(key(row), values); }
      for (const row of comments.rows) commentsByObject.set(key(row), String(row.comment ?? ""));
      for (const row of objects.rows) { signal.throwIfAborted(); const schema = String(row.schema_name), name = String(row.object_name), type = String(row.object_type), externalId = `${schema}.${type}.${name}`, comment = commentsByObject.get(`${schema}.${name}`) ?? "", content = JSON.stringify({ database, schema, name, type, comment, columns: columnsByObject.get(`${schema}.${name}`) ?? [], constraints: constraintsByObject.get(`${schema}.${name}`) ?? [], indexes: indexesByObject.get(`${schema}.${name}`) ?? [], rowDataIndexed: false }); this.records.set(externalId, content); const revision = createHash("sha256").update(content).digest("hex"); yield { externalId, uri: `postgresql://catalog/${encodeURIComponent(database)}/${encodeURIComponent(schema)}/${encodeURIComponent(type)}/${encodeURIComponent(name)}`, artifactType: "database:schema-object", name: `${schema}.${name}`, mediaType: "application/json", revision, metadata: { databaseType: "postgresql", database, schema, objectType: type, comment, rowDataIndexed: false } }; }
    } finally { await client.end(); } }
  async fetch(artifact: ArtifactDescriptor): Promise<FetchedArtifact> { const content = artifact.externalId ? this.records.get(artifact.externalId) : undefined; if (!content) throw new Error(`PostgreSQL schema object was not discovered: ${artifact.uri}`); return { descriptor: artifact, content: { type: "text", text: content }, observedAt: new Date().toISOString() }; }
  async fingerprint(artifact: ArtifactDescriptor): Promise<string | undefined> { return artifact.revision; }
}
