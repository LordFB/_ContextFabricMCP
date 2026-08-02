# Technical Architecture Specification

## Context Fabric — Knowledge Model & Plugin SDK

**Document version:** 0.1
**Status:** Architecture Baseline
**Companion document:** Context Fabric Software Requirements Specification
**Primary runtime:** Electron + Node.js
**Implementation language:** TypeScript
**Persistence baseline:** SQLite + content-addressed blob store
**Protocol exposure:** Internal Knowledge API + MCP

---

# 1. Purpose

This document defines the technical architecture for the two most important extension boundaries in Context Fabric:

1. the **Knowledge Model**, which represents all known, inferred, observed, and human-supplied information about a software project;
2. the **Plugin SDK**, which allows new sources, parsers, resolvers, enrichers, investigators, renderers, and reasoning integrations to participate in the system without modifying the core engine.

These contracts are intended to remain stable enough that:

* additional languages can be introduced independently;
* new frameworks can be understood without changing graph storage;
* new source systems can be connected without changing search or MCP;
* reasoning providers can be replaced;
* inferred knowledge remains traceable;
* index rebuilds remain deterministic where possible;
* plugins can evolve independently;
* the core avoids accumulating technology-specific branching logic.

The primary architectural rule is:

> **Core owns ontology, lifecycle, provenance, scheduling, persistence, validation, and query semantics. Plugins own extraction and specialized understanding.**

---

# 2. Architectural Goals

The design shall optimize for:

* strong provenance;
* incremental processing;
* stable entity identity;
* deterministic reprocessing;
* source independence;
* plugin isolation;
* heterogeneous evidence;
* explicit uncertainty;
* cross-source identity resolution;
* extensibility without schema explosion;
* efficient graph queries;
* agent-oriented context generation.

The design shall avoid:

* equating files with entities;
* arbitrary JSON blobs as the only data model;
* plugin-specific database tables for every ecosystem;
* silent entity merging;
* destructive inference;
* embedding-first architecture;
* requiring model inference for basic correctness;
* tightly coupling source acquisition and semantic extraction.

---

# 3. System Layers

The knowledge architecture shall be divided into the following logical layers.

```text
┌────────────────────────────────────────────────────────┐
│                    Consumer Layer                       │
│ Dashboard · MCP · CLI · Investigators · Internal APIs   │
├────────────────────────────────────────────────────────┤
│                    Knowledge API                        │
│ search · inspect · trace · context · architecture       │
├────────────────────────────────────────────────────────┤
│                 Derived Knowledge Layer                 │
│ concepts · claims · classifications · inferred edges    │
├────────────────────────────────────────────────────────┤
│                     Graph Layer                         │
│ entities · relationships · identities                   │
├────────────────────────────────────────────────────────┤
│                      Fact Layer                         │
│ observations · extracted values · runtime events        │
├────────────────────────────────────────────────────────┤
│                    Artifact Layer                       │
│ files · pages · tables · URLs · screenshots · traces    │
├────────────────────────────────────────────────────────┤
│                     Source Layer                        │
│ filesystem · DB · Confluence · Figma · HTTP · MCP       │
└────────────────────────────────────────────────────────┘
```

Each higher layer may depend on lower layers.

Lower layers shall not require knowledge of higher-layer semantic interpretations.

---

# 4. Fundamental Model

The central knowledge hierarchy is:

```text
Source
  ↓
Artifact
  ↓
Observation
  ↓
Entity / Relationship
  ↓
Claim
  ↓
Concept
  ↓
Derived View / Context
```

This is a logical dependency model, not a strict containment hierarchy.

An artifact may produce hundreds of observations.

An observation may contribute to multiple entities.

An entity may exist based on observations from multiple artifacts.

A claim may depend on multiple entities and relationships.

A concept may unify dozens of representations across technical layers.

---

# 5. Global Type Conventions

All persistent core records shall include common metadata.

```ts
export type UUID = string;
export type Timestamp = string; // ISO-8601 UTC
export type ContentHash = string;
export type PluginId = string;
export type ProjectId = string;
```

The project model initially assumes one active logical project, but ProjectId shall still be included in persistent entities so storage formats do not prevent future multi-project support.

---

# 6. Stable IDs

## 6.1 Requirements

Identifiers should remain stable when:

* the same artifact is re-indexed;
* the application restarts;
* unrelated files change;
* a plugin performs deterministic reprocessing.

Identifiers may change when:

* the semantic identity of an entity changes;
* a plugin changes its identity derivation contract;
* an artifact moves and no stable external identity exists.

## 6.2 ID strategy

Three ID categories shall exist.

### Random IDs

Used for events and records without natural deterministic identity.

```text
claim execution
job
diagnostic
temporary investigation
```

### Deterministic IDs

Generated from normalized identity tuples.

Example:

```text
sha256(
  projectId +
  entityKind +
  canonicalSourceIdentity +
  semanticLocalIdentity
)
```

### External IDs

Preserved when authoritative external systems expose stable identifiers.

Examples:

* Confluence page ID;
* Figma node ID;
* database object identity;
* MCP resource URI.

External IDs shall not automatically become internal primary keys.

---

# 7. Source Model

A Source represents an origin of project information.

```ts
export interface Source {
  id: UUID;
  projectId: ProjectId;

  providerId: PluginId;
  kind: SourceKind;

  name: string;
  configRef: string;

  status: SourceStatus;

  createdAt: Timestamp;
  updatedAt: Timestamp;
  lastSyncAt?: Timestamp;
  lastSuccessfulSyncAt?: Timestamp;

  revision?: string;
  metadata: JsonObject;
}
```

Example SourceKinds:

```ts
export type SourceKind =
  | "filesystem"
  | "database"
  | "confluence"
  | "http"
  | "website"
  | "api"
  | "figma"
  | "storybook"
  | "mcp"
  | "runtime"
  | "other";
```

Credentials shall not be embedded in Source metadata.

`configRef` refers to separately managed configuration or secret storage.

---

# 8. Artifact Model

An Artifact is a retrievable unit from a Source.

```ts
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
```

Artifacts should be source-neutral.

Examples:

```text
file:///project/src/Button.tsx
confluence://space/ENG/page/19827
postgres://main/public/customers
https://internal.example.com/openapi.json
figma://file/ABC/node/27:88
mcp://architecture-service/resource/foo
runtime://trace/9df....
```

---

# 9. Blob Model

Large or raw content shall not be stored inline in graph records.

```ts
export interface BlobRef {
  hash: ContentHash;
  mediaType?: string;
  encoding?: string;
  sizeBytes: number;
}
```

The baseline content-addressed filesystem layout may be:

```text
blobs/
  sha256/
    a1/
      a1f92b...
```

Blob storage shall be immutable.

Identical content should deduplicate automatically.

---

# 10. Artifact Fragments

Evidence frequently refers to part of an artifact.

```ts
export interface ArtifactFragment {
  artifactId: UUID;

  locator:
    | SourceRangeLocator
    | JsonPointerLocator
    | DomLocator
    | DatabaseLocator
    | FigmaLocator
    | BinaryRegionLocator
    | GenericLocator;
}
```

Example source range:

```ts
export interface SourceRangeLocator {
  type: "source-range";

  start: {
    line: number;
    column: number;
    offset?: number;
  };

  end: {
    line: number;
    column: number;
    offset?: number;
  };
}
```

Example DB locator:

```ts
export interface DatabaseLocator {
  type: "database";

  database?: string;
  schema?: string;
  object?: string;
  column?: string;
}
```

---

# 11. Observation Model

An Observation is a deterministic or directly observed fact extracted from an Artifact.

Observations shall not contain architectural interpretation.

Good observations:

```text
A imports B
function X calls Y
column account_id references accounts.id
CSS variable --primary has value ...
HTTP request GET /customers returned status 200
```

Bad observations:

```text
"This folder is the repository layer"
"This is the main customer domain object"
```

Those are Claims.

```ts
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
```

For parser-generated facts, confidence will normally be `1.0`.

For direct but imperfect probes, confidence may be less than `1.0`.

---

# 12. Evidence Model

Every derived result should be evidence-addressable.

```ts
export interface Evidence {
  kind:
    | "artifact"
    | "observation"
    | "entity"
    | "relationship"
    | "claim"
    | "runtime"
    | "human"
    | "external";

  artifactFragment?: ArtifactFragment;

  refId?: UUID;

  explanation?: string;

  observedAt?: Timestamp;

  strength?: number;
}
```

Evidence shall support recursive inspection.

Example:

```text
Claim
  ↓
Relationship
  ↓
Observation
  ↓
ArtifactFragment
```

The dashboard should be able to follow that chain.

---

# 13. Producer Reference

All produced knowledge records shall identify the producer.

```ts
export interface ProducerRef {
  pluginId: PluginId;
  pluginVersion: string;

  component:
    | "source-provider"
    | "extractor"
    | "resolver"
    | "enricher"
    | "investigator"
    | "renderer"
    | "reasoning-provider"
    | "core"
    | "human";

  model?: string;
  executionId?: UUID;
}
```

This enables:

* debugging;
* selective invalidation;
* plugin upgrades;
* provenance inspection;
* comparison of conflicting inference.

---

# 14. Entity Model

Entities represent identifiable things in the project.

```ts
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
```

EntityKinds shall use extensible namespaced strings.

Core kinds:

```text
core:file
core:directory
core:package
core:module
core:symbol
core:function
core:method
core:type
core:class
core:interface
core:service
core:application
core:route
core:endpoint
core:event
core:queue
core:database
core:table
core:column
core:component
core:design-token
core:figma-node
core:story
core:test
core:domain-concept
core:technology
core:external-system
core:documentation
core:configuration
```

Plugins may define:

```text
prisma:model
nextjs:route-segment
react:hook
kafka:topic
terraform:resource
```

but should prefer core kinds where semantics align.

---

# 15. Entity Attributes

Core should not define columns for every ecosystem-specific property.

Entity-specific properties belong in `attributes`.

Example:

```json
{
  "visibility": "public",
  "async": true,
  "language": "typescript",
  "returnType": "Promise<Customer>"
}
```

However, frequently queried universal concepts should be normalized into top-level columns or indexed projection tables.

Plugins shall register searchable attributes through schema metadata where useful.

---

# 16. Entity Provenance

An Entity may be synthesized from several observations.

```ts
export interface EntityProvenance {
  producer: ProducerRef;
  evidence: Evidence[];
  confidence: number;
}
```

This permits the same entity to be independently identified by several plugins.

---

# 17. Entity Lifecycle

```ts
export type EntityLifecycle =
  | "active"
  | "deleted"
  | "stale"
  | "deprecated"
  | "unknown";
```

Deletion of the source artifact does not necessarily imply immediate physical removal from storage.

Knowledge invalidation and tombstoning may be required for incremental consistency.

---

# 18. Relationship Model

Relationships form the semantic graph.

```ts
export interface Relationship {
  id: UUID;
  projectId: ProjectId;

  type: RelationshipType;

  sourceEntityId: UUID;
  targetEntityId: UUID;

  attributes: JsonObject;

  confidence: number;

  status:
    | "observed"
    | "inferred"
    | "human"
    | "conflicted";

  evidence: Evidence[];

  producer: ProducerRef;

  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

Core relationship types include:

```text
contains
imports
exports
references
calls
may-call
observed-call
extends
implements
instantiates
uses
depends-on
renders
styles
uses-token
routes-to
reads-from
writes-to
queries
publishes
subscribes
tests
documented-by
configured-by
deployed-as
connects-to
represents
equivalent-to
related-to
owned-by
supersedes
generated-from
```

Relationships shall support plugin-defined namespaced relationship types.

---

# 19. Claim Model

Claims capture interpreted meaning.

```ts
export interface Claim {
  id: UUID;
  projectId: ProjectId;

  claimType: string;

  subject: ClaimSubject;

  predicate: string;

  object?: ClaimValue;

  confidence: number;

  state:
    | "proposed"
    | "accepted"
    | "verified"
    | "rejected"
    | "conflicted"
    | "superseded";

  sourceClass:
    | "deterministic"
    | "derived"
    | "human"
    | "learned-rule"
    | "ai";

  evidence: Evidence[];

  producer: ProducerRef;

  validFrom?: Timestamp;
  validUntil?: Timestamp;

  createdAt: Timestamp;
  updatedAt: Timestamp;

  metadata: JsonObject;
}
```

Example:

```json
{
  "claimType": "architecture-role",
  "subject": {
    "entityId": "..."
  },
  "predicate": "has-role",
  "object": {
    "value": "repository"
  },
  "confidence": 0.94
}
```

---

# 20. Claim Precedence

Conflicting claims shall not be resolved simply by latest-write-wins.

Default precedence:

```text
Human
  >
Deterministic
  >
Verified learned rule
  >
Derived inference
  >
AI inference
  >
Similarity-only inference
```

Precedence is separate from confidence.

A human claim with confidence 1.0 may override an AI claim with confidence 0.99 while both remain stored.

---

# 21. Concept Model

Concepts represent semantic/domain meaning independent of implementation.

```ts
export interface Concept {
  id: UUID;
  projectId: ProjectId;

  conceptType:
    | "domain"
    | "capability"
    | "feature"
    | "architectural"
    | "design"
    | "operational"
    | "other";

  name: string;

  aliases: string[];

  description?: string;

  confidence: number;

  attributes: JsonObject;

  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

Concept mappings use Relationships:

```text
Entity --represents--> Concept
Entity --implements--> Concept
Documentation --documents--> Concept
FigmaNode --represents--> Concept
```

Concepts shall never require physical source location.

---

# 22. Annotation Model

Human input is stored separately from machine claims.

```ts
export interface Annotation {
  id: UUID;
  projectId: ProjectId;

  target:
    | { entityId: UUID }
    | { relationshipId: UUID }
    | { claimId: UUID }
    | { conceptId: UUID };

  type: string;

  value: JsonValue;

  author?: string;

  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

Examples:

```text
canonical-component = true
architecture-role = repository
deprecated = true
same-domain-concept = Customer
ignore-for-current-architecture = true
```

Annotations may cause the core to derive higher-precedence Claims.

---

# 23. Knowledge Gap Model

A Knowledge Gap represents explicit incompleteness.

```ts
export interface KnowledgeGap {
  id: UUID;
  projectId: ProjectId;

  type:
    | "unresolved-reference"
    | "ambiguous-identity"
    | "unknown-role"
    | "conflicting-claims"
    | "unsupported-pattern"
    | "missing-link"
    | "stale-evidence"
    | "low-confidence"
    | "other";

  title: string;
  description?: string;

  targetRefs: KnowledgeRef[];

  evidence: Evidence[];

  priority: number;
  confidence: number;

  occurrenceCount: number;

  status:
    | "open"
    | "investigating"
    | "resolved"
    | "ignored";

  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

---

# 24. Learned Rule Model

Project-specific learned knowledge shall be explicit and inspectable.

```ts
export interface LearnedRule {
  id: UUID;
  projectId: ProjectId;

  name: string;

  ruleType:
    | "classification"
    | "identity"
    | "relationship"
    | "naming"
    | "exclusion"
    | "semantic";

  matcher: RuleMatcher;
  effect: RuleEffect;

  confidence: number;

  state:
    | "proposed"
    | "verified"
    | "disabled"
    | "rejected";

  evidence: Evidence[];

  producer: ProducerRef;

  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

Example:

```text
matcher:
  filenameSuffix = "GW"

effect:
  architectureRole = "external-gateway"
```

Rules shall not modify project source code.

---

# 25. Runtime Observation Model

Runtime evidence shall reuse Artifacts and Observations rather than introducing a parallel graph system.

Examples of runtime artifacts:

```text
OpenTelemetry trace
HAR file
Playwright trace
request log
SQL log
browser session
```

Example runtime Observation:

```json
{
  "type": "runtime-call",
  "predicate": "observed-call",
  "subject": {
    "entityId": "frontend-api-call"
  },
  "object": {
    "entityId": "backend-route"
  },
  "confidence": 1
}
```

A runtime-derived Relationship may then be created.

---

# 26. Knowledge References

A generic reference type shall be shared across APIs.

```ts
export type KnowledgeRef =
  | { kind: "source"; id: UUID }
  | { kind: "artifact"; id: UUID }
  | { kind: "observation"; id: UUID }
  | { kind: "entity"; id: UUID }
  | { kind: "relationship"; id: UUID }
  | { kind: "claim"; id: UUID }
  | { kind: "concept"; id: UUID }
  | { kind: "gap"; id: UUID };
```

---

# 27. Temporal Semantics

Knowledge shall track both:

* when Context Fabric learned something;
* when the source represented that state.

Relevant fields:

```text
discoveredAt
fetchedAt
observedAt
createdAt
updatedAt
validFrom
validUntil
source revision
```

This is required for stale-source warnings.

---

# 28. Versioning and Invalidations

Every derived record must be invalidatable by producer version.

Example dependency:

```text
Artifact
  ↓
typescript-extractor@3
  ↓
Observations
  ↓
ts-symbol-resolver@2
  ↓
Relationships
  ↓
architecture-enricher@5
  ↓
Claims
```

If `typescript-extractor@4` changes output semantics, records from version 3 can be marked stale and regenerated.

The system shall maintain derivation dependencies sufficient for targeted invalidation.

---

# 29. Derivation Graph

A separate dependency structure shall track which outputs depend on which inputs.

```ts
export interface DerivationEdge {
  inputRef: KnowledgeRef;
  outputRef: KnowledgeRef;
  producer: ProducerRef;
}
```

This is distinct from the project semantic graph.

The semantic graph answers:

> What code depends on this function?

The derivation graph answers:

> What indexed knowledge must be recomputed because this artifact changed?

This distinction is mandatory.

---

# 30. Plugin SDK Overview

Plugins participate through one or more roles.

```text
Plugin
├── SourceProvider
├── Extractor
├── Resolver
├── Enricher
├── Investigator
├── Renderer
└── ReasoningProvider
```

A plugin package may implement several roles.

Example:

```text
@context-fabric/plugin-nextjs

implements:
  Extractor
  Resolver
  Enricher
```

---

# 31. Plugin Manifest

Every plugin shall expose a manifest.

```ts
export interface PluginManifest {
  id: PluginId;
  name: string;
  version: string;

  apiVersion: string;

  description?: string;

  roles: PluginRole[];

  capabilities?: string[];

  dependencies?: PluginDependency[];

  configurationSchema?: JsonSchema;

  entityKinds?: EntityKindRegistration[];
  relationshipTypes?: RelationshipTypeRegistration[];

  entrypoint: string;
}
```

Example:

```json
{
  "id": "context.nextjs",
  "name": "Next.js Intelligence",
  "version": "1.3.0",
  "apiVersion": "1",
  "roles": [
    "extractor",
    "resolver",
    "enricher"
  ]
}
```

---

# 32. Plugin API Version

The core shall expose a versioned SDK contract.

Example:

```text
plugin api v1
plugin api v2
```

Plugin version and SDK API version are separate.

Core may provide compatibility adapters between adjacent API versions.

---

# 33. Plugin Lifecycle

The generic lifecycle shall be:

```text
DISCOVER
  ↓
LOAD
  ↓
VALIDATE
  ↓
INITIALIZE
  ↓
START
  ↓
PROCESS
  ↓
STOP
  ↓
DISPOSE
```

Plugins shall not gain unrestricted access to internal core objects.

They receive role-specific Context objects.

---

# 34. Base Plugin Interface

```ts
export interface Plugin {
  manifest: PluginManifest;

  initialize?(ctx: PluginInitContext): Promise<void>;

  start?(): Promise<void>;

  stop?(): Promise<void>;

  dispose?(): Promise<void>;
}
```

---

# 35. Plugin Initialization Context

```ts
export interface PluginInitContext {
  logger: PluginLogger;

  project: Readonly<ProjectDescriptor>;

  config: JsonObject;

  services: PluginServices;

  signal: AbortSignal;
}
```

Plugins shall not receive raw database handles.

---

# 36. Plugin Services

Allowed services may include:

```ts
export interface PluginServices {
  blobs: BlobService;
  artifacts: ArtifactReadService;
  entities: EntityReadService;
  graph: GraphReadService;
  search: SearchReadService;

  emit: KnowledgeEmitter;

  schedule: PluginScheduler;

  secrets?: SecretLookupService;
}
```

Write access occurs through `KnowledgeEmitter`, which validates all output.

---

# 37. Knowledge Emitter

Plugins shall emit candidate knowledge rather than directly mutating persistence.

```ts
export interface KnowledgeEmitter {
  emitArtifact(
    artifact: ArtifactCandidate
  ): Promise<ArtifactRef>;

  emitObservation(
    observation: ObservationCandidate
  ): Promise<ObservationRef>;

  emitEntity(
    entity: EntityCandidate
  ): Promise<EntityRef>;

  emitRelationship(
    relationship: RelationshipCandidate
  ): Promise<RelationshipRef>;

  emitClaim(
    claim: ClaimCandidate
  ): Promise<ClaimRef>;

  emitConcept(
    concept: ConceptCandidate
  ): Promise<ConceptRef>;

  emitGap(
    gap: KnowledgeGapCandidate
  ): Promise<KnowledgeGapRef>;
}
```

Core validation shall enforce:

* project consistency;
* producer attribution;
* evidence validity;
* confidence bounds;
* namespace validity;
* identity constraints;
* schema constraints.

---

# 38. SourceProvider Interface

SourceProviders acquire artifacts.

```ts
export interface SourceProvider extends Plugin {
  role: "source-provider";

  testConnection?(
    config: JsonObject
  ): Promise<ConnectionTestResult>;

  discover(
    ctx: SourceDiscoverContext
  ): AsyncIterable<ArtifactDescriptor>;

  fetch(
    artifact: ArtifactDescriptor,
    ctx: SourceFetchContext
  ): Promise<FetchedArtifact>;

  fingerprint?(
    artifact: ArtifactDescriptor,
    ctx: SourceFingerprintContext
  ): Promise<string | undefined>;

  watch?(
    ctx: SourceWatchContext
  ): Promise<Disposable>;
}
```

---

# 39. Artifact Descriptor

Discovery should be cheap.

```ts
export interface ArtifactDescriptor {
  externalId?: string;
  uri: string;

  artifactType: string;

  name?: string;
  mediaType?: string;

  revision?: string;
  modifiedAt?: Timestamp;
  sizeBytes?: number;

  metadata?: JsonObject;
}
```

The descriptor need not contain content.

---

# 40. Fetched Artifact

```ts
export interface FetchedArtifact {
  descriptor: ArtifactDescriptor;

  content:
    | {
        type: "buffer";
        data: Uint8Array;
      }
    | {
        type: "text";
        text: string;
        encoding?: string;
      }
    | {
        type: "stream";
        stream: AsyncIterable<Uint8Array>;
      }
    | {
        type: "none";
      };

  observedAt: Timestamp;

  metadata?: JsonObject;
}
```

---

# 41. Source Watch Events

```ts
export type SourceChange =
  | {
      type: "created";
      descriptor: ArtifactDescriptor;
    }
  | {
      type: "modified";
      descriptor: ArtifactDescriptor;
    }
  | {
      type: "deleted";
      externalId?: string;
      uri: string;
    }
  | {
      type: "invalidated";
      scope?: string;
    };
```

---

# 42. Extractor Interface

Extractors transform artifacts into deterministic knowledge.

```ts
export interface Extractor extends Plugin {
  role: "extractor";

  accepts(
    artifact: ArtifactSummary
  ): boolean | Promise<boolean>;

  extract(
    artifact: ExtractorArtifact,
    ctx: ExtractionContext
  ): Promise<ExtractionResult>;
}
```

---

# 43. Extraction Result

```ts
export interface ExtractionResult {
  observations?: ObservationCandidate[];
  entities?: EntityCandidate[];
  relationships?: RelationshipCandidate[];

  discoveredArtifacts?: ArtifactCandidate[];

  diagnostics?: PluginDiagnostic[];

  followUpJobs?: PluginJobRequest[];
}
```

Extractors should not normally emit Claims unless interpretation is unavoidable.

Semantic interpretation belongs primarily in Enrichers.

---

# 44. Extractor Determinism

Extractors shall declare determinism.

```ts
export interface ExtractorCapabilities {
  deterministic: boolean;
  contentSensitive: boolean;
  metadataSensitive: boolean;
}
```

A deterministic extractor operating on the same:

```text
artifact content
+ artifact metadata
+ plugin version
+ configuration
```

should produce equivalent output.

---

# 45. Resolver Interface

Resolvers match identities across artifacts and subsystems.

```ts
export interface Resolver extends Plugin {
  role: "resolver";

  resolve(
    input: ResolutionInput,
    ctx: ResolutionContext
  ): Promise<ResolutionResult>;
}
```

Examples:

```text
frontend API client → backend HTTP route
Prisma model → PostgreSQL table
Figma component → React component
Kafka producer → topic
generated client → OpenAPI endpoint
```

---

# 46. Resolution Input

```ts
export interface ResolutionInput {
  changedRefs: KnowledgeRef[];

  candidateScope?: {
    entityKinds?: string[];
    relationshipTypes?: string[];
  };
}
```

Resolvers should operate incrementally where possible.

---

# 47. Resolution Result

```ts
export interface ResolutionResult {
  relationships?: RelationshipCandidate[];
  claims?: ClaimCandidate[];
  concepts?: ConceptCandidate[];
  gaps?: KnowledgeGapCandidate[];

  diagnostics?: PluginDiagnostic[];
}
```

---

# 48. Resolver Matching

Resolvers shall explicitly retain scoring/evidence.

Example:

```ts
export interface MatchCandidate {
  leftEntityId: UUID;
  rightEntityId: UUID;

  score: number;

  evidence: Evidence[];

  method:
    | "exact"
    | "structural"
    | "naming"
    | "runtime"
    | "schema"
    | "semantic"
    | "hybrid";
}
```

Core may require a configurable threshold before converting matches into relationships.

---

# 49. Enricher Interface

Enrichers derive higher-level knowledge.

```ts
export interface Enricher extends Plugin {
  role: "enricher";

  enrich(
    input: EnrichmentInput,
    ctx: EnrichmentContext
  ): Promise<EnrichmentResult>;
}
```

Typical outputs:

* architectural role;
* domain grouping;
* technology classification;
* component-system classification;
* architecture smell;
* missing design counterpart.

---

# 50. Enrichment Result

```ts
export interface EnrichmentResult {
  claims?: ClaimCandidate[];
  concepts?: ConceptCandidate[];
  relationships?: RelationshipCandidate[];
  gaps?: KnowledgeGapCandidate[];
  rules?: LearnedRuleCandidate[];

  diagnostics?: PluginDiagnostic[];
}
```

---

# 51. Investigator Interface

Investigators answer deeper structured questions.

```ts
export interface Investigator extends Plugin {
  role: "investigator";

  canInvestigate(
    request: InvestigationRequest
  ): Promise<number>;

  investigate(
    request: InvestigationRequest,
    ctx: InvestigationContext
  ): Promise<InvestigationResult>;
}
```

`canInvestigate()` returns a score from `0` to `1`.

This allows several investigators to compete or compose.

---

# 52. Investigation Request

```ts
export interface InvestigationRequest {
  question: string;

  focus?: KnowledgeRef[];

  budget?: {
    maxEntities?: number;
    maxDepth?: number;
    maxTokens?: number;
  };

  mode?:
    | "deterministic"
    | "hybrid"
    | "ai-allowed";
}
```

---

# 53. Investigation Result

```ts
export interface InvestigationResult {
  summary?: string;

  relevantRefs: KnowledgeRef[];

  claims?: ClaimCandidate[];

  relationships?: RelationshipCandidate[];

  concepts?: ConceptCandidate[];

  gaps?: KnowledgeGapCandidate[];

  evidence: Evidence[];

  confidence: number;
}
```

Investigation output may be cached.

---

# 54. Renderer Interface

Renderers produce additional observable artifacts.

```ts
export interface Renderer extends Plugin {
  role: "renderer";

  canRender(
    target: RenderTarget
  ): Promise<number>;

  render(
    target: RenderTarget,
    ctx: RenderContext
  ): Promise<RenderResult>;
}
```

Examples:

* Storybook story screenshots;
* route screenshots;
* component states;
* HTML rendering;
* visual token representations.

---

# 55. Render Result

```ts
export interface RenderResult {
  artifacts: ArtifactCandidate[];

  observations?: ObservationCandidate[];

  metadata?: JsonObject;
}
```

Renderers may use browser automation.

Execution-based behavior must remain explicit.

---

# 56. Reasoning Provider Interface

Optional model providers shall use a capability-oriented contract.

```ts
export interface ReasoningProvider extends Plugin {
  role: "reasoning-provider";

  capabilities(): Promise<ReasoningCapabilities>;

  execute(
    task: ReasoningTask,
    ctx: ReasoningContext
  ): Promise<ReasoningResult>;
}
```

---

# 57. Reasoning Capabilities

```ts
export interface ReasoningCapabilities {
  structuredOutput: boolean;
  vision: boolean;
  toolUse: boolean;
  embeddings: boolean;
  streaming: boolean;

  maxContextTokens?: number;

  models: Array<{
    id: string;
    capabilities?: string[];
  }>;
}
```

---

# 58. Reasoning Tasks

Core-supported task categories may include:

```text
classify-architecture
resolve-concepts
investigate-gap
summarize-domain
analyze-design
propose-rule
rank-evidence
```

Provider plugins shall not decide persistence semantics.

They return proposals.

---

# 59. Reasoning Result

```ts
export interface ReasoningResult {
  output: JsonValue;

  claims?: ClaimCandidate[];
  concepts?: ConceptCandidate[];
  relationships?: RelationshipCandidate[];
  proposedRules?: LearnedRuleCandidate[];

  confidence?: number;

  evidenceUsed: Evidence[];

  model?: string;

  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}
```

All emitted records receive `sourceClass: "ai"`.

---

# 60. Plugin Capabilities

Plugins shall advertise granular capabilities.

Example:

```json
[
  "language.typescript",
  "symbols.resolve",
  "framework.nextjs.routes",
  "ui.react.components",
  "database.prisma"
]
```

Core may use capabilities for:

* task routing;
* diagnostics;
* dependency ordering;
* UI display;
* feature availability.

---

# 61. Plugin Dependencies

Plugins may declare hard or optional dependencies.

```ts
export interface PluginDependency {
  pluginId: PluginId;

  version?: string;

  required: boolean;
}
```

Example:

```text
nextjs plugin
requires:
  javascript extractor
optional:
  react plugin
```

Dependency cycles shall be rejected unless explicitly supported.

---

# 62. Scheduling Model

Plugins shall not control their own unrestricted concurrency.

Core owns scheduling.

Jobs shall declare:

```ts
export interface PluginJobRequest {
  type: string;

  pluginId: PluginId;

  priority?: number;

  inputRefs?: KnowledgeRef[];

  dedupeKey?: string;

  resourceClass?:
    | "cpu"
    | "io"
    | "network"
    | "browser"
    | "ai";

  payload?: JsonObject;
}
```

---

# 63. Job Priorities

Recommended priority classes:

```text
0  user-blocking query support
10 active file change
20 direct dependency re-resolution
30 normal source update
40 enrichment
50 rendering
60 embeddings
70 optional AI investigation
```

Actual numeric ranges may vary.

---

# 64. Worker Isolation

Plugins performing heavy or unsafe work should be executable in:

* worker thread;
* child process;
* browser process;
* network subprocess.

Core should support plugin execution modes.

```ts
type PluginExecutionMode =
  | "main"
  | "worker-thread"
  | "child-process";
```

Default:

* lightweight registry logic: main;
* parsers: worker;
* large language services: worker/child;
* renderers: dedicated browser process.

---

# 65. Plugin Failure Semantics

Plugin errors shall be categorized.

```ts
export type PluginFailureKind =
  | "unsupported"
  | "temporary"
  | "source-unavailable"
  | "authentication"
  | "invalid-content"
  | "bug"
  | "timeout"
  | "cancelled";
```

A single artifact failure shall not disable the whole plugin unless threshold policies are exceeded.

---

# 66. Diagnostics

Plugins may emit diagnostics.

```ts
export interface PluginDiagnostic {
  severity:
    | "info"
    | "warning"
    | "error";

  code: string;
  message: string;

  artifactId?: UUID;
  fragment?: ArtifactFragment;

  recoverable: boolean;

  metadata?: JsonObject;
}
```

Diagnostics shall be visible in the dashboard.

---

# 67. Namespacing Rules

All plugin-defined values must use namespaces.

Examples:

```text
context.nextjs
context.react
company.custom-parser
```

Plugin-defined entity kind:

```text
context.nextjs:route-segment
```

Plugin-defined observation type:

```text
context.react:jsx-render
```

Plugin-defined claim type:

```text
company.architecture:bounded-context
```

Core-reserved namespace:

```text
core:
```

---

# 68. Core Ontology Registry

The core shall maintain an ontology registry describing:

* entity kinds;
* relationship types;
* attribute schemas;
* valid directionality;
* expected source/target kinds;
* display metadata;
* query metadata.

Example:

```ts
export interface RelationshipTypeRegistration {
  type: string;

  label: string;

  inverseLabel?: string;

  directed: boolean;

  allowedSourceKinds?: string[];
  allowedTargetKinds?: string[];

  transitive?: boolean;
}
```

This prevents graph semantics from becoming undocumented strings.

---

# 69. Entity Kind Registry

```ts
export interface EntityKindRegistration {
  kind: string;

  label: string;
  pluralLabel: string;

  icon?: string;

  parentKind?: string;

  searchableAttributes?: string[];

  identityAttributes?: string[];

  schema?: JsonSchema;
}
```

---

# 70. Generic Candidate Records

Plugins shall emit Candidate records rather than full persisted records.

Example:

```ts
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
```

Core assigns:

* ID;
* project ID;
* producer;
* timestamps;
* normalized confidence;
* lifecycle.

---

# 71. Entity Identity

Plugins must explain identity explicitly.

```ts
export interface EntityIdentity {
  strategy:
    | "artifact-local"
    | "external"
    | "qualified-name"
    | "semantic"
    | "custom";

  key: string;

  scope?: string;
}
```

Example:

```text
strategy: artifact-local
scope: src/customer.ts
key: class:CustomerService
```

This allows stable upsert behavior.

---

# 72. Relationship Candidate

```ts
export interface RelationshipCandidate {
  type: string;

  source: EntitySelector;
  target: EntitySelector;

  status?:
    | "observed"
    | "inferred";

  confidence?: number;

  evidence: Evidence[];

  attributes?: JsonObject;
}
```

Core resolves selectors to actual entity IDs.

---

# 73. Entity Selector

Plugins should not always need database IDs.

```ts
export type EntitySelector =
  | { entityId: UUID }
  | {
      identity: EntityIdentity;
      kind?: string;
    }
  | {
      externalId: string;
      sourceId?: UUID;
    };
```

---

# 74. Observation Candidate

```ts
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
```

---

# 75. Claim Candidate

```ts
export interface ClaimCandidate {
  claimType: string;

  subject: ClaimSubject;

  predicate: string;

  object?: ClaimValue;

  confidence: number;

  sourceClass:
    | "deterministic"
    | "derived"
    | "learned-rule"
    | "ai";

  evidence: Evidence[];

  metadata?: JsonObject;
}
```

Plugins cannot emit `sourceClass: "human"`.

Only core UI/user annotation workflows may create human claims.

---

# 76. Incremental Processing

Each plugin role shall receive only relevant changes whenever possible.

The pipeline shall produce change sets.

```ts
export interface KnowledgeChangeSet {
  added: KnowledgeRef[];
  updated: KnowledgeRef[];
  removed: KnowledgeRef[];

  cause:
    | "source-change"
    | "plugin-upgrade"
    | "config-change"
    | "manual-reindex"
    | "derived-change";
}
```

Resolvers and enrichers may subscribe to specific kinds.

---

# 77. Plugin Interest Filters

```ts
export interface PluginInterest {
  artifactTypes?: string[];
  mediaTypes?: string[];
  languages?: string[];

  entityKinds?: string[];
  relationshipTypes?: string[];

  observationTypes?: string[];
}
```

This avoids invoking every plugin for every change.

---

# 78. Pipeline Ordering

Core shall construct a processing DAG based on:

* declared dependencies;
* capabilities;
* input/output types;
* explicit phases.

Recommended phases:

```text
source
artifact-normalization
syntax-extraction
semantic-extraction
resolution
framework-enrichment
cross-source-resolution
concept-inference
diagnostics
optional-ai
search-index-update
```

Plugins may declare phase preference.

---

# 79. Reprocessing Rules

A plugin output must be invalidated when any relevant factor changes:

```text
input content hash
input revision
plugin version
SDK version if incompatible
plugin configuration fingerprint
dependent knowledge fingerprint
ontology version
```

The scheduler shall generate only necessary follow-up work.

---

# 80. Content Fingerprints

Core shall compute deterministic operation fingerprints.

Example:

```text
fingerprint =
sha256(
  artifact.contentHash
  + extractor.pluginVersion
  + extractor.configHash
  + extractor.logicVersion
)
```

If unchanged, extraction can be skipped.

---

# 81. Search Index Architecture

Search is derived state, not canonical knowledge.

Search indices may contain projections of:

* artifacts;
* entities;
* concepts;
* claims;
* documentation;
* source fragments.

Search results shall always point back to canonical KnowledgeRefs.

---

# 82. Embedding Architecture

Embeddings shall be optional projections.

```ts
export interface EmbeddingRecord {
  id: UUID;

  ref: KnowledgeRef;

  model: string;

  contentHash: ContentHash;

  dimensions: number;

  vectorRef: string;

  createdAt: Timestamp;
}
```

Changing embedding model must not require re-extracting project facts.

---

# 83. Query API Constraints

Plugins may use read-only query services, but shall not recursively call the complete public Knowledge API in ways that can create uncontrolled cycles.

Role-specific restricted services should be preferred.

Example:

```text
Extractor:
  artifact data only

Resolver:
  entities + observations + graph candidates

Enricher:
  graph + claims + concepts

Investigator:
  broader Knowledge API
```

---

# 84. Context Pack Model

Context Packs are ephemeral or cached projections.

```ts
export interface ContextPack {
  id?: UUID;

  query: string;

  mode:
    | "compact"
    | "standard"
    | "deep";

  summary?: string;

  entities: ContextEntity[];
  relationships: ContextRelationship[];
  sources: ContextSource[];

  evidence: Evidence[];

  unresolved?: KnowledgeGapRef[];

  estimatedTokens?: number;

  generatedAt: Timestamp;
}
```

Context Packs are not canonical knowledge.

---

# 85. Architecture Views

Derived views shall be represented as queryable projections.

```ts
export interface KnowledgeView {
  id: string;

  type:
    | "physical"
    | "language"
    | "runtime"
    | "domain"
    | "ui"
    | "infrastructure"
    | "custom";

  nodes: ViewNode[];
  edges: ViewEdge[];

  evidence: Evidence[];
}
```

Views may be regenerated and do not require permanent duplication of graph data.

---

# 86. Data Persistence Layout

Recommended initial SQLite tables:

```text
sources
artifacts
artifact_versions
observations
entities
entity_provenance
relationships
claims
concepts
annotations
knowledge_gaps
learned_rules

derivation_edges

plugin_registry
plugin_runs
plugin_diagnostics

jobs
job_dependencies

fts_artifacts
fts_entities
fts_concepts
fts_claims

embedding_records

source_sync_state
schema_migrations
```

Large attribute/evidence fields may use JSON encoding initially.

High-traffic fields shall receive dedicated indexed columns.

---

# 87. Graph Storage Strategy

SQLite adjacency tables shall be sufficient initially.

Primary relationship indexes:

```text
(source_entity_id, type)
(target_entity_id, type)
(type, source_entity_id)
(type, target_entity_id)
```

Additional indexes may include:

```text
entity kind
canonical key
qualified name
source artifact
confidence
producer
```

Neo4j or equivalent is explicitly not required initially.

---

# 88. Write Transactions

One plugin execution should commit through a core-managed transaction boundary.

Recommended flow:

```text
plugin executes
   ↓
CandidateBatch
   ↓
core validation
   ↓
identity resolution
   ↓
deduplication
   ↓
transaction
   ↓
change set
   ↓
follow-up jobs
```

Plugins shall never control transaction boundaries directly.

---

# 89. Candidate Batch

For efficiency, plugins should support bulk emission.

```ts
export interface CandidateBatch {
  observations?: ObservationCandidate[];
  entities?: EntityCandidate[];
  relationships?: RelationshipCandidate[];
  claims?: ClaimCandidate[];
  concepts?: ConceptCandidate[];
  gaps?: KnowledgeGapCandidate[];
}
```

Large files should not require one IPC call per symbol.

---

# 90. Deduplication

Core shall deduplicate by:

### Artifacts

```text
sourceId + normalized URI/external ID
```

### Entities

```text
kind + identity strategy + identity key + scope
```

### Relationships

Typically:

```text
type + source + target + relevant identity attributes
```

### Observations

Based on deterministic producer + normalized fact fingerprint.

Claims should generally not be aggressively deduplicated across producers because conflicting reasoning must remain representable.

---

# 91. Cross-Plugin Entity Cooperation

Two plugins may contribute to the same entity.

Example:

```text
TypeScript extractor:
  discovers Button symbol

React extractor:
  recognizes same symbol as component

Storybook resolver:
  links stories

Tailwind enricher:
  links tokens
```

All should enrich one Entity where stable identity permits.

No plugin owns an entity exclusively.

---

# 92. Artifact-Level Parsing Cache

Parsed intermediate structures may optionally be cached.

Example:

```ts
export interface ParsedArtifactCache {
  artifactHash: string;
  parserId: string;
  parserVersion: string;

  blobRef: BlobRef;
}
```

This is useful for expensive AST generation.

Plugins shall treat caches as disposable.

---

# 93. Plugin Configuration

Each plugin may expose JSON Schema.

Example:

```json
{
  "type": "object",
  "properties": {
    "includeGenerated": {
      "type": "boolean",
      "default": false
    }
  }
}
```

The Electron UI may generate configuration controls from this schema.

Secrets shall use secret references rather than literal schema values.

---

# 94. Secrets

```ts
export interface SecretLookupService {
  get(ref: SecretRef): Promise<string | undefined>;
}
```

Plugins may request secret references declared in configuration.

They shall not enumerate arbitrary secrets.

---

# 95. Plugin Packaging

Plugins should be ordinary npm-compatible packages.

Recommended package naming:

```text
@context-fabric/plugin-typescript
@context-fabric/plugin-react
@context-fabric/source-confluence
@context-fabric/source-postgres
```

Corporate/internal plugins may use their own namespaces.

---

# 96. Plugin Loading

Initial supported plugin locations may include:

```text
bundled plugins
application plugin directory
configured local npm package
configured absolute module path
```

Future package registry support is optional.

---

# 97. Development Mode

The SDK shall support plugin development with:

* hot reload where practical;
* fixture runner;
* candidate output inspection;
* graph snapshot testing;
* diagnostics;
* sample project harness.

Suggested CLI:

```text
context-fabric plugin test ./plugin
context-fabric plugin inspect ./plugin fixture/path
context-fabric plugin snapshot ./plugin fixture/path
```

---

# 98. Fixture Contract

A plugin fixture should contain:

```text
fixture/
  input/
  expected/
    observations.json
    entities.json
    relationships.json
    claims.json
```

Expected output should normalize volatile IDs.

---

# 99. Plugin Testing Layers

Plugins should support:

### Unit tests

Pure extraction helpers.

### Fixture tests

Artifact → candidate output.

### Graph tests

Multi-artifact relationship resolution.

### Integration tests

Plugin against core runtime.

### Regression snapshots

Large representative projects.

---

# 100. Generic Text Fallback Plugin

Core shall provide a default fallback extractor.

It should support:

* encoding detection;
* basic textual indexing;
* line splitting;
* headings where detectable;
* URLs;
* simple identifiers;
* MIME metadata.

Unknown file types shall not cause an indexing failure merely because no specialized extractor exists.

---

# 101. Source-Specific Plugins

Examples of likely first-party SourceProviders:

```text
filesystem
confluence
postgres
mysql
http
website
openapi
graphql
figma
storybook
mcp
```

Storybook may function as both:

```text
SourceProvider
Renderer
```

Figma may enter through:

```text
Native Figma SourceProvider
```

or:

```text
Generic MCP SourceProvider
  ↓
Figma MCP
```

---

# 102. MCP-as-Source Adapter

The generic MCP SourceProvider should represent external MCP information as Artifacts.

Potential mappings:

```text
MCP Resource
  → Artifact

MCP tool result
  → Artifact or Observation

MCP resource URI
  → externalId/uri
```

The adapter shall only call configured read-only capabilities.

It shall not assume arbitrary MCP tools are safe for ingestion.

---

# 103. Architecture Classification

Architecture role classification shall be represented as Claims rather than core EntityKinds.

Example:

```text
Entity:
  CustomerRepository

Claim:
  architecture-role = repository
```

This prevents ontology explosion such as:

```text
repository-class
repository-module
repository-file
```

and allows an entity to carry several contextual roles.

---

# 104. Technology Detection

Technology detection should use:

```text
Entity: Technology("Prisma")

Relationships:
  package --uses--> Prisma

Evidence:
  package.json dependency
  schema.prisma
  PrismaClient import
```

Confidence derives from combined observations.

Technology names should be normalized where possible.

---

# 105. Design-System Correlation

Figma/code matching should never directly merge nodes.

Preferred model:

```text
Figma Component Entity
      │
      │ represents
      ▼
Design Concept: Button
      ▲
      │ implements
      │
React Component Entity
```

A direct relationship may also be stored:

```text
FigmaComponent --corresponds-to--> ReactComponent
```

but physical identities remain distinct.

---

# 106. Domain Identity Resolution

Similarly:

```text
TypeScript Customer
Database customers
REST /customers
Confluence Customer
```

shall not become one Entity.

Instead:

```text
each representation
   ↓ represents
Concept: Customer
```

This distinction is mandatory.

---

# 107. Confidence Semantics

Confidence shall use normalized range:

```text
0.0 ≤ confidence ≤ 1.0
```

Suggested interpretation:

```text
1.00       deterministic/direct
0.95–0.99  near-certain inference
0.80–0.94  strong inference
0.60–0.79  plausible
0.40–0.59  weak
<0.40      speculative
```

Plugins should not manufacture false precision.

Confidence policies may be plugin-specific but should be documented.

---

# 108. Confidence Combination

Core shall not enforce one universal Bayesian formula.

Resolvers/enrichers may use plugin-specific combination strategies.

However, every combined inference must retain original evidence.

The dashboard should display both:

* resulting confidence;
* evidence contributing to it.

---

# 109. Human Override Behavior

A human annotation can:

* approve;
* reject;
* supersede;
* alias;
* classify;
* mark canonical.

Core may create a corresponding high-precedence Claim.

Automated plugins may continue emitting conflicting claims, but UI/query resolution shall favor explicit human input.

---

# 110. Conflict Model

A conflict exists when incompatible active claims apply to the same semantic slot.

Example:

```text
architecture-role:
  repository
  service
```

The system shall create or expose a conflict rather than choosing silently.

Some claim types may legitimately allow multiple values.

Claim schemas should define cardinality.

---

# 111. Claim Type Registry

Claim types should be registrable.

```ts
export interface ClaimTypeRegistration {
  type: string;

  label: string;

  cardinality:
    | "one"
    | "many";

  valueSchema?: JsonSchema;

  conflictPolicy?:
    | "allow"
    | "flag";
}
```

---

# 112. Query-Time Resolution

Consumers may request:

```text
raw
resolved
strict
```

### raw

Return all claims/evidence.

### resolved

Apply precedence/confidence and return best interpretation plus alternatives.

### strict

Return only sufficiently verified/high-confidence knowledge.

MCP context assembly should default to `resolved`.

---

# 113. Source Freshness

Each SourceProvider may define freshness policy.

```ts
export interface FreshnessPolicy {
  staleAfterMs?: number;
  expiresAfterMs?: number;
}
```

Core may downgrade confidence or attach warnings when evidence is stale.

Historical evidence is not deleted automatically.

---

# 114. Plugin Security Boundary

Plugins are trusted local code by default, but architecture should minimize accidental damage.

Plugins should not receive:

* raw Electron renderer access;
* arbitrary DB write handles;
* unscoped secret enumeration;
* uncontrolled job scheduler internals.

Future hardened plugin sandboxing may be introduced.

---

# 115. Core Event Bus

Core shall expose typed internal events.

Examples:

```text
source.added
source.updated
artifact.changed
artifact.deleted
entity.changed
relationship.changed
claim.changed
gap.created
plugin.failed
job.completed
```

Events are internal lifecycle signals, not canonical project knowledge.

---

# 116. Subscription API

Plugins may subscribe declaratively.

Example:

```ts
export interface PluginSubscription {
  events?: string[];

  interest?: PluginInterest;
}
```

Core determines actual scheduling.

---

# 117. Backpressure

SourceProviders and Extractors may produce millions of artifacts/entities.

All bulk interfaces shall support streaming/batching.

Avoid:

```ts
Promise<ArtifactDescriptor[]>
```

for unrestricted source discovery.

Prefer:

```ts
AsyncIterable<ArtifactDescriptor>
```

The scheduler shall enforce bounded queues.

---

# 118. Cancellation

All long-running plugin APIs shall receive an AbortSignal.

Plugins are expected to terminate promptly when cancelled.

Example:

```ts
ctx.signal.throwIfAborted();
```

---

# 119. Timeouts

Core may impose role-specific execution timeouts.

Example policies:

```text
extractor artifact:
  configurable seconds/minutes

network source fetch:
  configurable

AI investigation:
  configurable

renderer:
  configurable
```

Timeouts produce diagnostics and retry policy where applicable.

---

# 120. Retry Policy

Only temporary failures should be retried automatically.

Recommended exponential backoff for:

* source unavailable;
* rate limiting;
* temporary network failure.

Do not retry endlessly on:

* unsupported format;
* parser bug;
* malformed artifact.

---

# 121. Resource Classes

The scheduler shall understand approximate resource requirements.

```ts
export interface ResourceRequirements {
  cpu?: number;
  memoryMb?: number;

  network?: boolean;
  browser?: boolean;
  ai?: boolean;
}
```

This prevents five browser renders plus six compiler workers from exhausting the machine.

---

# 122. Language Services

Deep language integrations may use persistent language-service processes.

Example TypeScript plugin architecture:

```text
Filesystem artifacts
    ↓
Syntax Extractor
    ↓
TS Language Service Worker
    ↓
Resolved symbols/types/references
```

Such services are plugin implementation details but scheduled/supervised by core.

---

# 123. Cross-Language Calls

Resolvers may bridge languages through external contracts.

Example:

```text
TypeScript HTTP client
    ↓
OpenAPI endpoint
    ↓
Java controller
```

No language plugin must understand the other language directly.

The shared API/entity ontology becomes the boundary.

---

# 124. Generic Boundary Entities

Some entity kinds are deliberately cross-language:

```text
route
endpoint
event
queue
database-table
domain-concept
external-system
```

These form interoperability anchors between specialized plugins.

---

# 125. External Systems

External systems such as Stripe or Salesforce should be Entities.

Example:

```text
Entity:
  core:external-system
  name: Stripe
```

Code/config/API observations may create relationships:

```text
BillingService --connects-to--> Stripe
```

---

# 126. Data Flow Relationships

Important semantic relationships include:

```text
reads-from
writes-to
transforms
produces
consumes
serializes-as
deserializes-as
```

These support deep flow reconstruction.

---

# 127. Flow Traces

Flows shall be query results rather than permanent entities unless explicitly saved.

```ts
export interface FlowTrace {
  start: KnowledgeRef;
  end?: KnowledgeRef;

  steps: Array<{
    entity: EntityRef;
    relationship?: RelationshipRef;
  }>;

  confidence: number;

  observedFraction?: number;

  evidence: Evidence[];
}
```

---

# 128. Plugin Example: TypeScript Extractor

Input:

```ts
export async function getCustomer(id: string) {
  return customerRepository.findById(id);
}
```

Candidate output:

```text
Entity:
  function getCustomer

Relationship:
  getCustomer --calls--> customerRepository.findById

Observation:
  getCustomer references parameter id:string
```

No claim should yet be made that `getCustomer` belongs to a service layer.

---

# 129. Plugin Example: Architecture Enricher

Given:

```text
CustomerRepository
imports PrismaClient
called by CustomerService
not imported from UI
```

Possible Claim:

```text
CustomerRepository
architecture-role
repository

confidence: 0.94
```

Evidence points to those relationships.

---

# 130. Plugin Example: Database Resolver

Input entities:

```text
Prisma model Customer
Postgres table customers
```

Evidence:

```text
@@map("customers")
```

Output:

```text
CustomerModel --maps-to--> customers

status: observed
confidence: 1.0
```

---

# 131. Plugin Example: Figma Resolver

Input:

```text
Figma component Button
React component Button
Storybook title "Components/Button"
```

Evidence:

```text
same canonical name
matching variants
matching visual fingerprint
Storybook metadata
```

Output:

```text
FigmaButton --corresponds-to--> ReactButton

confidence: 0.96
```

Optionally both represent:

```text
Concept: Design/Button
```

---

# 132. Plugin Example: AI Investigator

Knowledge gap:

```text
Unclassified directory:
  src/platform/GW/
```

AI provider receives:

* filenames;
* exports;
* call relationships;
* external endpoints;
* surrounding architecture.

Returns proposed Claim:

```text
architecture-role = external-gateway
confidence = 0.88
```

and proposed LearnedRule:

```text
*GW.ts
→ gateway role
```

Core stores both as proposals.

They are not deterministic facts.

---

# 133. SDK Package Layout

Recommended SDK packages:

```text
@context-fabric/sdk
  common public types

@context-fabric/sdk-source
  source provider helpers

@context-fabric/sdk-extractor
  extraction helpers

@context-fabric/sdk-graph
  resolver/enricher helpers

@context-fabric/sdk-testing
  fixture and snapshot harness
```

Initially these may be one package if versioning overhead is undesirable.

---

# 134. Core Package Boundaries

Recommended internal packages:

```text
core-model
  canonical types and registries

core-storage
  persistence

core-ingestion
  SourceProvider lifecycle

core-pipeline
  scheduling and derivation DAG

core-graph
  entity and relationship graph

core-knowledge
  claims/concepts/conflicts

core-query
  retrieval/tracing

core-context
  Context Packs

core-plugins
  loading/lifecycle

core-mcp
  protocol facade
```

No plugin may import private core packages.

Only SDK contracts are public.

---

# 135. Compatibility Policy

Plugin API compatibility should follow semantic versioning principles.

Breaking changes include:

* changed lifecycle signatures;
* changed Candidate semantics;
* removed core entity types;
* changed identity semantics.

Non-breaking changes include:

* optional fields;
* new core entity kinds;
* new optional services;
* new relationship types.

---

# 136. Ontology Migration

Core ontology changes may require migrations.

Example:

```text
uses-db
```

replaced by:

```text
reads-from
writes-to
```

Migration tooling shall transform stored relationships or mark them for regeneration.

Plugin upgrades alone should preferably regenerate rather than mutate opaque output.

---

# 137. Rebuild Strategy

The system must support three rebuild levels.

### Search rebuild

Recreate FTS/vector indexes from canonical knowledge.

### Derived rebuild

Regenerate:

* claims;
* concepts;
* resolver edges;
* enrichment.

Raw artifacts and deterministic facts remain.

### Full rebuild

Recreate all indexed state from artifact snapshots or original sources.

---

# 138. Knowledge Database as Cache vs Source of Truth

The Context Fabric database is authoritative for:

* annotations;
* learned rules;
* plugin configuration;
* project-local knowledge.

It is a cache/derived representation for:

* source artifacts;
* observations;
* extracted entities;
* generated relationships;
* AI claims.

This distinction matters during rebuilds.

Human knowledge must survive re-indexing.

---

# 139. Export and Debugging

The system should support exporting normalized knowledge.

Potential debug formats:

```text
JSONL artifacts
JSONL observations
JSONL entities
JSONL relationships
JSONL claims
GraphML
DOT
```

Exports are useful for:

* tests;
* bug reports;
* plugin development;
* offline analysis.

---

# 140. Minimum Plugin SDK v1

Plugin SDK v1 should implement only the contracts required for the first milestones.

Required:

```text
PluginManifest
Plugin
SourceProvider
Extractor
Resolver
Enricher

Artifact
Observation
Entity
Relationship
Claim
Concept
Evidence

KnowledgeEmitter
Plugin diagnostics
Plugin jobs
Fixture testing
```

Deferred from initial SDK if necessary:

```text
Renderer
Investigator
ReasoningProvider
LearnedRule
advanced capability routing
```

The core data model should still anticipate them.

---

# 141. MVP Plugin Set

Recommended first-party plugins for proving architecture:

```text
filesystem source
generic text extractor
JavaScript extractor
TypeScript extractor
TypeScript resolver
package manifest extractor
React enricher
Next.js extractor/resolver
Tailwind extractor
Prisma extractor/resolver
```

This set exercises:

* SourceProvider;
* Extractor;
* Resolver;
* Enricher;
* cross-plugin entities;
* graph relationships;
* incremental invalidation.

---

# 142. Architectural Invariants

The following are mandatory.

1. Plugins never receive unrestricted storage write access.

2. Plugins emit Candidates through validated core interfaces.

3. Every machine-generated knowledge record identifies its producer.

4. Every inferred relationship or claim retains evidence.

5. Artifacts and Entities are separate concepts.

6. Entities from different systems are never merged merely because names match.

7. Concept identity is separate from physical/program identity.

8. Human annotations survive index rebuilds.

9. AI output remains identifiable as AI output.

10. Search indexes are derived state.

11. Derivation dependencies are distinct from semantic project dependencies.

12. Plugin failures do not corrupt unrelated project knowledge.

13. Plugin upgrades allow targeted invalidation.

14. Unknown content remains retrievable whenever technically possible.

15. Entity and relationship kinds are namespaced and registered.

16. The core owns persistence, validation, scheduling, and lifecycle.

17. Plugins own domain-specific understanding.

18. The same Knowledge API powers dashboard and MCP.

---

# 143. Critical Architectural Decision Summary

The architecture depends on five decisions above all others.

## Decision 1 — Artifacts are not Entities

A Figma node, file, database object and HTTP document may all be artifacts while representing entities with longer-lived semantic identities.

## Decision 2 — Observations are not Claims

Facts and interpretations require different trust semantics.

## Decision 3 — Concepts are not merged implementations

`Customer.ts` and `customers` remain separate entities connected to the same conceptual identity.

## Decision 4 — Semantic graph and derivation graph are separate

The system must independently answer:

> What does this depend on?

and:

> What must be recalculated if this changes?

## Decision 5 — Plugins propose, Core commits

This gives the system stable validation, provenance, versioning, incremental behavior, and failure isolation.

---

# 144. Initial Implementation Order

The recommended implementation sequence for the knowledge architecture is:

### Step 1

Implement canonical types:

```text
Source
Artifact
Observation
Entity
Relationship
Evidence
ProducerRef
```

### Step 2

Implement:

```text
stable IDs
candidate validation
candidate batches
SQLite persistence
```

### Step 3

Implement:

```text
derivation graph
plugin runs
plugin version invalidation
```

### Step 4

Implement SDK:

```text
Plugin
SourceProvider
Extractor
Resolver
Enricher
KnowledgeEmitter
```

### Step 5

Build filesystem and TypeScript plugins as architecture validation.

### Step 6

Introduce:

```text
Claim
Concept
Annotation
Conflict
```

after deterministic extraction is stable.

### Step 7

Introduce external sources.

### Step 8

Introduce:

```text
KnowledgeGap
LearnedRule
Investigator
ReasoningProvider
Renderer
```

---

# 145. Definition of Architecture Success

This model is successful if a new integration such as:

> “Index our proprietary CRM metadata service and connect its entities to backend API models”

can be implemented primarily as:

```text
SourceProvider
+
Extractor
+
Resolver
```

without:

* modifying MCP;
* modifying dashboard search internals;
* creating custom database architecture;
* changing the core graph model;
* teaching existing language plugins about the CRM;
* compromising provenance.

Likewise, adding a completely new language should not require changes to:

* Figma support;
* Confluence support;
* database indexing;
* MCP;
* Context Pack assembly.

The extension architecture succeeds when specialized knowledge becomes **composable**.

---

# 146. Final Architecture Principle

Context Fabric should behave less like a database full of extracted metadata and more like a compiler.

A compiler does not simply store text.

It transforms representations while preserving structure.

Context Fabric performs the equivalent transformation:

```text
Raw project evidence
        ↓
Artifacts
        ↓
Deterministic observations
        ↓
Resolved identities
        ↓
Semantic graph
        ↓
Claims and concepts
        ↓
Project understanding
        ↓
Context
```

The Plugin SDK defines how new forms of evidence and understanding enter that compiler.

The Knowledge Model defines how they coexist without losing identity, provenance, certainty, or meaning.

If these two contracts remain disciplined, the rest of Context Fabric can grow aggressively without turning into a collection of unrelated scanners.
