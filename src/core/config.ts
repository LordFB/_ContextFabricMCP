import { mkdir, readFile, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import type { ProjectDescriptor } from "../shared/types.js";
import type { HttpReasoningConfig } from "./reasoning.js";

export const DEFAULT_INDEXING_WORKER_MEMORY_MB = 4_096;
export const MAX_INDEXING_WORKER_MEMORY_MB = 4_096;
export const MAX_WORKER_CONCURRENCY = 16;
export const HEAVY_DERIVATION_WORKER_MEMORY_MB = 640;
const LEGACY_INDEXING_WORKER_MEMORY_MB = new Set([512, 1_536, 3_072]);

export interface ContextFabricConfig {
  project: ProjectDescriptor;
  dataDir: string;
  workerConcurrency: number;
  resourcePolicy?: { profile: "shadow" | "balanced" | "performance"; maxWorkerMemoryMb?: number; indexingWorkerMemoryMb?: number; parserIdleMs?: number; activityEventsPerSecond?: number };
  pluginConfig: Record<string, unknown>;
  reasoning?: { enabled: boolean; preferredProvider?: string; providers?: HttpReasoningConfig[] };
  embeddings?: { enabled: boolean; model?: string; dimensions?: number };
  projectSource?: { enabled: boolean; ignore?: string[]; maxFiles?: number; maxFileBytes?: number };
  dependencySources?: Array<{ id: string; path: string; enabled: boolean; maxFiles?: number; ignore?: string[] }>;
  sources?: Array<{ id: string; type: "http" | "openapi" | "graphql" | "confluence" | "sqlite" | "postgres" | "mcp" | "figma" | "storybook"; name: string; enabled: boolean; config: Record<string, unknown> }>;
}

/** TAS §121 / R-012: configured parallelism is a ceiling; memory is a second resource dimension. */
export function effectiveWorkerConcurrency(config: ContextFabricConfig): number {
  const configured = Math.max(1, Math.min(MAX_WORKER_CONCURRENCY, Math.floor(config.workerConcurrency || 1)));
  const profileLimit = config.resourcePolicy?.profile === "shadow" ? 2 : configured;
  const memoryMb = Math.max(HEAVY_DERIVATION_WORKER_MEMORY_MB, Math.min(MAX_INDEXING_WORKER_MEMORY_MB, config.resourcePolicy?.indexingWorkerMemoryMb ?? DEFAULT_INDEXING_WORKER_MEMORY_MB));
  return Math.max(1, Math.min(configured, profileLimit, Math.floor(memoryMb / HEAVY_DERIVATION_WORKER_MEMORY_MB)));
}

export async function saveConfig(config: ContextFabricConfig): Promise<void> {
  const configPath = path.join(config.project.rootPath, ".context-fabric", "config.json");
  await mkdir(path.dirname(configPath), { recursive: true });
  await writeFile(configPath, JSON.stringify(config, null, 2));
}

export async function loadConfig(rootPath = process.cwd()): Promise<ContextFabricConfig> {
  const selectedRoot = path.resolve(rootPath), configPath = path.join(selectedRoot, ".context-fabric", "config.json");
  try {
    const config = JSON.parse(await readFile(configPath, "utf8")) as ContextFabricConfig;
    const priorRoot = path.resolve(config.project.rootPath), priorDefaultData = path.join(priorRoot, ".context-fabric", "data");
    let changed = false;
    if (priorRoot !== selectedRoot) {
      config.project = { ...config.project, rootPath: selectedRoot };
      if (path.resolve(config.dataDir) === priorDefaultData) config.dataDir = path.join(selectedRoot, ".context-fabric", "data");
      changed = true;
    }
    if (!config.resourcePolicy) { config.resourcePolicy = { profile: "shadow", maxWorkerMemoryMb: 256, indexingWorkerMemoryMb: DEFAULT_INDEXING_WORKER_MEMORY_MB, parserIdleMs: 3_000, activityEventsPerSecond: 12 }; changed = true; }
    else if (!config.resourcePolicy.indexingWorkerMemoryMb || LEGACY_INDEXING_WORKER_MEMORY_MB.has(config.resourcePolicy.indexingWorkerMemoryMb)) { config.resourcePolicy.indexingWorkerMemoryMb = DEFAULT_INDEXING_WORKER_MEMORY_MB; changed = true; }
    const concurrency = Math.max(1, Math.min(MAX_WORKER_CONCURRENCY, Math.floor(Number(config.workerConcurrency) || Math.max(1, Math.min(4, availableParallelism() - 1)))));
    if (config.workerConcurrency !== concurrency) { config.workerConcurrency = concurrency; changed = true; }
    if (changed) await saveConfig(config);
    return config;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const config: ContextFabricConfig = {
      project: { id: "default", name: path.basename(selectedRoot), rootPath: selectedRoot },
      dataDir: path.join(selectedRoot, ".context-fabric", "data"),
      workerConcurrency: Math.max(1, Math.min(4, availableParallelism() - 1, MAX_WORKER_CONCURRENCY)),
      resourcePolicy: { profile: "shadow", maxWorkerMemoryMb: 256, indexingWorkerMemoryMb: DEFAULT_INDEXING_WORKER_MEMORY_MB, parserIdleMs: 3_000, activityEventsPerSecond: 12 },
      pluginConfig: {},
      sources: []
    };
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, JSON.stringify(config, null, 2));
    return config;
  }
}
