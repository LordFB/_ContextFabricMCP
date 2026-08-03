import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { EventEmitter, once } from "node:events";
import { spawn } from "node:child_process";
import type { ContextFabricConfig } from "../core/config.js";
import { stableId } from "../core/ids.js";
import { ContextFabricRuntime } from "../core/runtime.js";
import { SyntheticSourcePlugin } from "../plugins/synthetic.js";
import { FilesystemIndexer } from "../plugins/filesystem.js";
import { JsonLogger } from "../core/logger.js";
import { McpServer } from "../mcp/server.js";
import { DesktopMcpHost } from "../apps/desktop/mcp-host.js";
import { ProjectIntelligencePlugin } from "../plugins/project-intelligence.js";
import { TypeScriptResolverPlugin } from "../plugins/typescript-resolver.js";
import { JavaScriptResolverPlugin } from "../plugins/javascript-resolver.js";
import { PhpLanguagePlugin } from "../plugins/php-language.js";
import { StructuredSourceExtractorPlugin } from "../plugins/structured-sources.js";
import { ConfluenceSourceProvider } from "../sources/confluence.js";
import { GraphqlSourceProvider, HttpDocumentProvider, OpenApiSourceProvider, type FetchLike } from "../sources/http.js";
import { ExternalMcpSourceProvider } from "../sources/mcp.js";
import { SqliteSourceProvider } from "../sources/sqlite.js";
import type { ArtifactDescriptor, FetchedArtifact, SourceProvider } from "../sources/types.js";
import type { JsonObject } from "../shared/types.js";
import { DatabaseSync } from "node:sqlite";
import type { Plugin, PluginInitContext } from "../core/plugin.js";
import { DomainResolverPlugin } from "../plugins/domain-resolver.js";
import { DesignSystemPlugin } from "../plugins/design-system.js";
import { FigmaSourceProvider } from "../sources/figma.js";
import { StorybookSourceProvider } from "../sources/storybook.js";
import { PNG } from "pngjs";
import { RuntimeEvidencePlugin } from "../plugins/runtime-evidence.js";
import type { ReasoningCapabilities, ReasoningProvider, ReasoningResult, ReasoningTask } from "../core/reasoning.js";
import { PythonLanguagePlugin } from "../plugins/python-language.js";
import { PostgresSourceProvider, type PostgresClient, type PostgresClientFactory } from "../sources/postgres.js";
import { syncDependencySources } from "../plugins/dependency-sources.js";
import { IndexingCoordinator } from "../core/indexing.js";
import { invalidateArtifactKnowledge } from "../core/invalidation.js";
import { BackgroundIndexingClient } from "../core/background-indexing.js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

async function fixture(): Promise<{ dir: string; config: ContextFabricConfig }> {
  const dir = await mkdtemp(path.join(process.cwd(), ".test-context-fabric-"));
  return { dir, config: { project: { id: "test", name: "Test", rootPath: dir }, dataDir: path.join(dir, ".context-fabric", "data"), workerConcurrency: 2, pluginConfig: {} } };
}

async function cleanup(dir: string): Promise<void> {
  try { await rm(dir, { recursive: true, force: true }); }
  catch (error) {
    // Windows may briefly retain Node 22 experimental SQLite handles after close.
    // The OS temp directory is the safe fallback cleanup boundary.
    if ((error as NodeJS.ErrnoException).code !== "EBUSY") throw error;
  }
}

test("stable IDs are deterministic and tuple-safe", () => {
  assert.equal(stableId("project", "core:file", "a"), stableId("project", "core:file", "a"));
  assert.notEqual(stableId("ab", "c"), stableId("a", "bc"));
});

test("synthetic plugin proposes knowledge that core persists across restart", async () => {
  const { dir, config } = await fixture();
  try {
    const first = new ContextFabricRuntime(config);
    await first.plugins.run(new SyntheticSourcePlugin());
    const found = await first.knowledge.search({ text: "Foundation" });
    assert.equal(found.items.filter(item => item.kind === "core:documentation").length, 1);
    const artifact = first.database.raw.prepare("SELECT content_ref_json FROM artifacts").get();
    assert.ok(artifact?.content_ref_json);
    const blobRef = JSON.parse(String(artifact.content_ref_json)) as { hash: string };
    assert.equal(await readFile(path.join(config.dataDir, "blobs", "sha256", blobRef.hash.slice(0, 2), blobRef.hash), "utf8"), "hello context fabric");
    first.close();

    const second = new ContextFabricRuntime(config);
    assert.equal((await second.knowledge.search({ text: "Foundation" })).items.filter(item => item.kind === "core:documentation").length, 1);
    assert.equal(Number(second.database.raw.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get()?.count), 16);
    second.close();
  } finally { await cleanup(dir); }
});

test("stable entities retain surviving provenance when one supporting artifact is invalidated", async () => {
  const { dir, config } = await fixture(), runtime = new ContextFabricRuntime(config);
  class MultiEvidencePlugin implements Plugin { readonly manifest = { id: "context.multi-evidence", name: "Multi evidence", version: "1", apiVersion: "1", roles: ["extractor" as const], entrypoint: "fixture" }; private context?: PluginInitContext; async initialize(context: PluginInitContext) { this.context = context; } async start() { for (const suffix of ["a", "b"] as const) { const artifact = await this.context!.services.emit.emitArtifact({ sourceId: "multi-source", artifactType: "core:text", uri: `fixture://${suffix}`, name: suffix, content: new TextEncoder().encode(suffix) }); await this.context!.services.emit.emitEntity({ kind: "core:service", name: "SharedService", identity: { strategy: "qualified-name", scope: "fixture", key: "SharedService" }, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: suffix } }, evidence: [{ kind: "artifact", refId: artifact.id, explanation: `support ${suffix}` }], confidence: suffix === "a" ? .8 : .9 }); } } }
  try { await runtime.plugins.run(new MultiEvidencePlugin()); const entity = runtime.database.raw.prepare("SELECT id,provenance_json FROM entities WHERE name='SharedService'").get(); assert.equal((JSON.parse(String(entity?.provenance_json)) as Array<{ evidence: unknown[] }>)[0]?.evidence.length, 2); const firstArtifact = String(runtime.database.raw.prepare("SELECT id FROM artifacts WHERE uri='fixture://a'").get()?.id); invalidateArtifactKnowledge(runtime.database, firstArtifact, true); const surviving = runtime.database.raw.prepare("SELECT id,primary_artifact_id,provenance_json FROM entities WHERE name='SharedService'").get(); assert.ok(surviving); assert.equal(String(surviving?.primary_artifact_id), String(runtime.database.raw.prepare("SELECT id FROM artifacts WHERE uri='fixture://b'").get()?.id)); assert.equal((JSON.parse(String(surviving?.provenance_json)) as Array<{ evidence: unknown[] }>)[0]?.evidence.length, 1); }
  finally { runtime.close(); await cleanup(dir); }
});

test("filesystem and TypeScript indexing is incremental, searchable, and source-backed", async () => {
  const { dir, config } = await fixture();
  await mkdir(path.join(dir, "src"), { recursive: true });
  await writeFile(path.join(dir, ".gitignore"), "ignored.ts\n");
  await writeFile(path.join(dir, "ignored.ts"), "export const ShouldNotExist = 1;");
  await mkdir(path.join(dir, ".claude"), { recursive: true });
  await writeFile(path.join(dir, ".claude", "scheduled_tasks.lock"), "AgentRuntimeLockShouldNotExist");
  await writeFile(path.join(dir, ".env"), "DotEnvSecretShouldNotExist=true");
  await writeFile(path.join(dir, ".env.example"), "DotEnvTemplateShouldNotExist=true");
  await mkdir(path.join(dir, ".agents", "skills"), { recursive: true });
  await writeFile(path.join(dir, ".agents", "skills", "private-agent.ts"), "export const AgentWorkspaceShouldNotExist = 1;");
  await writeFile(path.join(dir, "worker-state.lock"), "TransientLockShouldNotExist");
  await writeFile(path.join(dir, "yarn.lock"), "DependencyLockShouldRemainDiscoverable");
  for (const generated of ["node_modules", ".next", ".cache", "__pycache__", "coverage", "target", "release", ".electron-package-cache", "vendor", ".phpunit.cache", "storage/framework/cache", "storage/framework/views", "bootstrap/cache", "var/cache"]) {
    await mkdir(path.join(dir, generated), { recursive: true }); await writeFile(path.join(dir, generated, "generated.ts"), `export const GeneratedInside${generated.replace(/\W/g, "")} = true;`);
  }
  await writeFile(path.join(dir, "src", "renderer.bundle.js"), "function BundledShouldNotBeResolved(){return BundledShouldNotBeResolved()}\n");
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ dependencies: { zod: "^4.0.0" } }));
  await writeFile(path.join(dir, "architecture.notes"), "PROPRIETARY_WIDGET_PROTOCOL is handled by the gateway.");
  const sourcePath = path.join(dir, "src", "greeter.ts");
  await writeFile(sourcePath, "import { z } from 'zod';\nexport function greet(name: string) { return z.string().parse(name); }\n");
  const runtime = new ContextFabricRuntime(config);
  let indexer: FilesystemIndexer | undefined;
  try {
    indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
    const first = await indexer.sync();
    assert.ok(first.indexed >= 3);
    assert.equal((await runtime.knowledge.search({ text: "greet" })).items[0]?.name, "greet");
    assert.equal((await runtime.knowledge.search({ text: "ShouldNotExist" })).items.length, 0);
    assert.equal((await runtime.knowledge.search({ text: "AgentRuntimeLockShouldNotExist" })).items.length, 0);
    assert.equal((await runtime.knowledge.search({ text: "DotEnvSecretShouldNotExist" })).items.length, 0);
    assert.equal((await runtime.knowledge.search({ text: "DotEnvTemplateShouldNotExist" })).items.length, 0);
    assert.equal((await runtime.knowledge.search({ text: "AgentWorkspaceShouldNotExist" })).items.length, 0);
    assert.equal((await runtime.knowledge.search({ text: "TransientLockShouldNotExist" })).items.length, 0);
    assert.equal(await indexer.indexFile(path.join(dir, ".claude", "scheduled_tasks.lock")), false, "manual reindex must not bypass hard exclusions");
    assert.equal(await indexer.indexFile(path.join(dir, ".env")), false, "manual reindex must not include dotfiles");
    assert.ok(runtime.database.raw.prepare("SELECT 1 FROM file_index_state WHERE absolute_path=?").get(path.join(dir, "yarn.lock")), "dependency lockfiles must remain discoverable");
    assert.equal((await runtime.knowledge.search({ text: "GeneratedInside" })).items.length, 0);
    assert.equal((await runtime.knowledge.search({ text: "BundledShouldNotBeResolved" })).items.length, 0);
    assert.equal((await runtime.knowledge.search({ text: "PROPRIETARY_WIDGET_PROTOCOL" })).items[0]?.kind, "core:text");
    const zodKinds = new Set((await runtime.knowledge.search({ text: "zod" })).items.map(item => item.kind));
    assert.ok(zodKinds.has("core:module") && zodKinds.has("core:package"));
    const entity = (await runtime.knowledge.search({ text: "greet" })).items[0];
    assert.ok(entity);
    const inspection = await runtime.knowledge.inspect({ id: entity.id });
    assert.ok(inspection.references.some(item => item.symbol === "greet"));
    const contextStarted = performance.now();
    const pack = await runtime.knowledge.context({ query: "greet", mode: "compact" });
    assert.ok(pack.evidence[0]?.content?.includes("function greet"));
    assert.ok(pack.estimatedTokens <= 2_100);
    assert.ok(performance.now() - contextStarted < 3_000, "context assembly exceeded NFR-004");
    const indexedBeforeFastPath = String(runtime.database.raw.prepare("SELECT indexed_at FROM file_index_state WHERE absolute_path=?").get(sourcePath)?.indexed_at);
    await new Promise(resolve => setTimeout(resolve, 5));
    const second = await indexer.sync();
    assert.equal(second.indexed, 0);
    assert.equal(String(runtime.database.raw.prepare("SELECT indexed_at FROM file_index_state WHERE absolute_path=?").get(sourcePath)?.indexed_at), indexedBeforeFastPath, "metadata fast path should not reread and recommit unchanged content");
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(await indexer.indexFile(sourcePath, true), false);
    assert.notEqual(String(runtime.database.raw.prepare("SELECT indexed_at FROM file_index_state WHERE absolute_path=?").get(sourcePath)?.indexed_at), indexedBeforeFastPath, "watch-triggered indexing must force a content fingerprint");
    await writeFile(sourcePath, "export function welcome(name: string) { return name; }\n");
    const changeStarted = performance.now();
    assert.equal(await indexer.indexFile(sourcePath), true);
    assert.ok(performance.now() - changeStarted < 3_000, "single-file update was not interactive");
    assert.equal(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM entities WHERE name='greet'").get()?.count), 0);
    assert.ok((await runtime.knowledge.search({ text: "welcome" })).items.some(item => item.name === "welcome" && item.kind === "core:function"));
    assert.equal(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM entities WHERE name='zod' AND kind='core:module'").get()?.count), 0);

    const fullConfig: ContextFabricConfig = { ...config, dataDir: path.join(dir, ".context-fabric-full") };
    const fullRuntime = new ContextFabricRuntime(fullConfig);
    const fullIndexer = new FilesystemIndexer(fullRuntime, dir, new JsonLogger(() => undefined));
    try {
      await fullIndexer.sync([".context-fabric-full"]);
      const semantic = (candidate: ContextFabricRuntime) => ({
        entities: candidate.database.raw.prepare("SELECT id, kind, name, qualified_name FROM entities ORDER BY id").all(),
        relationships: candidate.database.raw.prepare("SELECT id, type, source_entity_id, target_entity_id FROM relationships ORDER BY id").all()
      });
      assert.deepEqual(semantic(runtime), semantic(fullRuntime), "incremental and full rebuild graphs must match");
    } finally { fullIndexer.close(); fullRuntime.close(); }
  } finally { indexer?.close(); runtime.close(); await cleanup(dir); }
});

test("MCP exposes a small conceptual tool surface with bounded results", async () => {
  const { dir, config } = await fixture();
  const runtime = new ContextFabricRuntime(config);
  try {
    await runtime.plugins.run(new SyntheticSourcePlugin());
    const mcp = new McpServer(runtime.knowledge);
    const listed = await mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = ((listed?.result as { tools: Array<{ name: string }> }).tools).map(tool => tool.name);
    assert.deepEqual(names, ["search", "inspect", "source", "context", "architecture", "trace"]);
    const called = await mcp.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "search", arguments: { query: "Foundation" } } });
    assert.match(JSON.stringify(called?.result), /Foundation fixture/);
  } finally { runtime.close(); await cleanup(dir); }
});

test("recursive watcher makes a single-file change searchable", async () => {
  const { dir, config } = await fixture(); await mkdir(path.join(dir, "src"), { recursive: true });
  const file = path.join(dir, "src", "watched.ts"); await writeFile(file, "export const beforeWatch = 1;\n");
  const runtime = new ContextFabricRuntime(config); const indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  let watcher: ReturnType<FilesystemIndexer["watch"]> | undefined;
  try {
    await indexer.sync();
    const updated = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("watch update timed out")), 5_000);
      watcher = indexer.watch(() => { clearTimeout(timeout); resolve(); });
    });
    await writeFile(file, "export const afterWatch = 2;\n"); await updated;
    assert.ok((await runtime.knowledge.search({ text: "afterWatch" })).items.some(item => item.name === "afterWatch"));
  } finally { watcher?.close(); indexer.close(); runtime.close(); await cleanup(dir); }
});

test("Milestone 2 topology and framework intelligence answers every exit question with evidence", async () => {
  const { dir, config } = await fixture();
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "acme", private: true, workspaces: ["apps/*", "packages/*"] }),
    "apps/web/package.json": JSON.stringify({ name: "@acme/web", dependencies: { "@acme/domain": "workspace:*", next: "15", react: "19", tailwindcss: "4", "@storybook/react": "9", prisma: "6" } }),
    "packages/domain/package.json": JSON.stringify({ name: "@acme/domain" }),
    "unscoped/tool/package.json": JSON.stringify({ name: "unscoped-tool" }),
    "apps/web/app/lib.ts": "export function loadGreeting() { return 'Hello'; }",
    "apps/web/app/page.tsx": "import { loadGreeting } from './lib'; export function HomePage() { return <main>{loadGreeting()}</main>; }",
    "apps/web/app/api/users/route.ts": "export async function GET() { return Response.json([]); }",
    "apps/web/components/Button.tsx": "export const Button = () => <button>Save</button>;",
    "apps/web/components/Button.stories.tsx": "export default { title: 'Actions/Button' }; export const Primary = {};",
    "apps/web/tailwind.config.ts": "export default { theme: { extend: {} } };",
    "apps/web/prisma/schema.prisma": "model Customer {\n id Int @id\n email String\n}",
    "packages/domain/src/CustomerRepository.ts": "export class CustomerRepository { find() { return []; } }"
  };
  for (const [relative, content] of Object.entries(files)) { const target = path.join(dir, ...relative.split("/")); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, content); }
  const runtime = new ContextFabricRuntime(config); const indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  try {
    await indexer.sync(); await runtime.plugins.run(new TypeScriptResolverPlugin()); await runtime.plugins.run(new ProjectIntelligencePlugin());
    const view = await runtime.knowledge.architecture();
    assert.deepEqual(new Set(view.packages.map(item => item.name)), new Set(["acme", "@acme/web", "@acme/domain", "unscoped-tool", "prisma", "next", "react", "tailwindcss", "@storybook/react"]));
    assert.equal(view.applications[0]?.name, "@acme/web");
    assert.deepEqual(new Set(view.technologies.map(item => item.name)), new Set(["Next.js", "React", "Tailwind CSS", "Storybook", "Prisma"]));
    assert.ok(view.routes.some(item => item.name === "/"));
    assert.ok(view.routes.some(item => item.name === "GET /api/users"));
    assert.ok(view.components.some(item => item.name === "Button"));
    assert.ok(view.dataModels.some(item => item.name === "Customer"));
    const roleClaim = view.claims.find(item => item.object === "repository"); assert.ok(roleClaim);
    assert.equal(roleClaim.sourceClass, "derived"); assert.ok(Number(roleClaim.confidence) < 1); assert.ok(Array.isArray(roleClaim.evidence) && roleClaim.evidence.length > 0);
    assert.ok(view.claims.every(item => item.sourceClass === "derived" && item.producer && item.metadata), "static inference must remain attributable derived knowledge");
    const neutral = view.packages.find(item => item.name === "@acme/domain"); assert.ok(neutral);
    const greeting = (await runtime.knowledge.search({ text: "loadGreeting" })).items.find(item => item.name === "loadGreeting" && item.kind === "core:function"); assert.ok(greeting);
    assert.ok(!view.claims.some(item => (item.subject as { entityId?: string }).entityId === greeting.id), "neutral utility must not receive an architecture role");
    assert.ok(view.relationships.every(item => Array.isArray(item.evidence) && item.evidence.length > 0));
    const packageIds = new Map(view.packages.map(item => [item.name, String(item.id)]));
    const contains = view.relationships.filter(item => item.type === "core:contains");
    assert.ok(contains.some(item => item.source_entity_id === packageIds.get("acme") && item.target_entity_id === packageIds.get("@acme/web")));
    assert.ok(!contains.some(item => item.source_entity_id === packageIds.get("acme") && item.target_entity_id === packageIds.get("unscoped-tool")), "undeclared nested package must not be assigned to workspace");
    assert.ok(view.relationships.some(item => item.type === "core:depends-on" && item.source_entity_id === packageIds.get("@acme/web") && item.target_entity_id === packageIds.get("@acme/domain")), JSON.stringify({ packageIds: [...packageIds], dependsOn: view.relationships.filter(item => item.type === "core:depends-on") }));
    assert.ok(view.relationships.some(item => item.type === "context.typescript:resolves-import-to"), "deep resolver must connect imported project files");
    assert.ok(view.relationships.some(item => item.type === "core:may-call" && item.status === "inferred"), "deep resolver must label compiler-resolved call edges as probable");
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("MCP HTTP transport serves JSON-RPC requests", async () => {
  const { dir, config } = await fixture();
  const runtime = new ContextFabricRuntime(config);
  const server = new McpServer(runtime.knowledge).listenHttp(0);
  let client: Client | undefined;
  try {
    await once(server, "listening");
    const address = server.address(); assert.ok(address && typeof address !== "string");
    const endpoint = new URL(`http://127.0.0.1:${address.port}/mcp`);
    client = new Client({ name: "context-fabric-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(endpoint));
    const listed = await client.listTools();
    assert.deepEqual(new Set(listed.tools.map(tool => tool.name)), new Set(["search", "inspect", "source", "context", "architecture", "trace"]));
    const called = await client.callTool({ name: "search", arguments: { query: "nothing" } });
    assert.ok(Array.isArray(called.content));
  } finally {
    await client?.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    runtime.close(); await cleanup(dir);
  }
});

test("desktop MCP host follows the app lifecycle on a loopback endpoint", async () => {
  const { dir, config } = await fixture();
  const runtime = new ContextFabricRuntime(config), host = new DesktopMcpHost();
  let client: Client | undefined;
  try {
    const status = await host.start(runtime.knowledge, 0);
    assert.equal(status.status, "ready"); assert.match(status.url ?? "", /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    const health = await fetch(status.healthUrl!); assert.equal(health.status, 200); assert.deepEqual(await health.json(), { status: "ready" });
    client = new Client({ name: "context-fabric-desktop-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(status.url!)));
    assert.ok((await client.listTools()).tools.some(tool => tool.name === "search"));
    await client.close(); client = undefined;
    await host.stop(); assert.equal(host.status().status, "stopped");
  } finally { await client?.close(); await host.stop(); runtime.close(); await cleanup(dir); }
});

test("Milestone 3 source lifecycle preserves freshness, cache, deletion, and failure isolation", async () => {
  const { dir, config } = await fixture(); const runtime = new ContextFabricRuntime(config);
  class FixtureProvider implements SourceProvider<JsonObject> {
    readonly manifest = { id: "context.source-fixture", name: "Fixture Source", version: "1.0.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "fixture" };
    readonly sourceKind = "fixture"; revision = "1"; uris = ["fixture://one", "fixture://two"]; fetches = 0; fail: string | undefined;
    async *discover(): AsyncIterable<ArtifactDescriptor> { if (this.fail === "discover") throw new Error("fixture unavailable"); for (const uri of this.uris) yield { uri, artifactType: "http:document", name: uri.split("//")[1]!, mediaType: "text/plain", revision: this.revision }; }
    async fetch(artifact: ArtifactDescriptor): Promise<FetchedArtifact> { this.fetches++; if (this.fail === artifact.uri) throw new Error("one artifact failed"); return { descriptor: artifact, content: { type: "text", text: `${artifact.uri} revision ${this.revision}` }, observedAt: new Date().toISOString() }; }
    async fingerprint(artifact: ArtifactDescriptor): Promise<string | undefined> { return artifact.revision; }
  }
  const provider = new FixtureProvider();
  try {
    const first = await runtime.sources.sync(provider, "fixture", "Fixture", {}); assert.equal(first.fetched, 2); assert.equal(provider.fetches, 2);
    await runtime.plugins.run(new StructuredSourceExtractorPlugin());
    const cached = await runtime.sources.sync(provider, "fixture", "Fixture", {}); assert.equal(cached.unchanged, 2); assert.equal(provider.fetches, 2, "unchanged revisions must not refetch");
    provider.revision = "2"; provider.fail = "fixture://two";
    const degraded = await runtime.sources.sync(provider, "fixture", "Fixture", {}); assert.equal(degraded.status, "degraded"); assert.equal(degraded.fetched, 1); assert.equal(degraded.failed, 1);
    assert.equal((await runtime.knowledge.sources()).find(source => source.name === "Fixture")?.artifactCount, 2, "failed artifact retains cached snapshot");
    provider.fail = undefined; provider.uris = ["fixture://one"]; const deleted = await runtime.sources.sync(provider, "fixture", "Fixture", {}); assert.equal(deleted.deleted, 1);
    provider.fail = "discover"; const unavailable = await runtime.sources.sync(provider, "fixture", "Fixture", {}); assert.equal(unavailable.status, "unavailable");
    const health = (await runtime.knowledge.sources()).find(source => source.name === "Fixture"); assert.equal(health?.status, "unavailable"); assert.ok(health?.lastSuccessfulSyncAt); assert.equal(health?.artifactCount, 1);
    assert.ok(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM plugin_diagnostics WHERE plugin_id='context.source-fixture'").get()?.count) >= 2);
  } finally { runtime.close(); await cleanup(dir); }
});

test("Milestone 3 connectors unify documentation, APIs, GraphQL, database, and MCP resources", async () => {
  const { dir, config } = await fixture(); const runtime = new ContextFabricRuntime(config);
  const sqlitePath = path.join(dir, "external.sqlite"); const externalDb = new DatabaseSync(sqlitePath); externalDb.exec("CREATE TABLE customers(id INTEGER PRIMARY KEY, email TEXT NOT NULL)"); externalDb.close();
  const openapi = "openapi: 3.1.0\ninfo:\n  title: Customers\n  version: 1.0.0\npaths:\n  /customers:\n    get:\n      operationId: listCustomers\n      summary: List customers\n";
  const graphql = "type Query { customer(id: ID!): Customer }\ntype Customer { id: ID! email: String! }";
  const responses = new Map<string, { body: string; type: string; etag?: string }>([
    ["https://docs.test/start", { body: "<h1>Customer Guide</h1><a href='/details'>Details</a><a href='https://outside.test/no'>No</a>", type: "text/html", etag: "d1" }],
    ["https://docs.test/details", { body: "CustomerService documentation", type: "text/html", etag: "d2" }],
    ["https://api.test/openapi.yaml", { body: openapi, type: "application/yaml", etag: "o1" }],
    ["https://api.test/schema.graphql", { body: graphql, type: "text/plain", etag: "g1" }]
  ]);
  const httpFetch: FetchLike = async input => { const item = responses.get(String(input)); if (!item) return new Response("missing", { status: 404 }); return new Response(item.body, { status: 200, headers: { "content-type": item.type, ...(item.etag ? { etag: item.etag } : {}) } }); };
  const confluenceFetch: FetchLike = async input => String(input).includes("/space/") ? new Response("{}", { status: 200, headers: { "content-type": "application/json" } }) : new Response(JSON.stringify({ results: [{ id: "42", title: "Customer Runbook", version: { number: 3, when: "2026-08-01T00:00:00Z" }, body: { storage: { value: "<p>Customer operations</p>", representation: "storage" } }, _links: { webui: "/spaces/ENG/pages/42" } }], size: 1 }), { status: 200, headers: { "content-type": "application/json" } });
  const mcpFetch: FetchLike = async (_input, init) => { const request = JSON.parse(String(init?.body)) as { method: string }; const result = request.method === "initialize" ? { protocolVersion: "2025-06-18" } : request.method === "resources/list" ? { resources: [{ uri: "mcp://remote/architecture", name: "Remote Architecture", mimeType: "text/plain" }] } : { contents: [{ text: "Remote Customer architecture" }] }; return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200, headers: { "content-type": "application/json" } }); };
  try {
    const results = await Promise.all([
      runtime.sources.sync(new HttpDocumentProvider(httpFetch), "docs", "Docs", { urls: ["https://docs.test/start"], crawl: true, maxPages: 10 }),
      runtime.sources.sync(new OpenApiSourceProvider(httpFetch), "openapi", "OpenAPI", { urls: ["https://api.test/openapi.yaml"] }),
      runtime.sources.sync(new GraphqlSourceProvider(httpFetch), "graphql", "GraphQL", { urls: ["https://api.test/schema.graphql"] }),
      runtime.sources.sync(new ConfluenceSourceProvider(confluenceFetch), "confluence", "Confluence", { baseUrl: "https://acme.test", spaceKey: "ENG" }),
      runtime.sources.sync(new SqliteSourceProvider(), "database", "Database", { filePath: sqlitePath }),
      runtime.sources.sync(new ExternalMcpSourceProvider(mcpFetch), "mcp", "Remote MCP", { endpoint: "https://mcp.test" })
    ]);
    assert.ok(results.every(result => result.status === "ready")); assert.equal(results[0]?.discovered, 2, "crawler must stay inside configured origin");
    await runtime.plugins.run(new StructuredSourceExtractorPlugin());
    const view = await runtime.knowledge.architecture();
    assert.ok(view.routes.some(item => item.name === "GET /customers")); assert.ok(view.routes.some(item => item.name === "Query.customer"));
    assert.ok(view.dataModels.some(item => item.name === "customers"));
    const search = await runtime.knowledge.search({ text: "Customer", limit: 100 });
    assert.ok(new Set(search.items.map(item => item.kind)).has("confluence:page")); assert.ok(new Set(search.items.map(item => item.kind)).has("mcp:resource"));
    const health = await runtime.knowledge.sources(); assert.ok(["Docs", "OpenAPI", "GraphQL", "Confluence", "Database", "Remote MCP"].every(name => health.some(source => source.name === name && source.status === "ready")));
    const raw = runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM artifacts WHERE content_ref_json IS NOT NULL AND deleted_at IS NULL").get(); assert.ok(Number(raw?.count) >= 7, "every fetched source should retain a raw snapshot");
  } finally { runtime.close(); await cleanup(dir); }
});

test("pluggable Python and PostgreSQL extensions add language and database breadth", async () => {
  const { dir, config } = await fixture(), pythonPath = path.join(dir, "services", "customers.py"); await mkdir(path.dirname(pythonPath), { recursive: true }); await writeFile(pythonPath, `from typing import Optional
import json

class BaseRepository:
    pass

class CustomerRepository(BaseRepository):
    def save(self, customer: dict) -> bool:
        return persist_customer(customer)

def persist_customer(customer: dict) -> bool:
    return True

async def customer_handler(customer: dict) -> bool:
    repository = CustomerRepository()
    return repository.save(customer)
`);
  const queries: string[] = [], factory: PostgresClientFactory = () => new class implements PostgresClient { async connect() {} async end() {} async query(sql: string): Promise<{ rows: Array<Record<string, unknown>> }> { queries.push(sql);
    if (sql.includes("current_database")) return { rows: [{ database: "commerce", version: "17.1" }] };
    if (sql.includes("information_schema.tables") && sql.includes("UNION ALL")) return { rows: [
      { schema_name: "public", object_name: "accounts", object_type: "table" }, { schema_name: "public", object_name: "customers", object_type: "table" },
      { schema_name: "public", object_name: "active_customers", object_type: "view" }, { schema_name: "public", object_name: "customer_rollup", object_type: "materialized-view" },
      { schema_name: "public", object_name: "normalize_email", object_type: "function" }, { schema_name: "public", object_name: "archive_customers", object_type: "procedure" },
      { schema_name: "public", object_name: "audit_customer", object_type: "trigger" }
    ] };
    if (sql.includes("information_schema.columns")) return { rows: [{ schema_name: "public", object_name: "customers", name: "id", type: "uuid", notnull: 1, pk: 0, ordinal_position: 1 }, { schema_name: "public", object_name: "customers", name: "account_id", type: "uuid", notnull: 1, pk: 0, ordinal_position: 2 }] };
    if (sql.includes("table_constraints")) return { rows: [{ schema_name: "public", object_name: "customers", name: "customers_account_fk", type: "FOREIGN KEY", column_name: "account_id", referenced_schema: "public", referenced_table: "accounts", referenced_column: "id" }] };
    if (sql.includes("pg_indexes")) return { rows: [{ schema_name: "public", object_name: "customers", name: "customers_email_idx", definition: "CREATE INDEX customers_email_idx ON public.customers(email)" }] };
    if (sql.includes("obj_description")) return { rows: [{ schema_name: "public", object_name: "customers", comment: "Customer account records" }] };
    return { rows: [] }; } }(), provider = new PostgresSourceProvider(factory);
  const runtime = new ContextFabricRuntime(config), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  try {
    await indexer.sync(); await runtime.plugins.run(new PythonLanguagePlugin());
    const python = await runtime.knowledge.search({ text: "Customer", limit: 50 }), repository = python.items.find(item => item.name === "CustomerRepository"), handler = python.items.find(item => item.name === "customer_handler"), persist = python.items.find(item => item.name === "persist_customer"); assert.ok(repository && handler && persist);
    const architecture = await runtime.knowledge.architecture(); assert.ok(architecture.relationships.some(item => item.type === "core:extends")); assert.ok(architecture.relationships.some(item => item.type === "core:imports")); assert.ok(architecture.relationships.some(item => item.type === "core:may-call")); assert.ok(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM observations WHERE type='context.python:reference'").get()?.count) >= 2);
    const connection = await provider.testConnection({ connectionStringEnv: "PG_TEST_SECRET", schemas: ["public"] }, new AbortController().signal); assert.equal(connection.ok, true); assert.equal(connection.metadata?.database, "commerce");
    const sync = await runtime.sources.sync(provider, "commerce-postgres", "Commerce PostgreSQL", { connectionStringEnv: "PG_TEST_SECRET", schemas: ["public"], includeRowData: false }); assert.equal(sync.status, "ready"); assert.equal(sync.fetched, 7); await runtime.plugins.run(new StructuredSourceExtractorPlugin());
    const tables = await runtime.knowledge.search({ text: "customers", limit: 50 }); assert.ok(tables.items.some(item => item.kind === "core:table")); assert.ok(tables.items.some(item => item.kind === "core:constraint")); assert.ok(tables.items.some(item => item.kind === "core:index")); const tableRecord = runtime.database.raw.prepare("SELECT attributes_json FROM entities WHERE kind='core:table' AND name='customers'").get(); assert.equal((JSON.parse(String(tableRecord?.attributes_json)) as { comment: string }).comment, "Customer account records");
    for (const kind of ["core:view", "core:materialized-view", "core:function", "core:procedure", "core:trigger"]) assert.ok((await runtime.knowledge.search({ text: "", kinds: [kind], limit: 50 })).items.length, `missing PostgreSQL ${kind}`);
    assert.ok((await runtime.knowledge.architecture()).relationships.some(item => item.type === "core:references")); assert.ok(queries.length >= 5);
    const stored = JSON.stringify(runtime.database.raw.prepare("SELECT config_ref,metadata_json FROM sources WHERE id=?").get(sync.sourceId)); assert.ok(!stored.includes("password") && !stored.includes("PG_TEST_SECRET"), "credential references and values must not leak into index records");
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("JavaScript and PHP resolvers retain language-specific symbols and local edges", async () => {
  const { dir, config } = await fixture(); await mkdir(path.join(dir, "js"), { recursive: true }); await mkdir(path.join(dir, "php"), { recursive: true });
  await writeFile(path.join(dir, "js", "helper.js"), "export function helper() { return 42; }\n");
  await writeFile(path.join(dir, "js", "main.cjs"), "const helperModule = require('./helper');\nfunction run() { return helperModule.helper(); }\nmodule.exports = run;\n");
  await writeFile(path.join(dir, "php", "Repository.php"), `<?php
namespace App;
class Repository {
  public function save(array $record): bool { return true; }
}
`);
  await writeFile(path.join(dir, "php", "service.php"), `<?php
namespace App;
require_once __DIR__ . '/Repository.php';
function saveCustomer(array $customer): bool { return true; }
function handle(array $customer): bool { return saveCustomer($customer); }
`);
  const runtime = new ContextFabricRuntime(config), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  try {
    await indexer.sync(); await runtime.plugins.run(new JavaScriptResolverPlugin()); await runtime.plugins.run(new PhpLanguagePlugin());
    const jsLanguage = runtime.database.raw.prepare("SELECT attributes_json FROM entities WHERE name='run' AND kind='core:function'").get(); assert.equal((JSON.parse(String(jsLanguage?.attributes_json)) as { language: string }).language, "javascript");
    const relationships = (await runtime.knowledge.architecture()).relationships;
    assert.ok(relationships.some(item => item.type === "context.javascript:resolves-import-to"), "CommonJS local import must resolve across files");
    for (const name of ["Repository", "save", "saveCustomer", "handle"]) assert.ok((await runtime.knowledge.search({ text: name, limit: 20 })).items.some(item => item.name === name), `missing PHP symbol ${name}`);
    assert.ok(relationships.some(item => item.type === "context.php:resolves-include-to"), "PHP static include must resolve to its file");
    assert.ok(relationships.some(item => item.type === "core:may-call"), "PHP unique local call must retain an inferred edge");
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("configured dependency roots stay bounded and local embeddings remain optional projections", async () => {
  const { dir, config } = await fixture(), vendor = path.join(dir, "vendor", "explicit-package"); await mkdir(vendor, { recursive: true }); await writeFile(path.join(dir, ".gitignore"), "vendor/\n"); await mkdir(path.join(dir, "src"), { recursive: true }); await writeFile(path.join(dir, "src", "main.ts"), "export const projectSymbol = true;\n");
  for (const [name, symbol] of [["a.ts", "dependencyAlpha"], ["b.ts", "dependencyBeta"], ["c.ts", "dependencyGamma"]] as const) await writeFile(path.join(vendor, name), `export function ${symbol}() { return true; }\n`);
  const enabledConfig: ContextFabricConfig = { ...config, embeddings: { enabled: true, model: "local-test-v1", dimensions: 64 }, dependencySources: [{ id: "explicit-package", path: "vendor/explicit-package", enabled: true, maxFiles: 2 }, { id: "disabled", path: "vendor/missing", enabled: false }] }, runtime = new ContextFabricRuntime(enabledConfig), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  class SemanticFixture implements Plugin { readonly manifest = { id: "context.semantic-fixture", name: "Semantic Fixture", version: "1", apiVersion: "1", roles: ["enricher" as const], entrypoint: "fixture" }; private context?: PluginInitContext; async initialize(context: PluginInitContext) { this.context = context; } async start() { await this.context!.services.emit.emitEntity({ kind: "core:feature", name: "CancelSubscriptionWorkflow", qualifiedName: "billing.CancelSubscriptionWorkflow", identity: { strategy: "semantic", scope: "fixture", key: "cancel-subscription" }, attributes: { description: "terminates recurring billing membership and stops renewal" }, evidence: [{ kind: "human", refId: "semantic-fixture", explanation: "Fixture description" }], confidence: 1 }); } }
  try {
    await indexer.sync(); assert.equal((await runtime.knowledge.search({ text: "dependency", limit: 20 })).items.length, 0, "ignored dependency root must not be indexed implicitly"); const dependencyResults = await syncDependencySources(runtime, enabledConfig, new JsonLogger(() => undefined)); assert.equal(dependencyResults.length, 1); assert.equal(dependencyResults[0]?.discovered, 2); assert.ok(dependencyResults[0]?.diagnostics.some(item => item.includes("bounded")));
    const dependencySymbols = await runtime.knowledge.search({ text: "dependency", limit: 20 }); assert.equal(dependencySymbols.items.filter(item => item.kind === "core:function").length, 2); assert.ok((await runtime.knowledge.sources()).some(source => source.kind === "dependency" && source.artifactCount === 2));
    await indexer.sync(); assert.equal((await runtime.knowledge.search({ text: "dependency", limit: 20 })).items.filter(item => item.kind === "core:function").length, 2, "primary-root invalidation must not delete dependency knowledge");
    await runtime.plugins.run(new SemanticFixture()); assert.equal((await runtime.knowledge.search({ text: "terminate recurring billing", semantic: false })).items.length, 0); const projection = await runtime.embeddings.indexAll(); assert.ok(projection.indexed > 0); const semantic = await runtime.knowledge.search({ text: "terminate recurring billing", semantic: true, limit: 10 }); assert.equal(semantic.items[0]?.name, "CancelSubscriptionWorkflow"); assert.match(String(semantic.items[0]?.reason), /semantic similarity/);
    const pack = await runtime.knowledge.context({ query: "How do we terminate recurring billing?", mode: "compact" }); assert.equal(pack.plan.semanticAvailable, true); assert.ok(pack.items.some(item => item.name === "CancelSubscriptionWorkflow")); const entityCount = Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM entities").get()?.count); const beforeCleanup = Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM embedding_records").get()?.count); await runtime.maintenance.compact(); assert.equal(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM embedding_records").get()?.count), beforeCleanup, "blob GC must preserve active vector projections"); assert.equal(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM entities").get()?.count), entityCount);
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("shared indexing coordinator exposes operations and supports source and rebuild controls", async () => {
  const { dir, config } = await fixture(), sourceDir = path.join(dir, "src"); await mkdir(sourceDir, { recursive: true }); await writeFile(path.join(sourceDir, "customer.ts"), "export class CustomerDeletionService { remove() { return true; } }\n");
  const runtime = new ContextFabricRuntime(config), coordinator = new IndexingCoordinator(runtime, dir, new JsonLogger(() => undefined));
  try {
    const first = await coordinator.sync(); assert.ok(first.indexed >= 1); const completedDerivations = Number(runtime.database.raw.prepare("SELECT COUNT(*) count FROM plugin_runs WHERE status='completed'").get()?.count); const noChangeStarted = performance.now(), noChange = await coordinator.sync(); assert.equal(noChange.indexed, 0); assert.ok(performance.now() - noChangeStarted < 2_000, "a no-change refresh should not traverse extraction and resolution layers"); assert.equal(Number(runtime.database.raw.prepare("SELECT COUNT(*) count FROM plugin_runs WHERE status='completed'").get()?.count), completedDerivations, "a no-change refresh must reuse current extraction and resolution layers"); const source = (await runtime.knowledge.sources()).find(item => item.kind === "filesystem"); assert.ok(source);
    const entity = (await runtime.knowledge.search({ text: "CustomerDeletionService" })).items.find(item => item.kind === "core:class"); assert.ok(entity); await runtime.knowledge.annotate({ entityId: entity.id }, "architecture-role", "service", "acceptance-test");
    const artifactId = String(runtime.database.raw.prepare("SELECT id FROM artifacts WHERE name='src/customer.ts'").get()?.id); await coordinator.reindexArtifact(artifactId); await coordinator.setSourceEnabled(source.id, false); assert.equal((await runtime.knowledge.sources()).find(item => item.id === source.id)?.status, "disabled"); assert.equal(config.projectSource?.enabled, false);
    await coordinator.setSourceEnabled(source.id, true); await coordinator.reindexSource(source.id); const rebuilt = await coordinator.rebuild(); assert.ok(rebuilt.indexed >= 1); assert.equal(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM annotations").get()?.count), 1, "human corrections survive a complete rebuild");
    await runtime.knowledge.search({ text: "CustomerDeletionService" }); const operations = await runtime.knowledge.operations(); assert.ok(Number(operations.statistics.completedJobs) >= 4); assert.ok(operations.stages.some(stage => stage.stage === "discovery")); assert.ok(operations.stages.some(stage => stage.stage === "query:search")); assert.equal(operations.statistics.failedJobs, 0); assert.ok(Number(operations.statistics.indexBytes) > 0); assert.ok(Number(operations.sourceBreakdown.filesystem) >= 1);
  } finally { coordinator.close(); runtime.close(); await cleanup(dir); }
});

test("AS-001 feature comprehension returns customer deletion across every required layer", async () => {
  const { dir, config } = await fixture();
  const files: Record<string, string> = {
    "apps/web/components/DeleteCustomerButton.tsx": "import { requestCustomerDeletion } from '../lib/customer-api.js'; export function DeleteCustomerButton() { return requestCustomerDeletion('42'); }\n",
    "apps/web/lib/customer-api.ts": "export async function requestCustomerDeletion(id: string) { return fetch(`/api/customers/${id}`, { method: 'DELETE' }); }\n",
    "apps/web/app/api/customers/[id]/route.ts": "import { deleteCustomerService } from '../../../../../../src/services/customer-deletion-service.js'; export async function DELETE() { return deleteCustomerService('42'); }\n",
    "src/services/customer-deletion-service.ts": "import { deleteCustomerRecord } from '../repositories/customer-repository.js'; export function deleteCustomerService(id: string) { return deleteCustomerRecord(id); }\n",
    "src/repositories/customer-repository.ts": "export function deleteCustomerRecord(id: string) { return { table: 'customers', id, deleted: true }; }\n",
    "tests/customer-deletion.test.ts": "import { deleteCustomerService } from '../src/services/customer-deletion-service.js'; export function customerDeletionPersists() { return deleteCustomerService('fixture'); }\n",
    "docs/customer-deletion.md": "# Customer deletion\nThe DeleteCustomerButton calls the DELETE customer route, which invokes the customer deletion service and customer repository before deleting from the customers table.\n"
  };
  for (const [relative, content] of Object.entries(files)) { const absolute = path.join(dir, relative); await mkdir(path.dirname(absolute), { recursive: true }); await writeFile(absolute, content); }
  const sqlitePath = path.join(dir, "customers.sqlite"), database = new DatabaseSync(sqlitePath); database.exec("CREATE TABLE customers(id TEXT PRIMARY KEY, deleted_at TEXT)"); database.close(); config.sources = [{ id: "customer-db", type: "sqlite", name: "Customer database", enabled: true, config: { filePath: sqlitePath } }];
  const runtime = new ContextFabricRuntime(config), coordinator = new IndexingCoordinator(runtime, dir, new JsonLogger(() => undefined));
  try {
    await coordinator.sync(); const pack = await runtime.knowledge.context({ query: "How is customer deletion implemented?", mode: "deep", consumer: "coding" }); const names = pack.entities.map(item => String(item.name)), qualified = pack.entities.map(item => String(item.qualifiedName ?? ""));
    assert.ok(names.includes("DeleteCustomerButton"), "UI entry point is present"); assert.ok(names.includes("DELETE") || names.some(name => name.startsWith("DELETE ")), "route or API handler is present"); assert.ok(names.includes("deleteCustomerService"), "service is present"); assert.ok(names.includes("deleteCustomerRecord"), "persistence function is present"); assert.ok(pack.entities.some(item => item.kind === "core:table" && item.name === "customers"), "database table is present"); assert.ok(names.includes("customerDeletionPersists") || qualified.some(name => name.includes("customer-deletion.test.ts")), "test is present"); assert.ok(pack.evidence.some(item => String(item.artifact.name).includes("customer-deletion.md")), "documentation is present"); assert.ok(pack.relationships.length > 0 && pack.relationships.every(item => Array.isArray(item.evidence) && item.evidence.length > 0), "returned relationships remain evidence-backed");
  } finally { coordinator.close(); runtime.close(); await cleanup(dir); }
});

test("Milestone 4 correlates domains while preserving false matches, conflicts, and human corrections", async () => {
  const { dir, config } = await fixture();
  const codePath = path.join(dir, "src", "customer.ts"); await mkdir(path.dirname(codePath), { recursive: true });
  await writeFile(codePath, "export class CustomerService {}\nexport interface BillingCustomer {}\nexport class PaymentGW {}\nexport class ShippingGW {}\nexport class OrdersGW {}\n");
  const prismaPath = path.join(dir, "prisma", "schema.prisma"); await mkdir(path.dirname(prismaPath), { recursive: true }); await writeFile(prismaPath, "model Customer {\n id Int @id\n}\n");
  const sqlitePath = path.join(dir, "domain.sqlite"); const externalDb = new DatabaseSync(sqlitePath); externalDb.exec("CREATE TABLE customers(id INTEGER PRIMARY KEY)"); externalDb.close();
  const fetcher: FetchLike = async input => String(input).includes("openapi")
    ? new Response(JSON.stringify({ openapi: "3.1.0", info: { title: "Customer API", version: "1" }, paths: { "/customers": { get: { operationId: "listCustomers" } } } }), { status: 200, headers: { "content-type": "application/json", etag: "1" } })
    : new Response("<h1>Customer Guide</h1><p>The CustomerService manages Customer records.</p>", { status: 200, headers: { "content-type": "text/html", etag: "1" } });
  const runtime = new ContextFabricRuntime(config), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  try {
    await indexer.sync();
    await runtime.sources.sync(new OpenApiSourceProvider(fetcher), "domain-openapi", "Domain API", { urls: ["https://domain.test/openapi.json"] });
    await runtime.sources.sync(new HttpDocumentProvider(fetcher), "domain-docs", "Domain Docs", { urls: ["https://domain.test/docs"] });
    await runtime.sources.sync(new SqliteSourceProvider(), "domain-db", "Domain DB", { filePath: sqlitePath });
    await runtime.plugins.run(new StructuredSourceExtractorPlugin()); await runtime.plugins.run(new ProjectIntelligencePlugin()); await runtime.plugins.run(new DomainResolverPlugin());
    let domain = await runtime.knowledge.domain();
    const customer = domain.concepts.find(item => item.name === "Customer"); assert.ok(customer);
    const customerMappings = domain.mappings.filter(item => item.concept_id === customer.id && item.state === "active");
    assert.ok(customerMappings.length >= 5, "code, API, ORM, database, and documentation must map through one concept");
    assert.ok(customerMappings.every(item => Number(item.confidence) >= 0.85 && Array.isArray(item.evidence) && item.evidence.length > 0));
    assert.ok(!domain.concepts.some(item => item.name === "Billing Customer"), "single-layer name similarity must not create a concept");
    assert.ok(domain.concepts.length <= Math.ceil((await runtime.knowledge.architecture()).relationships.length / 2) + 10, "concept count must remain bounded");

    const customerService = (await runtime.knowledge.search({ text: "CustomerService" })).items.find(item => item.name === "CustomerService" && item.kind === "core:class"); assert.ok(customerService);
    const customerServiceId = customerService.id;
    class ConflictingRolePlugin implements Plugin {
      readonly manifest = { id: "context.conflict-fixture", name: "Conflict Fixture", version: "1", apiVersion: "1", roles: ["enricher" as const], entrypoint: "fixture" }; private ctx?: PluginInitContext;
      async initialize(ctx: PluginInitContext) { this.ctx = ctx; }
      async start() { await this.ctx!.services.emit.emitClaim({ claimType: "context.architecture:role", subject: { entityId: customerServiceId }, predicate: "has-role", object: "repository", confidence: 0.8, sourceClass: "derived", evidence: [{ kind: "entity", refId: customerServiceId, explanation: "Conflicting fixture evidence" }] }); }
    }
    await runtime.plugins.run(new ConflictingRolePlugin()); domain = await runtime.knowledge.domain(); assert.ok(domain.conflicts.some(item => item.status === "open"));
    runtime.control.annotate({ entityId: customerServiceId }, "architecture-role", "domain", "architect");
    let claims = runtime.database.raw.prepare("SELECT id, record_json FROM claims").all().map(row => ({ id: String(row.id), record: JSON.parse(String(row.record_json)) as Record<string, unknown> }));
    const human = claims.find(item => item.record.sourceClass === "human" && (item.record.subject as { entityId?: string }).entityId === customerServiceId); assert.ok(human); assert.equal(human.record.state, "accepted");
    domain = await runtime.knowledge.domain(); const open = domain.conflicts.find(item => item.status === "open"); assert.ok(open);
    runtime.control.annotate({ claimId: String((open.claimIds as string[])[0]) }, "resolve-conflict", human.id, "architect");
    claims = runtime.database.raw.prepare("SELECT id, record_json FROM claims").all().map(row => ({ id: String(row.id), record: JSON.parse(String(row.record_json)) as Record<string, unknown> }));
    assert.equal(claims.find(item => item.id === human.id)?.record.state, "accepted"); assert.ok(claims.filter(item => item.id !== human.id && (item.record.subject as { entityId?: string }).entityId === customerServiceId).some(item => item.record.state === "rejected"));

    const billing = (await runtime.knowledge.search({ text: "BillingCustomer" })).items.find(item => item.name === "BillingCustomer"); assert.ok(billing);
    runtime.control.annotate({ entityId: billing.id }, "same-domain-concept", "Customer", "architect");
    domain = await runtime.knowledge.domain(); assert.ok(domain.mappings.some(item => item.entity_id === billing.id && (item.producer as { component?: string }).component === "human"));
    const automatic = domain.mappings.find(item => item.entity_id === customerServiceId && (item.producer as { component?: string }).component !== "human"); assert.ok(automatic);
    runtime.control.annotate({ entityId: customerServiceId }, "reject-concept-mapping", String(automatic.id), "architect"); await runtime.plugins.run(new DomainResolverPlugin());
    assert.equal((await runtime.knowledge.domain()).mappings.find(item => item.id === automatic.id)?.state, "rejected", "negative mapping must survive resolver reruns");

    for (const name of ["PaymentGW", "ShippingGW"]) { const entity = (await runtime.knowledge.search({ text: name })).items.find(item => item.name === name); assert.ok(entity); runtime.control.annotate({ entityId: entity.id }, "architecture-role", "gateway", "architect"); }
    await runtime.plugins.run(new ProjectIntelligencePlugin());
    const orders = (await runtime.knowledge.search({ text: "OrdersGW" })).items.find(item => item.name === "OrdersGW"); assert.ok(orders);
    const learnedClaim = runtime.database.raw.prepare("SELECT record_json FROM claims").all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>)
      .find(item => item.sourceClass === "learned-rule" && (item.subject as { entityId?: string }).entityId === orders.id); assert.ok(learnedClaim);

    await writeFile(codePath, `${await readFile(codePath, "utf8")}\nexport const revision = 2;\n`); await indexer.indexFile(codePath);
    assert.ok(runtime.control.list().length >= 6, "human annotations must survive machine rebuilds");
    assert.ok((await runtime.knowledge.domain()).mappings.some(item => item.entity_id === billing.id && (item.producer as { component?: string }).component === "human"));
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("Milestone 5 connects design intent without overclaiming visual identity", async () => {
  const { dir, config } = await fixture();
  const sourceDir = path.join(dir, "src"), stylesDir = path.join(dir, "styles"); await mkdir(sourceDir, { recursive: true }); await mkdir(stylesDir, { recursive: true });
  await writeFile(path.join(sourceDir, "Icon.tsx"), "export function Icon() { return <svg aria-hidden='true' />; }\n");
  await writeFile(path.join(sourceDir, "Button.tsx"), `import { Icon } from "./Icon";
export interface ButtonProps {
  variant: "primary" | "secondary";
  disabled?: boolean;
  children?: React.ReactNode;
}
export function Button(props: ButtonProps) { return <button disabled={props.disabled} style={{ color: "var(--color-brand)" }}><Icon />{props.children}</button>; }
`);
  await writeFile(path.join(sourceDir, "Card.tsx"), "export function Card() { return <section style={{ background: '#123456' }}>Card</section>; }\n");
  await writeFile(path.join(sourceDir, "Button.stories.tsx"), "import { Button } from './Button';\nexport default { title: 'Components/Button', component: Button };\nexport const Primary = {};\n");
  await writeFile(path.join(stylesDir, "tokens.css"), ":root { --color-brand: #3366ff; --unused-token: 12px; }\n");
  await writeFile(path.join(stylesDir, "theme.css"), ":root { --color-brand: #3366ff; }\n");
  const figmaPayload = {
    name: "Component library", version: "7", lastModified: "2026-08-01T00:00:00Z",
    document: { id: "0:0", name: "Document", type: "DOCUMENT", children: [
      { id: "1:1", name: "Button", type: "COMPONENT_SET", componentPropertyDefinitions: { Variant: { variantOptions: ["primary", "secondary"] } } },
      { id: "1:2", name: "Card", type: "COMPONENT" }
    ] }, styles: { "S:1": { name: "color.brand", styleType: "FILL" } }
  };
  const storybookPayload = { entries: { "components-button--primary": { id: "components-button--primary", title: "Components/Button", name: "Primary", type: "story", importPath: "./src/Button.stories.tsx", tags: ["autodocs"] } } };
  const fetcher: FetchLike = async input => String(input).includes("figma")
    ? new Response(JSON.stringify(figmaPayload), { status: 200, headers: { "content-type": "application/json" } })
    : new Response(JSON.stringify(storybookPayload), { status: 200, headers: { "content-type": "application/json", etag: "stories-1" } });
  const runtime = new ContextFabricRuntime(config), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  const image = (invert = false, noise = false): Buffer => { const png = new PNG({ width: 8, height: 8 });
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const dark = invert ? x >= 4 : x < 4, value = dark ? 0 : 255, offset = (y * 8 + x) * 4; png.data[offset] = value; png.data[offset + 1] = value; png.data[offset + 2] = value; png.data[offset + 3] = 255; }
    if (noise) { png.data[0] = 16; png.data[1] = 16; png.data[2] = 16; } return PNG.sync.write(png); };
  try {
    await indexer.sync();
    await runtime.sources.sync(new FigmaSourceProvider(fetcher), "figma", "Figma", { fileKeys: ["library"], accessTokenEnv: "FIGMA_TEST_TOKEN", baseUrl: "https://figma.test" });
    await runtime.sources.sync(new StorybookSourceProvider(fetcher), "storybook", "Storybook", { baseUrl: "https://storybook.test" });
    await runtime.plugins.run(new ProjectIntelligencePlugin()); await runtime.plugins.run(new DesignSystemPlugin());
    const design = await runtime.knowledge.design(), button = design.components.find(item => item.name === "Button"), icon = design.components.find(item => item.name === "Icon"), card = design.components.find(item => item.name === "Card");
    assert.ok(button && icon && card); const buttonAttributes = button.attributes as { variants?: string[]; states?: string[]; slots?: string[] };
    assert.deepEqual(buttonAttributes.variants, ["primary", "secondary"]); assert.deepEqual(buttonAttributes.states, ["disabled"]); assert.deepEqual(buttonAttributes.slots, ["children"]);
    assert.ok(runtime.database.raw.prepare("SELECT 1 FROM relationships WHERE type='core:renders' AND source_entity_id=? AND target_entity_id=?").get(String(button.id), String(icon.id)));
    assert.equal(design.tokens.filter(item => item.name === "--color-brand").length, 1, "duplicate declarations must share canonical token identity");
    assert.ok(design.diagnostics.some(item => String(item.title).includes("Unused design token: --unused-token")));
    assert.ok(design.diagnostics.some(item => String(item.title).includes("Hard-coded visual values in src/Card.tsx")));
    const buttonNode = design.figmaNodes.find(item => item.name === "Button"), cardNode = design.figmaNodes.find(item => item.name === "Card"); assert.ok(buttonNode && cardNode);
    const mapping = design.mappings.find(item => item.source_entity_id === button.id && item.target_entity_id === buttonNode.id); assert.ok(mapping);
    assert.ok(Number(mapping.confidence) >= 0.85); assert.ok(Array.isArray(mapping.evidence) && mapping.evidence.length >= 2);
    assert.ok(!design.mappings.some(item => item.source_entity_id === card.id || item.target_entity_id === cardNode.id), "an exact name alone must not establish cross-system identity");
    assert.ok(design.diagnostics.some(item => String(item.title).includes("Card")), "unverified mappings must surface as gaps");
    assert.ok(design.stories.some(item => String(item.name).includes("Primary")));

    const metadata = { viewport: "8x8", theme: "light", componentState: "primary", width: 8, height: 8 };
    const first = await runtime.visual.storeScreenshot("visual-test", "render://button/base", "Button/base", image(), metadata);
    const noisy = await runtime.visual.storeScreenshot("visual-test", "render://button/noisy", "Button/noisy", image(false, true), metadata);
    const inverted = await runtime.visual.storeScreenshot("visual-test", "render://button/inverted", "Button/inverted", image(true), metadata);
    const noiseComparison = runtime.visual.compare({ ...first, metadata }, { ...noisy, metadata }); assert.equal(noiseComparison.exact, false); assert.ok(noiseComparison.perceptualSimilarity > 0.9); assert.equal(noiseComparison.structuralMatch, true);
    assert.ok(runtime.visual.compare({ ...first, metadata }, { ...inverted, metadata }).perceptualSimilarity < 0.25);
    const failed = await runtime.visual.captureWith("visual-test", "render://unavailable", "Unavailable", metadata, async () => { throw new Error("render unavailable"); }); assert.equal(failed.ok, false);
    assert.ok(runtime.database.raw.prepare("SELECT 1 FROM plugin_diagnostics WHERE plugin_id='context.renderer-electron' AND code='render-failure'").get());
    assert.ok((await runtime.knowledge.design()).renderedStates.length >= 3, "renderer failure must not invalidate successful visual evidence");
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("Milestone 6 reconstructs bounded runtime flows while preserving static uncertainty", async () => {
  const { dir, config } = await fixture(), sourceDir = path.join(dir, "src"), runtimeDir = path.join(dir, "runtime"); await mkdir(sourceDir, { recursive: true }); await mkdir(runtimeDir, { recursive: true });
  await writeFile(path.join(sourceDir, "flow.tsx"), `export function CheckoutPage() { return submitOrder(); }
export function submitOrder() { return saveOrder(); }
export function saveOrder() { return writeOrder(); }
export function writeOrder() { return publishOrder(); }
export function publishOrder() { return true; }
export function sendReceipt() { return true; }
`);
  const attr = (key: string, value: string) => ({ key, value: { stringValue: value } }), start = String(Date.parse("2026-08-02T01:00:00Z") * 1_000_000), end = String(Date.parse("2026-08-02T01:00:01Z") * 1_000_000);
  const span = (spanId: string, parentSpanId: string | undefined, name: string, extra: Array<{ key: string; value: { stringValue: string } }> = []) => ({ traceId: "checkout-trace", spanId, ...(parentSpanId ? { parentSpanId } : {}), name, startTimeUnixNano: start, endTimeUnixNano: end, attributes: [attr("context.entity.name", name), ...extra] });
  const otel = { resourceSpans: [{ resource: { attributes: [attr("service.name", "checkout")] }, scopeSpans: [{ spans: [
    span("1", undefined, "CheckoutPage"), span("2", "1", "submitOrder"), span("3", "2", "saveOrder"),
    span("4", "3", "writeOrder", [attr("db.operation.name", "INSERT"), attr("db.collection.name", "orders")]),
    span("5", "4", "publishOrder", [attr("messaging.operation.name", "publish"), attr("messaging.destination.name", "order.created")]),
    span("6", "5", "sendReceipt", [attr("messaging.operation.name", "receive"), attr("messaging.destination.name", "order.created")])
  ] }] }] };
  await writeFile(path.join(runtimeDir, "checkout.otel.json"), JSON.stringify(otel));
  await writeFile(path.join(runtimeDir, "checkout.har"), JSON.stringify({ log: { entries: [{ pageref: "CheckoutPage", startedDateTime: "2026-08-02T01:00:00Z", time: 42, request: { method: "POST", url: "https://shop.test/orders" }, response: { status: 201 } }] } }));
  await writeFile(path.join(runtimeDir, "playwright-trace.jsonl"), `${JSON.stringify({ traceId: "pw-trace", apiName: "CheckoutPage", startTime: "2026-08-02T01:00:00Z" })}\n${JSON.stringify({ traceId: "pw-trace", apiName: "submitOrder", endTime: "2026-08-02T01:00:01Z" })}\n`);
  await writeFile(path.join(runtimeDir, "coverage-final.json"), JSON.stringify({ [path.join(sourceDir, "flow.tsx")]: { s: { "0": 1, "1": 0, "2": 3 } } }));
  const logLines = [JSON.stringify({ traceId: "log-flow", source: "sendReceipt", target: "mail.delivered", relationship: "publishes", count: 3, timestamp: "2026-08-02T01:01:00Z" }), JSON.stringify({ traceId: "sql-flow", service: "writeOrder", sql: "SELECT * FROM orders", count: 9, timestamp: "2026-08-02T01:01:01Z" })];
  for (let index = 0; index < 8; index++) logLines.push(JSON.stringify({ traceId: `overflow-${index}`, source: "CheckoutPage", target: "submitOrder", relationship: "observed-call", timestamp: `2026-08-02T01:02:0${index}Z` }));
  await writeFile(path.join(runtimeDir, "application.log"), `${logLines.join("\n")}\n`);
  const runtime = new ContextFabricRuntime(config), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  try {
    await indexer.sync(); await runtime.plugins.run(new TypeScriptResolverPlugin()); await runtime.plugins.run(new RuntimeEvidencePlugin(), { retentionDays: 30, maxTraces: 3 });
    const view = await runtime.knowledge.runtime(), types = new Set(view.relationships.map(item => item.type));
    for (const type of ["core:may-call", "core:observed-call", "core:reads", "core:writes", "core:publishes", "core:consumes"]) assert.ok(types.has(type), `missing ${type}`);
    assert.ok(view.relationships.some(item => item.type === "core:may-call" && item.status === "inferred"));
    assert.ok(view.relationships.some(item => item.type === "core:observed-call" && item.status === "observed"));
    assert.ok(view.observations.some(item => item.type === "context.runtime:coverage"));
    assert.ok(view.traces.length <= 3, "retention policy must bound trace cardinality");
    assert.ok(view.traces.every(item => Number(item.sample_count) >= 1 && item.representative_artifact_id));
    const entities = (await runtime.knowledge.search({ text: "", limit: 100 })).items, checkout = entities.find(item => item.name === "CheckoutPage"), receipt = entities.find(item => item.name === "sendReceipt"); assert.ok(checkout && receipt);
    const trace = await runtime.knowledge.trace({ startId: checkout.id, endId: receipt.id, maxDepth: 8 }); assert.ok(trace.paths.some(pathIds => pathIds.at(-1) === receipt.id), "UI-to-downstream runtime path must be reconstructable");
    assert.ok(trace.edges.some(edge => edge.type === "core:observed-call"));
    const mcp = new McpServer(runtime.knowledge), response = await mcp.handle({ jsonrpc: "2.0", id: 61, method: "tools/call", params: { name: "trace", arguments: { startId: checkout.id, endId: receipt.id } } }); assert.match(JSON.stringify(response), /observed-call/);
    assert.ok(Number(runtime.database.raw.prepare("SELECT COUNT(DISTINCT trace_id) AS count FROM runtime_aggregates").get()?.count) <= 3);
    assert.ok(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM observations WHERE type LIKE 'context.runtime:%'").get()?.count) < 50, "representative observations must stay bounded below raw event volume");
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("Milestone 7 builds precise, bounded, source-backed Context Packs", async () => {
  const { dir, config } = await fixture(), sourceDir = path.join(dir, "src"); await mkdir(sourceDir, { recursive: true });
  await writeFile(path.join(sourceDir, "checkout.ts"), `export function checkoutFeature() { return submitCheckout(); }
export function submitCheckout() { return persistCheckout(); }
export function persistCheckout() { return publishCheckout(); }
export function publishCheckout() { return true; }
`);
  for (let index = 0; index < 30; index++) await writeFile(path.join(sourceDir, `unrelated-${index}.ts`), `export function unrelatedSymbol${index}() { return ${index}; }\n`);
  const runtime = new ContextFabricRuntime(config), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  try {
    await indexer.sync(); await runtime.plugins.run(new TypeScriptResolverPlugin());
    const checkout = (await runtime.knowledge.search({ text: "checkoutFeature" })).items[0]; assert.ok(checkout); const checkoutId = checkout.id;
    class GapFixture implements Plugin { readonly manifest = { id: "context.context-gap-fixture", name: "Context Gap", version: "1", apiVersion: "1", roles: ["investigator" as const], entrypoint: "fixture" }; private context?: PluginInitContext; async initialize(context: PluginInitContext) { this.context = context; } async start() { await this.context!.services.emit.emitGap({ type: "missing-link", title: "Checkout external contract is unknown", targetRefs: [{ kind: "entity", id: checkoutId }], evidence: [{ kind: "entity", refId: checkoutId, explanation: "Fixture uncertainty" }], priority: 20, confidence: 1 }); } }
    await runtime.plugins.run(new GapFixture());
    const started = performance.now(), compact = await runtime.knowledge.context({ query: "How does checkout work?", mode: "compact", consumer: "coding" }); assert.ok(performance.now() - started < 1000, "query planner exceeded one second");
    assert.equal(compact.plan.semanticAvailable, false); assert.ok(compact.plan.channels.includes("lexical") && compact.plan.channels.includes("graph")); assert.ok(compact.estimatedTokens <= 2000); assert.ok(compact.evidence.length > 0); assert.ok(compact.unresolved.some(item => String(item.title).includes("external contract")));
    assert.ok(compact.items.some(item => item.name === "checkoutFeature")); assert.ok(compact.items.filter(item => item.name.startsWith("unrelatedSymbol")).length <= 1, "compact retrieval must suppress irrelevant lexical noise");
    assert.equal(new Set(compact.evidence.map(item => String(item.artifact.id))).size, compact.evidence.length, "source evidence must be deduplicated");
    const deep = await runtime.knowledge.context({ query: "How does checkout work?", mode: "deep", consumer: "architecture" });
    for (const name of ["checkoutFeature", "submitCheckout", "persistCheckout", "publishCheckout"]) assert.ok(deep.items.some(item => item.name === name), `deep structural closure omitted ${name}`);
    assert.ok(deep.relationships.filter(item => item.type === "core:may-call").length >= 3); assert.ok(deep.estimatedTokens <= 24000); assert.ok(deep.items.length >= compact.items.length);
    const saved = await runtime.knowledge.saveInvestigation({ name: "Checkout flow", query: "How does checkout work?", mode: "deep", consumer: "architecture" }); assert.ok(saved.id); assert.equal((await runtime.knowledge.investigations())[0]?.name, "Checkout flow");
    const mcp = new McpServer(runtime.knowledge), response = await mcp.handle({ jsonrpc: "2.0", id: 71, method: "tools/call", params: { name: "context", arguments: { query: "checkout", mode: "compact", consumer: "coding" } } }); const serialized = JSON.stringify(response); assert.match(serialized, /tokenBudget/); assert.match(serialized, /primary_artifact_id|primaryArtifactId/);
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("Milestone 8 learns only from independent corrections and exposes stale knowledge", async () => {
  const { dir, config } = await fixture(), codePath = path.join(dir, "src", "gateways.ts"); await mkdir(path.dirname(codePath), { recursive: true }); await writeFile(codePath, "export class PaymentGW {}\nexport class ShippingGW {}\nexport class OrdersGW {}\n");
  const runtime = new ContextFabricRuntime(config), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  try {
    await indexer.sync(); const entities = (await runtime.knowledge.search({ text: "GW", limit: 20 })).items, payment = entities.find(item => item.name === "PaymentGW"), shipping = entities.find(item => item.name === "ShippingGW"), orders = entities.find(item => item.name === "OrdersGW"); assert.ok(payment && shipping && orders); const ordersId = orders.id;
    runtime.control.annotate({ entityId: payment.id }, "architecture-role", "gateway", "architect"); runtime.control.annotate({ entityId: shipping.id }, "architecture-role", "gateway", "architect");
    let quality = await runtime.knowledge.quality(), rule = quality.rules.find(item => item.name === "GW means gateway"); assert.ok(rule); assert.equal(rule.state, "verified"); assert.equal((rule.evidence as unknown[]).length, 2);
    await runtime.plugins.run(new ProjectIntelligencePlugin()); let learned = runtime.database.raw.prepare("SELECT record_json FROM claims").all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>).find(item => item.sourceClass === "learned-rule" && (item.subject as { entityId?: string }).entityId === ordersId); assert.ok(learned);
    await runtime.plugins.run(new ProjectIntelligencePlugin()); quality = await runtime.knowledge.quality(); rule = quality.rules.find(item => item.name === "GW means gateway"); assert.equal((rule?.evidence as unknown[]).length, 2, "a rule's own output must not reinforce its evidence"); assert.equal(rule?.state, "verified");
    class NoisyGapFixture implements Plugin { readonly manifest = { id: "context.gap-noise-fixture", name: "Gap Noise", version: "1", apiVersion: "1", roles: ["investigator" as const], entrypoint: "fixture" }; private context?: PluginInitContext; async initialize(context: PluginInitContext) { this.context = context; } async start() { for (let index = 0; index < 20; index++) await this.context!.services.emit.emitGap({ type: "missing-link", title: "Repeated unresolved gateway", targetRefs: [{ kind: "entity", id: ordersId }], evidence: [{ kind: "entity", refId: ordersId }], priority: 25, confidence: 0.8 }); } }
    await runtime.plugins.run(new NoisyGapFixture()); quality = await runtime.knowledge.quality(); const gaps = quality.gaps.filter(item => item.title === "Repeated unresolved gateway"); assert.equal(gaps.length, 1, "repeated gaps must deduplicate"); assert.equal(gaps[0]?.occurrenceCount, 20); assert.ok(Number(gaps[0]?.priorityScore) > 0);
    runtime.control.setRuleState(String(rule!.id), "disabled", "architect"); assert.equal((await runtime.knowledge.quality()).rules.find(item => item.id === rule!.id)?.state, "disabled");
    await rm(codePath); await indexer.sync(); quality = await runtime.knowledge.quality(); assert.equal(quality.rules.find(item => item.id === rule!.id)?.stale, true); assert.ok(quality.staleAnnotations.length >= 2, "annotations against deleted entities must be reviewable as stale");
    runtime.control.setGapState(String(gaps[0]!.id), "ignored"); assert.equal((await runtime.knowledge.quality()).gaps.find(item => item.id === gaps[0]!.id)?.status, "ignored");
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("Milestone 9 keeps provider reasoning optional, bounded, and fully provenance-marked", async () => {
  const offFixture = await fixture(), off = new ContextFabricRuntime(offFixture.config); try { await off.plugins.run(new SyntheticSourcePlugin()); assert.ok((await off.knowledge.search({ text: "Foundation" })).items.length); await assert.rejects(() => off.reasoning.execute({ type: "investigate-gap", input: "test", evidence: [{ kind: "entity", refId: "fixture" }] }), /disabled/); } finally { off.close(); await cleanup(offFixture.dir); }
  const { dir, config } = await fixture(), runtime = new ContextFabricRuntime({ ...config, reasoning: { enabled: true } });
  class FixtureReasoner implements ReasoningProvider { readonly version = "1"; readonly auth = "local" as const; calls = 0; constructor(readonly id: string, readonly name: string, private readonly role: string, private readonly fail = false) {} async capabilities(): Promise<ReasoningCapabilities> { return { structuredOutput: true, vision: false, toolUse: false, embeddings: false, streaming: false, maxContextTokens: 10000, models: [{ id: `${this.id}-model` }] }; } async status() { return { ready: true }; } async execute(task: ReasoningTask): Promise<ReasoningResult> { this.calls++; if (this.fail) throw new Error("provider unavailable"); const subject = (task.input as { entityId: string }).entityId, ev = task.evidence; return { output: { role: this.role }, claims: [{ claimType: "context.architecture:role", subject: { entityId: subject }, predicate: "has-role", object: this.role, confidence: 0.7, sourceClass: "derived", evidence: ev }], proposedRules: [{ name: `${this.role} proposal`, ruleType: "classification", matcher: { suffix: "Fixture" }, effect: { architectureRole: this.role }, confidence: 0.6, evidence: ev }], evidenceUsed: ev, model: `${this.id}-model`, usage: { inputTokens: 20, outputTokens: 10 } }; } }
  try {
    await runtime.plugins.run(new SyntheticSourcePlugin()); const entity = (await runtime.knowledge.search({ text: "Foundation" })).items[0]; assert.ok(entity); const ev = [{ kind: "entity" as const, refId: entity.id, explanation: "Deterministic entity grounding" }];
    const alpha = new FixtureReasoner("provider.alpha", "Alpha", "service"), beta = new FixtureReasoner("provider.beta", "Beta", "repository"), broken = new FixtureReasoner("provider.broken", "Broken", "controller", true); runtime.reasoning.register(alpha); runtime.reasoning.register(beta); runtime.reasoning.register(broken);
    const task: ReasoningTask = { type: "classify-architecture", input: { entityId: entity.id }, evidence: ev, requiredCapabilities: ["structuredOutput"], maxInputTokens: 100, maxOutputTokens: 100 };
    await runtime.reasoning.execute(task, alpha.id); await runtime.reasoning.execute(task, alpha.id); assert.equal(alpha.calls, 1, "identical investigations must deduplicate"); await runtime.reasoning.execute(task, beta.id);
    const claims = runtime.database.raw.prepare("SELECT record_json FROM claims").all().map(row => JSON.parse(String(row.record_json)) as Record<string, unknown>).filter(item => (item.subject as { entityId?: string }).entityId === entity.id); assert.equal(claims.length, 2); assert.ok(claims.every(item => item.sourceClass === "ai" && (item.producer as { model?: string }).model && (item.metadata as { task?: string }).task === "classify-architecture"));
    assert.ok(runtime.database.raw.prepare("SELECT 1 FROM conflicts WHERE status='open'").get(), "provider variance must remain an explicit conflict");
    const executions = runtime.database.raw.prepare("SELECT * FROM reasoning_executions ORDER BY provider_id").all(); assert.equal(executions.filter(row => row.status === "completed").length, 2); assert.ok(executions.every(row => row.input_fingerprint));
    const proposedRules = (await runtime.knowledge.quality()).rules.filter(item => (item.producer as { component?: string } | undefined)?.component === "reasoning-provider"); assert.equal(proposedRules.length, 2); assert.ok(proposedRules.every(item => item.state === "proposed"), "AI rules must never be auto-verified");
    await assert.rejects(() => runtime.reasoning.execute({ ...task, evidence: [{ kind: "external", refId: "secret" }] }, alpha.id), /data boundary/); assert.equal(alpha.calls, 1);
    await assert.rejects(() => runtime.reasoning.execute({ ...task, input: { entityId: "different" } }, broken.id), /provider unavailable/); assert.equal(runtime.database.raw.prepare("SELECT status FROM reasoning_executions WHERE provider_id='provider.broken'").get()?.status, "failed");
    assert.ok((await runtime.knowledge.context({ query: "Foundation", mode: "compact" })).items.length, "deterministic context must remain usable alongside failed providers");
  } finally { runtime.close(); await cleanup(dir); }
});

test("Milestone 10 hardens scale, cleanup, workers, migrations, and concurrent headless reads", async () => {
  const { dir, config } = await fixture(), sourceDir = path.join(dir, "src"); await mkdir(sourceDir, { recursive: true });
  await Promise.all(Array.from({ length: 250 }, (_, index) => writeFile(path.join(sourceDir, `large-${index}.ts`), `export function largeSymbol${index}(value:number){return value+${index}}\n`)));
  const runtime = new ContextFabricRuntime(config), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined)), memory = process.memoryUsage().rss, started = performance.now();
  let server: ReturnType<McpServer["listenHttp"]> | undefined;
  try {
    const full = await indexer.sync(), fullMs = performance.now() - started; assert.equal(full.indexed, 250); assert.ok(fullMs < 30_000); assert.ok(process.memoryUsage().rss - memory < 512 * 1024 * 1024);
    const changed = path.join(sourceDir, "large-0.ts"); await writeFile(changed, "export function largeSymbol0(value:number){return value+1}\n"); const incremental = performance.now(); await indexer.indexFile(changed); assert.ok(performance.now() - incremental < 2_000, "single-file development update became unresponsive");
    await assert.rejects(() => runtime.workers.run("crash", null), /fixture worker crash|Worker exited/); assert.equal(await runtime.workers.run<number[], number>("sum", [10, 20]), 30, "worker pool must recover after an isolated crash");
    const incompatible: Plugin = { manifest: { id: "context.incompatible", name: "Incompatible", version: "1", apiVersion: "2", roles: ["extractor"], entrypoint: "fixture" } }; await assert.rejects(() => runtime.plugins.run(incompatible), /Unsupported plugin API version/);
    server = new McpServer(runtime.knowledge).listenHttp(0); await once(server, "listening"); const address = server.address(); assert.ok(address && typeof address !== "string");
    const responses = await Promise.all(Array.from({ length: 32 }, (_, index) => fetch(`http://127.0.0.1:${address.port}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: index, method: "tools/call", params: { name: "search", arguments: { query: `largeSymbol${index}` } } }) }))); assert.ok(responses.every(response => response.status === 200));
    await runtime.blobs.put(new TextEncoder().encode("orphan blob"), "text/plain"); await rm(path.join(sourceDir, "large-249.ts")); await indexer.sync(); const cleanupResult = await runtime.maintenance.compact(); assert.ok(cleanupResult.deletedArtifacts >= 1); assert.ok(cleanupResult.removedBlobs >= 1); assert.equal(runtime.maintenance.integrity().ok, true); const diagnostics = runtime.maintenance.diagnostics(); assert.equal(diagnostics.journalMode, "wal"); assert.equal(diagnostics.schemaVersion, 16);
  } finally { if (server) await new Promise<void>(resolve => server!.close(() => resolve())); indexer.close(); runtime.close(); await cleanup(dir); }

  const corrupt = await fixture(); await mkdir(path.dirname(path.join(corrupt.config.dataDir, "knowledge.sqlite")), { recursive: true }); await writeFile(path.join(corrupt.config.dataDir, "knowledge.sqlite"), "this is not sqlite"); const recovered = new ContextFabricRuntime(corrupt.config); try { assert.ok(recovered.database.recoveredFrom); assert.equal(recovered.maintenance.integrity().ok, true); assert.equal(Number(recovered.database.raw.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()?.version), 16); } finally { recovered.close(); await cleanup(corrupt.dir); }
});

test("acceptance audit preserves unknown text, signals stale evidence, and exposes entity resources", async () => {
  const { dir, config } = await fixture(), unknown = path.join(dir, "legacy", "feature.proprietary"); await mkdir(path.dirname(unknown), { recursive: true }); await writeFile(unknown, "ProprietaryCancellationSwitch enabled for customer deletion\n");
  class StaleProvider implements SourceProvider<{ staleAfterMs: number }> { readonly manifest = { id: "context.stale-fixture", name: "Stale Fixture", version: "1", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "fixture" }; readonly sourceKind = "documentation"; async *discover(): AsyncIterable<ArtifactDescriptor> { yield { uri: "docs://stale/customer", artifactType: "http:document", name: "Stale Customer Contract", mediaType: "text/plain", revision: "rev-7" }; } async fetch(descriptor: ArtifactDescriptor): Promise<FetchedArtifact> { return { descriptor, content: { type: "text", text: "Customer deletion contract and cancellation dependencies" }, observedAt: "2026-07-01T00:00:00Z" }; } }
  const runtime = new ContextFabricRuntime(config), indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  try {
    await indexer.sync(); const unknownResult = await runtime.knowledge.search({ text: "ProprietaryCancellationSwitch" }); assert.ok(unknownResult.items.some(item => item.kind === "core:text")); const artifact = unknownResult.items.find(item => item.kind === "core:text"); assert.ok(artifact && (await runtime.knowledge.source({ id: artifact.id }))?.content?.includes("customer deletion"));
    const sync = await runtime.sources.sync(new StaleProvider(), "stale-docs", "Stale Docs", { staleAfterMs: 1 }); assert.equal(sync.status, "ready"); await runtime.plugins.run(new StructuredSourceExtractorPlugin()); runtime.database.raw.prepare("UPDATE sources SET last_successful_sync_at='2026-07-01T00:00:00Z' WHERE id=?").run(sync.sourceId);
    assert.equal((await runtime.knowledge.sources()).find(item => item.id === sync.sourceId)?.status, "stale"); const pack = await runtime.knowledge.context({ query: "Stale Customer Contract", mode: "compact" }); assert.ok(pack.evidence.some(item => item.artifact.stale === true)); assert.ok(pack.unresolved.some(item => item.type === "stale-evidence"));
    const mcp = new McpServer(runtime.knowledge), listed = await mcp.handle({ jsonrpc: "2.0", id: 1, method: "resources/list" }), resources = (listed?.result as { resources: Array<{ uri: string }> }).resources; assert.ok(resources.length > 0); const read = await mcp.handle({ jsonrpc: "2.0", id: 2, method: "resources/read", params: { uri: resources[0]!.uri } }); assert.match(JSON.stringify(read), /entity|relationships/);
    const related = runtime.database.raw.prepare("SELECT source_entity_id FROM relationships LIMIT 1").get(); if (related) { const inspected = await runtime.knowledge.inspect({ id: String(related.source_entity_id) }); assert.ok(inspected.relationships.every(item => Array.isArray(item.evidence) && typeof item.producer === "object"), "relationship inspection must expose parsed evidence and producer provenance"); }
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("MCP stdio transport exchanges newline-delimited JSON-RPC", async () => {
  const { dir } = await fixture();
  const child = spawn(process.execPath, [path.resolve("dist/apps/headless.js"), "mcp-stdio"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
  try {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" })}\n`);
    const [chunk] = await once(child.stdout, "data") as [Buffer];
    const response = JSON.parse(chunk.toString("utf8")) as { id: number; result: { tools: unknown[] } };
    assert.equal(response.id, 9); assert.equal(response.result.tools.length, 6);
  } finally { child.kill(); await once(child, "exit").catch(() => undefined); await cleanup(dir); }
});

test("Milestone 1 scale gate indexes 100 TypeScript artifacts within bounded local resources", async () => {
  const { dir, config } = await fixture();
  const sourceDir = path.join(dir, "src"); await mkdir(sourceDir, { recursive: true });
  await Promise.all(Array.from({ length: 100 }, (_, index) => writeFile(path.join(sourceDir, `module-${index}.ts`),
    `export function symbol${index}(value: number) { return value + ${index}; }\n`)));
  const runtime = new ContextFabricRuntime(config); const indexer = new FilesystemIndexer(runtime, dir, new JsonLogger(() => undefined));
  const beforeMemory = process.memoryUsage().rss, started = performance.now();
  try {
    const result = await indexer.sync(); const elapsed = performance.now() - started;
    assert.equal(result.indexed, 100); assert.equal(result.diagnostics.length, 0);
    assert.equal(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM entities WHERE kind='core:function'").get()?.count), 100);
    assert.ok(elapsed < 15_000, `indexing took ${elapsed.toFixed(0)}ms`);
    assert.ok(process.memoryUsage().rss - beforeMemory < 256 * 1024 * 1024, "indexing exceeded the 256 MiB gate budget");
    const queryStarted = performance.now(), latencies: number[] = [];
    for (let index = 0; index < 100; index++) { const started = performance.now(); assert.equal((await runtime.knowledge.search({ text: `symbol${index}`, limit: 5 })).items[0]?.name, `symbol${index}`); latencies.push(performance.now() - started); }
    assert.ok(performance.now() - queryStarted < 2_000, "100 exact symbol queries exceeded two seconds");
    latencies.sort((a, b) => a - b); assert.ok((latencies[94] ?? Infinity) < 500, "exact search p95 exceeded NFR-002");
  } finally { indexer.close(); runtime.close(); await cleanup(dir); }
});

test("background worker executes outside the main event loop", async () => {
  const { dir, config } = await fixture();
  try {
    const runtime = new ContextFabricRuntime(config);
    assert.equal(await runtime.workers.run<number[], number>("sum", [1, 2, 3, 4]), 10);
    runtime.close();
  } finally { await cleanup(dir); }
});

test("background indexing detects crashes, restarts with a bound, and reports exhaustion", async () => {
  const { dir, config } = await fixture(), result = { operationId: "recovered", discovered: 1, indexed: 1, unchanged: 0, deleted: 0, diagnostics: [], dependencySources: 0, configuredSources: 0, embeddings: 0 };
  class FixtureIndexWorker extends EventEmitter {
    constructor(private readonly failure: "crash" | "budget" | undefined) { super(); setImmediate(() => { if (this.failure === "crash") this.emit("exit", 13); else if (this.failure === "budget") { this.emit("message", { ok: false, error: "Memory budget reached before completing enrichment:architecture: 1400/1600 MiB. Progress is durable; refresh again to resume." }); this.emit("exit", 0); } else { this.emit("message", { ok: true, result }); this.emit("exit", 0); } }); }
    async terminate(): Promise<number> { return 0; }
  }
  try {
    let starts = 0; const activities: Array<{ stage: string; action: string; label: string; detail?: string }> = [];
    let forwardedMemory = 0; const recovered = new BackgroundIndexingClient(config, config.project.rootPath, activity => activities.push(activity), { maxRestarts: 2, restartBaseDelayMs: 0, workerFactory: (_action, _id, maxMemoryMb) => { forwardedMemory = maxMemoryMb; return new FixtureIndexWorker(++starts === 1 ? "crash" : undefined); } });
    assert.equal((await recovered.sync()).operationId, "recovered"); assert.equal(starts, 2); assert.equal(forwardedMemory, 4_096); assert.ok(activities.some(activity => activity.action === "checking" && activity.label === "Restarting sync worker" && activity.detail?.includes("1/2"))); assert.equal(activities.filter(activity => activity.action === "failed").length, 0);
    let checkpointStarts = 0; const checkpointed = new BackgroundIndexingClient(config, config.project.rootPath, undefined, { maxRestarts: 2, restartBaseDelayMs: 0, workerFactory: () => new FixtureIndexWorker(++checkpointStarts === 1 ? "budget" : undefined) });
    assert.equal((await checkpointed.sync()).operationId, "recovered"); assert.equal(checkpointStarts, 2, "durable memory checkpoints should resume automatically in a fresh worker");
    let failures = 0; const exhaustedActivities: Array<{ action: string; detail?: string }> = [];
    const exhausted = new BackgroundIndexingClient(config, config.project.rootPath, activity => exhaustedActivities.push(activity), { maxRestarts: 2, restartBaseDelayMs: 0, workerFactory: () => { failures++; return new FixtureIndexWorker("crash"); } });
    await assert.rejects(() => exhausted.sync(), /exited 13 without a result/); assert.equal(failures, 3); assert.equal(exhaustedActivities.filter(activity => activity.action === "failed").length, 1); assert.match(exhaustedActivities.find(activity => activity.action === "failed")?.detail ?? "", /restart limit reached/);
  } finally { await cleanup(dir); }
});

test("full indexing orchestration runs outside the caller event loop", async () => {
  const { dir, config } = await fixture(); await mkdir(path.join(dir, "src"), { recursive: true }); await writeFile(path.join(dir, "src", "worker-fixture.ts"), "export function indexedInBackground() { return true; }\n"); let ticks = 0; const timer = setInterval(() => ticks++, 5), activities: Array<{ stage: string; action: string }> = [];
  try { const client = new BackgroundIndexingClient(config, config.project.rootPath, activity => activities.push(activity)), first = client.sync(), duplicate = client.sync(); assert.equal(first, duplicate, "concurrent full refresh requests should share one isolated worker"); const result = await first; assert.ok(result.indexed >= 1); assert.ok(ticks > 2, "caller event loop should continue while the index worker runs"); assert.ok(activities.some(activity => activity.stage === "operation" && activity.action === "started")); assert.ok(activities.some(activity => activity.stage === "parsing" && activity.action === "completed")); assert.equal(activities.filter(activity => activity.stage === "operation" && activity.action === "completed").length, 1); const runtime = new ContextFabricRuntime(config); try { runtime.database.raw.exec("BEGIN IMMEDIATE; ROLLBACK"); assert.equal((await runtime.knowledge.search({ text: "indexedInBackground" })).items[0]?.name, "indexedInBackground"); } finally { runtime.close(); } }
  finally { clearInterval(timer); await cleanup(dir); }
});

test("bounded scheduler records completed work", async () => {
  const { dir, config } = await fixture();
  try {
    const runtime = new ContextFabricRuntime(config);
    runtime.scheduler.register("test:job", async payload => { assert.equal(payload.value, 42); });
    await runtime.scheduler.schedule({ type: "test:job", pluginId: "context.test", payload: { value: 42 } });
    assert.equal(runtime.database.raw.prepare("SELECT status FROM jobs").get()?.status, "completed");
    runtime.close();
  } finally { await cleanup(dir); }
});
