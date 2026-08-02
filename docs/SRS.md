# Software Requirements Specification

## Context Fabric — Local Software-System Intelligence & MCP Server

**Document version:** 0.1
**Status:** Draft / Architecture Baseline
**Foundation:** Electron + Node.js
**Deployment model:** Local workstation or trusted corporate-network host
**Primary protocol:** Model Context Protocol (MCP)
**Primary scope:** One large logical software project and all information describing, implementing, operating, documenting, or designing that project.

---

# 1. Purpose

Context Fabric is a local-first software intelligence platform that continuously ingests, indexes, correlates, and exposes knowledge about a software system.

The product shall understand significantly more than source files. It shall construct a queryable representation from all available project evidence, including:

* source code;
* dependencies;
* generated source;
* configuration;
* documentation;
* Confluence;
* URLs and web applications;
* REST, GraphQL and other APIs;
* database schemas and optionally data;
* infrastructure;
* CI/CD configuration;
* Figma and design systems;
* Storybook;
* screenshots and rendered interfaces;
* logs and traces;
* test and coverage information;
* externally exposed MCP resources;
* unknown or proprietary textual artifacts.

The system shall expose this understanding through:

1. an extensive Electron dashboard;
2. a read-only MCP server;
3. a reusable internal query API.

The central architectural principle is:

> **Ingest everything. Extract facts. Resolve identities. Infer concepts. Preserve evidence. Serve understanding.**

---

# 2. Product Goals

Context Fabric shall provide a unified answer to questions that currently require inspecting many disconnected systems.

Examples include:

* How does subscription cancellation work from UI to database?
* Where is authorization actually enforced?
* Which source implementation corresponds to this Figma component?
* Which design-system tokens are bypassed?
* Which API ultimately writes this database field?
* What applications depend on this domain concept?
* Which components have no Storybook coverage?
* Which external systems participate in this feature?
* What code represents the business concept “Customer”?
* What is the blast radius of changing this service?
* Which architectural abstractions exist in this project?
* Which claims are uncertain or based on stale evidence?
* Give a coding agent the minimum complete context required to modify feature X safely.

The product shall optimize for **software-system comprehension**, rather than simple textual search.

---

# 3. Product Principles

## 3.1 Evidence before inference

Deterministically observable information shall be stored separately from inferred information.

Every non-trivial inference shall retain:

* provenance;
* supporting evidence;
* confidence;
* originating extractor or reasoning provider;
* timestamp;
* applicable source revision where available.

## 3.2 One project, one identity universe

All indexed information belongs to one logical project.

Individual repositories, applications, databases, documentation spaces and services are not isolated indexes. They contribute evidence to one common software-system representation.

## 3.3 Read-only external behavior

MCP consumers shall not modify:

* source code;
* databases;
* Figma documents;
* Confluence;
* remote systems;
* application configuration.

Context Fabric may update its own:

* index;
* cache;
* annotations;
* learned rules;
* inferred knowledge;
* source metadata.

## 3.4 Deterministic core, optional AI

The useful baseline product shall function without an LLM.

AI providers may enrich understanding but shall not be required for:

* file indexing;
* symbol indexing;
* dependency extraction;
* structured-source parsing;
* FTS search;
* graph traversal;
* MCP operation;
* basic architecture extraction.

## 3.5 Unknown does not mean irrelevant

Unknown or proprietary artifacts shall be indexed as text whenever technically possible.

## 3.6 All uncertainty is visible

The system shall distinguish:

* known;
* inferred;
* ambiguous;
* conflicting;
* unresolved;
* stale.

It shall never silently convert uncertain inference into deterministic fact.

---

# 4. Scope

## 4.1 In scope

### Software artifacts

* JavaScript / TypeScript
* Python
* Java
* C#
* Go
* Rust
* PHP
* Ruby
* C/C++
* HTML
* CSS
* SCSS
* SQL
* shell scripts
* configuration languages
* arbitrary textual languages through fallback indexing

Initial implementation may support a subset deeply while preserving generic indexing for all others.

### Configuration and metadata

* `package.json`
* lockfiles
* workspace definitions
* YAML
* JSON
* TOML
* XML
* `.env` templates
* Dockerfiles
* Kubernetes
* Helm
* Terraform
* CI definitions
* build-system configuration
* framework-specific configuration

### Documentation

* Markdown
* text
* HTML
* PDF-derived text where extraction is supported
* Confluence
* externally reachable documentation URLs
* generated API documentation

### Runtime / service information

* REST
* OpenAPI
* GraphQL
* application URLs
* network traces
* HAR
* OpenTelemetry
* logs
* test traces
* Playwright traces
* coverage information

### Data systems

* PostgreSQL
* MySQL-compatible databases
* other databases through plugin providers
* schema metadata
* views
* functions
* procedures
* triggers
* indexes
* constraints
* optionally sampled data

### Design information

* Figma
* external Figma MCP servers
* Storybook
* design tokens
* CSS variables
* component libraries
* rendered screenshots
* visual component states
* asset libraries

### AI reasoning providers

Optional connectors may include:

* Claude;
* Codex;
* GitHub Copilot;
* future compatible providers.

Authentication may use OAuth or provider-supported local authentication.

---

# 5. Explicitly Out of Scope

The first major release shall not require:

* source-code editing through MCP;
* autonomous code modification;
* production deployment management;
* Git history replacement or advanced source-control analytics;
* organization-wide multi-project knowledge graphs;
* multi-tenant SaaS behavior;
* product-level authorization and permissions management for corporate deployment;
* mandatory cloud services;
* mandatory LLM access.

Infrastructure-level access control for corporate deployments is assumed to be managed by DevOps or the surrounding environment.

---

# 6. Terminology

## Source

A system capable of providing project information.

Examples:

* filesystem;
* Confluence;
* PostgreSQL;
* website;
* Figma;
* external MCP server.

## Artifact

A retrievable unit obtained from a Source.

Examples:

* `src/customer.ts`;
* database table;
* Confluence page;
* Figma component;
* API specification;
* web page.

## Observation

A deterministic piece of information extracted from an Artifact.

Example:

> `CustomerRepository` imports `PrismaClient`.

## Claim

An interpreted assertion derived from observations and/or other claims.

Example:

> `CustomerRepository` is part of the persistence abstraction layer.

## Entity

A normalized object represented in the project knowledge graph.

Examples:

* file;
* class;
* function;
* service;
* route;
* database table;
* Figma component;
* domain concept.

## Relationship

A directional or bidirectional association between Entities.

Examples:

* imports;
* calls;
* implements;
* renders;
* queries;
* persists-to;
* represents;
* documents.

## Concept

A canonical semantic entity representing project/domain meaning independent of physical implementation.

Example:

> Customer

may relate to:

* `Customer.ts`;
* `CustomerDTO`;
* `customers` table;
* `/api/customers`;
* Customer Figma screens.

## Context Pack

A bounded, evidence-backed set of relevant project knowledge assembled for a human or model request.

## Investigator

A subsystem capable of answering a broad software-system question through structured traversal and optional reasoning.

## Knowledge Gap

A known area where the system's understanding is incomplete, conflicting, ambiguous or low-confidence.

---

# 7. High-Level Architecture

The Electron application shall be structured around five major runtime concerns.

```text
Electron
│
├── Main Process
│   ├── application lifecycle
│   ├── IPC coordination
│   ├── source management
│   └── service supervision
│
├── Renderer
│   └── dashboard UI
│
├── Context Engine
│   ├── ingestion
│   ├── extraction
│   ├── graph
│   ├── resolution
│   ├── inference
│   ├── search
│   └── context assembly
│
├── Worker Pool
│   ├── parsing
│   ├── enrichment
│   ├── rendering
│   └── optional AI jobs
│
└── Service Interfaces
    ├── local API
    ├── MCP stdio
    └── MCP HTTP
```

Heavy indexing tasks shall not execute in the Electron renderer.

---

# 8. Logical Processing Pipeline

The context engine shall implement an incremental dependency-driven pipeline equivalent to:

```text
DISCOVER
   ↓
FETCH
   ↓
SNAPSHOT
   ↓
PARSE
   ↓
OBSERVE
   ↓
RESOLVE
   ↓
CORRELATE
   ↓
INFER
   ↓
RENDER / PROBE
   ↓
ENRICH
   ↓
ASSESS KNOWLEDGE GAPS
   ↓
OPTIONAL AI INVESTIGATION
   ↓
INDEX / PUBLISH
```

Pipeline execution shall behave as a dependency DAG rather than requiring complete-project rescans after every change.

---

# 9. Functional Requirements

# 9.1 Project and Workspace Management

### FR-001 — Single logical project

The application shall maintain one active logical project containing all configured sources.

### FR-002 — Filesystem roots

The user shall be able to register one or more local filesystem roots belonging to the project.

### FR-003 — Source configuration

The user shall be able to configure external sources independently.

Examples:

* Confluence;
* database;
* HTTP endpoint;
* Storybook;
* Figma;
* MCP server.

### FR-004 — Source enablement

Sources shall be independently:

* enabled;
* disabled;
* refreshed;
* removed.

### FR-005 — Source status

The dashboard shall expose:

* connection state;
* latest successful ingestion;
* latest attempted ingestion;
* current artifact count;
* errors;
* stale state.

---

# 9.2 Artifact Discovery and Ingestion

### FR-010 — Recursive filesystem discovery

The engine shall recursively discover project artifacts under configured roots.

### FR-011 — Ignore semantics

Filesystem discovery shall honor, where applicable:

* `.gitignore`;
* configurable global exclusions;
* project-specific exclusions;
* generated-output policies.

### FR-012 — File fingerprinting

Artifacts shall be fingerprinted so unchanged content need not be reprocessed.

### FR-013 — Incremental filesystem updates

The engine shall detect changed, created, renamed and deleted files and incrementally update affected knowledge.

### FR-014 — Content-addressed snapshots

Fetched artifact content shall support local snapshotting using content-addressed storage.

### FR-015 — Reprocessing

Cached artifacts shall be reprocessable after parser/extractor upgrades without requiring the original external source to be fetched again where sufficient cached content exists.

### FR-016 — Generic text fallback

Unsupported file types shall be treated as text where meaningful textual extraction is possible.

### FR-017 — Opaque artifact preservation

If an artifact cannot be parsed as text, its metadata shall still be indexable.

---

# 9.3 Structured Source Connectors

### FR-020 — Confluence connector

The system shall support ingesting configured Confluence content.

The connector shall preserve where available:

* page identity;
* hierarchy;
* title;
* body;
* links;
* timestamps;
* source URL;
* metadata.

### FR-021 — Database connector

The system shall support connecting to configured databases for structural introspection.

### FR-022 — Database schema extraction

Database extraction shall support, where offered by the underlying engine:

* databases;
* schemas;
* tables;
* columns;
* types;
* primary keys;
* foreign keys;
* constraints;
* indexes;
* views;
* materialized views;
* procedures;
* functions;
* triggers;
* comments.

### FR-023 — Database data policy

Actual row data indexing shall be separately configurable from schema indexing.

### FR-024 — HTTP/document source

The system shall support indexing explicitly configured HTTP/HTTPS URLs.

### FR-025 — Website crawling

Configured web sources may recursively discover permitted linked artifacts subject to configured crawl boundaries.

### FR-026 — API inspection

The system shall recognize and extract structured knowledge from supported API descriptions, including:

* OpenAPI;
* GraphQL introspection/schema information.

### FR-027 — External MCP source

The system shall support configured MCP servers as knowledge sources where their resources/tools permit safe read-only acquisition.

### FR-028 — Figma integration

Figma information shall be ingestible either through:

* a native source provider;
* an external Figma MCP integration.

---

# 9.4 Parsing and Static Analysis

### FR-030 — Multi-language parsing

The engine shall provide syntax-aware parsing through pluggable language parsers.

### FR-031 — Symbol extraction

For supported languages, the engine shall extract:

* modules;
* classes;
* interfaces;
* functions;
* methods;
* variables where relevant;
* imports;
* exports;
* type declarations;
* inheritance;
* call sites;
* references.

### FR-032 — Deep language analyzers

Languages may provide deeper compiler-based analyzers in addition to generic syntax parsing.

The TypeScript implementation should support TypeScript-aware symbol resolution.

### FR-033 — Dependency extraction

The engine shall identify project and third-party dependencies from:

* manifests;
* lockfiles;
* imports;
* build configuration;
* workspace definitions;
* source references.

### FR-034 — Dependency source indexing

Configured third-party dependencies shall optionally be indexable.

### FR-035 — Framework detection

The engine shall detect known frameworks and technologies from multiple evidence sources.

### FR-036 — Evidence-backed technology detection

Technology detections shall include supporting evidence.

---

# 9.5 Plugin Architecture

### FR-040 — SourceProvider plugins

The platform shall support plugins that acquire Artifacts from external Sources.

### FR-041 — Extractor plugins

The platform shall support plugins that convert Artifacts into Observations and Entities.

### FR-042 — Resolver plugins

The platform shall support plugins responsible for identity matching and cross-boundary correlation.

### FR-043 — Enricher plugins

The platform shall support plugins producing derived knowledge from existing facts.

### FR-044 — Investigator plugins

The platform shall support question-driven investigation plugins.

### FR-045 — Renderer plugins

The platform shall support renderers capable of obtaining visual/runtime evidence from renderable systems.

### FR-046 — Plugin isolation

A plugin failure shall not invalidate the complete index.

### FR-047 — Plugin versioning

Stored derived information shall identify the plugin and plugin version responsible for producing it.

---

# 9.6 Knowledge Graph

### FR-050 — Canonical entities

The system shall store normalized entities independently from source artifacts.

### FR-051 — Typed relationships

Entities shall be connectable through typed relationships.

Relationship classes should include at minimum:

* contains;
* imports;
* exports;
* calls;
* implements;
* extends;
* renders;
* uses;
* depends-on;
* routes-to;
* queries;
* reads-from;
* writes-to;
* publishes;
* subscribes;
* styled-by;
* uses-token;
* represented-by;
* documented-by;
* tested-by;
* configured-by.

### FR-052 — Evidence

Entities, relationships and claims shall support evidence links to source Artifacts and source locations.

### FR-053 — Confidence

Inferred relationships and claims shall support confidence scores.

### FR-054 — Provenance

Derived information shall retain its origin.

Possible origins include:

* deterministic parser;
* resolver;
* framework extractor;
* runtime observation;
* human annotation;
* learned project rule;
* AI provider.

### FR-055 — Conflict representation

Conflicting claims shall be representable without destructive overwriting.

---

# 9.7 Identity Resolution and Domain Modeling

### FR-060 — Cross-layer identity resolution

The system shall attempt to correlate representations of the same logical element across implementation boundaries.

Example:

```text
REST route
↔ API client
↔ service
↔ ORM model
↔ database table
```

### FR-061 — Concept entities

The graph shall support semantic/domain concepts distinct from implementation entities.

### FR-062 — Concept correlation

The system shall attempt to identify related implementations of the same domain concept.

### FR-063 — Business-domain extraction

The system shall infer project-specific business concepts where sufficient evidence exists.

### FR-064 — Architecture-role classification

The system shall infer roles such as:

* presentation;
* controller;
* service;
* domain;
* repository;
* adapter;
* gateway;
* persistence;
* infrastructure.

Roles shall not depend on one prescribed architectural methodology.

### FR-065 — Project-specific semantics

The system shall support learned classifications specific to project naming and organizational conventions.

---

# 9.8 Runtime and Flow Reconstruction

### FR-070 — Static execution paths

The engine shall construct probable execution relationships from static evidence.

### FR-071 — Runtime observations

The system shall support ingestion of runtime evidence including, where available:

* OpenTelemetry;
* HAR;
* browser network traces;
* application logs;
* SQL logs;
* test traces;
* coverage;
* Playwright traces.

### FR-072 — Observed relationship classification

The graph shall distinguish probable/static relationships from directly observed runtime relationships.

### FR-073 — End-to-end traces

The system shall attempt to reconstruct flows such as:

```text
UI action
→ component
→ frontend logic
→ API client
→ HTTP route
→ controller
→ service
→ repository
→ database
→ message/event
→ downstream consumer
```

### FR-074 — Generic trace query

Users and MCP clients shall be able to trace relationships between arbitrary graph entities.

---

# 9.9 Design-System Intelligence

### FR-080 — Component extraction

Supported UI-framework plugins shall identify reusable UI components.

### FR-081 — Component metadata

Components shall support extraction of:

* props;
* variants;
* states;
* slots;
* dependencies;
* styling;
* usages;
* tests;
* stories.

### FR-082 — Design token extraction

The system shall identify design tokens from supported mechanisms including:

* CSS variables;
* Tailwind configuration;
* theme objects;
* token JSON;
* preprocessors;
* supported component frameworks.

### FR-083 — Storybook ingestion

The system shall index supported Storybook metadata and rendered states.

### FR-084 — Figma entities

Figma components, frames, variants, tokens and relevant design metadata shall be representable as graph entities.

### FR-085 — Design/code correlation

The system shall attempt to correlate design entities to implementation components.

### FR-086 — Rendered visual artifacts

The system shall support screenshots and rendered UI states as indexed artifacts.

### FR-087 — Visual metadata

Rendered artifacts shall support metadata such as:

* viewport;
* theme;
* component state;
* route;
* dimensions;
* perceptual fingerprint.

### FR-088 — Design-system diagnostics

The platform should identify conditions including:

* code component without design counterpart;
* design component without code counterpart;
* unused tokens;
* hard-coded values bypassing tokens;
* duplicate component implementations;
* undocumented component states;
* Storybook coverage gaps;
* likely divergence between design and implementation.

---

# 9.10 Human Knowledge and Annotations

### FR-090 — User annotations

Users shall be able to attach project knowledge to entities and concepts.

### FR-091 — Canonical declarations

Users shall be able to declare facts such as:

* canonical component;
* canonical domain entity;
* architectural ownership;
* equivalent concepts;
* deprecated area;
* ignored legacy subsystem.

### FR-092 — Annotation precedence

Explicit user knowledge shall not be silently overwritten by automated inference.

### FR-093 — Annotation provenance

Human annotations shall be distinguishable from automatically derived knowledge.

---

# 9.11 Self-Improving Knowledge Layer

### FR-100 — Knowledge-gap detection

The system shall identify and store Knowledge Gaps.

Examples:

* unresolved entity;
* ambiguous mapping;
* unknown architecture role;
* unsupported pattern;
* conflicting claims;
* low-confidence domain classification.

### FR-101 — Knowledge-gap prioritization

Knowledge gaps shall support prioritization based on:

* frequency;
* impact;
* number of affected entities;
* query relevance;
* confidence.

### FR-102 — Project rules

The system shall support project-specific learned inference rules.

### FR-103 — Rule provenance

Learned rules shall record:

* origin;
* supporting evidence;
* creation time;
* confidence;
* validation status.

### FR-104 — Model-assisted enrichment

Configured reasoning providers may propose:

* classifications;
* concepts;
* mappings;
* summaries;
* project rules;
* architecture descriptions.

### FR-105 — Model proposals

AI-generated proposals shall not be indistinguishable from deterministic facts.

### FR-106 — Validation

Model-generated knowledge should be checked against deterministic graph evidence whenever possible before receiving elevated confidence.

---

# 9.12 AI Provider Framework

### FR-110 — Provider independence

AI features shall depend on a capability-oriented provider interface rather than provider-specific application logic.

### FR-111 — Optional providers

The application shall support zero or more configured reasoning providers.

### FR-112 — Authentication

Provider connectors shall support their applicable local/OAuth authentication mechanisms.

### FR-113 — Capability discovery

Provider integrations shall expose capabilities such as:

* reasoning;
* structured output;
* vision;
* tool use;
* long context;
* embeddings.

### FR-114 — Task routing

AI tasks shall be routed only to providers satisfying required capabilities.

### FR-115 — Manual provider selection

The user shall be able to choose a preferred provider for compatible tasks.

### FR-116 — AI disablement

All model-assisted indexing/enrichment shall be globally disableable.

---

# 9.13 Search and Query Engine

### FR-120 — Full-text search

The platform shall support fast full-text search across indexed textual artifacts.

### FR-121 — Symbol search

The platform shall support direct symbol/entity lookup.

### FR-122 — Structured search

Queries shall support filtering by entity and relationship properties.

### FR-123 — Graph traversal

The query engine shall support traversal through typed graph relationships.

### FR-124 — Semantic retrieval

Optional embeddings shall support semantic retrieval.

### FR-125 — Hybrid retrieval

The query planner shall be able to combine:

* lexical search;
* symbol search;
* graph traversal;
* semantic similarity;
* domain concept mapping.

### FR-126 — Query planning

Natural-language questions shall be decomposable into multiple retrieval operations.

### FR-127 — Evidence ranking

Results shall prioritize strongly evidenced and high-confidence information.

### FR-128 — Freshness ranking

Result ranking shall be capable of considering source freshness.

---

# 9.14 Context Assembly

### FR-130 — Context Packs

The system shall generate bounded Context Packs for a topic, entity or question.

### FR-131 — Context budgets

Context Packs shall support configurable output budgets.

Suggested modes:

* compact;
* standard;
* deep.

### FR-132 — Consumer-specific assembly

Context assembly shall support different consumers:

* coding agents;
* architecture/research agents;
* humans.

### FR-133 — Evidence inclusion

Context Packs shall include source references sufficient to inspect supporting evidence.

### FR-134 — Redundancy reduction

Context assembly shall attempt to avoid unnecessarily duplicating semantically equivalent information.

---

# 9.15 MCP Server

### FR-140 — MCP service

The application shall expose a read-only MCP server backed by the same Knowledge API used by the dashboard.

### FR-141 — stdio transport

The MCP server shall support local stdio operation.

### FR-142 — HTTP transport

The MCP server shall support an HTTP-based MCP endpoint suitable for trusted network deployment.

### FR-143 — Read-only semantics

MCP operations shall not mutate indexed project sources.

### FR-144 — Core MCP capabilities

The initial MCP API should provide a compact conceptual interface including:

* search;
* inspect;
* trace;
* query;
* context;
* source;
* architecture.

### FR-145 — Entity resources

Known entities shall be exposable as MCP resources where appropriate.

### FR-146 — Context generation

MCP clients shall be able to request bounded Context Packs.

### FR-147 — Evidence references

MCP responses shall include source provenance where practical.

### FR-148 — Knowledge-state signaling

MCP responses should expose significant uncertainty, stale information and conflicting knowledge when relevant.

---

# 9.16 Dashboard

### FR-150 — Project overview

The dashboard shall present a high-level software-system overview.

It should include:

* domains;
* applications;
* technologies;
* data systems;
* external systems;
* UI/design-system state;
* documentation state;
* architecture;
* indexing state;
* knowledge quality.

### FR-151 — Artifact explorer

Users shall be able to browse source artifacts and extracted knowledge.

### FR-152 — Entity inspector

Selecting an entity shall display:

* type;
* metadata;
* relationships;
* evidence;
* usages;
* related concepts;
* confidence;
* source locations.

### FR-153 — Architecture view

The dashboard shall visualize architectural relationships and layers.

### FR-154 — Domain view

The dashboard shall expose discovered business/domain concepts and their technical representations.

### FR-155 — Flow view

Users shall be able to visually inspect end-to-end execution/data flows.

### FR-156 — Design-system view

The dashboard shall provide dedicated exploration of:

* components;
* Figma mappings;
* tokens;
* stories;
* visual states;
* diagnostics.

### FR-157 — Database view

The dashboard shall expose database structures and their relations to code/domain concepts.

### FR-158 — Technology view

The dashboard shall present detected technologies and the evidence supporting detection.

### FR-159 — Search interface

Users shall have one interface for lexical, structural and semantic project search.

### FR-160 — Knowledge quality view

The dashboard shall expose:

* coverage;
* unresolved relationships;
* low-confidence mappings;
* stale sources;
* conflicts;
* knowledge gaps.

### FR-161 — Source health view

The dashboard shall display current indexing and connector health.

### FR-162 — MCP view

The dashboard shall show MCP endpoint/configuration information and server status.

### FR-163 — AI provider view

The dashboard shall allow configuration and status inspection of optional reasoning providers.

---

# 9.17 Freshness and Synchronization

### FR-170 — Artifact freshness

Every externally obtained artifact shall store its last observation timestamp.

### FR-171 — Source revision

Where available, source revision/version information shall be stored.

### FR-172 — Staleness

The system shall identify stale information according to source-specific policies.

### FR-173 — Mixed freshness

Queries shall tolerate facts from sources with different freshness states without treating them as equally current.

### FR-174 — Manual refresh

Users shall be able to request source or project refresh.

---

# 9.18 Diagnostics and Operations

### FR-180 — Index-job visibility

Index operations shall expose:

* queued tasks;
* running tasks;
* completed tasks;
* failed tasks.

### FR-181 — Error isolation

Failure to process one artifact shall not abort unrelated indexing.

### FR-182 — Re-indexing

Users shall be able to request:

* artifact re-index;
* source re-index;
* complete knowledge rebuild.

### FR-183 — Extractor diagnostics

Parser and extractor failures shall be inspectable.

### FR-184 — Index statistics

The application shall display statistics including:

* artifact count;
* entity count;
* relationship count;
* claim count;
* source breakdown;
* index size.

---

# 10. Knowledge Model

The persistent conceptual hierarchy shall support:

```text
Source
  ↓
Artifact
  ↓
Observation
  ↓
Claim
  ↓
Entity / Relationship
  ↓
Concept
  ↓
Derived View
```

This shall not imply strict one-to-one ownership. An Observation may contribute to several entities or claims.

---

# 11. Knowledge Precedence

The default precedence hierarchy shall be:

```text
Explicit human knowledge
        ↓
Deterministic observations
        ↓
Verified project-specific rules
        ↓
High-confidence derived inference
        ↓
AI-generated inference
        ↓
Semantic similarity
```

Precedence affects conflict handling but shall not require destruction of lower-precedence evidence.

---

# 12. Derived Views

The same knowledge graph shall support several simultaneous projections.

## Physical view

```text
repository
→ package
→ directory
→ file
```

## Language view

```text
module
→ symbol
→ type
→ call
```

## Runtime view

```text
request
→ handler
→ service
→ persistence
```

## Product/domain view

```text
capability
→ feature
→ domain concept
```

## UI view

```text
screen
→ component
→ primitive
→ token
```

## Infrastructure view

```text
application
→ service
→ deployment
→ queue/database/external service
```

The system shall not force these projections into one rigid hierarchy.

---

# 13. Storage Requirements

## 13.1 Baseline implementation

The first implementation shall use a local embedded persistence model unless later benchmarks demonstrate the need for an alternative.

The recommended baseline is:

* SQLite for structured state;
* SQLite FTS for lexical retrieval;
* optional vector extension/provider;
* content-addressed filesystem blob store for raw/cached artifacts.

## 13.2 Logical stores

Storage shall distinguish conceptually between:

### Raw Store

Original or normalized artifact snapshots.

### Fact Store

Deterministic observations.

### Graph Store

Entities and relationships.

### Knowledge Store

Claims, concepts, annotations and learned rules.

### Search Store

Search indexes and vector representations.

### Operational Store

Jobs, failures, source state, freshness and versions.

These stores may physically share one database.

---

# 14. Electron Requirements

### NFR-E01 — Main/renderer separation

Indexing, parsing and source access shall not execute directly inside the renderer UI runtime.

### NFR-E02 — Worker execution

CPU-intensive parsing and enrichment shall execute using worker threads, child processes or equivalent isolated workers.

### NFR-E03 — UI isolation

Renderer access to privileged Node/Electron functionality shall occur through a defined application bridge rather than arbitrary direct access.

### NFR-E04 — Crash resilience

Failure of an indexing worker should not terminate the main application.

### NFR-E05 — Background operation

The indexing/MCP service shall be capable of continuing while the dashboard is not actively being interacted with.

### NFR-E06 — Service mode evolution

The architecture shall not prevent the same Context Engine from later running headlessly on a corporate-network host without the Electron renderer.

---

# 15. Non-Functional Requirements

# 15.1 Performance

### NFR-001 — Incremental responsiveness

A normal single-file change shall become searchable without requiring a project-wide re-index.

### NFR-002 — Query latency

On a fully indexed project, local lexical/symbol queries should normally complete interactively.

**Target:** p95 below 500 ms for common indexed queries on reference hardware.

### NFR-003 — Graph query latency

Common bounded graph traversals should complete within:

**Target:** p95 below 1 second on reference hardware.

### NFR-004 — Context assembly

Context assembly not requiring an external AI provider should normally complete within:

**Target:** p95 below 3 seconds.

### NFR-005 — UI responsiveness

Long-running indexing operations shall not block dashboard interaction.

### NFR-006 — Parallelism

Indexer concurrency shall be configurable and shall avoid assuming one specific workstation size.

---

# 15.2 Scalability

### NFR-010 — Large project support

The architecture shall support large monolithic or monorepo-style projects without requiring cloud infrastructure.

Initial engineering benchmarks shall include datasets containing at least:

* 250,000 filesystem artifacts;
* millions of extracted entities/relationships;
* multiple external sources.

### NFR-011 — Incremental scaling

Index update cost should scale primarily with affected artifacts and dependent knowledge rather than total project size.

### NFR-012 — Storage growth visibility

The application shall expose current storage usage.

---

# 15.3 Reliability

### NFR-020 — Durable index

Application restart shall not require complete re-indexing.

### NFR-021 — Transactional updates

Knowledge updates shall avoid exposing partially committed graph states where practicable.

### NFR-022 — Recoverable jobs

Interrupted indexing operations shall be safely restartable.

### NFR-023 — Corruption handling

The application shall detect and report unusable index state and provide a rebuild mechanism.

### NFR-024 — External-source tolerance

Unavailable external sources shall not prevent use of already indexed project information.

---

# 15.4 Maintainability

### NFR-030 — Plugin-first extensibility

New languages, frameworks and source types should generally be implementable without modifying the core graph/query engine.

### NFR-031 — Stable plugin contracts

Extension contracts shall be versioned.

### NFR-032 — Schema migrations

Persistent schema changes shall use controlled migrations.

### NFR-033 — Fixture testing

Parsers, extractors and resolvers shall support fixture-based regression tests.

### NFR-034 — Graph snapshot testing

Important extraction plugins should support canonical graph snapshot tests.

---

# 15.5 Observability

### NFR-040 — Structured logging

Core services shall emit structured logs.

### NFR-041 — Pipeline metrics

The engine shall expose metrics for:

* discovery;
* parsing;
* extraction;
* resolution;
* enrichment;
* query performance;
* queue depth.

### NFR-042 — Traceability

A derived claim shall be traceable to its producing subsystem and supporting evidence.

---

# 15.6 Data Integrity

### NFR-050 — Stable identity

Entities shall use stable identifiers where practical across incremental scans.

### NFR-051 — Idempotence

Reprocessing identical source state using identical extractors shall not produce uncontrolled duplication.

### NFR-052 — Provenance preservation

Evidence provenance shall survive graph enrichment.

### NFR-053 — Deletion propagation

Removal of an artifact shall invalidate or downgrade knowledge depending exclusively on that artifact.

---

# 15.7 Search Quality

### NFR-060 — Exact retrieval

Exact identifiers shall be retrievable without dependence on embeddings.

### NFR-061 — Explainable ranking

Search results should expose enough metadata to explain strong ranking factors.

### NFR-062 — Semantic optionality

Loss or disablement of embeddings shall not make the deterministic index unusable.

---

# 15.8 AI Quality

### NFR-070 — Provider optionality

No provider shall become a hard runtime dependency.

### NFR-071 — AI provenance

All provider-generated claims shall be identifiable by provider/model/task where available.

### NFR-072 — Evidence grounding

Reasoning tasks should receive relevant source evidence rather than being asked to infer project structure without grounding.

### NFR-073 — Failure containment

AI-provider failure shall not corrupt deterministic project knowledge.

---

# 15.9 Portability

### NFR-080 — Desktop operating systems

The Electron application should support:

* Windows;
* macOS;
* Linux.

### NFR-081 — Filesystem differences

Path normalization shall account for platform-specific filesystem semantics.

### NFR-082 — Corporate deployment

The core architecture shall permit deployment on a trusted internal host without requiring a graphical renderer.

---

# 16. Security Boundary

Security and corporate authorization are not the product's principal concern, but several behavioral constraints remain mandatory.

### NFR-S01 — No automatic project execution

Normal indexing shall not require arbitrary execution of project source code.

### NFR-S02 — Explicit probing

Any mechanism that executes or renders application behavior shall be explicit and distinguishable from passive indexing.

### NFR-S03 — Source boundaries

The engine shall not unintentionally traverse outside configured project/source boundaries.

### NFR-S04 — Read-only MCP

MCP shall expose no project-source mutation operations.

### NFR-S05 — Credential storage

OAuth/API credentials used by external connectors shall not be stored in ordinary project index records.

---

# 17. Recommended Internal Packages

A likely monorepo structure is:

```text
apps/
  desktop/
  headless/

packages/
  core/
  storage/
  graph/
  ingestion/
  parsing/
  query/
  context/
  ontology/
  mcp/
  api/
  providers/
  plugin-sdk/
  shared/
  ui/

plugins/
  sources/
    filesystem/
    confluence/
    database/
    http/
    mcp/
    figma/

  languages/
    javascript/
    typescript/
    ...

  frameworks/
    react/
    nextjs/
    tailwind/
    storybook/
    prisma/
    ...

  investigators/
    architecture/
    authorization/
    data-flow/
    design-system/
```

The exact package split is implementation guidance rather than a contractual requirement.

---

# 18. Core Internal Interfaces

The architecture should converge around a reusable Knowledge API rather than allowing dashboard/MCP implementations to query storage directly.

Conceptually:

```ts
interface KnowledgeApi {
  search(query: SearchQuery): Promise<SearchResult>;
  inspect(entity: EntityRef): Promise<EntityInspection>;
  trace(query: TraceQuery): Promise<TraceResult>;
  query(query: StructuredQuery): Promise<QueryResult>;
  context(request: ContextRequest): Promise<ContextPack>;
  architecture(request?: ArchitectureRequest): Promise<ArchitectureView>;
  source(ref: SourceReference): Promise<SourceEvidence>;
}
```

Both the renderer API and MCP implementation shall consume this abstraction.

---

# 19. User Experience Requirements

The dashboard should organize the project primarily around understanding rather than filesystem layout.

Recommended navigation:

```text
Overview
Explore
Domains
Architecture
Flows
Technologies
APIs
Data
Design System
Documentation
Search
Knowledge Quality
Sources
MCP
AI Providers
Settings
```

The filesystem remains available inside Explore, but shall not be the only top-level representation.

---

# 20. Knowledge Quality Model

The product shall measure and expose quality dimensions rather than only index completion.

Candidate dimensions include:

* artifact coverage;
* parsing coverage;
* symbol resolution;
* cross-layer linkage;
* runtime linkage;
* database/code mappings;
* design/code mappings;
* domain classification;
* stale-source ratio;
* unresolved concepts;
* conflicting claims.

A single aggregate score may be displayed, but underlying measurements shall remain inspectable.

---

# 21. Milestones

# Milestone 0 — Technical Foundation

## Objective

Create the durable Electron/core architecture on which all later indexing features depend.

## Deliverables

* Electron application shell;
* renderer/main separation;
* worker infrastructure;
* SQLite persistence;
* blob store;
* migration framework;
* job scheduler;
* plugin SDK skeleton;
* Knowledge API skeleton;
* logging and diagnostics;
* project configuration.

## Exit criteria

* Desktop app starts on all target operating systems.
* Background worker jobs execute without blocking renderer.
* Persistent database survives restart.
* Example plugin can ingest a synthetic artifact.
* Core services run independently of UI concerns.

---

# Milestone 1 — Filesystem Intelligence + Useful MCP

## Objective

Make the product useful on a TypeScript/JavaScript codebase before introducing external sources.

## Deliverables

* filesystem source provider;
* ignore/exclusion system;
* incremental watcher;
* content fingerprinting;
* TypeScript/JavaScript parser;
* symbols;
* imports;
* exports;
* references;
* dependency manifests;
* FTS;
* basic graph;
* dashboard Explorer/Search;
* MCP stdio + HTTP;
* MCP search/inspect/source/context primitives.

## Exit criteria

A coding agent can use MCP to:

* locate symbols;
* inspect definitions;
* find references;
* understand imports/dependencies;
* retrieve concise source-backed context.

Single-file changes update incrementally.

---

# Milestone 2 — Project Topology & Framework Intelligence

## Objective

Upgrade from code indexing to application/framework understanding.

## Deliverables

Initial high-value plugins:

* TypeScript deep resolver;
* React;
* Next.js;
* package/workspace topology;
* Tailwind;
* Storybook;
* Prisma and/or equivalent ORM;
* route detection;
* API detection;
* technology detection;
* architecture-role inference.

Dashboard additions:

* Technologies;
* Architecture;
* APIs;
* Data.

## Exit criteria

The product can answer:

* What applications/packages exist?
* Which technologies implement them?
* What routes exist?
* Which components implement UI?
* Which ORM/database models exist?
* Which abstraction layers are visible?

All answers include evidence.

---

# Milestone 3 — Universal Source Fabric

## Objective

Break the filesystem boundary.

## Deliverables

* generic SourceProvider lifecycle;
* Confluence source;
* HTTP/document crawler;
* OpenAPI source;
* GraphQL source;
* database introspection;
* external MCP source adapter;
* freshness tracking;
* source health UI;
* raw artifact snapshot/cache.

## Exit criteria

Information from source code, documentation and database/API sources appears in one project graph and one search interface.

Cross-source queries function.

---

# Milestone 4 — Identity Resolution & Domain Intelligence

## Objective

Turn disconnected extracted entities into an actual model of the software system.

## Deliverables

* cross-source resolvers;
* canonical concept layer;
* domain entity inference;
* API ↔ client resolution;
* ORM ↔ database resolution;
* docs ↔ implementation correlation;
* project-specific architectural role learning;
* annotation system;
* conflict representation.

## Exit criteria

The system can correlate multiple implementations of concepts such as:

```text
Customer
  ↔ frontend model
  ↔ API representation
  ↔ backend service
  ↔ ORM model
  ↔ database table
  ↔ documentation
```

Mappings expose confidence and evidence.

---

# Milestone 5 — Design-System Intelligence

## Objective

Build first-class understanding of design intent and rendered implementation.

## Deliverables

* design token extraction;
* component hierarchy;
* variants/states;
* Storybook ingestion/rendering;
* Figma source/MCP integration;
* Figma ↔ code resolution;
* screenshots;
* perceptual fingerprints;
* component usage graph;
* design-system diagnostics;
* design-system dashboard.

## Exit criteria

Users can inspect:

* canonical components;
* Figma mappings;
* component variants;
* tokens;
* usages;
* rendered states;
* design/code inconsistencies.

---

# Milestone 6 — Runtime and Deep Flow Reconstruction

## Objective

Connect static structure with actual system behavior.

## Deliverables

Ingestion support for high-value runtime artifacts such as:

* OpenTelemetry;
* HAR;
* browser network data;
* Playwright traces;
* application logs;
* SQL traces;
* coverage.

Additional graph semantics:

* may-call;
* observed-call;
* reads;
* writes;
* publishes;
* consumes.

Flow visualization and generic trace support.

## Exit criteria

At least one realistic application flow can be reconstructed end-to-end:

```text
UI
→ API
→ service
→ persistence
→ database/event
→ downstream consumer
```

Static and observed edges are visually distinguishable.

---

# Milestone 7 — Context Engine

## Objective

Optimize knowledge retrieval specifically for agents and architecture analysis.

## Deliverables

* hybrid query planner;
* graph + lexical + semantic retrieval;
* context ranking;
* redundancy suppression;
* Context Packs;
* compact/standard/deep budgets;
* coding-agent projection;
* architecture/research projection;
* enhanced MCP `context`;
* saved investigations.

## Exit criteria

A model can request:

> How does feature X work?

and receive a bounded, source-backed representation spanning the relevant layers without manually searching individual files.

---

# Milestone 8 — Self-Improving Knowledge Layer

## Objective

Make project understanding improve over time.

## Deliverables

* Knowledge Gap model;
* gap detection;
* gap prioritization;
* project-specific inference rules;
* learned terminology;
* proposal validation;
* rule inspection UI;
* knowledge quality metrics.

## Exit criteria

Repeated unresolved patterns can be converted into inspectable reusable project knowledge without modifying project sources.

---

# Milestone 9 — Optional AI Reasoning Providers

## Objective

Use external reasoning systems to solve hard semantic gaps while keeping AI optional.

## Deliverables

* provider capability interface;
* OAuth/provider authentication;
* Claude connector;
* Codex connector;
* Copilot connector where available/supported;
* task router;
* structured proposal format;
* evidence-backed investigation;
* vision-enabled design investigation where supported;
* provider configuration UI.

## Exit criteria

The system can assign unresolved knowledge tasks to a selected reasoning provider and persist resulting proposals with full provenance.

Disabling all providers leaves the deterministic system operational.

---

# Milestone 10 — Production Hardening

## Objective

Make the system practical for sustained use on very large corporate projects.

## Deliverables

* benchmark suite;
* large-project profiling;
* index compaction;
* corruption recovery;
* optimized invalidation DAG;
* worker resource controls;
* plugin compatibility/version framework;
* headless host mode;
* operational diagnostics;
* upgrade/migration strategy.

## Exit criteria

The defined large-project benchmark completes reliably and incremental operation remains responsive during normal development activity.

---

# 22. Recommended Delivery Phases

Milestones naturally group into four product phases.

## Phase A — Useful

Milestones 0–2

Result:

> Excellent local source-code intelligence and MCP server.

## Phase B — Connected

Milestones 3–4

Result:

> Unified understanding of the entire project rather than only its repository.

## Phase C — Deep

Milestones 5–7

Result:

> Design, runtime, domain and agent-oriented contextual understanding.

## Phase D — Adaptive

Milestones 8–10

Result:

> A self-improving project knowledge system suitable for continuous corporate use.

---

# 23. MVP Definition

The MVP shall deliberately be narrower than the eventual product.

The MVP is complete when:

1. Electron desktop application operates reliably.
2. Multiple local filesystem roots may describe one logical project.
3. JavaScript/TypeScript is deeply indexed.
4. Arbitrary text files are lexically indexed.
5. Packages, dependencies, imports, exports, symbols and references are represented.
6. React/Next.js structure is recognized.
7. A persistent graph and FTS index exist.
8. File changes are incrementally processed.
9. Search, entity inspection and dependency tracing work.
10. Dashboard shows project topology and index health.
11. MCP supports search, inspect, source, trace and Context Packs.
12. Every returned derived relationship retains evidence/provenance.

This is approximately Milestones 0–2 plus the first version of Context Packs.

---

# 24. First Major Release Definition

The first major release should additionally require:

* Confluence;
* HTTP/API sources;
* database introspection;
* external MCP sources;
* domain concept resolution;
* design-system extraction;
* Figma integration;
* Storybook;
* cross-source identity resolution;
* human annotations;
* Knowledge Quality dashboard.

Runtime observations and AI self-improvement may remain advanced/experimental at this stage.

---

# 25. Acceptance Scenarios

The following scenarios should become end-to-end acceptance tests.

## AS-001 — Feature comprehension

Given a user searches:

> How is customer deletion implemented?

The system returns relevant:

* UI;
* route;
* API handler;
* service;
* persistence;
* database;
* tests;
* documentation;

with evidence-backed relationships.

## AS-002 — Domain resolution

Given frontend `Customer`, backend `CustomerDTO`, database `customers`, and documentation referring to “Customer”, the system represents these as distinct entities associated with one domain concept where evidence supports the association.

## AS-003 — Design-system mapping

Given a Figma Button component, Storybook Button and source implementation, the system shows the relationship and flags inconsistencies.

## AS-004 — Incremental update

Given one service implementation changes, only affected knowledge is invalidated/recalculated and the new information appears without a full scan.

## AS-005 — Unknown artifact

Given an unsupported proprietary text configuration file, its content remains searchable and inspectable.

## AS-006 — Stale source

Given Confluence has not synced recently while code is current, relevant answers indicate the documentation evidence is stale.

## AS-007 — AI disabled

Given no reasoning-provider credentials exist, deterministic indexing, dashboard search and MCP remain fully usable.

## AS-008 — Knowledge gap

Given repeated unresolved `*GW` classes, the system records the uncertainty and may eventually learn that `GW` represents the project's gateway abstraction while retaining evidence for that rule.

## AS-009 — Coding-agent context

Given an MCP client asks for compact context for changing subscription cancellation, the response contains the relevant implementation and dependencies without returning an uncontrolled volume of unrelated project material.

## AS-010 — Evidence inspection

Given a user selects an inferred architectural relationship, the dashboard can show precisely why the system believes it exists.

---

# 26. Success Metrics

Technical success should be evaluated by more than raw index size.

Candidate measures:

### Retrieval

* correct symbol retrieval;
* useful top-N results;
* Context Pack relevance;
* context redundancy.

### Resolution

* symbol resolution coverage;
* API/client matching rate;
* ORM/database matching rate;
* Figma/code matching rate.

### Knowledge

* proportion of high-confidence claims;
* unresolved Knowledge Gap count;
* conflicting claim count;
* stale evidence percentage.

### Performance

* incremental indexing latency;
* query latency;
* index throughput;
* memory consumption;
* database size.

### Agent usefulness

* number of filesystem/tool calls avoided by MCP clients;
* source files required before agent reaches correct understanding;
* correctness of architecture/feature reconstruction;
* token cost of obtaining sufficient project context.

---

# 27. Architectural Invariants

The following should be treated as hard rules throughout implementation.

1. **MCP and the dashboard never implement their own indexing logic.**
2. **MCP and the dashboard consume the same Knowledge API.**
3. **Artifacts are not equivalent to entities.**
4. **Observations are not equivalent to claims.**
5. **Inference never destroys provenance.**
6. **Unknown artifacts are preserved whenever practical.**
7. **AI output is never silently upgraded to deterministic fact.**
8. **Plugin failures are isolated.**
9. **The project graph remains useful without vector search.**
10. **The product remains useful without an AI provider.**
11. **A project-source mutation API is not exposed through MCP.**
12. **Incremental invalidation is preferred over global rebuilds.**
13. **Human knowledge can correct machine inference.**
14. **Uncertainty is part of the data model, not merely a UI warning.**
15. **The filesystem is a Source, not the boundary of the product.**

---

# 28. Final Product Definition

Context Fabric is not fundamentally:

* a file indexer;
* a vector database;
* a code-search engine;
* an architecture visualizer;
* an MCP wrapper.

It is a **local compiler for software-system context**.

Its job is to transform heterogeneous evidence about one large software project into a continuously updated, evidence-backed model of:

* what exists;
* what it represents;
* how it is connected;
* how it behaves;
* how it is designed;
* where it stores data;
* how humans describe it;
* what the system understands confidently;
* what it still does not understand.

Electron supplies the operator environment.

The Context Engine supplies the durable intelligence.

MCP makes that intelligence available to agents.

The dashboard makes it inspectable and correctable by humans.

The self-improving layer makes the model increasingly specific to the project over time.
