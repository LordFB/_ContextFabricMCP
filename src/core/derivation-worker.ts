import { parentPort, workerData } from "node:worker_threads";
import type { JsonObject } from "../shared/types.js";
import type { ContextFabricConfig } from "./config.js";
import { JsonLogger } from "./logger.js";
import type { Plugin } from "./plugin.js";
import { ContextFabricRuntime } from "./runtime.js";
import { StructuredSourceExtractorPlugin } from "../plugins/structured-sources.js";
import { PythonLanguagePlugin } from "../plugins/python-language.js";
import { PhpLanguagePlugin } from "../plugins/php-language.js";
import { JavaScriptResolverPlugin } from "../plugins/javascript-resolver.js";
import { TypeScriptResolverPlugin } from "../plugins/typescript-resolver.js";
import { ProjectIntelligencePlugin } from "../plugins/project-intelligence.js";
import { DesignSystemPlugin } from "../plugins/design-system.js";
import { DomainResolverPlugin } from "../plugins/domain-resolver.js";
import { RuntimeEvidencePlugin } from "../plugins/runtime-evidence.js";

type DerivationPluginId = "structured" | "python" | "php" | "javascript" | "typescript" | "architecture" | "domain" | "runtime" | "design";
interface Request { config: ContextFabricConfig; plugin: DerivationPluginId; pluginConfig?: JsonObject }

function createPlugin(id: DerivationPluginId): Plugin {
  if (id === "structured") return new StructuredSourceExtractorPlugin();
  if (id === "python") return new PythonLanguagePlugin();
  if (id === "php") return new PhpLanguagePlugin();
  if (id === "javascript") return new JavaScriptResolverPlugin();
  if (id === "typescript") return new TypeScriptResolverPlugin();
  if (id === "architecture") return new ProjectIntelligencePlugin();
  if (id === "domain") return new DomainResolverPlugin();
  if (id === "runtime") return new RuntimeEvidencePlugin();
  return new DesignSystemPlugin();
}

const request = workerData as Request, runtime = new ContextFabricRuntime(request.config, new JsonLogger(), undefined, { recoverInterruptedWork: false });
try {
  await runtime.plugins.run(createPlugin(request.plugin), request.pluginConfig ?? {});
  parentPort?.postMessage({ ok: true });
} catch (error) { parentPort?.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) }); }
finally { runtime.close(); }
