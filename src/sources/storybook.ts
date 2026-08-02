import type { JsonObject } from "../shared/types.js";
import type { FetchLike } from "./http.js";
import type { ArtifactDescriptor, ConnectionTestResult, FetchedArtifact, SourceProvider } from "./types.js";

export interface StorybookSourceConfig extends JsonObject { baseUrl: string }
export class StorybookSourceProvider implements SourceProvider<StorybookSourceConfig> {
  readonly manifest = { id: "context.source-storybook", name: "Storybook Source", version: "0.1.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "dist/sources/storybook.js" };
  readonly sourceKind = "storybook"; private payload?: string;
  constructor(private readonly fetcher: FetchLike = fetch) {}
  private url(config: StorybookSourceConfig): string { return `${config.baseUrl.replace(/\/$/, "")}/index.json`; }
  async testConnection(config: StorybookSourceConfig, signal: AbortSignal): Promise<ConnectionTestResult> { try { const response = await this.fetcher(this.url(config), { signal }); return response.ok ? { ok: true } : { ok: false, message: `Storybook HTTP ${response.status}` }; } catch (error) { return { ok: false, message: String(error) }; } }
  async *discover(config: StorybookSourceConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor> { const response = await this.fetcher(this.url(config), { signal }); if (!response.ok) throw new Error(`Storybook HTTP ${response.status}`); this.payload = await response.text();
    const revision = response.headers.get("etag") ?? response.headers.get("last-modified") ?? undefined; yield { uri: `storybook://${new URL(config.baseUrl).host}/index`, artifactType: "storybook:index", name: "Storybook index", mediaType: "application/json", ...(revision ? { revision } : {}), metadata: { baseUrl: config.baseUrl } }; }
  async fetch(artifact: ArtifactDescriptor): Promise<FetchedArtifact> { if (this.payload === undefined) throw new Error("Storybook index not discovered"); return { descriptor: artifact, content: { type: "text", text: this.payload }, observedAt: new Date().toISOString() }; }
  async fingerprint(artifact: ArtifactDescriptor): Promise<string | undefined> { return artifact.revision; }
}
