import path from "node:path";
import type { ContextFabricConfig } from "../core/config.js";
import { JsonLogger, type Logger } from "../core/logger.js";
import type { ContextFabricRuntime } from "../core/runtime.js";
import { FilesystemIndexer, type SyncResult } from "./filesystem.js";

// FR-034 / R-049: only explicitly configured roots are indexed, each with a
// hard file ceiling. No discovered dependency recursively opts in another root.
export async function syncDependencySources(runtime: ContextFabricRuntime, config: ContextFabricConfig, logger: Logger = new JsonLogger()): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  for (const source of config.dependencySources ?? []) { if (!source.enabled) continue; const root = path.resolve(config.project.rootPath, source.path), indexer = new FilesystemIndexer(runtime, root, logger, { sourceKind: "dependency", logicalPrefix: `dependency/${source.id}`, maxFiles: Math.max(1, Math.min(source.maxFiles ?? 10_000, 250_000)) }); try { results.push(await indexer.sync(source.ignore ?? [])); } finally { indexer.close(); } }
  return results;
}
