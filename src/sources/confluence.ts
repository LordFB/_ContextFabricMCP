import type { JsonObject } from "../shared/types.js";
import type { FetchLike } from "./http.js";
import type { ArtifactDescriptor, ConnectionTestResult, FetchedArtifact, SourceProvider } from "./types.js";

export interface ConfluenceConfig extends JsonObject { baseUrl: string; spaceKey: string; accessTokenEnv?: string; pageSize?: number }
interface ConfluencePage { id: string; title: string; ancestors?: Array<{ id: string; title?: string }>; _links?: { webui?: string }; version?: { number?: number; when?: string }; body?: { storage?: { value?: string; representation?: string } } }

export class ConfluenceSourceProvider implements SourceProvider<ConfluenceConfig> {
  readonly manifest = { id: "context.source-confluence", name: "Confluence Source", version: "0.1.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "dist/sources/confluence.js" };
  readonly sourceKind = "confluence"; private readonly pages = new Map<string, ConfluencePage>();
  constructor(private readonly fetcher: FetchLike = fetch) {}
  private headers(config: ConfluenceConfig): HeadersInit { const token = config.accessTokenEnv ? process.env[config.accessTokenEnv] : undefined; return { accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }; }
  async testConnection(config: ConfluenceConfig, signal: AbortSignal): Promise<ConnectionTestResult> {
    try { const response = await this.fetcher(`${config.baseUrl.replace(/\/$/, "")}/wiki/rest/api/space/${encodeURIComponent(config.spaceKey)}`, { headers: this.headers(config), signal }); return response.ok ? { ok: true } : { ok: false, message: `HTTP ${response.status}` }; }
    catch (error) { return { ok: false, message: String(error) }; }
  }
  async *discover(config: ConfluenceConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor> {
    const limit = config.pageSize ?? 50; let start = 0;
    while (true) {
      const url = `${config.baseUrl.replace(/\/$/, "")}/wiki/rest/api/content?spaceKey=${encodeURIComponent(config.spaceKey)}&type=page&expand=body.storage,version,ancestors&limit=${limit}&start=${start}`;
      const response = await this.fetcher(url, { headers: this.headers(config), signal }); if (!response.ok) throw new Error(`Confluence HTTP ${response.status}`);
      const payload = await response.json() as { results?: ConfluencePage[]; size?: number };
      for (const page of payload.results ?? []) { this.pages.set(page.id, page); yield { externalId: page.id, uri: `confluence://${config.spaceKey}/page/${page.id}`, artifactType: "confluence:page", name: page.title,
        mediaType: "text/html", ...(page.version?.number === undefined ? {} : { revision: String(page.version.number) }), ...(page.version?.when ? { modifiedAt: page.version.when } : {}), metadata: { spaceKey: config.spaceKey, webPath: page._links?.webui ?? "", sourceUrl: `${config.baseUrl.replace(/\/$/, "")}${page._links?.webui ?? ""}`, ancestorIds: (page.ancestors ?? []).map(item => item.id), ancestorTitles: (page.ancestors ?? []).map(item => item.title ?? ""), links: [...(page.body?.storage?.value ?? "").matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map(match => match[1] ?? "") } }; }
      if ((payload.results?.length ?? 0) < limit) break; start += payload.results?.length ?? 0;
    }
  }
  async fetch(artifact: ArtifactDescriptor): Promise<FetchedArtifact> {
    const page = artifact.externalId ? this.pages.get(artifact.externalId) : undefined; if (!page) throw new Error(`Confluence page not discovered: ${artifact.uri}`);
    return { descriptor: artifact, content: { type: "text", text: page.body?.storage?.value ?? "" }, observedAt: new Date().toISOString(), metadata: { representation: page.body?.storage?.representation ?? "storage" } };
  }
  async fingerprint(artifact: ArtifactDescriptor): Promise<string | undefined> { return artifact.revision; }
}
