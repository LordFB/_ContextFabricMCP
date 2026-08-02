import type { JsonObject, PluginManifest, Timestamp } from "../shared/types.js";

export interface ArtifactDescriptor {
  externalId?: string; uri: string; artifactType: string; name?: string; mediaType?: string;
  revision?: string; modifiedAt?: Timestamp; sizeBytes?: number; metadata?: JsonObject;
}
export interface FetchedArtifact {
  descriptor: ArtifactDescriptor;
  content: { type: "buffer"; data: Uint8Array } | { type: "text"; text: string; encoding?: string } |
    { type: "stream"; stream: AsyncIterable<Uint8Array> } | { type: "none" };
  observedAt: Timestamp; metadata?: JsonObject;
}
export interface ConnectionTestResult { ok: boolean; message?: string; metadata?: JsonObject }
export interface SourceProvider<TConfig extends JsonObject = JsonObject> {
  manifest: PluginManifest & { roles: ["source-provider", ...Array<"source-provider">] };
  sourceKind: string;
  testConnection?(config: TConfig, signal: AbortSignal): Promise<ConnectionTestResult>;
  discover(config: TConfig, signal: AbortSignal): AsyncIterable<ArtifactDescriptor>;
  fetch(artifact: ArtifactDescriptor, config: TConfig, signal: AbortSignal): Promise<FetchedArtifact>;
  fingerprint?(artifact: ArtifactDescriptor, config: TConfig, signal: AbortSignal): Promise<string | undefined>;
}
export interface SourceSyncResult { sourceId: string; discovered: number; fetched: number; unchanged: number; deleted: number; failed: number; status: "ready" | "degraded" | "unavailable" }
