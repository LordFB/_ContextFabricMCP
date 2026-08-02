import type { Plugin, PluginInitContext } from "../core/plugin.js";
import type { Entity, Evidence } from "../shared/types.js";

const SUFFIXES = new Set(["service", "repository", "repo", "controller", "handler", "model", "dto", "schema", "client", "gateway", "adapter", "entity", "record", "table", "type", "interface"]);
const GENERIC = new Set(["app", "application", "index", "main", "data", "api", "route", "page", "component", "service", "repository", "model", "config", "test", "default"]);

function words(name: string): string[] {
  const value = name.replace(/^(GET|POST|PUT|PATCH|DELETE|ANY)\s+/i, "").replace(/\[[^\]]+\]/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^A-Za-z0-9]+/g, " ").trim().toLowerCase();
  const tokens = value.split(/\s+/).filter(Boolean); while (tokens.length > 1 && SUFFIXES.has(tokens.at(-1)!)) tokens.pop();
  return tokens.map(token => token.length > 4 && token.endsWith("ies") ? `${token.slice(0, -3)}y` : token.length > 3 && token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token);
}
function key(entity: Entity): string | undefined { const normalized = words(entity.name).join(" "); return normalized.length >= 3 && !GENERIC.has(normalized) ? normalized : undefined; }
function layer(kind: string): "code" | "api" | "data" | "docs" | "ui" | "other" {
  if (kind === "core:endpoint" || kind.startsWith("graphql:")) return "api";
  if (kind === "core:table" || kind === "core:column" || kind.startsWith("prisma:")) return "data";
  if (kind === "core:documentation") return "docs"; if (kind === "core:component") return "ui";
  if (["core:class", "core:interface", "core:type", "core:function", "core:service"].includes(kind)) return "code"; return "other";
}
function title(value: string): string { return value.split(" ").map(word => `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`).join(" "); }
function entityEvidence(entity: Entity): Evidence[] {
  const evidence = entity.provenance.flatMap(item => item.evidence); if (evidence.length) return evidence;
  return entity.primaryArtifactId ? [{ kind: "artifact", refId: entity.primaryArtifactId, explanation: "Entity source artifact" }] : [];
}

export class DomainResolverPlugin implements Plugin {
  readonly manifest = { id: "context.domain-resolver", name: "Cross-source Domain Resolver", version: "0.1.0", apiVersion: "1",
    roles: ["resolver" as const, "enricher" as const], entrypoint: "dist/plugins/domain-resolver.js" };
  private context?: PluginInitContext;
  async initialize(context: PluginInitContext): Promise<void> { this.context = context; }
  async start(): Promise<void> {
    const ctx = this.context; if (!ctx) throw new Error("Plugin was not initialized");
    const entities = await ctx.services.entities.list(), artifacts = await ctx.services.artifacts.list({ artifactTypes: ["confluence:page", "http:html", "http:document", "mcp:resource"] }), annotations = await ctx.services.annotations.list();
    const rejected = new Set(annotations.filter(item => item.type === "reject-concept-name" && typeof item.value === "string" && item.target && typeof item.target === "object" && "entityId" in item.target)
      .map(item => `${String((item.target as { entityId: string }).entityId)}:${String(item.value).toLowerCase()}`));
    const groups = new Map<string, Entity[]>();
    for (const entity of entities) { const normalized = key(entity); if (!normalized || layer(entity.kind) === "other") continue; const group = groups.get(normalized) ?? []; group.push(entity); groups.set(normalized, group); }
    let emitted = 0;
    for (const [normalized, candidates] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
      const layers = new Set(candidates.map(entity => layer(entity.kind))); if (candidates.length < 2) continue;
      if (layers.size < 2) {
        if (emitted < 250) await ctx.services.emit.emitGap({ type: "ambiguous-identity", title: `Ambiguous concept candidate: ${title(normalized)}`,
          description: "Name agreement exists within one technical layer only; automatic concept creation was withheld.", targetRefs: candidates.map(entity => ({ kind: "entity", id: entity.id })),
          evidence: candidates.flatMap(entityEvidence).slice(0, 20), priority: 30, confidence: 0.55 });
        continue;
      }
      if (emitted++ >= 250) break;
      const exactNames = new Set(candidates.map(entity => words(entity.name).join(" "))).size === 1;
      const hasSchema = layers.has("data") && (layers.has("api") || layers.has("code")); const confidence = hasSchema ? 0.96 : exactNames ? 0.92 : 0.86;
      const method = hasSchema ? "schema" as const : exactNames ? "structural" as const : "naming" as const;
      const concept = await ctx.services.emit.emitConcept({ conceptType: "domain", name: title(normalized), aliases: [...new Set(candidates.map(entity => entity.name))], confidence,
        attributes: { layers: [...layers], categoricalConfidence: hasSchema ? "strong structural match" : exactNames ? "cross-layer exact name" : "naming convention" },
        evidence: candidates.flatMap(entityEvidence).slice(0, 50) });
      for (const entity of candidates) {
        if (rejected.has(`${entity.id}:${normalized}`)) continue;
        const evidence = entityEvidence(entity); if (!evidence.length) continue;
        await ctx.services.emit.emitConceptMapping({ entityId: entity.id, conceptId: concept.id, type: layer(entity.kind) === "docs" ? "documents" : ["code", "ui"].includes(layer(entity.kind)) ? "implements" : "represents",
          confidence, evidence, method });
      }
      for (const item of artifacts.filter(item => item.content && ["confluence:page", "http:html", "http:document", "mcp:resource"].includes(item.artifact.artifactType) && new RegExp(`\\b${normalized.replace(/ /g, "\\s+")}s?\\b`, "i").test(item.content!))) {
        const docs = entities.filter(entity => entity.kind === "core:documentation" && entity.primaryArtifactId === item.artifact.id);
        for (const doc of docs) await ctx.services.emit.emitConceptMapping({ entityId: doc.id, conceptId: concept.id, type: "documents", confidence: 0.9,
          evidence: [{ kind: "artifact", refId: item.artifact.id, explanation: `Documentation explicitly mentions ${title(normalized)}` }], method: "semantic" });
      }
    }
  }
}
