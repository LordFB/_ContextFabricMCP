import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { ContextFabricRuntime } from "../core/runtime.js";

const artifacts = Math.max(1, Number(process.argv[2] ?? 250_000));
const entities = Math.max(1, Number(process.argv[3] ?? 1_000_000));
const relationships = Math.max(1, Number(process.argv[4] ?? 1_000_000));
const keep = process.argv.includes("--keep"), root = await mkdtemp(path.join(process.cwd(), ".context-fabric-large-index-"));
const runtime = new ContextFabricRuntime({ project: { id: "large-index", name: "Large Index", rootPath: root }, dataDir: path.join(root, "data"), workerConcurrency: 4, pluginConfig: {} });
const db = runtime.database.raw, now = new Date().toISOString(), empty = "{}", evidence = "[]", producer = JSON.stringify({ pluginId: "context.benchmark", pluginVersion: "1", component: "extractor" });

function batches(total: number, size: number, work: (start: number, end: number) => void): void {
  for (let start = 0; start < total; start += size) { db.exec("BEGIN IMMEDIATE"); try { work(start, Math.min(total, start + size)); db.exec("COMMIT"); } catch (error) { try { db.exec("ROLLBACK"); } catch { /* SQLite may auto-rollback a failed batch. */ } throw error; } }
}

const started = performance.now(), rss = process.memoryUsage().rss;
try {
  const insertSource = db.prepare("INSERT INTO sources(id,project_id,provider_id,kind,name,config_ref,status,metadata_json,created_at,updated_at) VALUES (?,?,?,?,?,?,'ready','{}',?,?)");
  for (const [id, kind] of [["source-files", "filesystem"], ["source-docs", "http"], ["source-runtime", "opentelemetry"]] as const) insertSource.run(id, "large-index", `context.benchmark-${kind}`, kind, `Benchmark ${kind}`, id, now, now);
  const insertArtifact = db.prepare("INSERT INTO artifacts(id,project_id,source_id,artifact_type,uri,name,metadata_json,discovered_at) VALUES (?,'large-index',?,'core:text',?,?,?,?)");
  batches(artifacts, 10_000, (start, end) => { for (let index = start; index < end; index++) { const id = `artifact-${index.toString().padStart(8, "0")}`, source = index % 20 === 0 ? "source-docs" : index % 50 === 0 ? "source-runtime" : "source-files"; insertArtifact.run(id, source, `benchmark:///artifact/${index}`, `artifact-${index}.txt`, empty, now); } });
  const insertEntity = db.prepare("INSERT INTO entities(id,project_id,kind,name,qualified_name,canonical_key,attributes_json,provenance_json,confidence,lifecycle,created_at,updated_at) VALUES (?,'large-index','core:benchmark-symbol',?,?,?,?,?,1,'active',?,?)");
  batches(entities, 10_000, (start, end) => { for (let index = start; index < end; index++) { const id = `entity-${index.toString().padStart(8, "0")}`, name = `benchmarkSymbol${index}`; insertEntity.run(id, name, `benchmark/module-${index % artifacts}#${name}`, name, empty, evidence, now, now); } });
  const insertRelationship = db.prepare("INSERT INTO relationships(id,project_id,type,source_entity_id,target_entity_id,attributes_json,confidence,status,evidence_json,producer_json,created_at,updated_at) VALUES (?,'large-index','core:depends-on',?,?,?,1,'observed',?,?,?,?)");
  batches(relationships, 10_000, (start, end) => { for (let index = start; index < end; index++) insertRelationship.run(`relationship-${index.toString().padStart(8, "0")}`, `entity-${(index % entities).toString().padStart(8, "0")}`, `entity-${((index * 17 + 1) % entities).toString().padStart(8, "0")}`, empty, evidence, producer, now, now); });
  const ingestMs = performance.now() - started, latencies: number[] = [], query = db.prepare("SELECT target_entity_id FROM relationships WHERE source_entity_id=? LIMIT 100");
  for (let index = 0; index < 200; index++) { const before = performance.now(); query.all(`entity-${((index * 7919) % entities).toString().padStart(8, "0")}`); latencies.push(performance.now() - before); }
  latencies.sort((a, b) => a - b); const incrementalStart = performance.now(); db.prepare("UPDATE artifacts SET revision='2', observed_at=? WHERE id='artifact-00000000'").run(new Date().toISOString()); const incrementalMs = performance.now() - incrementalStart;
  const searchLatencies: number[] = [], contextLatencies: number[] = []; for (let index = 0; index < 20; index++) { const before = performance.now(); await runtime.knowledge.search({ text: `benchmarkSymbol${(index * 7919) % entities}`, limit: 10, semantic: false }); searchLatencies.push(performance.now() - before); } for (let index = 0; index < 10; index++) { const before = performance.now(); await runtime.knowledge.context({ query: `benchmarkSymbol${(index * 7919) % entities}`, mode: "compact" }); contextLatencies.push(performance.now() - before); } searchLatencies.sort((a, b) => a - b); contextLatencies.sort((a, b) => a - b);
  console.log(JSON.stringify({ dataset: { artifacts, entities, relationships, sources: 3 }, ingestMs: Math.round(ingestMs), incrementalMs: Number(incrementalMs.toFixed(3)), graphQueryP95Ms: Number((latencies[Math.floor(latencies.length * .95)] ?? 0).toFixed(3)), searchP95Ms: Number((searchLatencies[Math.floor(searchLatencies.length * .95)] ?? 0).toFixed(3)), contextP95Ms: Number((contextLatencies[Math.floor(contextLatencies.length * .95)] ?? 0).toFixed(3)), rssGrowthMb: Math.round((process.memoryUsage().rss - rss) / 1024 / 1024), diagnostics: runtime.maintenance.diagnostics(), retainedAt: keep ? root : undefined }, null, 2));
} finally { runtime.close(); if (!keep) await rm(root, { recursive: true, force: true }); }
