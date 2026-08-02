import type { ContextFabricConfig } from "../core/config.js";
import type { Logger } from "../core/logger.js";
import type { ContextFabricRuntime } from "../core/runtime.js";
import type { JsonObject } from "../shared/types.js";
import { ConfluenceSourceProvider } from "./confluence.js";
import { GraphqlSourceProvider, HttpDocumentProvider, OpenApiSourceProvider } from "./http.js";
import { ExternalMcpSourceProvider } from "./mcp.js";
import { SqliteSourceProvider } from "./sqlite.js";
import type { SourceProvider, SourceSyncResult } from "./types.js";
import { FigmaSourceProvider } from "./figma.js";
import { StorybookSourceProvider } from "./storybook.js";
import { PostgresSourceProvider } from "./postgres.js";

function provider(type: NonNullable<ContextFabricConfig["sources"]>[number]["type"]): SourceProvider<JsonObject> {
  if (type === "http") return new HttpDocumentProvider() as SourceProvider<JsonObject>;
  if (type === "openapi") return new OpenApiSourceProvider() as SourceProvider<JsonObject>;
  if (type === "graphql") return new GraphqlSourceProvider() as SourceProvider<JsonObject>;
  if (type === "confluence") return new ConfluenceSourceProvider() as SourceProvider<JsonObject>;
  if (type === "sqlite") return new SqliteSourceProvider() as SourceProvider<JsonObject>;
  if (type === "postgres") return new PostgresSourceProvider() as SourceProvider<JsonObject>;
  if (type === "figma") return new FigmaSourceProvider() as SourceProvider<JsonObject>;
  if (type === "storybook") return new StorybookSourceProvider() as SourceProvider<JsonObject>;
  return new ExternalMcpSourceProvider() as SourceProvider<JsonObject>;
}

export async function syncConfiguredSources(runtime: ContextFabricRuntime, config: ContextFabricConfig, logger: Logger): Promise<SourceSyncResult[]> {
  const results: SourceSyncResult[] = [];
  for (const source of config.sources ?? []) {
    if (!source.enabled) continue;
    try { results.push(await runtime.sources.sync(provider(source.type), source.id, source.name, source.config as JsonObject)); }
    catch (error) { logger.log("warning", "Configured source failed", { sourceId: source.id, message: error instanceof Error ? error.message : String(error) }); }
  }
  return results;
}
