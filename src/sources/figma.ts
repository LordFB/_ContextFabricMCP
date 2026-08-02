import type { JsonObject } from "../shared/types.js";
import type { FetchLike } from "./http.js";
import type { ArtifactDescriptor, ConnectionTestResult, FetchedArtifact, SourceProvider } from "./types.js";

export interface FigmaSourceConfig extends JsonObject { fileKeys: string[]; accessTokenEnv: string; baseUrl?: string }
export class FigmaSourceProvider implements SourceProvider<FigmaSourceConfig> {
  readonly manifest = { id: "context.source-figma", name: "Figma Source", version: "0.1.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "dist/sources/figma.js" };
  readonly sourceKind = "figma"; private readonly files = new Map<string, { payload: string; descriptor: ArtifactDescriptor }>();
  constructor(private readonly fetcher: FetchLike = fetch) {}
  private headers(config: FigmaSourceConfig): HeadersInit { const token = process.env[config.accessTokenEnv]; return token ? { "x-figma-token": token } : {}; }
  async testConnection(config: FigmaSourceConfig, signal: AbortSignal): Promise<ConnectionTestResult> {
    if (!config.fileKeys.length) return { ok: false, message: "At least one Figma file key is required" };
    try { const response = await this.fetcher(`${config.baseUrl ?? "https://api.figma.com"}/v1/files/${encodeURIComponent(config.fileKeys[0]!)}`, { headers: this.headers(config), signal }); return response.ok ? { ok: true } : { ok: false, message: `Figma HTTP ${response.status}` }; }
    catch (error) { return { ok: false, message: String(error) }; }
  }
  async *discover(config: FigmaSourceConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor> {
    for (const key of config.fileKeys) { const response = await this.fetcher(`${config.baseUrl ?? "https://api.figma.com"}/v1/files/${encodeURIComponent(key)}`, { headers: this.headers(config), signal }); if (!response.ok) throw new Error(`Figma HTTP ${response.status}`);
      const payload = await response.text(), parsed = JSON.parse(payload) as { name?: string; version?: string; lastModified?: string };
      const descriptor: ArtifactDescriptor = { externalId: key, uri: `figma://file/${key}`, artifactType: "figma:file", name: parsed.name ?? key, mediaType: "application/json",
        ...(parsed.version ? { revision: parsed.version } : {}), ...(parsed.lastModified ? { modifiedAt: parsed.lastModified } : {}), metadata: { fileKey: key } };
      this.files.set(key, { payload, descriptor }); yield descriptor; }
  }
  async fetch(artifact: ArtifactDescriptor): Promise<FetchedArtifact> { const file = artifact.externalId ? this.files.get(artifact.externalId) : undefined; if (!file) throw new Error(`Figma file not discovered: ${artifact.uri}`);
    return { descriptor: file.descriptor, content: { type: "text", text: file.payload }, observedAt: new Date().toISOString() }; }
  async fingerprint(artifact: ArtifactDescriptor): Promise<string | undefined> { return artifact.revision; }
}
