import { createHash } from "node:crypto";
import type { BlobStore } from "../storage/blobs.js";
import type { KnowledgeDatabase } from "../storage/database.js";
import type { ClaimCandidate, ConceptCandidate, Evidence, JsonObject, JsonValue, RelationshipCandidate } from "../shared/types.js";
import { CoreKnowledgeEmitter } from "./emitter.js";
import { randomId, stableId } from "./ids.js";

export type ReasoningTaskType = "classify-architecture" | "resolve-concepts" | "investigate-gap" | "summarize-domain" | "analyze-design" | "propose-rule" | "rank-evidence";
export interface ReasoningCapabilities { structuredOutput: boolean; vision: boolean; toolUse: boolean; embeddings: boolean; streaming: boolean; maxContextTokens?: number; models: Array<{ id: string; capabilities?: string[] }> }
export interface ReasoningTask { type: ReasoningTaskType; input: JsonValue; evidence: Evidence[]; requiredCapabilities?: Array<"structuredOutput" | "vision" | "toolUse" | "embeddings" | "streaming">; model?: string; maxInputTokens?: number; maxOutputTokens?: number; dataBoundary?: "local-only" | "allow-configured-external" }
export interface ProposedRule { name: string; ruleType: string; matcher: JsonObject; effect: JsonObject; confidence: number; evidence: Evidence[] }
export interface ReasoningResult { output: JsonValue; claims?: ClaimCandidate[]; concepts?: ConceptCandidate[]; relationships?: RelationshipCandidate[]; proposedRules?: ProposedRule[]; confidence?: number; evidenceUsed: Evidence[]; model?: string; usage?: { inputTokens?: number; outputTokens?: number } }
export interface ProviderStatus { ready: boolean; message?: string; credentialSource?: "oauth-session" | "environment" | "local" }
export interface ProviderCredential { accessToken: string; refreshToken?: string; tokenType?: string; scope?: string; expiresAt?: number }
export interface CredentialStore { get(providerId: string): Promise<ProviderCredential | undefined>; set(providerId: string, credential: ProviderCredential): Promise<void>; delete(providerId: string): Promise<void> }
export class MemoryCredentialStore implements CredentialStore {
  private readonly values = new Map<string, ProviderCredential>();
  async get(providerId: string): Promise<ProviderCredential | undefined> { const value = this.values.get(providerId); return value ? { ...value } : undefined; }
  async set(providerId: string, credential: ProviderCredential): Promise<void> { this.values.set(providerId, { ...credential }); }
  async delete(providerId: string): Promise<void> { this.values.delete(providerId); }
}
export interface OAuthDeviceConfig { deviceAuthorizationEndpoint: string; tokenEndpoint: string; clientId: string; scopes?: string[]; audience?: string }
export interface OAuthDeviceChallenge { deviceCode: string; userCode: string; verificationUri: string; verificationUriComplete?: string; expiresAt: number; intervalMs: number }
export interface OAuthPollResult { status: "pending" | "connected"; message?: string; retryAfterMs?: number }
export interface ReasoningProvider {
  id: string; name: string; version: string; auth: "oauth" | "api-key" | "local";
  readonly canLogin?: boolean;
  capabilities(): Promise<ReasoningCapabilities>; execute(task: ReasoningTask): Promise<ReasoningResult>; status(): Promise<ProviderStatus>;
  beginAuthentication?(): Promise<OAuthDeviceChallenge>; pollAuthentication?(challenge: OAuthDeviceChallenge): Promise<OAuthPollResult>; logout?(): Promise<void>;
}

export interface HttpReasoningConfig { id: string; name: string; endpoint: string; model: string; tokenEnv?: string; auth?: "oauth" | "api-key" | "local"; oauth?: OAuthDeviceConfig; capabilities?: Partial<ReasoningCapabilities> }
export class JsonHttpReasoningProvider implements ReasoningProvider {
  readonly version = "0.1.0"; readonly auth: "oauth" | "api-key" | "local";
  constructor(readonly config: HttpReasoningConfig, private readonly fetcher: typeof fetch = fetch, private readonly credentials?: CredentialStore) { this.auth = config.auth ?? "api-key"; }
  get id(): string { return this.config.id; } get name(): string { return this.config.name; }
  get canLogin(): boolean { return this.auth === "oauth" && Boolean(this.config.oauth && this.credentials); }
  async capabilities(): Promise<ReasoningCapabilities> { return { structuredOutput: true, vision: false, toolUse: false, embeddings: false, streaming: false, models: [{ id: this.config.model }], ...this.config.capabilities }; }
  async status(): Promise<ProviderStatus> {
    const session = await this.sessionCredential(); if (session) return { ready: true, credentialSource: "oauth-session" };
    if (this.config.tokenEnv && process.env[this.config.tokenEnv]) return { ready: true, credentialSource: "environment" };
    if (this.auth === "local") return { ready: true, credentialSource: "local" };
    return { ready: false, message: this.config.oauth ? "Authentication required" : this.config.tokenEnv ? `Credential environment variable ${this.config.tokenEnv} is not set` : "No authentication mechanism configured" };
  }
  async execute(task: ReasoningTask): Promise<ReasoningResult> {
    const session = await this.sessionCredential(), token = session?.accessToken ?? (this.config.tokenEnv ? process.env[this.config.tokenEnv] : undefined);
    if (!token && this.auth !== "local") throw new Error("Provider credential is unavailable");
    const response = await this.fetcher(this.config.endpoint, { method: "POST", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: JSON.stringify({ model: task.model ?? this.config.model, task }) });
    if (!response.ok) throw new Error(`Provider HTTP ${response.status}`); return await response.json() as ReasoningResult;
  }
  async beginAuthentication(): Promise<OAuthDeviceChallenge> {
    const oauth = this.requireOAuth(), form = new URLSearchParams({ client_id: oauth.clientId });
    if (oauth.scopes?.length) form.set("scope", oauth.scopes.join(" ")); if (oauth.audience) form.set("audience", oauth.audience);
    const response = await this.fetcher(oauth.deviceAuthorizationEndpoint, { method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: form });
    const body = await this.readOAuthResponse(response); if (!response.ok || body.error) throw new Error(String(body.error_description ?? body.error ?? `OAuth device authorization HTTP ${response.status}`));
    const deviceCode = String(body.device_code ?? ""), userCode = String(body.user_code ?? ""), verificationUri = String(body.verification_uri ?? body.verification_url ?? "");
    if (!deviceCode || !userCode || !verificationUri) throw new Error("OAuth provider returned an incomplete device authorization response");
    return { deviceCode, userCode, verificationUri, ...(body.verification_uri_complete ? { verificationUriComplete: String(body.verification_uri_complete) } : {}), expiresAt: Date.now() + Number(body.expires_in ?? 900) * 1000, intervalMs: Math.max(1, Number(body.interval ?? 5)) * 1000 };
  }
  async pollAuthentication(challenge: OAuthDeviceChallenge): Promise<OAuthPollResult> {
    if (Date.now() >= challenge.expiresAt) throw new Error("OAuth login expired; start again");
    const oauth = this.requireOAuth(), response = await this.fetcher(oauth.tokenEndpoint, { method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: challenge.deviceCode, client_id: oauth.clientId }) });
    const body = await this.readOAuthResponse(response), error = String(body.error ?? "");
    if (error === "authorization_pending") return { status: "pending", message: "Waiting for authorization", retryAfterMs: challenge.intervalMs };
    if (error === "slow_down") return { status: "pending", message: "Provider requested slower polling", retryAfterMs: challenge.intervalMs + 5_000 };
    if (!response.ok || error) throw new Error(String(body.error_description ?? error ?? `OAuth token HTTP ${response.status}`));
    await this.storeTokenResponse(body); return { status: "connected" };
  }
  async logout(): Promise<void> { await this.credentials?.delete(this.id); }
  private requireOAuth(): OAuthDeviceConfig { if (this.auth !== "oauth" || !this.config.oauth || !this.credentials) throw new Error("This provider does not have an interactive OAuth device flow configured"); return this.config.oauth; }
  private async sessionCredential(): Promise<ProviderCredential | undefined> {
    let current = await this.credentials?.get(this.id); if (!current) return undefined;
    if (!current.expiresAt || current.expiresAt > Date.now() + 60_000) return current;
    if (!current.refreshToken || !this.config.oauth) return undefined;
    const response = await this.fetcher(this.config.oauth.tokenEndpoint, { method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: current.refreshToken, client_id: this.config.oauth.clientId }) });
    const body = await this.readOAuthResponse(response); if (!response.ok || body.error) return undefined;
    await this.storeTokenResponse(body, current.refreshToken); current = await this.credentials?.get(this.id); return current;
  }
  private async storeTokenResponse(body: Record<string, unknown>, fallbackRefreshToken?: string): Promise<void> {
    const accessToken = String(body.access_token ?? ""); if (!accessToken) throw new Error("OAuth provider did not return an access token");
    await this.credentials!.set(this.id, { accessToken, ...(body.refresh_token || fallbackRefreshToken ? { refreshToken: String(body.refresh_token ?? fallbackRefreshToken) } : {}), ...(body.token_type ? { tokenType: String(body.token_type) } : {}), ...(body.scope ? { scope: String(body.scope) } : {}), ...(body.expires_in ? { expiresAt: Date.now() + Number(body.expires_in) * 1000 } : {}) });
  }
  private async readOAuthResponse(response: Response): Promise<Record<string, unknown>> {
    const text = await response.text(); if (!text) return {};
    try { return JSON.parse(text) as Record<string, unknown>; } catch { return Object.fromEntries(new URLSearchParams(text)); }
  }
}
export const claudeProvider = (config: Omit<HttpReasoningConfig, "id" | "name">, fetcher?: typeof fetch) => new JsonHttpReasoningProvider({ id: "context.reasoning-claude", name: "Claude", ...config, capabilities: { structuredOutput: true, vision: true, toolUse: true, embeddings: false, streaming: true, ...config.capabilities } }, fetcher);
export const codexProvider = (config: Omit<HttpReasoningConfig, "id" | "name">, fetcher?: typeof fetch) => new JsonHttpReasoningProvider({ id: "context.reasoning-codex", name: "Codex", ...config, capabilities: { structuredOutput: true, vision: true, toolUse: true, embeddings: false, streaming: true, ...config.capabilities } }, fetcher);
export const copilotProvider = (config: Omit<HttpReasoningConfig, "id" | "name">, fetcher?: typeof fetch) => new JsonHttpReasoningProvider({ id: "context.reasoning-copilot", name: "GitHub Copilot", ...config, auth: config.auth ?? "oauth", capabilities: { structuredOutput: true, vision: false, toolUse: true, embeddings: false, streaming: true, ...config.capabilities } }, fetcher);

export class ReasoningManager {
  private readonly providers = new Map<string, ReasoningProvider>();
  private readonly pendingLogins = new Map<string, { provider: ReasoningProvider; challenge: OAuthDeviceChallenge }>();
  private enabledState: boolean;
  constructor(private readonly db: KnowledgeDatabase, private readonly blobs: BlobStore, private readonly projectId: string, enabled: boolean, private preferredProvider?: string) { this.enabledState = enabled; }
  get enabled(): boolean { return this.enabledState; }
  configure(enabled: boolean, preferredProvider?: string): void { this.enabledState = enabled; this.preferredProvider = preferredProvider; }
  register(provider: ReasoningProvider): void { this.providers.set(provider.id, provider); }
  async list(): Promise<Array<Record<string, unknown>>> { return Promise.all([...this.providers.values()].map(async provider => ({ id: provider.id, name: provider.name, auth: provider.auth, canLogin: provider.canLogin === true, capabilities: await provider.capabilities(), status: await provider.status() }))); }
  async beginLogin(providerId: string): Promise<{ loginId: string; userCode: string; verificationUri: string; verificationUriComplete?: string; expiresAt: number; intervalMs: number }> {
    const provider = this.providers.get(providerId); if (!provider?.beginAuthentication || !provider.pollAuthentication) throw new Error("Provider does not support interactive OAuth login");
    const challenge = await provider.beginAuthentication(), loginId = randomId(); this.pendingLogins.set(loginId, { provider, challenge });
    return { loginId, userCode: challenge.userCode, verificationUri: challenge.verificationUri, ...(challenge.verificationUriComplete ? { verificationUriComplete: challenge.verificationUriComplete } : {}), expiresAt: challenge.expiresAt, intervalMs: challenge.intervalMs };
  }
  async pollLogin(loginId: string): Promise<OAuthPollResult> {
    const pending = this.pendingLogins.get(loginId); if (!pending?.provider.pollAuthentication) throw new Error("OAuth login session is unavailable or expired");
    try { const result = await pending.provider.pollAuthentication(pending.challenge); if (result.status === "connected") this.pendingLogins.delete(loginId); return result; }
    catch (error) { this.pendingLogins.delete(loginId); throw error; }
  }
  async logout(providerId: string): Promise<void> { const provider = this.providers.get(providerId); if (!provider?.logout) throw new Error("Provider does not have a managed login session"); await provider.logout(); }
  async execute(task: ReasoningTask, preferredProvider = this.preferredProvider): Promise<ReasoningResult> {
    if (!this.enabled) throw new Error("Reasoning providers are disabled"); if (!task.evidence.length) throw new Error("Reasoning tasks require grounding evidence");
    if ((task.dataBoundary ?? "local-only") === "local-only" && task.evidence.some(item => item.kind === "external")) throw new Error("External evidence is outside the task data boundary");
    const estimatedInput = Math.ceil(JSON.stringify({ input: task.input, evidence: task.evidence }).length / 4); if (estimatedInput > (task.maxInputTokens ?? 16_000)) throw new Error("Reasoning input token budget exceeded");
    const candidates = preferredProvider ? [this.providers.get(preferredProvider)].filter(Boolean) as ReasoningProvider[] : [...this.providers.values()]; let provider: ReasoningProvider | undefined, capabilities: ReasoningCapabilities | undefined;
    for (const item of candidates) { const available = await item.status(), caps = await item.capabilities(); if (available.ready && (task.requiredCapabilities ?? []).every(capability => caps[capability] === true)) { provider = item; capabilities = caps; break; } }
    if (!provider || !capabilities) throw new Error("No compatible reasoning provider is available"); const model = task.model ?? capabilities.models[0]?.id ?? "unknown";
    const inputFingerprint = createHash("sha256").update(JSON.stringify({ task: task.type, input: task.input, evidence: task.evidence })).digest("hex"), dedupKey = stableId(provider.id, model, task.type, inputFingerprint), cached = this.db.raw.prepare("SELECT result_json FROM reasoning_executions WHERE dedup_key=? AND status='completed'").get(dedupKey); if (cached?.result_json) return JSON.parse(String(cached.result_json)) as ReasoningResult;
    const executionId = randomId(), now = new Date().toISOString(); this.db.raw.prepare("INSERT INTO reasoning_executions(id,dedup_key,provider_id,model,task_type,input_fingerprint,status,usage_json,created_at) VALUES (?,?,?,?,?,?,'running','{}',?)").run(executionId, dedupKey, provider.id, model, task.type, inputFingerprint, now);
    try { const result = await provider.execute({ ...task, model }); if (!result.evidenceUsed?.length) throw new Error("Provider result did not identify evidence used"); const outputTokens = Number(result.usage?.outputTokens ?? 0); if (outputTokens > (task.maxOutputTokens ?? 4_000)) throw new Error("Reasoning output token budget exceeded");
      const emit = new CoreKnowledgeEmitter(this.db, this.blobs, this.projectId, { pluginId: provider.id, pluginVersion: provider.version, component: "reasoning-provider", model, executionId });
      for (const claim of result.claims ?? []) await emit.emitClaim({ ...claim, sourceClass: "ai", metadata: { ...claim.metadata, provider: provider.id, model, task: task.type, inputFingerprint } });
      for (const concept of result.concepts ?? []) await emit.emitConcept(concept); for (const relationship of result.relationships ?? []) await emit.emitRelationship({ ...relationship, status: "inferred" });
      for (const rule of result.proposedRules ?? []) { const id = stableId(this.projectId, "learned-rule", provider.id, rule.name, JSON.stringify(rule.matcher)), timestamp = new Date().toISOString(), record = { id, projectId: this.projectId, ...rule, state: "proposed", producer: { pluginId: provider.id, pluginVersion: provider.version, component: "reasoning-provider", model, executionId }, task: task.type, inputFingerprint, createdAt: timestamp, updatedAt: timestamp }; this.db.raw.prepare("INSERT INTO learned_rules(id,project_id,record_json) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET record_json=excluded.record_json").run(id, this.projectId, JSON.stringify(record)); }
      const persisted = { ...result, model }; this.db.raw.prepare("UPDATE reasoning_executions SET status='completed',result_json=?,usage_json=?,completed_at=? WHERE id=?").run(JSON.stringify(persisted), JSON.stringify(result.usage ?? {}), new Date().toISOString(), executionId); return persisted;
    } catch (error) { this.db.raw.prepare("UPDATE reasoning_executions SET status='failed',error=?,completed_at=? WHERE id=?").run(error instanceof Error ? error.message : String(error), new Date().toISOString(), executionId); throw error; }
  }
}
