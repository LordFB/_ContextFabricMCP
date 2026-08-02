import { parse as parseYaml } from "yaml";
import type { Plugin, PluginInitContext } from "../core/plugin.js";
import type { Artifact, Evidence, JsonObject } from "../shared/types.js";

function evidence(artifact: Artifact, explanation: string): Evidence[] { return [{ kind: "artifact", artifactFragment: { artifactId: artifact.id, locator: { type: "generic", value: "whole artifact" } }, explanation }]; }

export class StructuredSourceExtractorPlugin implements Plugin {
  readonly manifest = { id: "context.structured-sources", name: "Structured Source Extractors", version: "0.1.0", apiVersion: "1",
    roles: ["extractor" as const], entrypoint: "dist/plugins/structured-sources.js" };
  private context?: PluginInitContext;
  async initialize(context: PluginInitContext): Promise<void> { this.context = context; }
  async start(): Promise<void> {
    const ctx = this.context; if (!ctx) throw new Error("Plugin was not initialized");
    for await (const item of ctx.services.artifacts.scan({ artifactTypes: ["api:openapi", "api:graphql", "database:schema-object", "confluence:page", "http:html", "http:document", "mcp:resource"] })) {
      if (!item.content) continue;
      if (item.artifact.artifactType === "api:openapi") await this.openApi(item.artifact, item.content, ctx);
      else if (item.artifact.artifactType === "api:graphql") await this.graphql(item.artifact, item.content, ctx);
      else if (item.artifact.artifactType === "database:schema-object") await this.database(item.artifact, item.content, ctx);
      else if (["confluence:page", "http:html", "http:document", "mcp:resource"].includes(item.artifact.artifactType)) await this.documentation(item.artifact, item.content, ctx);
    }
  }
  private async documentation(artifact: Artifact, content: string, ctx: PluginInitContext): Promise<void> {
    const text = content.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    await ctx.services.emit.emitEntity({ kind: "core:documentation", name: artifact.name ?? artifact.uri, qualifiedName: artifact.uri,
      identity: { strategy: artifact.externalId ? "external" : "artifact-local", scope: artifact.sourceId, key: artifact.externalId ?? artifact.uri },
      primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: "document" } }, attributes: { excerpt: text.slice(0, 500), sourceKind: artifact.artifactType },
      evidence: evidence(artifact, "Document acquired from configured source"), confidence: 1 });
  }
  private async openApi(artifact: Artifact, content: string, ctx: PluginInitContext): Promise<void> {
    let document: Record<string, unknown>; try { document = parseYaml(content) as Record<string, unknown>; } catch { return; }
    const paths = document.paths as Record<string, Record<string, JsonObject>> | undefined;
    for (const [route, operations] of Object.entries(paths ?? {})) for (const [method, operation] of Object.entries(operations ?? {})) {
      if (!["get", "post", "put", "patch", "delete", "head", "options"].includes(method.toLowerCase())) continue;
      await ctx.services.emit.emitEntity({ kind: "core:endpoint", name: `${method.toUpperCase()} ${route}`, qualifiedName: `${method.toUpperCase()} ${route}`,
        identity: { strategy: "external", scope: artifact.sourceId, key: `${method.toUpperCase()} ${route}` }, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: `paths.${route}.${method}` } },
        attributes: { method: method.toUpperCase(), routePath: route, operationId: operation.operationId ?? null, summary: operation.summary ?? null, source: "openapi" },
        evidence: evidence(artifact, "OpenAPI path operation"), confidence: 1 });
    }
  }
  private async graphql(artifact: Artifact, content: string, ctx: PluginInitContext): Promise<void> {
    let definitions: Array<{ kind: string; name: string; fields: string[] }> = [];
    try {
      const payload = JSON.parse(content) as { data?: { __schema?: { types?: Array<{ kind: string; name: string; fields?: Array<{ name: string }> }> } } };
      definitions = (payload.data?.__schema?.types ?? []).filter(type => type.name && !type.name.startsWith("__")).map(type => ({ kind: type.kind, name: type.name, fields: type.fields?.map(field => field.name) ?? [] }));
    } catch {
      definitions = [...content.matchAll(/\b(type|interface|input|enum)\s+([A-Za-z_]\w*)\s*(?:[^\{]*\{([\s\S]*?)\})?/g)].map(match => ({ kind: match[1]!, name: match[2]!, fields: [...(match[3] ?? "").matchAll(/^\s*([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*:/gm)].map(field => field[1]!) }));
    }
    for (const definition of definitions) {
      const type = await ctx.services.emit.emitEntity({ kind: "graphql:type", name: definition.name, qualifiedName: definition.name,
        identity: { strategy: "external", scope: artifact.sourceId, key: `${definition.kind}:${definition.name}` }, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: `${definition.kind} ${definition.name}` } },
        attributes: { graphqlKind: definition.kind, fields: definition.fields }, evidence: evidence(artifact, "GraphQL schema definition"), confidence: 1 });
      if (definition.name === "Query" || definition.name === "Mutation") for (const field of definition.fields) await ctx.services.emit.emitEntity({ kind: "core:endpoint", name: `${definition.name}.${field}`,
        identity: { strategy: "external", scope: artifact.sourceId, key: `${definition.name}.${field}` }, attributes: { protocol: "graphql", operationType: definition.name.toLowerCase(), field },
        evidence: evidence(artifact, "GraphQL root operation"), confidence: 1, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: `${definition.name}.${field}` } } });
      void type;
    }
  }
  private async database(artifact: Artifact, content: string, ctx: PluginInitContext): Promise<void> {
    const record = JSON.parse(content) as { database?: string; schema?: string; name: string; type: string; comment?: string; columns?: Array<{ name: string; type: string; notnull?: number; pk?: number }>; constraints?: Array<{ name?: string; type?: string; column?: string; referencedSchema?: string; referencedTable?: string; referencedColumn?: string }>; indexes?: Array<{ name?: string; definition?: string }>; rowDataIndexed?: boolean };
    const qualified = record.schema ? `${record.schema}.${record.name}` : record.name, kind = record.type === "view" ? "core:view" : record.type === "materialized-view" ? "core:materialized-view" : record.type === "procedure" ? "core:procedure" : record.type === "function" ? "core:function" : record.type === "trigger" ? "core:trigger" : "core:table";
    const table = await ctx.services.emit.emitEntity({ kind, name: record.name, qualifiedName: qualified,
      identity: { strategy: "external", scope: artifact.sourceId, key: `${record.type}:${qualified}` }, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: "schema object" } },
      attributes: { databaseType: artifact.metadata.databaseType ?? "unknown", database: record.database ?? artifact.metadata.database ?? null, objectType: record.type, schema: record.schema ?? null, comment: record.comment ?? null, rowDataIndexed: record.rowDataIndexed === true }, evidence: evidence(artifact, "Database catalog introspection"), confidence: 1 });
    for (const column of record.columns ?? []) {
      const columnRef = await ctx.services.emit.emitEntity({ kind: "core:column", name: column.name, qualifiedName: `${qualified}.${column.name}`,
        identity: { strategy: "external", scope: artifact.sourceId, key: `${qualified}.${column.name}` }, attributes: { dataType: column.type, nullable: !column.notnull, primaryKey: Boolean(column.pk) },
        evidence: evidence(artifact, "Database catalog column"), confidence: 1, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: `column ${column.name}` } } });
      await ctx.services.emit.emitRelationship({ type: "core:contains", source: { entityId: table.id }, target: { entityId: columnRef.id }, status: "observed", evidence: evidence(artifact, "Table contains catalog column"), confidence: 1 });
    }
    for (const constraint of record.constraints ?? []) { const name = constraint.name ?? `${record.name}-${constraint.type ?? "constraint"}`, ref = await ctx.services.emit.emitEntity({ kind: "core:constraint", name, qualifiedName: `${qualified}.${name}`, identity: { strategy: "external", scope: artifact.sourceId, key: `constraint:${qualified}.${name}` }, attributes: { constraintType: constraint.type ?? "unknown", column: constraint.column ?? null, referencedSchema: constraint.referencedSchema ?? null, referencedTable: constraint.referencedTable ?? null, referencedColumn: constraint.referencedColumn ?? null }, evidence: evidence(artifact, "Database catalog constraint"), confidence: 1, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: `constraint ${name}` } } }); await ctx.services.emit.emitRelationship({ type: "core:contains", source: { entityId: table.id }, target: { entityId: ref.id }, status: "observed", evidence: evidence(artifact, "Schema object contains constraint"), confidence: 1 }); if (constraint.referencedTable) { const targetQualified = constraint.referencedSchema ? `${constraint.referencedSchema}.${constraint.referencedTable}` : constraint.referencedTable, target = await ctx.services.emit.emitEntity({ kind: "core:table", name: constraint.referencedTable, qualifiedName: targetQualified, identity: { strategy: "external", scope: artifact.sourceId, key: `table:${targetQualified}` }, attributes: { databaseType: artifact.metadata.databaseType ?? "unknown", schema: constraint.referencedSchema ?? null }, evidence: evidence(artifact, "Foreign-key target named by catalog"), confidence: 1 }); await ctx.services.emit.emitRelationship({ type: "core:references", source: { entityId: table.id }, target: { entityId: target.id }, status: "observed", evidence: evidence(artifact, "Database foreign-key constraint"), attributes: { constraint: name, column: constraint.column ?? null, referencedColumn: constraint.referencedColumn ?? null }, confidence: 1 }); } }
    for (const index of record.indexes ?? []) { const name = index.name ?? `${record.name}-index`, ref = await ctx.services.emit.emitEntity({ kind: "core:index", name, qualifiedName: `${qualified}.${name}`, identity: { strategy: "external", scope: artifact.sourceId, key: `index:${qualified}.${name}` }, attributes: { definition: index.definition ?? "" }, evidence: evidence(artifact, "Database catalog index"), confidence: 1, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: `index ${name}` } } }); await ctx.services.emit.emitRelationship({ type: "core:contains", source: { entityId: table.id }, target: { entityId: ref.id }, status: "observed", evidence: evidence(artifact, "Schema object contains index"), confidence: 1 }); }
  }
}
