import type { JsonObject } from "../shared/types.js";
import type { FetchLike } from "./http.js";
import type { ArtifactDescriptor, ConnectionTestResult, FetchedArtifact, SourceProvider } from "./types.js";

export interface ExternalMcpConfig extends JsonObject { endpoint: string; headers?: Record<string, string>; headerEnv?: Record<string, string> }
interface McpResource { uri: string; name?: string; mimeType?: string }
export class ExternalMcpSourceProvider implements SourceProvider<ExternalMcpConfig> {
  readonly manifest = { id: "context.source-mcp", name: "External MCP Source", version: "0.1.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "dist/sources/mcp.js" };
  readonly sourceKind = "mcp"; private id = 1;
  constructor(private readonly fetcher: FetchLike = fetch) {}
  private async rpc(config: ExternalMcpConfig, method: string, params: JsonObject, signal: AbortSignal): Promise<unknown> {
    const headers: Record<string, string> = { "content-type": "application/json", ...config.headers }; for (const [name, variable] of Object.entries(config.headerEnv ?? {})) { const value = process.env[variable]; if (value) headers[name] = value; }
    const response = await this.fetcher(config.endpoint, { method: "POST", headers, signal,
      body: JSON.stringify({ jsonrpc: "2.0", id: this.id++, method, params }) }); if (!response.ok) throw new Error(`MCP HTTP ${response.status}`);
    const payload = await response.json() as { result?: unknown; error?: { message?: string } }; if (payload.error) throw new Error(payload.error.message ?? "MCP error"); return payload.result;
  }
  async testConnection(config: ExternalMcpConfig, signal: AbortSignal): Promise<ConnectionTestResult> { try { await this.rpc(config, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "context-fabric", version: "0.1.0" } }, signal); return { ok: true }; } catch (error) { return { ok: false, message: String(error) }; } }
  async *discover(config: ExternalMcpConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor> {
    const result = await this.rpc(config, "resources/list", {}, signal) as { resources?: McpResource[] };
    for (const resource of result.resources ?? []) yield { externalId: resource.uri, uri: resource.uri, artifactType: "mcp:resource", ...(resource.name ? { name: resource.name } : {}), ...(resource.mimeType ? { mediaType: resource.mimeType } : {}), metadata: { endpoint: config.endpoint } };
  }
  async fetch(artifact: ArtifactDescriptor, config: ExternalMcpConfig, signal: AbortSignal): Promise<FetchedArtifact> {
    const result = await this.rpc(config, "resources/read", { uri: artifact.uri }, signal) as { contents?: Array<{ text?: string; blob?: string; mimeType?: string }> };
    const content = result.contents?.[0]; if (!content) return { descriptor: artifact, content: { type: "none" }, observedAt: new Date().toISOString() };
    return { descriptor: artifact, content: content.text !== undefined ? { type: "text", text: content.text } : { type: "buffer", data: Uint8Array.from(Buffer.from(content.blob ?? "", "base64")) }, observedAt: new Date().toISOString() };
  }
}
