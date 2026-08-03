import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { loadConfig, type ContextFabricConfig } from "../core/config.js";
import { JsonHttpReasoningProvider, MemoryCredentialStore, type ProviderStatus, type ReasoningResult } from "../core/reasoning.js";
import { ContextFabricRuntime } from "../core/runtime.js";

const temporary = () => mkdtemp(path.join(process.cwd(), ".test-context-fabric-project-"));
const cleanup = (directory: string) => rm(directory, { recursive: true, force: true });

test("selected working directory owns project configuration and relocates default local data", async () => {
  const priorRoot = await temporary(), selectedRoot = await temporary();
  try {
    const stale: ContextFabricConfig = { project: { id: "relocated", name: "Relocated", rootPath: priorRoot }, dataDir: path.join(priorRoot, ".context-fabric", "data"), workerConcurrency: 2, pluginConfig: {} };
    const configPath = path.join(selectedRoot, ".context-fabric", "config.json"); await mkdir(path.dirname(configPath), { recursive: true }); await writeFile(configPath, JSON.stringify(stale));
    const loaded = await loadConfig(selectedRoot); assert.equal(loaded.project.rootPath, path.resolve(selectedRoot)); assert.equal(loaded.dataDir, path.join(path.resolve(selectedRoot), ".context-fabric", "data"));
    const persisted = JSON.parse(await readFile(configPath, "utf8")) as ContextFabricConfig; assert.equal(persisted.project.rootPath, path.resolve(selectedRoot)); assert.equal(persisted.resourcePolicy?.indexingWorkerMemoryMb, 4_096);
  } finally { await cleanup(priorRoot); await cleanup(selectedRoot); }
});

test("OAuth device login stores sessions outside the knowledge index and supports logout", async () => {
  const directory = await temporary(), credentials = new MemoryCredentialStore(); let tokenPolls = 0, apiCalls = 0;
  const config: ContextFabricConfig = { project: { id: "oauth", name: "OAuth", rootPath: directory }, dataDir: path.join(directory, ".context-fabric", "data"), workerConcurrency: 1, pluginConfig: {}, reasoning: { enabled: true } };
  const evidence = [{ kind: "entity" as const, refId: "entity-1", explanation: "Deterministic test evidence" }];
  const result: ReasoningResult = { output: { role: "service" }, evidenceUsed: evidence, usage: { inputTokens: 4, outputTokens: 2 } };
  const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.endsWith("/device")) { assert.match(String(init?.body), /client_id=desktop-client/); return Response.json({ device_code: "private-device-code", user_code: "ABCD-EFGH", verification_uri: "https://login.example/device", expires_in: 600, interval: 1 }); }
    if (url.endsWith("/token")) { tokenPolls++; return tokenPolls === 1 ? Response.json({ error: "authorization_pending" }, { status: 400 }) : Response.json({ access_token: "access-token-secret", refresh_token: "refresh-token-secret", token_type: "Bearer", expires_in: 3600 }); }
    apiCalls++; assert.equal(new Headers(init?.headers).get("authorization"), "Bearer access-token-secret"); return Response.json(result);
  };
  const runtime = new ContextFabricRuntime(config), provider = new JsonHttpReasoningProvider({ id: "context.reasoning-test-oauth", name: "Test OAuth", endpoint: "https://api.example/reason", model: "test-model", auth: "oauth", oauth: { deviceAuthorizationEndpoint: "https://login.example/device", tokenEndpoint: "https://login.example/token", clientId: "desktop-client", scopes: ["reasoning"] } }, fetcher as typeof fetch, credentials);
  runtime.reasoning.register(provider);
  try {
    const before = (await runtime.reasoning.list())[0] as { canLogin: boolean; status: ProviderStatus }; assert.equal(before.canLogin, true); assert.equal(before.status.ready, false); assert.equal(before.status.message, "Authentication required");
    const challenge = await runtime.reasoning.beginLogin(provider.id); assert.equal(challenge.userCode, "ABCD-EFGH"); assert.equal("deviceCode" in challenge, false, "private device code must not cross the UI boundary");
    assert.equal((await runtime.reasoning.pollLogin(challenge.loginId)).status, "pending"); assert.equal((await runtime.reasoning.pollLogin(challenge.loginId)).status, "connected");
    const connected = (await runtime.reasoning.list())[0] as { status: ProviderStatus }; assert.deepEqual(connected.status, { ready: true, credentialSource: "oauth-session" });
    await runtime.reasoning.execute({ type: "classify-architecture", input: { entityId: "entity-1" }, evidence }, provider.id); assert.equal(apiCalls, 1);
    assert.equal(Number(runtime.database.raw.prepare("SELECT COUNT(*) AS count FROM reasoning_executions WHERE result_json LIKE '%access-token-secret%'").get()?.count), 0, "access token must not enter project index records");
    assert.equal((await credentials.get(provider.id))?.refreshToken, "refresh-token-secret"); await runtime.reasoning.logout(provider.id); assert.equal(await credentials.get(provider.id), undefined); assert.equal((await provider.status()).ready, false);
  } finally { runtime.close(); await cleanup(directory); }
});

test("expired OAuth sessions refresh through the provider-owned token endpoint", async () => {
  const credentials = new MemoryCredentialStore(), providerId = "context.reasoning-refresh"; await credentials.set(providerId, { accessToken: "expired", refreshToken: "refresh-me", expiresAt: Date.now() - 1 });
  const provider = new JsonHttpReasoningProvider({ id: providerId, name: "Refresh", endpoint: "https://api.example/reason", model: "model", auth: "oauth", oauth: { deviceAuthorizationEndpoint: "https://login.example/device", tokenEndpoint: "https://login.example/token", clientId: "client" } }, (async (_input, init) => { assert.match(String(init?.body), /grant_type=refresh_token/); return Response.json({ access_token: "refreshed", expires_in: 3600 }); }) as typeof fetch, credentials);
  assert.deepEqual(await provider.status(), { ready: true, credentialSource: "oauth-session" }); assert.equal((await credentials.get(providerId))?.accessToken, "refreshed"); assert.equal((await credentials.get(providerId))?.refreshToken, "refresh-me");
});
