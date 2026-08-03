// Canonical knowledge contracts: TAS sections 5-18 and 70-75.
export type UUID = string;
export type Timestamp = string;
export type ContentHash = string;
export type PluginId = string;
export type ProjectId = string;
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export interface JsonObject { [key: string]: JsonValue | undefined }
export type EntityKind = string;
export type RelationshipType = string;

export interface BlobRef {
  hash: ContentHash;
  mediaType?: string;
  encoding?: string;
  sizeBytes: number;
}

export interface SourceRangeLocator {
  type: "source-range";
  start: { line: number; column: number; offset?: number };
  end: { line: number; column: number; offset?: number };
}
export interface GenericLocator { type: "generic"; value: string }
export interface ArtifactFragment {
  artifactId: UUID;
  locator: SourceRangeLocator | GenericLocator;
}

export interface ProducerRef {
  pluginId: PluginId;
  pluginVersion: string;
  component: "source-provider" | "extractor" | "resolver" | "enricher" |
    "investigator" | "renderer" | "reasoning-provider" | "core" | "human";
  model?: string;
  executionId?: UUID;
}

export interface Evidence {
  kind: "artifact" | "observation" | "entity" | "relationship" | "claim" |
    "runtime" | "human" | "external";
  artifactFragment?: ArtifactFragment;
  refId?: UUID;
  explanation?: string;
  observedAt?: Timestamp;
  strength?: number;
}

export interface Source {
  id: UUID;
  projectId: ProjectId;
  providerId: PluginId;
  kind: string;
  name: string;
  configRef: string;
  status: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  lastSyncAt?: Timestamp;
  lastSuccessfulSyncAt?: Timestamp;
  revision?: string;
  metadata: JsonObject;
}

export interface Artifact {
  id: UUID;
  projectId: ProjectId;
  sourceId: UUID;
  artifactType: string;
  externalId?: string;
  uri: string;
  name?: string;
  mediaType?: string;
  languageHint?: string;
  contentHash?: ContentHash;
  contentRef?: BlobRef;
  sizeBytes?: number;
  revision?: string;
  discoveredAt: Timestamp;
  fetchedAt?: Timestamp;
  observedAt?: Timestamp;
  deletedAt?: Timestamp;
  metadata: JsonObject;
}

export type ObservationSubject = { artifactId: UUID } | { entityId: UUID } | JsonObject;
export type ObservationValue = JsonValue;
export interface Observation {
  id: UUID;
  projectId: ProjectId;
  type: string;
  subject: ObservationSubject;
  predicate: string;
  object?: ObservationValue;
  evidence: Evidence[];
  extractor: ProducerRef;
  confidence: number;
  createdAt: Timestamp;
  deterministic: boolean;
  metadata: JsonObject;
}

export interface EntityProvenance { producer: ProducerRef; evidence: Evidence[]; confidence: number }
export type EntityLifecycle = "active" | "deleted" | "stale" | "deprecated" | "unknown";
export interface Entity {
  id: UUID;
  projectId: ProjectId;
  kind: EntityKind;
  name: string;
  qualifiedName?: string;
  canonicalKey?: string;
  primaryArtifactId?: UUID;
  primaryLocation?: ArtifactFragment;
  attributes: JsonObject;
  provenance: EntityProvenance[];
  confidence: number;
  lifecycle: EntityLifecycle;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Relationship {
  id: UUID;
  projectId: ProjectId;
  type: RelationshipType;
  sourceEntityId: UUID;
  targetEntityId: UUID;
  attributes: JsonObject;
  confidence: number;
  status: "observed" | "inferred" | "human" | "conflicted";
  evidence: Evidence[];
  producer: ProducerRef;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type ClaimSubject = { entityId: UUID } | { relationshipId: UUID } | JsonObject;
export type ClaimValue = JsonValue;
export interface Claim {
  id: UUID;
  projectId: ProjectId;
  claimType: string;
  subject: ClaimSubject;
  predicate: string;
  object?: ClaimValue;
  confidence: number;
  state: "proposed" | "accepted" | "verified" | "rejected" | "conflicted" | "superseded";
  sourceClass: "deterministic" | "derived" | "human" | "learned-rule" | "ai";
  evidence: Evidence[];
  producer: ProducerRef;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  metadata: JsonObject;
}
export type ConceptType = "domain" | "capability" | "feature" | "architectural" | "design" | "operational" | "other";
export interface Concept { id: UUID; projectId: ProjectId; conceptType: ConceptType; name: string; aliases: string[]; description?: string; confidence: number; attributes: JsonObject; createdAt: Timestamp; updatedAt: Timestamp }
export interface Annotation { id: UUID; projectId: ProjectId; target: { entityId: UUID } | { relationshipId: UUID } | { claimId: UUID } | { conceptId: UUID }; type: string; value: JsonValue; author?: string; createdAt: Timestamp; updatedAt: Timestamp }
export type KnowledgeRef = { kind: "source" | "artifact" | "observation" | "entity" | "relationship" | "claim" | "concept" | "gap"; id: UUID };

export interface EntityIdentity {
  strategy: "artifact-local" | "external" | "qualified-name" | "semantic" | "custom";
  key: string;
  scope?: string;
}
export interface ArtifactCandidate {
  sourceId: UUID;
  artifactType: string;
  uri: string;
  externalId?: string;
  name?: string;
  mediaType?: string;
  content?: Uint8Array;
  metadata?: JsonObject;
}
export interface ObservationCandidate {
  type: string;
  subject: ObservationSubject;
  predicate: string;
  object?: ObservationValue;
  evidence: Evidence[];
  confidence?: number;
  deterministic?: boolean;
  metadata?: JsonObject;
}
export interface EntityCandidate {
  kind: string;
  name: string;
  qualifiedName?: string;
  identity: EntityIdentity;
  primaryArtifact?: ArtifactFragment;
  attributes?: JsonObject;
  confidence?: number;
  evidence?: Evidence[];
}
export type EntitySelector = { entityId: UUID } | { identity: EntityIdentity; kind?: string } |
  { externalId: string; sourceId?: UUID };
export interface RelationshipCandidate {
  type: string;
  source: EntitySelector;
  target: EntitySelector;
  status?: "observed" | "inferred";
  confidence?: number;
  evidence: Evidence[];
  attributes?: JsonObject;
}
export interface ClaimCandidate {
  claimType: string;
  subject: ClaimSubject;
  predicate: string;
  object?: ClaimValue;
  confidence: number;
  sourceClass: "deterministic" | "derived" | "learned-rule" | "ai";
  evidence: Evidence[];
  metadata?: JsonObject;
}
export interface ConceptCandidate { conceptType: ConceptType; name: string; aliases?: string[]; description?: string; confidence: number; attributes?: JsonObject; evidence?: Evidence[] }
export interface ConceptMappingCandidate { entityId: UUID; conceptId: UUID; type: "represents" | "implements" | "documents"; confidence: number; evidence: Evidence[]; method: "exact" | "structural" | "naming" | "runtime" | "schema" | "semantic" | "hybrid" }
export interface KnowledgeGapCandidate { type: "unresolved-reference" | "ambiguous-identity" | "unknown-role" | "conflicting-claims" | "unsupported-pattern" | "missing-link" | "stale-evidence" | "low-confidence" | "other"; title: string; description?: string; targetRefs: KnowledgeRef[]; evidence: Evidence[]; priority: number; confidence: number }
export interface RuntimeAggregateCandidate {
  traceId: string;
  name?: string;
  sourceEntityId: UUID;
  targetEntityId: UUID;
  relationshipType: string;
  sampleCount?: number;
  firstSeenAt?: Timestamp;
  lastSeenAt?: Timestamp;
  representativeArtifactId: UUID;
  attributes?: JsonObject;
  retention?: { days?: number; maxTraces?: number };
}
export interface CandidateBatch {
  observations?: ObservationCandidate[];
  entities?: EntityCandidate[];
  relationships?: RelationshipCandidate[];
  claims?: ClaimCandidate[];
  gaps?: KnowledgeGapCandidate[];
}

export interface ProjectDescriptor { id: ProjectId; name: string; rootPath: string }
export type PluginRole = "source-provider" | "extractor" | "resolver" | "enricher" |
  "investigator" | "renderer" | "reasoning-provider";
export interface PluginManifest {
  id: PluginId;
  name: string;
  version: string;
  apiVersion: string;
  description?: string;
  roles: PluginRole[];
  capabilities?: string[];
  entrypoint: string;
}
export interface ArtifactRef { id: UUID }
export interface ObservationRef { id: UUID }
export interface EntityRef { id: UUID }
export interface RelationshipRef { id: UUID }
export interface ClaimRef { id: UUID }
export interface ConceptRef { id: UUID }
export interface KnowledgeGapRef { id: UUID }
export interface RuntimeAggregateRef { id: UUID }
