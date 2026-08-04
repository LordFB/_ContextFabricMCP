import { parentPort, workerData } from "node:worker_threads";
import type { ContextFabricConfig } from "./config.js";
import { JsonLogger } from "./logger.js";
import { ContextFabricRuntime } from "./runtime.js";
import { syncDependencySources } from "../plugins/dependency-sources.js";
import { syncConfiguredSources } from "../sources/configured.js";

export type ParallelSourceTask = "dependencies" | "configured";
interface Request { config: ContextFabricConfig; task: ParallelSourceTask; memoryMb: number }

const request = workerData as Request;
// TAS §121 / R-012: side lanes get their own small resource class rather than
// inheriting the main indexing worker's multi-gigabyte ceiling.
const config: ContextFabricConfig = {
  ...request.config,
  workerConcurrency: 1,
  resourcePolicy: {
    ...(request.config.resourcePolicy ?? { profile: "shadow" as const }),
    maxWorkerMemoryMb: Math.min(request.config.resourcePolicy?.maxWorkerMemoryMb ?? 256, 256),
    indexingWorkerMemoryMb: request.memoryMb
  }
};
const logger = new JsonLogger(), runtime = new ContextFabricRuntime(config, logger, undefined, { recoverInterruptedWork: false });

try {
  const result = request.task === "dependencies"
    ? await syncDependencySources(runtime, config, logger)
    : await syncConfiguredSources(runtime, config, logger);
  parentPort?.postMessage({ ok: true, result });
} catch (error) {
  parentPort?.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
} finally {
  runtime.close();
}
