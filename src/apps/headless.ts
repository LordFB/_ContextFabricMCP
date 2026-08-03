import { loadConfig } from "../core/config.js";
import { ContextFabricRuntime } from "../core/runtime.js";
import { SyntheticSourcePlugin } from "../plugins/synthetic.js";
import { FilesystemIndexer } from "../plugins/filesystem.js";
import { JsonLogger } from "../core/logger.js";
import { McpServer } from "../mcp/server.js";
import { ProjectIntelligencePlugin } from "../plugins/project-intelligence.js";
import { TypeScriptResolverPlugin } from "../plugins/typescript-resolver.js";
import { StructuredSourceExtractorPlugin } from "../plugins/structured-sources.js";
import { syncConfiguredSources } from "../sources/configured.js";
import { DomainResolverPlugin } from "../plugins/domain-resolver.js";
import { DesignSystemPlugin } from "../plugins/design-system.js";
import { RuntimeEvidencePlugin } from "../plugins/runtime-evidence.js";
import { PythonLanguagePlugin } from "../plugins/python-language.js";
import { syncDependencySources } from "../plugins/dependency-sources.js";
import { IndexingCoordinator } from "../core/indexing.js";

const config = await loadConfig();
const runtime = new ContextFabricRuntime(config);
const [command = "demo", argument] = process.argv.slice(2);
const logger = new JsonLogger(line => process.stderr.write(`${line}\n`));
const indexRoot = (command === "index" || command === "watch") && argument ? String(argument) : config.project.rootPath;
const coordinator = new IndexingCoordinator(runtime, indexRoot, logger);
const synchronize = async () => coordinator.sync();

if (command === "mcp-stdio") {
  await synchronize(); new McpServer(runtime.knowledge).listenStdio();
} else if (command === "mcp-http") {
  await synchronize(); const port = Number(argument ?? 7341); new McpServer(runtime.knowledge).listenHttp(port);
  console.log(JSON.stringify({ status: "ready", transport: "http", url: `http://127.0.0.1:${port}/mcp` }));
} else if (command === "watch") {
  console.log(JSON.stringify(await synchronize())); coordinator.filesystem.watch(() => { void synchronize().then(result => console.log(JSON.stringify(result))); }, { signalOnly: true });
} else {
  try {
    if (command === "index") console.log(JSON.stringify(await synchronize(), null, 2));
    else if (command === "search") console.log(JSON.stringify(await runtime.knowledge.search({ text: String(argument ?? "") }), null, 2));
    else {
      await runtime.plugins.run(new SyntheticSourcePlugin());
      const result = await runtime.knowledge.search({ text: "Foundation" });
      console.log(JSON.stringify({ status: "ready", project: config.project.name, indexedEntities: result.items.length }, null, 2));
    }
  } finally { coordinator.close(); runtime.close(); }
}
