import { parentPort, workerData } from "node:worker_threads";
import type { ContextFabricConfig } from "./config.js";
import { ContextFabricRuntime } from "./runtime.js";
import { JsonLogger } from "./logger.js";
import { IndexingCoordinator } from "./indexing.js";
import { materializeActivity } from "./live.js";

interface Request { config: ContextFabricConfig; rootPath: string; action: "sync" | "reindex-artifact" | "reindex-source" | "rebuild"; id?: string }
const request = workerData as Request, runtime = new ContextFabricRuntime(request.config, new JsonLogger()), coordinator = new IndexingCoordinator(runtime, request.rootPath, new JsonLogger(), activity => parentPort?.postMessage({ type: "activity", activity: materializeActivity(activity) }));
try {
  const result = request.action === "sync" ? await coordinator.sync() : request.action === "reindex-artifact" ? await coordinator.reindexArtifact(String(request.id)) : request.action === "reindex-source" ? await coordinator.reindexSource(String(request.id)) : await coordinator.rebuild();
  parentPort?.postMessage({ ok: true, result });
} catch (error) { parentPort?.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) }); }
finally { coordinator.close(); runtime.close(); }
