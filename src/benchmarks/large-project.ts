import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ContextFabricRuntime } from "../core/runtime.js";
import { JsonLogger } from "../core/logger.js";
import { FilesystemIndexer } from "../plugins/filesystem.js";

const count = Math.max(100, Number(process.argv[2] ?? 1000)), root = await mkdtemp(path.join(process.cwd(), ".context-fabric-benchmark-")), source = path.join(root, "src"); await mkdir(source, { recursive: true });
await Promise.all(Array.from({ length: count }, (_, index) => writeFile(path.join(source, `module-${index}.ts`), `export function benchmarkSymbol${index}(value:number){return value+${index}}\n`)));
const runtime = new ContextFabricRuntime({ project: { id: "benchmark", name: "Benchmark", rootPath: root }, dataDir: path.join(root, ".context-fabric", "data"), workerConcurrency: 4, pluginConfig: {} }), indexer = new FilesystemIndexer(runtime, root, new JsonLogger(() => undefined)), memory = process.memoryUsage().rss, started = performance.now();
try { const result = await indexer.sync(), fullMs = performance.now() - started; const warmStarted = performance.now(), warmResult = await indexer.sync(), warmMs = performance.now() - warmStarted; await writeFile(path.join(source, "module-0.ts"), "export function benchmarkSymbol0(value:number){return value+1}\n"); const incrementalStarted = performance.now(); await indexer.indexFile(path.join(source, "module-0.ts")); const incrementalMs = performance.now() - incrementalStarted; console.log(JSON.stringify({ files: count, result, fullMs: Math.round(fullMs), warmResult, warmMs: Math.round(warmMs), incrementalMs: Math.round(incrementalMs), rssGrowthMb: Math.round((process.memoryUsage().rss - memory) / 1024 / 1024), diagnostics: runtime.maintenance.diagnostics() }, null, 2)); }
finally { indexer.close(); runtime.close(); await rm(root, { recursive: true, force: true }); }
