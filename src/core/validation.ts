import type { ClaimCandidate, EntityCandidate, ObservationCandidate, PluginManifest, RelationshipCandidate } from "../shared/types.js";

export function validateManifest(manifest: PluginManifest): void {
  if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(manifest.id)) throw new Error(`Invalid namespaced plugin id: ${manifest.id}`);
  if (manifest.apiVersion !== "1") throw new Error(`Unsupported plugin API version: ${manifest.apiVersion}`);
  if (manifest.roles.length === 0) throw new Error("Plugin must declare at least one role");
}

export function normalizeConfidence(value = 1): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`Confidence must be between 0 and 1: ${value}`);
  return value;
}

export function validateEntityCandidate(candidate: EntityCandidate): void {
  if (!candidate.kind.includes(":")) throw new Error(`Entity kind must be namespaced: ${candidate.kind}`);
  if (!candidate.name.trim() || !candidate.identity.key.trim()) throw new Error("Entity name and identity key are required");
  normalizeConfidence(candidate.confidence);
}

export function validateObservationCandidate(candidate: ObservationCandidate): void {
  if (!candidate.type.includes(":")) throw new Error(`Observation type must be namespaced: ${candidate.type}`);
  if (!candidate.predicate.trim()) throw new Error("Observation predicate is required");
  normalizeConfidence(candidate.confidence);
}

export function validateRelationshipCandidate(candidate: RelationshipCandidate): void {
  if (!candidate.type.includes(":")) throw new Error(`Relationship type must be namespaced: ${candidate.type}`);
  if (candidate.evidence.length === 0) throw new Error("Relationships require evidence");
  normalizeConfidence(candidate.confidence);
}

export function validateClaimCandidate(candidate: ClaimCandidate): void {
  if (!candidate.claimType.includes(":")) throw new Error(`Claim type must be namespaced: ${candidate.claimType}`);
  if (!candidate.predicate.trim() || candidate.evidence.length === 0) throw new Error("Claims require a predicate and evidence");
  normalizeConfidence(candidate.confidence);
}
