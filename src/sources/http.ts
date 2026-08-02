import type { JsonObject } from "../shared/types.js";
import type { ArtifactDescriptor, ConnectionTestResult, FetchedArtifact, SourceProvider } from "./types.js";

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;
export interface HttpSourceConfig extends JsonObject { urls: string[]; crawl?: boolean; maxPages?: number; allowedOrigins?: string[]; headers?: Record<string, string>; headerEnv?: Record<string, string> }

export class HttpDocumentProvider implements SourceProvider<HttpSourceConfig> {
  readonly manifest = { id: "context.source-http", name: "HTTP Document Source", version: "0.1.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "dist/sources/http.js" };
  readonly sourceKind = "http"; protected readonly cache = new Map<string, { bytes: Uint8Array; descriptor: ArtifactDescriptor }>();
  constructor(protected readonly fetcher: FetchLike = fetch) {}
  private headers(config: HttpSourceConfig): Record<string, string> | undefined { const headers = { ...config.headers }; for (const [name, variable] of Object.entries(config.headerEnv ?? {})) { const value = process.env[variable]; if (value) headers[name] = value; } return Object.keys(headers).length ? headers : undefined; }
  async testConnection(config: HttpSourceConfig, signal: AbortSignal): Promise<ConnectionTestResult> {
    if (!config.urls.length) return { ok: false, message: "At least one URL is required" };
    try { const headers = this.headers(config); const response = await this.fetcher(config.urls[0]!, { method: "HEAD", ...(headers ? { headers } : {}), signal }); return response.ok ? { ok: true } : { ok: false, message: `HTTP ${response.status}` }; }
    catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) }; }
  }
  async *discover(config: HttpSourceConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor> {
    const queue = [...config.urls], visited = new Set<string>(), allowed = new Set(config.allowedOrigins ?? config.urls.map(url => new URL(url).origin));
    while (queue.length && visited.size < (config.maxPages ?? 50)) {
      signal.throwIfAborted(); const uri = queue.shift()!; if (visited.has(uri)) continue; visited.add(uri);
      const headers = this.headers(config); const response = await this.fetcher(uri, { ...(headers ? { headers } : {}), signal }); if (!response.ok) throw new Error(`${uri}: HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer()), mediaType = response.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream";
      const descriptor: ArtifactDescriptor = { uri, artifactType: mediaType.includes("html") ? "http:html" : mediaType.includes("json") ? "http:json" : "http:document",
        name: new URL(uri).pathname.split("/").filter(Boolean).at(-1) ?? new URL(uri).host, mediaType,
        ...(response.headers.get("etag") || response.headers.get("last-modified") ? { revision: response.headers.get("etag") ?? response.headers.get("last-modified")! } : {}),
        sizeBytes: bytes.byteLength, metadata: { status: response.status } };
      this.cache.set(uri, { bytes, descriptor }); yield descriptor;
      if (config.crawl && mediaType.includes("html")) {
        const html = new TextDecoder().decode(bytes);
        for (const match of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
          try { const next = new URL(match[1]!, uri); next.hash = ""; if (allowed.has(next.origin) && !visited.has(next.href)) queue.push(next.href); } catch { /* Ignore malformed links. */ }
        }
      }
    }
  }
  async fetch(artifact: ArtifactDescriptor, config: HttpSourceConfig, signal: AbortSignal): Promise<FetchedArtifact> {
    const cached = this.cache.get(artifact.uri);
    if (cached) return { descriptor: cached.descriptor, content: { type: "buffer", data: cached.bytes }, observedAt: new Date().toISOString() };
    const headers = this.headers(config); const response = await this.fetcher(artifact.uri, { ...(headers ? { headers } : {}), signal }); if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return { descriptor: artifact, content: { type: "buffer", data: new Uint8Array(await response.arrayBuffer()) }, observedAt: new Date().toISOString() };
  }
  async fingerprint(artifact: ArtifactDescriptor): Promise<string | undefined> { return artifact.revision; }
}

export class OpenApiSourceProvider extends HttpDocumentProvider {
  override readonly manifest = { id: "context.source-openapi", name: "OpenAPI Source", version: "0.1.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "dist/sources/http.js" };
  override async *discover(config: HttpSourceConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor> {
    for await (const item of super.discover({ ...config, crawl: false }, signal)) yield { ...item, artifactType: "api:openapi" };
  }
}
export class GraphqlSourceProvider extends HttpDocumentProvider {
  override readonly manifest = { id: "context.source-graphql", name: "GraphQL Source", version: "0.1.0", apiVersion: "1", roles: ["source-provider"] as ["source-provider"], entrypoint: "dist/sources/http.js" };
  override async *discover(config: HttpSourceConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor> {
    for await (const item of super.discover({ ...config, crawl: false }, signal)) yield { ...item, artifactType: "api:graphql" };
  }
}
