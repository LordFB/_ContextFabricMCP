import path from "node:path";
import type { Plugin, PluginInitContext } from "../core/plugin.js";
import type { Artifact, Entity, EntityRef, Evidence, JsonObject, JsonValue } from "../shared/types.js";

interface RuntimeConfig extends JsonObject { retentionDays?: number; maxTraces?: number }
interface IndexedArtifact { artifact: Artifact; content?: string }
interface Span { traceId: string; id: string; parentId?: string; name: string; attributes: Record<string, JsonValue>; service?: string; firstSeenAt?: string; lastSeenAt?: string }

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9/._:-]+/g, "");
const relative = (item: IndexedArtifact) => String(item.artifact.metadata.relativePath ?? item.artifact.name ?? item.artifact.uri).replace(/\\/g, "/");
const evidence = (artifact: Artifact, explanation: string, observedAt?: string): Evidence[] => [{ kind: "runtime", refId: artifact.id, artifactFragment: { artifactId: artifact.id, locator: { type: "generic", value: "runtime sample" } }, explanation, ...(observedAt ? { observedAt } : {}) }];
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function otelValue(value: unknown): JsonValue {
  if (!object(value)) return typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null ? value : String(value);
  for (const key of ["stringValue", "intValue", "doubleValue", "boolValue"] as const) if (key in value) return otelValue(value[key]);
  if (Array.isArray(value.arrayValue)) return value.arrayValue.map(otelValue);
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}
function attributes(value: unknown): Record<string, JsonValue> {
  if (Array.isArray(value)) return Object.fromEntries(value.filter(object).map(item => [String(item.key ?? ""), otelValue(item.value)]).filter(([key]) => key));
  if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, otelValue(item)]));
  return {};
}
function isoFromNanos(value: unknown): string | undefined { if (value === undefined) return undefined; const date = new Date(Number(value) / 1_000_000); return Number.isNaN(date.valueOf()) ? undefined : date.toISOString(); }

export class RuntimeEvidencePlugin implements Plugin {
  readonly manifest = { id: "context.runtime-evidence", name: "Runtime Evidence", version: "0.1.0", apiVersion: "1", roles: ["extractor" as const, "resolver" as const], entrypoint: "dist/plugins/runtime-evidence.js" };
  private context?: PluginInitContext;
  async initialize(context: PluginInitContext): Promise<void> { this.context = context; }
  async start(): Promise<void> {
    const ctx = this.context; if (!ctx) throw new Error("Plugin was not initialized");
    const entities = await ctx.services.entities.list(), runtime = new Map<string, EntityRef>(), config = ctx.config as RuntimeConfig;
    const retention = { days: Number(config.retentionDays ?? 30), maxTraces: Number(config.maxTraces ?? 1000) };
    const resolve = async (hints: string[], artifact: Artifact, kind = "core:runtime-operation"): Promise<EntityRef> => {
      for (const hint of hints.filter(Boolean)) {
        const key = normalize(hint), matches = entities.filter(entity => {
          const values = [entity.name, entity.qualifiedName ?? "", String(entity.attributes.path ?? ""), String(entity.attributes.route ?? "")];
          return values.some(value => normalize(value) === key || normalize(value).endsWith(key));
        });
        if (matches.length === 1) return { id: matches[0]!.id };
      }
      const name = hints.find(Boolean) ?? "Runtime operation", key = `${kind}:${normalize(name)}`, cached = runtime.get(key); if (cached) return cached;
      const ref = await ctx.services.emit.emitEntity({ kind, name, qualifiedName: `runtime://${name}`, identity: { strategy: "semantic", scope: ctx.project.id, key }, attributes: { runtimeOnly: true }, evidence: evidence(artifact, `Runtime identity ${name}`), confidence: 0.9 }); runtime.set(key, ref); return ref;
    };
    const emitEdge = async (artifact: Artifact, traceId: string, name: string, source: EntityRef, target: EntityRef, type: string, count = 1, firstSeenAt?: string, lastSeenAt?: string, metadata: JsonObject = {}): Promise<void> => {
      const ev = evidence(artifact, `${count} runtime sample(s) in trace ${traceId}`, lastSeenAt);
      const observation = await ctx.services.emit.emitObservation({ type: "context.runtime:edge", subject: { entityId: source.id }, predicate: type, object: { entityId: target.id }, evidence: ev, confidence: 1, deterministic: false, metadata: { traceId, sampleCount: count, ...metadata } });
      await ctx.services.emit.emitRelationship({ type, source: { entityId: source.id }, target: { entityId: target.id }, status: "observed", confidence: 1, evidence: [{ kind: "observation", refId: observation.id, explanation: "Aggregated runtime observation" }, ...ev], attributes: { runtimeObserved: true, sampleCount: count, lastTraceId: traceId, ...metadata } });
      await ctx.services.emit.emitRuntimeAggregate({ traceId, name, sourceEntityId: source.id, targetEntityId: target.id, relationshipType: type, sampleCount: count,
        ...(firstSeenAt ? { firstSeenAt } : {}), ...(lastSeenAt ? { lastSeenAt } : {}), representativeArtifactId: artifact.id, attributes: metadata, retention });
    };
    for await (const item of ctx.services.artifacts.scan()) if (item.content) {
      const filename = relative(item).toLowerCase();
      if (/\.har$/.test(filename)) await this.har(item, resolve, emitEdge);
      else if (/coverage.*\.json$/.test(filename)) await this.coverage(item, resolve, ctx);
      else if (/playwright|trace\.jsonl?$/.test(filename)) await this.playwright(item, resolve, emitEdge);
      else if (/\.log$|\.sql$/.test(filename)) await this.logs(item, resolve, emitEdge);
      else if (/otel|opentelemetry|trace/.test(filename) || item.content.includes("resourceSpans")) await this.otel(item, resolve, emitEdge);
    }
  }

  private async otel(item: IndexedArtifact, resolve: (h: string[], a: Artifact, k?: string) => Promise<EntityRef>, emit: (...args: [Artifact, string, string, EntityRef, EntityRef, string, number?, string?, string?, JsonObject?]) => Promise<void>): Promise<void> {
    let payload: unknown; try { payload = JSON.parse(item.content!); } catch { return; } if (!object(payload)) return;
    const spans: Span[] = [], roots = Array.isArray(payload.resourceSpans) ? payload.resourceSpans : [{ scopeSpans: [{ spans: Array.isArray(payload.spans) ? payload.spans : [] }] }];
    for (const resource of roots.filter(object)) {
      const resourceAttributes = attributes(object(resource.resource) ? resource.resource.attributes : undefined), service = String(resourceAttributes["service.name"] ?? "");
      const scopes = (Array.isArray(resource.scopeSpans) ? resource.scopeSpans : Array.isArray(resource.instrumentationLibrarySpans) ? resource.instrumentationLibrarySpans : []).filter(object);
      for (const scope of scopes) for (const raw of (Array.isArray(scope.spans) ? scope.spans : []).filter(object)) { const firstSeenAt = isoFromNanos(raw.startTimeUnixNano ?? raw.start_time_unix_nano), lastSeenAt = isoFromNanos(raw.endTimeUnixNano ?? raw.end_time_unix_nano);
        spans.push({ traceId: String(raw.traceId ?? raw.trace_id ?? "trace"), id: String(raw.spanId ?? raw.span_id ?? raw.name ?? spans.length), ...(raw.parentSpanId || raw.parent_span_id ? { parentId: String(raw.parentSpanId ?? raw.parent_span_id) } : {}), name: String(raw.name ?? "span"), attributes: attributes(raw.attributes), ...(service ? { service } : {}), ...(firstSeenAt ? { firstSeenAt } : {}), ...(lastSeenAt ? { lastSeenAt } : {}) }); }
    }
    const refs = new Map<string, EntityRef>(); for (const span of spans) refs.set(span.id, await resolve([String(span.attributes["context.entity.name"] ?? ""), String(span.attributes["code.function.name"] ?? ""), String(span.attributes["http.route"] ?? ""), span.name, span.service ?? ""], item.artifact));
    for (const span of spans) {
      const current = refs.get(span.id)!; if (span.parentId && refs.has(span.parentId)) await emit(item.artifact, span.traceId, span.name, refs.get(span.parentId)!, current, "core:observed-call", 1, span.firstSeenAt, span.lastSeenAt, { format: "opentelemetry", spanId: span.id });
      const statement = String(span.attributes["db.statement"] ?? ""), table = String(span.attributes["db.collection.name"] ?? statement.match(/\b(?:from|into|update)\s+["`[]?([\w.-]+)/i)?.[1] ?? "");
      if (table) { const target = await resolve([table], item.artifact, "core:table"), verb = String(span.attributes["db.operation.name"] ?? statement.split(/\s+/)[0] ?? "").toLowerCase(), type = /select|read/.test(verb) ? "core:reads" : "core:writes"; await emit(item.artifact, span.traceId, `${verb} ${table}`, current, target, type, 1, span.firstSeenAt, span.lastSeenAt, { format: "opentelemetry", dbOperation: verb }); }
      const destination = String(span.attributes["messaging.destination.name"] ?? ""), operation = String(span.attributes["messaging.operation.name"] ?? "").toLowerCase();
      if (destination) { const target = await resolve([destination], item.artifact, "core:event"), type = /publish|send/.test(operation) ? "core:publishes" : "core:consumes"; await emit(item.artifact, span.traceId, `${operation} ${destination}`, current, target, type, 1, span.firstSeenAt, span.lastSeenAt, { format: "opentelemetry" }); }
    }
  }

  private async har(item: IndexedArtifact, resolve: (h: string[], a: Artifact, k?: string) => Promise<EntityRef>, emit: (...args: [Artifact, string, string, EntityRef, EntityRef, string, number?, string?, string?, JsonObject?]) => Promise<void>): Promise<void> {
    let payload: unknown; try { payload = JSON.parse(item.content!); } catch { return; } const entries = object(payload) && object(payload.log) && Array.isArray(payload.log.entries) ? payload.log.entries.filter(object) : [];
    for (const [index, entry] of entries.entries()) { const request = object(entry.request) ? entry.request : {}, url = String(request.url ?? ""), method = String(request.method ?? "GET"), pathname = (() => { try { return new URL(url).pathname; } catch { return url; } })(), source = await resolve([String(entry.pageref ?? "Browser")], item.artifact, "core:browser-session"), target = await resolve([`${method} ${pathname}`, pathname, url], item.artifact, "core:endpoint"); await emit(item.artifact, `har:${String(entry.pageref ?? item.artifact.id)}`, `${method} ${pathname}`, source, target, "core:observed-call", 1, String(entry.startedDateTime ?? "") || undefined, String(entry.startedDateTime ?? "") || undefined, { format: "har", status: Number(object(entry.response) ? entry.response.status ?? 0 : 0), durationMs: Number(entry.time ?? 0), sequence: index }); }
  }

  private async coverage(item: IndexedArtifact, resolve: (h: string[], a: Artifact, k?: string) => Promise<EntityRef>, ctx: PluginInitContext): Promise<void> {
    let payload: unknown; try { payload = JSON.parse(item.content!); } catch { return; } if (!object(payload)) return;
    for (const [file, record] of Object.entries(payload)) if (object(record)) { const target = await resolve([file, path.basename(file)], item.artifact), counts = object(record.s) ? Object.values(record.s).map(Number) : [], covered = counts.filter(value => value > 0).length, total = counts.length; await ctx.services.emit.emitObservation({ type: "context.runtime:coverage", subject: { entityId: target.id }, predicate: "covered", object: { covered, total, percentage: total ? covered / total * 100 : 0 }, evidence: evidence(item.artifact, `Coverage sample for ${file}`), confidence: 1, deterministic: false, metadata: { format: "istanbul" } }); }
  }

  private async playwright(item: IndexedArtifact, resolve: (h: string[], a: Artifact, k?: string) => Promise<EntityRef>, emit: (...args: [Artifact, string, string, EntityRef, EntityRef, string, number?, string?, string?, JsonObject?]) => Promise<void>): Promise<void> {
    const records = item.content!.trim().split(/\r?\n/).flatMap(line => { try { const value = JSON.parse(line) as unknown; return object(value) ? [value] : []; } catch { return []; } }); let previous: EntityRef | undefined;
    for (const [index, record] of records.entries()) { const name = String(record.apiName ?? record.method ?? record.type ?? `step-${index}`), current = await resolve([name], item.artifact, "core:test-action"); if (previous) await emit(item.artifact, String(record.traceId ?? `playwright:${item.artifact.id}`), name, previous, current, "core:observed-call", 1, String(record.startTime ?? "") || undefined, String(record.endTime ?? "") || undefined, { format: "playwright", sequence: index }); previous = current; }
  }

  private async logs(item: IndexedArtifact, resolve: (h: string[], a: Artifact, k?: string) => Promise<EntityRef>, emit: (...args: [Artifact, string, string, EntityRef, EntityRef, string, number?, string?, string?, JsonObject?]) => Promise<void>): Promise<void> {
    for (const [index, line] of item.content!.split(/\r?\n/).entries()) { if (!line.trim()) continue; let record: Record<string, unknown> = {}; try { const parsed = JSON.parse(line) as unknown; if (object(parsed)) record = parsed; } catch { /* text log */ }
      const statement = String(record.sql ?? record.statement ?? line), match = statement.match(/\b(select|insert|update|delete)\b[\s\S]*?\b(?:from|into|update)\s+["`[]?([\w.-]+)/i);
      if (match) { const source = await resolve([String(record.service ?? "SQL session")], item.artifact, "core:runtime-operation"), target = await resolve([match[2]!], item.artifact, "core:table"), type = match[1]!.toLowerCase() === "select" ? "core:reads" : "core:writes"; await emit(item.artifact, String(record.traceId ?? `sql:${item.artifact.id}`), `${match[1]} ${match[2]}`, source, target, type, Number(record.count ?? 1), String(record.timestamp ?? "") || undefined, String(record.timestamp ?? "") || undefined, { format: "sql-log", sequence: index }); continue; }
      if (record.source && record.target) { const source = await resolve([String(record.source)], item.artifact), target = await resolve([String(record.target)], item.artifact), relation = String(record.relationship ?? "observed-call"), type = relation.includes(":") ? relation : `core:${relation}`; await emit(item.artifact, String(record.traceId ?? `log:${item.artifact.id}`), String(record.name ?? relation), source, target, type, Number(record.count ?? 1), String(record.timestamp ?? "") || undefined, String(record.timestamp ?? "") || undefined, { format: "application-log", sequence: index }); }
    }
  }
}
