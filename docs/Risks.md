# Risk Register & Mitigation Strategy

## Context Fabric — Project, Architecture, Product, and Operational Risks

**Document version:** 0.1
**Status:** Draft / Architecture Baseline
**Companion documents:**

* Context Fabric Software Requirements Specification
* Context Fabric Technical Architecture Specification — Knowledge Model & Plugin SDK

---

# 1. Purpose

This document identifies the principal risks involved in building and operating Context Fabric.

The purpose is not merely to enumerate possible failures, but to define:

* why each risk exists;
* how severe it is;
* how likely it is;
* how early it can be detected;
* what design choices reduce it;
* what fallback exists if mitigation fails.

Context Fabric is unusually ambitious because it combines:

* static analysis;
* runtime analysis;
* heterogeneous source ingestion;
* knowledge graphs;
* search;
* design-system analysis;
* browser rendering;
* external systems;
* MCP;
* optional AI reasoning;
* incremental indexing;
* very large project scale.

Many individual parts are well understood.

The primary risk comes from integrating all of them into one coherent and trustworthy system.

---

# 2. Risk Classification

Risks are classified by impact:

* **Critical** — can invalidate the product architecture or make the product fundamentally unreliable;
* **High** — can significantly impair usefulness, scalability, or maintainability;
* **Medium** — creates meaningful engineering/product cost but is containable;
* **Low** — limited impact or straightforward mitigation.

Likelihood:

* **High**
* **Medium**
* **Low**

Priority is determined from both impact and likelihood.

---

# 3. Highest-Priority Risks

The following risks should receive continuous architectural attention:

1. knowledge-model complexity;
2. incorrect identity resolution;
3. indexing scalability;
4. incremental invalidation correctness;
5. plugin ecosystem complexity;
6. misleading AI-generated knowledge;
7. context retrieval quality;
8. external-source inconsistency;
9. cross-language and cross-layer resolution;
10. user trust in inferred architecture.

These are more dangerous than ordinary implementation bugs because they affect whether the product produces useful understanding at all.

---

# 4. Risk R-001 — Knowledge Model Becomes Too Generic

**Impact:** Critical
**Likelihood:** High

## Description

A universal knowledge model may become so generic that most useful information ends up inside opaque JSON attributes.

Example:

```text
Entity
  kind = generic
  attributes = huge JSON object
```

At that point, the graph technically represents everything but efficiently understands nothing.

Queries become plugin-specific and the central ontology loses value.

## Symptoms

* large amount of arbitrary plugin JSON;
* inability to query common concepts across plugins;
* frequent special-case logic;
* difficult MCP schema;
* duplicate semantic concepts;
* unclear relationship meanings.

## Mitigation

Maintain a deliberately small but meaningful core ontology.

Normalize concepts with broad cross-technology value:

```text
application
service
package
component
endpoint
event
database
table
domain concept
external system
```

Allow specialized plugin kinds only where semantics genuinely differ.

Review ontology additions centrally.

Require plugins to reuse existing core kinds when possible.

## Contingency

Introduce ontology migration and normalization layers before plugin adoption grows too large.

---

# 5. Risk R-002 — Knowledge Model Becomes Too Specific

**Impact:** Critical
**Likelihood:** Medium

## Description

The inverse problem is designing the ontology around the initial TypeScript/React ecosystem.

Later languages or architectures may not fit.

Examples:

* actor systems;
* event sourcing;
* COBOL batch systems;
* serverless workflows;
* embedded software;
* proprietary enterprise platforms.

## Mitigation

Keep implementation details inside plugin attributes while making core entities represent semantic roles.

Avoid language-specific assumptions in:

* Entity;
* Artifact;
* Relationship;
* Claim;
* Concept.

Use namespace extensions.

Test ontology design against deliberately different architectures.

---

# 6. Risk R-003 — Incorrect Entity Identity

**Impact:** Critical
**Likelihood:** High

## Description

Stable identity is difficult.

A renamed symbol may be interpreted as:

* deletion + creation;
* rename;
* same semantic object.

Different plugins may also independently discover the same entity.

Bad identity produces:

* duplicate nodes;
* broken references;
* misleading history;
* duplicate search results;
* invalid concept mappings.

## Mitigation

Require every entity candidate to declare identity strategy explicitly.

Maintain:

```text
physical identity
program identity
concept identity
```

as separate concerns.

Do not infer sameness merely from names.

Use deterministic keys where appropriate.

Allow resolvers to connect rather than merge uncertain identities.

## Contingency

Provide entity deduplication diagnostics and manual merge/split tooling at the knowledge level.

---

# 7. Risk R-004 — False Cross-System Resolution

**Impact:** Critical
**Likelihood:** High

## Description

The system may incorrectly decide that two things represent the same concept.

Example:

```text
Customer
```

could refer to:

* paying customer;
* CRM account;
* authenticated user;
* billing recipient.

An incorrect resolution is often worse than no resolution because it contaminates downstream graph reasoning.

## Mitigation

Never merge cross-source objects directly.

Represent mappings as relationships with:

* confidence;
* evidence;
* producer;
* resolution method.

Use domain concepts as intermediate identities.

Require stronger thresholds for automatic concept resolution than for search ranking.

## Contingency

Support human rejection and permanent negative mappings.

Example:

```text
CustomerIdentity != BillingCustomer
```

Negative knowledge should prevent the same incorrect match from repeatedly reappearing.

---

# 8. Risk R-005 — Confidence Scores Become Meaningless

**Impact:** High
**Likelihood:** High

## Description

If every plugin invents its own confidence semantics, a score of `0.9` means different things across the system.

The dashboard may imply mathematical precision that does not exist.

## Mitigation

Define broad confidence bands.

Require plugins to document scoring policies.

Prefer categorical explanations alongside scores:

```text
exact
strong structural match
runtime observed
name similarity only
AI inference
```

Always expose supporting evidence.

## Contingency

Reduce emphasis on numeric confidence in UI and rely more strongly on provenance classes.

---

# 9. Risk R-006 — Inference Contaminates Facts

**Impact:** Critical
**Likelihood:** Medium

## Description

A derived architectural assumption may accidentally become input to deterministic logic and eventually look like fact.

Example:

```text
AI says X is repository
↓
other logic assumes repositories access databases
↓
graph creates database relationship
↓
relationship becomes evidence for X being repository
```

This creates circular self-confirmation.

## Mitigation

Preserve strict provenance classes.

Dependency graph must know whether upstream evidence is:

* deterministic;
* inferred;
* AI;
* human.

Prevent low-confidence inference from serving as deterministic evidence.

Detect derivation cycles.

## Contingency

Add "deterministic-only rebuild" mode that removes all inferred layers and reconstructs them.

---

# 10. Risk R-007 — Derivation Graph Explosion

**Impact:** High
**Likelihood:** Medium

## Description

Tracking every dependency between every derived observation, entity, claim, and relationship may become enormous.

The derivation graph itself could rival or exceed the semantic graph.

## Mitigation

Track derivations at appropriate granularity.

Use grouped dependency identities where possible.

Example:

```text
artifact → extractor run
```

rather than:

```text
every byte → every observation
```

Batch output provenance by execution.

## Contingency

Introduce hierarchical invalidation scopes.

---

# 11. Risk R-008 — Incremental Invalidation Bugs

**Impact:** Critical
**Likelihood:** High

## Description

Incorrect invalidation can leave stale knowledge after source changes.

This is one of the most dangerous risks because the UI may appear correct while containing obsolete relationships.

Example:

```text
endpoint removed
↓
artifact updates
↓
resolver edge not invalidated
↓
MCP still reports endpoint exists
```

## Mitigation

Build the derivation system before advanced plugins.

Make invalidation testable.

Every plugin fixture should test:

```text
initial input
→ graph

changed input
→ expected delta
```

Provide occasional integrity rebuild comparison tests:

```text
incremental result == full rebuild result
```

## Contingency

Allow selective and full derived-state rebuilds.

---

# 12. Risk R-009 — Full Rebuild Is Too Expensive

**Impact:** High
**Likelihood:** Medium

## Description

Even with incremental indexing, upgrades or schema changes may require full reprocessing.

For large corporate projects this could become prohibitively expensive.

## Mitigation

Retain raw artifact snapshots.

Separate:

* parsing;
* observations;
* resolution;
* enrichment;
* search.

Allow rebuilding only affected layers.

Persist expensive intermediate representations where beneficial.

## Contingency

Provide resumable staged rebuilds.

---

# 13. Risk R-010 — SQLite Reaches Practical Limits

**Impact:** High
**Likelihood:** Medium

## Description

SQLite may eventually struggle with:

* millions of relationships;
* high concurrent indexing;
* large FTS corpora;
* vector search;
* heavy graph traversal.

## Mitigation

Abstract persistence through core repositories.

Benchmark early with synthetic large datasets.

Optimize:

* batch inserts;
* WAL mode;
* indexes;
* prepared statements;
* adjacency layouts.

Avoid premature migration.

## Contingency

Support replacing individual storage projections.

Potential evolution:

```text
SQLite
  → PostgreSQL
  → dedicated vector backend
```

without changing plugin APIs or knowledge semantics.

---

# 14. Risk R-011 — Index Size Grows Uncontrollably

**Impact:** High
**Likelihood:** High

## Description

Raw artifacts, screenshots, traces, Figma content, embeddings, AST caches, and graph records may consume very large disk space.

## Mitigation

Expose storage accounting by category.

Deduplicate content-addressed blobs.

Introduce configurable retention policies for:

* traces;
* screenshots;
* old artifact revisions;
* parse caches;
* embeddings.

## Contingency

Implement garbage collection based on active artifact references.

---

# 15. Risk R-012 — Memory Pressure During Indexing

**Impact:** High
**Likelihood:** High

## Description

Large TypeScript projects, ASTs, Figma documents, browser rendering, and graph operations can easily exceed desktop memory.

## Mitigation

Stream artifacts.

Use bounded worker pools.

Avoid keeping entire project ASTs in the main process.

Introduce worker memory budgets.

Prefer persistent language-service workers over repeatedly loading entire projects.

## Contingency

Automatically reduce concurrency under memory pressure.

---

# 16. Risk R-013 — Electron Becomes the Architecture

**Impact:** High
**Likelihood:** Medium

## Description

If indexing services depend heavily on Electron APIs, later headless corporate deployment becomes difficult.

## Mitigation

Treat Electron only as an application host.

Core engine packages must not depend on renderer APIs.

Structure:

```text
Context Engine
  independent

Electron
  hosts Context Engine
```

## Contingency

Maintain automated tests running Context Engine without Electron.

---

# 17. Risk R-014 — Renderer Performance Degrades

**Impact:** Medium
**Likelihood:** High

## Description

Large architecture graphs and search result sets can make the Electron UI slow or unusable.

## Mitigation

Never send the entire graph to the renderer.

Use bounded queries.

Virtualize:

* tables;
* trees;
* lists.

Progressively render graphs.

Use server-side layout or worker-based graph computation where needed.

---

# 18. Risk R-015 — Plugin Failure Cascades

**Impact:** High
**Likelihood:** Medium

## Description

One broken plugin could theoretically:

* crash indexing;
* flood the scheduler;
* emit invalid entities;
* produce millions of duplicate records.

## Mitigation

Core validates plugin output.

Apply quotas per run:

* candidate count;
* memory;
* time;
* recursive job depth.

Isolate execution.

Rate-limit repeated failures.

## Contingency

Automatically quarantine unhealthy plugins.

---

# 19. Risk R-016 — Plugin API Locks Too Early

**Impact:** High
**Likelihood:** Medium

## Description

Publishing a stable plugin SDK before real plugins exercise the design can freeze poor abstractions.

## Mitigation

Keep SDK marked experimental through several first-party plugins.

Validate using:

* TypeScript;
* React;
* Prisma;
* Confluence;
* PostgreSQL.

Do not call SDK v1 stable until fundamentally different plugin types work.

---

# 20. Risk R-017 — Plugin API Changes Too Often

**Impact:** High
**Likelihood:** Medium

## Description

The opposite problem is never stabilizing the extension API.

Corporate/internal plugin developers would lose confidence.

## Mitigation

Separate:

```text
stable public SDK
```

from:

```text
private internal core APIs
```

Use semantic versioning.

Add compatibility adapters.

---

# 21. Risk R-018 — Too Many Plugins Required

**Impact:** High
**Likelihood:** Medium

## Description

A project may require dozens of specialized plugins before the index is useful.

This could turn the product into a plugin-management exercise.

## Mitigation

Provide strong generic fallbacks:

* text extraction;
* syntax extraction;
* manifest analysis;
* HTTP introspection;
* database metadata.

Specialized plugins should improve quality rather than make basic indexing possible.

---

# 22. Risk R-019 — Static Analysis Has Fundamental Limits

**Impact:** High
**Likelihood:** High

## Description

Dynamic languages and runtime frameworks can hide relationships.

Examples:

* dependency injection;
* reflection;
* dynamic imports;
* generated routes;
* runtime proxies;
* decorators;
* plugin registries.

## Mitigation

Explicitly model uncertain relationships:

```text
calls
may-call
observed-call
```

Combine:

* static;
* runtime;
* configuration;
* generated metadata.

Never present speculative static resolution as certainty.

---

# 23. Risk R-020 — Runtime Evidence Is Incomplete

**Impact:** High
**Likelihood:** High

## Description

A runtime trace only proves what happened during that trace.

It does not prove all possible behavior.

## Mitigation

Label observed execution separately from static reachability.

Example:

```text
observed-call
```

does not replace:

```text
may-call
```

Track runtime sample provenance.

---

# 24. Risk R-021 — Runtime Data Volume

**Impact:** High
**Likelihood:** High

## Description

Logs and traces can dwarf the source-code index.

## Mitigation

Treat runtime streams as evidence sources, not raw data warehouses.

Aggregate.

Store representative observations.

Use retention windows.

Prefer:

```text
endpoint A observed calling service B 12,493 times
```

over retaining every invocation indefinitely.

---

# 25. Risk R-022 — Database Data Indexing Creates Huge Scope

**Impact:** Critical
**Likelihood:** Medium

## Description

If "everything can be indexed" includes actual database rows, the system could accidentally become:

* search engine for corporate datasets;
* PII repository;
* enormous storage consumer.

This is far outside normal code intelligence.

## Mitigation

Separate:

```text
schema indexing
```

from:

```text
data indexing
```

Data indexing must be explicitly configured.

Default should be schema-only.

Allow sampling and statistical metadata instead of complete contents.

---

# 26. Risk R-023 — External Documentation Is Wrong

**Impact:** High
**Likelihood:** High

## Description

Confluence commonly describes intended architecture rather than actual architecture.

Documentation may be:

* outdated;
* contradictory;
* aspirational.

## Mitigation

Treat documentation as evidence, not authoritative reality.

Represent claims like:

```text
Documentation claims X
```

separately from:

```text
Code proves X
```

Source freshness must remain visible.

---

# 27. Risk R-024 — Source Freshness Mismatch

**Impact:** High
**Likelihood:** High

## Description

Different sources update on very different schedules.

Example:

```text
code: seconds old
database: minutes old
Confluence: days old
Figma: weeks old
```

Merged knowledge can therefore describe inconsistent system states.

## Mitigation

Every evidence chain retains observation timestamp and revision.

Context assembly should warn when conclusions depend heavily on stale evidence.

---

# 28. Risk R-025 — External Source Availability

**Impact:** Medium
**Likelihood:** High

## Description

Confluence, Figma, internal HTTP endpoints, and external MCP servers may be unavailable.

## Mitigation

Cache source artifacts.

Operate from last successful snapshot.

Clearly expose stale state.

Never block the entire index because one source is offline.

---

# 29. Risk R-026 — External APIs Change

**Impact:** Medium
**Likelihood:** High

## Description

Confluence/Figma/provider APIs and MCP integrations evolve.

## Mitigation

Keep connectors isolated as SourceProvider plugins.

Do not leak provider-specific response structures into core.

Fixture-test provider transformations.

---

# 30. Risk R-027 — Figma-to-Code Mapping Is Ambiguous

**Impact:** High
**Likelihood:** High

## Description

Names and structures often differ between design and implementation.

One Figma component may map to:

* one React component;
* several variants;
* composite implementation;
* no implementation.

## Mitigation

Use multiple signals:

* names;
* variants;
* tokens;
* dimensions;
* Storybook;
* visual similarity;
* human annotations.

Store mapping confidence.

Never merge physical identities.

---

# 31. Risk R-028 — Visual Comparison Produces Noise

**Impact:** Medium
**Likelihood:** High

## Description

Screenshot comparison is sensitive to:

* fonts;
* anti-aliasing;
* browser versions;
* OS rendering;
* content;
* responsive layout.

## Mitigation

Separate:

* exact screenshot comparison;
* perceptual similarity;
* structural comparison.

Normalize rendering environment where possible.

Avoid claiming visual mismatch from pixel differences alone.

---

# 32. Risk R-029 — Browser Rendering Is Unstable

**Impact:** Medium
**Likelihood:** Medium

## Description

Storybook/web application rendering may fail because of:

* authentication;
* missing services;
* runtime errors;
* environment configuration.

## Mitigation

Rendering remains optional evidence.

Render failures produce diagnostics, not index failures.

Use configurable browser profiles and source-specific setup.

---

# 33. Risk R-030 — MCP Source Integrations Have Side Effects

**Impact:** High
**Likelihood:** Medium

## Description

External MCP tools may look like read operations while triggering actions.

A generic MCP SourceProvider cannot assume every available tool is safe.

## Mitigation

Prefer MCP Resources.

Explicitly configure allowable tools.

Require source adapters to classify tool safety.

Do not automatically invoke unknown tools during discovery.

---

# 34. Risk R-031 — MCP Output Becomes Too Large

**Impact:** High
**Likelihood:** High

## Description

A large knowledge graph can overwhelm an agent context window.

Providing more information can make agents perform worse.

## Mitigation

Context Packs must use budgets.

Support:

```text
compact
standard
deep
```

Prefer:

* relevant entities;
* paths;
* evidence excerpts.

Avoid dumping entire files or graphs.

---

# 35. Risk R-032 — MCP Tool Surface Becomes Too Large

**Impact:** Medium
**Likelihood:** Medium

## Description

One tool per entity type could produce dozens or hundreds of MCP tools.

Models may struggle to select appropriately.

## Mitigation

Keep MCP primitives conceptual:

```text
search
inspect
trace
query
context
source
architecture
```

Allow generic schema-driven query parameters.

---

# 36. Risk R-033 — Query Language Becomes Too Complex

**Impact:** Medium
**Likelihood:** Medium

## Description

A generic graph query API could become effectively another Cypher/GraphQL language.

That hurts humans and agents.

## Mitigation

Expose layered query interfaces:

1. natural-language query planner;
2. simple structured filters;
3. advanced graph API for expert use.

Most MCP usage should not require graph-language knowledge.

---

# 37. Risk R-034 — Search Feels Worse Than grep

**Impact:** Critical
**Likelihood:** Medium

## Description

If exact code lookup is slower or less predictable than ordinary ripgrep, users will bypass the system.

## Mitigation

Treat exact lexical and symbol search as first-class.

Embeddings never replace exact search.

Optimize the simple case aggressively.

---

# 38. Risk R-035 — Semantic Search Returns Convincing Irrelevance

**Impact:** High
**Likelihood:** High

## Description

Vector similarity can produce plausible but wrong matches.

## Mitigation

Use semantic search as one retrieval channel.

Re-rank with:

* symbol matches;
* graph proximity;
* entity type;
* deterministic evidence.

Expose why results ranked highly.

---

# 39. Risk R-036 — Context Packs Omit Critical Information

**Impact:** Critical
**Likelihood:** Medium

## Description

Context assembly may produce an elegant but incomplete picture.

A coding agent could modify a feature without seeing an important downstream dependency.

## Mitigation

Context generation should include structural closure rules.

Example:

```text
entry point
+ direct dependencies
+ writes
+ tests
+ external contracts
```

Support deeper modes.

Include explicit unresolved knowledge warnings.

---

# 40. Risk R-037 — Context Packs Contain Too Much Information

**Impact:** High
**Likelihood:** High

## Description

Over-expanding graph neighborhoods defeats the purpose of contextual retrieval.

## Mitigation

Budget by:

* tokens;
* entities;
* graph depth;
* relevance score.

Use summarization only after deterministic selection.

---

# 41. Risk R-038 — Natural-Language Query Planner Misinterprets Intent

**Impact:** Medium
**Likelihood:** High

## Description

A question like:

> Where is account creation handled?

could mean:

* UI;
* API;
* persistence;
* domain workflow.

## Mitigation

Query planner should retrieve across plausible dimensions rather than prematurely selecting one.

Return categorized results.

Use ambiguity metadata.

---

# 42. Risk R-039 — Architecture Inference Is Opinionated

**Impact:** High
**Likelihood:** High

## Description

Different teams use terms like:

* service;
* repository;
* domain;
* gateway;
* controller

differently.

A generic classifier can confidently misunderstand local conventions.

## Mitigation

Treat architecture role as project-specific Claim.

Learn terminology from evidence and human annotation.

Never require one architecture methodology.

---

# 43. Risk R-040 — Business Concepts Are Ambiguous

**Impact:** Critical
**Likelihood:** High

## Description

Domain inference is inherently semantic.

The same term can represent different bounded contexts.

## Mitigation

Allow multiple concepts with aliases.

Support scoped concepts:

```text
Billing.Customer
CRM.Customer
Identity.User
```

Do not force global naming uniqueness.

---

# 44. Risk R-041 — Domain Graph Becomes an AI Fantasy

**Impact:** Critical
**Likelihood:** Medium

## Description

AI enrichment could invent neat domain boundaries not supported by implementation.

## Mitigation

Domain concepts require evidence.

AI-generated concepts start as proposed.

Expose sourceClass prominently.

Prefer clusters grounded in:

* code relationships;
* schemas;
* docs;
* APIs.

---

# 45. Risk R-042 — AI Providers Produce Different Answers

**Impact:** High
**Likelihood:** High

## Description

Claude, Codex, Copilot, and future models may classify the same architecture differently.

## Mitigation

Provider output is evidence/proposal, not truth.

Store provider/model provenance.

Compare conflicting proposals where appropriate.

Deterministic evidence outranks provider opinion.

---

# 46. Risk R-043 — Model Updates Change Index Results

**Impact:** High
**Likelihood:** High

## Description

An external provider may update a model behind a stable endpoint.

Repeated indexing could then produce different semantic results.

## Mitigation

Store:

* provider;
* model identifier;
* task;
* timestamp;
* input evidence fingerprint.

AI-derived state must be regenerable and separable from deterministic state.

---

# 47. Risk R-044 — AI Costs Become Unpredictable

**Impact:** Medium
**Likelihood:** High

## Description

Large-codebase investigations can consume large context windows and API quotas.

## Mitigation

AI tasks should be explicit jobs with budgets.

Deduplicate repeated investigations.

Prefer deterministic retrieval before sending context.

Show usage statistics.

---

# 48. Risk R-045 — AI Becomes Hidden Runtime Requirement

**Impact:** Critical
**Likelihood:** Medium

## Description

Developers may gradually build features assuming model availability despite original optionality.

## Mitigation

Automated test suite must run with:

```text
AI_ENABLED=false
```

Core acceptance tests shall require useful functionality without any provider.

---

# 49. Risk R-046 — Self-Improvement Reinforces Errors

**Impact:** Critical
**Likelihood:** Medium

## Description

A wrong learned rule may produce many wrong classifications.

Those classifications may then reinforce the rule.

## Mitigation

Learned rules remain explicit objects.

Track their downstream impact.

Rules should require stronger validation than one-off claims.

Allow:

```text
proposed
verified
disabled
rejected
```

Do not automatically promote rules solely based on their own output.

---

# 50. Risk R-047 — Learned Rules Become Impossible to Debug

**Impact:** High
**Likelihood:** Medium

## Description

After months of operation, project behavior could depend on dozens of opaque learned rules.

## Mitigation

Provide a dedicated rule inspector showing:

* matcher;
* effect;
* evidence;
* producer;
* affected entities;
* confidence;
* date;
* status.

---

# 51. Risk R-048 — Human Overrides Accumulate Stale Knowledge

**Impact:** High
**Likelihood:** Medium

## Description

A human annotation may be correct today and wrong after refactoring.

Because human knowledge has high precedence, stale annotations can suppress correct automated understanding.

## Mitigation

Track annotation creation time.

Warn when underlying evidence changes significantly.

Allow annotations to be marked:

```text
permanent
review-on-change
```

---

# 52. Risk R-049 — Dependency Indexing Explodes Scope

**Impact:** High
**Likelihood:** High

## Description

Indexing all transitive dependency source can multiply corpus size dramatically.

Example:

```text
100k project files
+
millions of dependency files
```

## Mitigation

Default dependency policy should distinguish:

```text
metadata-only
public API
full source
```

Only deeply index dependencies selected by relevance or configuration.

---

# 53. Risk R-050 — Generated Code Dominates the Graph

**Impact:** High
**Likelihood:** High

## Description

Generated clients, protobufs, ORM code, and build artifacts can overwhelm human-written architecture.

## Mitigation

Tag generated artifacts.

Maintain visibility filters.

Prefer canonical source definitions over generated forms when resolving concepts.

Generated code remains searchable but lower priority by default.

---

# 54. Risk R-051 — Monorepo Boundaries Are Misidentified

**Impact:** Medium
**Likelihood:** Medium

## Description

Large projects may contain:

* nested package managers;
* multiple build systems;
* independent applications;
* vendor folders.

## Mitigation

Topology should be evidence-based rather than directory-depth-based.

Use:

* manifests;
* workspace definitions;
* imports;
* build files.

Allow manual correction.

---

# 55. Risk R-052 — Circular Dependency Graphs Create Poor Traversal

**Impact:** Medium
**Likelihood:** High

## Description

Real software contains cycles.

Naive graph traversal can explode.

## Mitigation

All traversals must support:

* visited sets;
* max depth;
* max nodes;
* relationship filters;
* relevance thresholds.

---

# 56. Risk R-053 — Graph Visualization Becomes Decorative

**Impact:** Medium
**Likelihood:** High

## Description

Huge graph visualizations often become unreadable "hairballs".

## Mitigation

Never default to full graph visualization.

Show derived views around:

* domain;
* application;
* feature;
* trace;
* selected entity.

Cluster aggressively.

Use graph visualization to answer questions rather than display index size.

---

# 57. Risk R-054 — Architecture Summaries Hide Evidence

**Impact:** High
**Likelihood:** Medium

## Description

A polished summary can make weak inference appear authoritative.

## Mitigation

Every summary must support drill-down.

Claims should link to:

```text
summary
→ claim
→ relationship
→ observation
→ source
```

---

# 58. Risk R-055 — Unsupported Binary Content Is Lost

**Impact:** Medium
**Likelihood:** Medium

## Description

"Treat unknown as text" does not help genuinely binary proprietary formats.

## Mitigation

Preserve:

* metadata;
* MIME type;
* size;
* hashes;
* filenames;
* source relationships.

Allow future extractor plugins to reprocess preserved artifacts.

---

# 59. Risk R-056 — Text Extraction Produces Garbage

**Impact:** Medium
**Likelihood:** High

## Description

Attempting to decode arbitrary files can generate meaningless text that pollutes FTS.

## Mitigation

Use text-likeness heuristics.

Track extraction confidence.

Do not index obvious binary garbage.

---

# 60. Risk R-057 — Duplicate Information Across Sources

**Impact:** High
**Likelihood:** High

## Description

The same API schema may exist as:

* source YAML;
* deployed endpoint;
* Confluence copy;
* generated docs.

Search results may become repetitive.

## Mitigation

Do not delete duplicates blindly.

Group related representations into canonical concepts or artifact families.

Context assembly performs semantic deduplication.

---

# 61. Risk R-058 — Same URL Represents Dynamic Content

**Impact:** Medium
**Likelihood:** High

## Description

Web application URLs can return different content based on:

* authentication;
* feature flags;
* user role;
* time;
* environment.

## Mitigation

Artifact identity for dynamic observations may include context:

```text
URL
+ profile
+ viewport
+ environment
```

Store observation conditions.

---

# 62. Risk R-059 — Environment Differences Create Conflicting Reality

**Impact:** High
**Likelihood:** Medium

## Description

Development, staging, and production may expose different:

* APIs;
* database schemas;
* feature flags;
* UI.

## Mitigation

Allow environment labels on Sources and Artifacts.

Do not silently combine environment-specific facts.

Example:

```text
production endpoint
staging endpoint
```

remain distinguishable.

---

# 63. Risk R-060 — Corporate Network Deployment Adds Concurrency

**Impact:** High
**Likelihood:** Medium

## Description

Although initial design is local-first, internal server deployment may result in several simultaneous MCP clients.

SQLite and scheduling assumptions made for one interactive user may become insufficient.

## Mitigation

Separate core API from Electron.

Design query paths as concurrent readers.

Use SQLite WAL initially.

Benchmark multiple clients before server deployment is considered production-ready.

---

# 64. Risk R-061 — Source Credentials Expire

**Impact:** Medium
**Likelihood:** High

## Description

OAuth and API credentials will expire or be revoked.

## Mitigation

Source state distinguishes:

```text
authentication failure
```

from:

```text
source empty
```

Use cached data where available.

Provide obvious reconnect flow.

---

# 65. Risk R-062 — Provider OAuth Behavior Differs

**Impact:** Medium
**Likelihood:** High

## Description

Claude/Codex/Copilot authentication flows may differ substantially and evolve.

## Mitigation

Authentication belongs inside provider plugins.

Core exposes generic credential/session abstractions.

Avoid centralizing provider-specific OAuth logic.

---

# 66. Risk R-063 — MCP Protocol Evolves

**Impact:** Medium
**Likelihood:** High

## Description

MCP continues evolving.

Transport and feature semantics may change.

## Mitigation

Keep MCP as a thin adapter over Knowledge API.

No indexing logic belongs in the MCP layer.

Protocol upgrade should affect:

```text
core-mcp
```

rather than the Context Engine.

---

# 67. Risk R-064 — Vendor SDK Churn

**Impact:** Medium
**Likelihood:** High

## Description

Electron, database drivers, model SDKs, browser automation, and MCP SDKs evolve independently.

## Mitigation

Use adapters at external dependency boundaries.

Avoid leaking SDK-native types into canonical model contracts.

---

# 68. Risk R-065 — Migrations Become Expensive

**Impact:** High
**Likelihood:** Medium

## Description

A large local database containing millions of records may require slow schema migrations.

## Mitigation

Prefer additive schema changes.

Treat derived data as regenerable.

When possible:

```text
migrate canonical data
rebuild derived data
```

rather than transforming every derived record.

---

# 69. Risk R-066 — Schema Migration Corrupts User Knowledge

**Impact:** Critical
**Likelihood:** Low

## Description

Annotations and learned rules are more valuable than derived index state because they cannot necessarily be reconstructed.

## Mitigation

Store user-authored state separately/logically.

Backup before destructive migration.

Make migrations transactional where possible.

---

# 70. Risk R-067 — Search Schema Leaks into Canonical Model

**Impact:** Medium
**Likelihood:** Medium

## Description

Fields may be added to the domain model purely because search requires them.

This creates poor separation.

## Mitigation

Search projections are separate derived tables.

Canonical model remains semantically focused.

---

# 71. Risk R-068 — Performance Optimizations Damage Semantics

**Impact:** High
**Likelihood:** Medium

## Description

Premature denormalization may lose provenance or collapse distinct concepts.

## Mitigation

Keep canonical knowledge normalized.

Add disposable query projections for performance.

Never optimize by destroying source distinctions.

---

# 72. Risk R-069 — Data Flow Inference Is Wrong

**Impact:** High
**Likelihood:** High

## Description

Seeing a function call does not prove how data propagates.

Example:

```text
Controller → Service
```

does not necessarily mean the controller input becomes the database value.

## Mitigation

Differentiate:

```text
calls
data-flows-to
writes-to
```

Only create data-flow edges when supported by actual propagation analysis.

---

# 73. Risk R-070 — "Deep as Possible" Creates Endless Scope

**Impact:** Critical
**Likelihood:** High

## Description

There is always another analysis dimension:

* taint analysis;
* symbolic execution;
* runtime profiling;
* deployment topology;
* ownership;
* feature flags;
* observability;
* build provenance.

Without boundaries, the project never stabilizes.

## Mitigation

Maintain extension points but prioritize capabilities by user value.

The core contract must support future depth without requiring all depth in initial releases.

Milestones remain strict.

---

# 74. Risk R-071 — Product Tries to Replace Existing Tools

**Impact:** High
**Likelihood:** Medium

## Description

Context Fabric could drift into replacing:

* IDE;
* Git;
* Figma;
* Confluence;
* database clients;
* observability systems.

## Mitigation

Context Fabric should ingest, correlate, and link back.

It does not need to replicate every source system's editing workflow.

---

# 75. Risk R-072 — Dashboard Becomes Overloaded

**Impact:** High
**Likelihood:** High

## Description

There may be too many possible views:

```text
files
architecture
domains
flows
APIs
DB
design
docs
runtime
MCP
quality
```

Navigation can become overwhelming.

## Mitigation

Organize around user intent.

Recommended primary modes:

```text
Understand
Explore
Search
Quality
Sources
```

Advanced views may exist beneath them.

User testing is required before freezing navigation.

---

# 76. Risk R-073 — Knowledge Quality Score Is Misleading

**Impact:** High
**Likelihood:** Medium

## Description

A single "94% understanding" number sounds objective despite being based on heterogeneous metrics.

## Mitigation

Never rely solely on aggregate score.

Expose dimensions individually:

```text
symbol resolution
runtime linkage
design mapping
domain classification
```

If an overall score exists, document its formula.

---

# 77. Risk R-074 — Users Overtrust the System

**Impact:** Critical
**Likelihood:** High

## Description

A polished architecture UI and agent responses can make uncertain conclusions appear authoritative.

This is a core product risk.

## Mitigation

Make provenance visible everywhere.

Use explicit states:

```text
Observed
Resolved
Inferred
AI proposed
Human verified
Stale
Conflicted
```

Uncertainty must be a first-class UX property.

---

# 78. Risk R-075 — Users Undertrust the System

**Impact:** High
**Likelihood:** Medium

## Description

If users encounter several wrong mappings early, they may disregard even correct knowledge.

## Mitigation

Start with deterministic capabilities.

Only surface inference aggressively when confidence and evidence are strong.

Provide easy inspection of why conclusions were made.

Precision should initially be favored over recall for architectural inference.

---

# 79. Risk R-076 — Too Much Manual Correction Is Needed

**Impact:** High
**Likelihood:** Medium

## Description

If users must constantly teach the system, the product becomes a knowledge-maintenance tool rather than an indexer.

## Mitigation

Human annotations should improve difficult edge cases, not compensate for weak deterministic extraction.

Track how often users correct each plugin/classifier.

High correction rates indicate plugin quality problems.

---

# 80. Risk R-077 — Learned Project Knowledge Cannot Be Shared

**Impact:** Medium
**Likelihood:** Medium

## Description

If knowledge exists only inside one developer's local database, teams may repeatedly teach separate installations the same semantics.

## Mitigation

Design annotations and learned rules to be exportable.

Potential future project-controlled file:

```text
.context-fabric/
  knowledge.json
```

or equivalent.

This remains separate from source mutation through MCP.

---

# 81. Risk R-078 — Shared Knowledge Creates Merge Conflicts

**Impact:** Medium
**Likelihood:** Medium

## Description

If project knowledge becomes source-controlled, multiple users may alter annotations/rules.

## Mitigation

Use stable record IDs and line-oriented or structured merge-friendly formats.

Treat this as future functionality; don't couple initial persistence to Git.

---

# 82. Risk R-079 — Architecture Depends on Proprietary AI Provider Features

**Impact:** High
**Likelihood:** Medium

## Description

One provider may offer a highly convenient capability that others lack.

Core logic may gradually become tied to it.

## Mitigation

Reasoning tasks declare generic capabilities.

Provider-specific enhancements remain optional.

No canonical knowledge type should depend on one provider's response format.

---

# 83. Risk R-080 — Embedding Model Lock-In

**Impact:** Medium
**Likelihood:** Medium

## Description

Changing embedding model makes stored vectors incompatible.

## Mitigation

Embeddings are derived records carrying model identifier and content hash.

Multiple embedding sets may coexist temporarily.

---

# 84. Risk R-081 — Parser Version Changes Cause Huge Churn

**Impact:** Medium
**Likelihood:** High

## Description

Parser upgrades may alter source ranges or AST shapes, creating massive graph updates despite little semantic source change.

## Mitigation

Entity identity should not depend solely on byte offsets.

Use qualified semantic identities where available.

Store ranges as locations, not identity.

---

# 85. Risk R-082 — Rename Handling Produces Noisy Diffs

**Impact:** Medium
**Likelihood:** High

## Description

File and symbol renames may appear as deletion plus creation.

## Mitigation

Use content fingerprints and semantic signatures to detect probable moves.

But avoid treating rename inference as guaranteed fact.

---

# 86. Risk R-083 — Generated Identifiers Are Unstable

**Impact:** Medium
**Likelihood:** Medium

## Description

Generated code may include unstable names or hashes.

## Mitigation

Resolve generated artifacts back to upstream canonical definitions where possible.

Mark unstable entities accordingly.

---

# 87. Risk R-084 — Test Code Distorts Architecture

**Impact:** Medium
**Likelihood:** High

## Description

Tests often import internals in ways production code does not.

Architecture analysis can become misleading if test edges are treated equally.

## Mitigation

Classify artifact roles:

```text
production
test
fixture
generated
tooling
```

Allow relationship queries to filter by role.

---

# 88. Risk R-085 — Build Tooling Distorts Dependency Graph

**Impact:** Medium
**Likelihood:** Medium

## Description

Build scripts and tooling may import application modules but are not part of runtime architecture.

## Mitigation

Artifact classifications must influence derived views.

Maintain distinct:

```text
runtime dependencies
build dependencies
test dependencies
development dependencies
```

where evidence permits.

---

# 89. Risk R-086 — Environment Variables Are Hard to Resolve

**Impact:** Medium
**Likelihood:** High

## Description

Environment variables connect configuration, deployment, services and code but values may differ by environment.

## Mitigation

Model variable definition and usage separately from values.

Example:

```text
STRIPE_API_URL
defined-in
deployment config

used-by
StripeClient
```

Avoid assuming one concrete value globally.

---

# 90. Risk R-087 — Configuration Has Higher Semantics Than Code

**Impact:** High
**Likelihood:** Medium

## Description

Routing, dependency injection, infrastructure, or authorization may be defined primarily in configuration.

Pure code analysis misses it.

## Mitigation

Treat configuration languages as first-class structured artifacts.

Build framework-specific extractors for high-value config ecosystems.

---

# 91. Risk R-088 — Reflection and Dependency Injection Break Call Graphs

**Impact:** High
**Likelihood:** High

## Description

Static symbol analysis often cannot determine concrete runtime targets.

## Mitigation

Create abstract relationships:

```text
resolves-to
may-call
injected-as
```

Use runtime evidence where available.

Do not invent precise edges.

---

# 92. Risk R-089 — Cross-Language Resolution Requires Too Much Custom Logic

**Impact:** High
**Likelihood:** Medium

## Description

Every language pair cannot have custom adapters.

## Mitigation

Resolve through shared boundary entities:

```text
HTTP endpoint
event
database
schema
queue
file format
```

Language plugins understand the contract, not each other.

---

# 93. Risk R-090 — External Contract Matching Is Ambiguous

**Impact:** High
**Likelihood:** Medium

## Description

Two services may expose similar URLs or event names in different environments.

## Mitigation

Matching includes:

* environment;
* host/service identity;
* namespace;
* schema;
* protocol;
* source evidence.

---

# 94. Risk R-091 — Concept Graph Grows Without Bound

**Impact:** Medium
**Likelihood:** Medium

## Description

AI and enrichers may create thousands of nearly identical concepts.

## Mitigation

Concept creation requires identity checks and alias resolution.

Periodic concept-quality diagnostics should detect:

* probable duplicates;
* orphan concepts;
* weakly supported concepts.

---

# 95. Risk R-092 — Knowledge Gap Queue Becomes Noise

**Impact:** Medium
**Likelihood:** High

## Description

Every unresolved reference could technically become a Knowledge Gap, producing millions of low-value issues.

## Mitigation

Aggregate repeated gaps.

Prioritize based on:

* occurrence;
* graph centrality;
* query frequency;
* downstream impact.

Only high-value gaps belong prominently in the UI.

---

# 96. Risk R-093 — Investigator Results Become Hidden Cached Opinions

**Impact:** High
**Likelihood:** Medium

## Description

Saved investigations may outlive underlying evidence.

## Mitigation

Investigation results depend on evidence fingerprints.

Invalidate or mark stale when relevant input changes.

---

# 97. Risk R-094 — Evidence Chains Become Too Large

**Impact:** Medium
**Likelihood:** High

## Description

A claim may ultimately depend on thousands of observations.

Returning all evidence is impractical.

## Mitigation

Support evidence summaries and representative evidence.

Preserve complete trace internally but expose bounded views.

---

# 98. Risk R-095 — Evidence Chains Become Circular

**Impact:** High
**Likelihood:** Medium

## Description

Derived claims may indirectly depend on themselves.

## Mitigation

Derivation DAG must reject cycles.

Semantic graph may contain cycles; derivation graph must not.

This distinction should be enforced structurally.

---

# 99. Risk R-096 — Content Hashing Is Expensive

**Impact:** Medium
**Likelihood:** Medium

## Description

Hashing very large files repeatedly wastes resources.

## Mitigation

Use source metadata fast paths:

```text
mtime
size
revision
etag
```

Hash content only when required for certainty.

---

# 100. Risk R-097 — File Watchers Are Unreliable

**Impact:** Medium
**Likelihood:** High

## Description

Filesystem watcher behavior varies by:

* OS;
* network filesystem;
* editor;
* mass checkout.

Events may be lost or duplicated.

## Mitigation

Watchers are an optimization, not the only consistency mechanism.

Perform occasional reconciliation scans.

Deduplicate events.

---

# 101. Risk R-098 — Huge Change Bursts Overload Scheduler

**Impact:** High
**Likelihood:** High

## Description

Operations such as:

```text
git checkout
npm install
branch change
generated rebuild
```

can modify thousands of files simultaneously.

## Mitigation

Debounce and coalesce changes.

Detect bulk-change mode.

Prefer directory reconciliation over processing individual watcher events blindly.

---

# 102. Risk R-099 — Indexing Competes with Developer Workstation

**Impact:** High
**Likelihood:** High

## Description

CPU-heavy analysis can make the developer's machine unpleasant to use.

## Mitigation

Configurable resource limits.

Dynamic throttling based on:

* CPU;
* memory;
* foreground activity.

Prioritize interactive queries over background enrichment.

---

# 103. Risk R-100 — Background Work Never Converges

**Impact:** High
**Likelihood:** Medium

## Description

If every enrichment creates more enrichments, indexing may remain perpetually active.

## Mitigation

Pipeline phases must define bounded dependency relationships.

Learned rules and AI tasks should not trigger themselves recursively without changed evidence.

Detect repeated fingerprints.

---

# 104. Risk R-101 — "Everything Indexed" Causes Legal/Data Concerns

**Impact:** High
**Likelihood:** Medium

## Description

Even within a corporate network, sources may contain:

* secrets;
* customer data;
* confidential documents;
* credentials.

Context Fabric could aggregate them in one highly searchable location.

## Mitigation

Although authorization is externally managed, product behavior should support:

* source exclusion;
* field exclusion;
* value redaction;
* metadata-only indexing;
* no-data database mode.

Do not assume every retrievable value should automatically enter full-text or vector indexes.

---

# 105. Risk R-102 — Secrets Become Embedded

**Impact:** Critical
**Likelihood:** Medium

## Description

Embedding `.env`, credentials, tokens, or sensitive database values may send them to external AI/embedding providers.

## Mitigation

Separate local indexing policy from external-provider policy.

External reasoning tasks should pass only selected evidence.

Support sensitive-artifact classifications.

Default external AI workflows should avoid known secret patterns.

---

# 106. Risk R-103 — Provider Data Boundary Is Unclear

**Impact:** High
**Likelihood:** Medium

## Description

Users may not realize which project information is sent to Claude/Codex/Copilot.

## Mitigation

Provider configuration must clearly state:

* whether external transmission occurs;
* what categories are eligible;
* provider used.

Reasoning jobs should preserve evidence/input audit metadata.

---

# 107. Risk R-104 — Source Execution During Indexing

**Impact:** Critical
**Likelihood:** Medium

## Description

Some framework discovery strategies tempt implementations to:

```text
import project config
npm run something
execute source
```

This can produce side effects.

## Mitigation

Passive extraction remains default.

Any execution-based renderer/probe must be explicit and separately classified.

---

# 108. Risk R-105 — Third-Party Parser Bugs

**Impact:** Medium
**Likelihood:** High

## Description

Tree-sitter grammars, compiler APIs, and parsers can crash on malformed or unusual input.

## Mitigation

Run parsers in isolated workers.

Treat parse failure as artifact-level diagnostic.

Fallback to text extraction.

---

# 109. Risk R-106 — Native Dependencies Complicate Electron Packaging

**Impact:** High
**Likelihood:** Medium

## Description

SQLite extensions, Tree-sitter bindings, vector extensions and DB drivers may introduce platform-specific native dependencies.

## Mitigation

Minimize native modules where practical.

Establish cross-platform CI from the beginning.

Test:

* Windows;
* macOS;
* Linux.

Keep native dependency versions controlled.

---

# 110. Risk R-107 — Electron Auto-Update Breaks Index Compatibility

**Impact:** High
**Likelihood:** Medium

## Description

Application updates may install new schema/plugin versions while old background services remain active.

## Mitigation

Use explicit service version handshake.

Stop workers before migration.

Database schema version must be checked before startup.

---

# 111. Risk R-108 — Headless and Desktop Versions Diverge

**Impact:** Medium
**Likelihood:** Medium

## Description

Separate server and Electron code paths may evolve independently.

## Mitigation

Both host the same Context Engine packages.

Only shell/runtime adapters differ.

Common integration tests run against both.

---

# 112. Risk R-109 — UI Requires Too Much Domain-Specific Code

**Impact:** Medium
**Likelihood:** Medium

## Description

Each plugin may want a custom dashboard.

This destroys generic extensibility.

## Mitigation

Core UI supports ontology-driven generic entity inspection.

Plugins may contribute optional specialized views, but useful operation must not require custom UI.

---

# 113. Risk R-110 — Plugin-Contributed UI Is Unmanageable

**Impact:** Medium
**Likelihood:** Low Initially

## Description

If arbitrary plugin frontend code is allowed, Electron security, compatibility, and UX become difficult.

## Mitigation

Plugin SDK v1 should avoid arbitrary UI injection.

Use registered metadata and generic panels.

Add controlled UI extension model only after necessity is proven.

---

# 114. Risk R-111 — Too Much Architectural Indirection

**Impact:** High
**Likelihood:** Medium

## Description

SourceProvider → Artifact → Observation → Entity → Claim → Concept → View can become cumbersome for simple cases.

Developers may bypass the architecture.

## Mitigation

SDK helpers must make the common case concise.

Example:

```ts
ctx.entity(...)
ctx.edge(...)
```

can generate properly validated candidate structures internally.

Strong abstractions must not imply excessive boilerplate.

---

# 115. Risk R-112 — Too Little Architectural Discipline

**Impact:** Critical
**Likelihood:** Medium

## Description

Under schedule pressure, developers may add direct DB writes, special-case MCP logic, or plugin-specific core behavior.

This gradually destroys the architecture.

## Mitigation

Enforce module boundaries through lint/build tooling.

Examples:

```text
plugin cannot import core-storage
mcp cannot import parser
renderer cannot access sqlite
```

Add architectural tests.

---

# 116. Risk R-113 — Initial Milestones Try to Solve Everything

**Impact:** Critical
**Likelihood:** High

## Description

Because the ultimate vision is exciting, development may attempt:

```text
Figma + runtime + AI + Confluence + graph + DB
```

before reliable source indexing exists.

## Mitigation

Milestone discipline.

The first product must already be excellent at:

```text
filesystem
TypeScript
symbols
relationships
incremental updates
MCP retrieval
```

before expanding aggressively.

---

# 117. Risk R-114 — MVP Is Too Narrow to Validate Architecture

**Impact:** High
**Likelihood:** Medium

## Description

A TypeScript-only MVP may make poor abstractions appear correct.

## Mitigation

Before freezing plugin SDK v1, build at least one source from each category:

```text
filesystem
structured external source
database
UI/framework
```

Example validation set:

```text
TypeScript
React
Prisma/Postgres
Confluence
```

---

# 118. Risk R-115 — No Objective Index Quality Measurement

**Impact:** High
**Likelihood:** Medium

## Description

The team may improve features without knowing whether understanding accuracy improves.

## Mitigation

Create benchmark projects with known answers.

Measure:

* symbol recall;
* relationship precision;
* route matching;
* database matching;
* concept matching;
* Context Pack relevance.

---

# 119. Risk R-116 — Synthetic Benchmarks Are Unrealistic

**Impact:** Medium
**Likelihood:** High

## Description

Toy projects do not represent corporate software complexity.

## Mitigation

Maintain:

1. small deterministic fixtures;
2. medium open-source reference projects;
3. anonymized/internal representative benchmark projects where possible.

---

# 120. Risk R-117 — Graph Correctness Is Hard to Test

**Impact:** High
**Likelihood:** High

## Description

Large graphs are difficult to validate manually.

## Mitigation

Use graph snapshot tests for plugin fixtures.

Test invariants:

```text
no dangling edges
registered entity kinds
registered relationship types
valid evidence refs
deterministic rebuild equality
```

---

# 121. Risk R-118 — Performance Regressions Go Unnoticed

**Impact:** High
**Likelihood:** Medium

## Description

Adding enrichers may gradually turn indexing from minutes into hours.

## Mitigation

CI benchmark suite tracks:

* artifacts/sec;
* entities/sec;
* relationships/sec;
* update latency;
* query latency;
* peak memory.

Regression thresholds should fail builds for severe degradation.

---

# 122. Risk R-119 — Storage Migrations Are Not Tested on Real Scale

**Impact:** High
**Likelihood:** Medium

## Description

Migration that works on a 10 MB test DB may lock a 50 GB real index for hours.

## Mitigation

Maintain generated large-index fixtures for migration benchmarks.

Favor rebuilding derived tables.

---

# 123. Risk R-120 — The Product's Scope Is Hard to Explain

**Impact:** Medium
**Likelihood:** High

## Description

Users may interpret Context Fabric as:

* code search;
* architecture tool;
* RAG;
* MCP server;
* design-system audit;
* knowledge graph.

The actual value may be unclear.

## Mitigation

Maintain one clear product definition:

> Context Fabric builds an evidence-backed model of a software system and serves the right context to humans and agents.

Individual capabilities support that purpose.

---

# 124. Risk R-121 — The Product Becomes a Generic Enterprise Knowledge Graph

**Impact:** Critical
**Likelihood:** Medium

## Description

Because arbitrary sources can be indexed, scope could expand from software-system knowledge into all corporate knowledge.

That changes requirements completely.

## Mitigation

Require every Source and Entity to belong to the logical software project.

General corporate knowledge is only relevant when connected to the system.

---

# 125. Risk R-122 — MCP Consumers Use Knowledge Incorrectly

**Impact:** Medium
**Likelihood:** Medium

## Description

An agent may treat inferred relationships as absolute fact.

## Mitigation

MCP response schemas should include:

```text
confidence
status
provenance
staleness
```

where materially relevant.

Context assembly should mention significant uncertainty.

---

# 126. Risk R-123 — MCP Client Compatibility Differs

**Impact:** Medium
**Likelihood:** High

## Description

Different MCP clients may support different subsets of:

* resources;
* tools;
* transports;
* schemas.

## Mitigation

Maintain a minimal highly compatible tool interface.

Resources and advanced capabilities are additive.

Run compatibility tests against target clients.

---

# 127. Risk R-124 — Entity URLs Become Unstable

**Impact:** Medium
**Likelihood:** Medium

## Description

MCP resources/dashboard deep links may reference internal IDs that change.

## Mitigation

Prefer stable deterministic entity identity for public references.

Support alias/redirect mapping when IDs are superseded.

---

# 128. Risk R-125 — Provenance Costs Too Much Storage

**Impact:** Medium
**Likelihood:** High

## Description

Recording evidence for every edge may produce large storage overhead.

## Mitigation

Deduplicate shared Evidence records or producer executions where beneficial.

Allow relationships to point to grouped extraction evidence.

Do not remove provenance merely for storage efficiency.

---

# 129. Risk R-126 — Provenance Is Technically Present but Useless

**Impact:** High
**Likelihood:** Medium

## Description

Evidence like:

```text
plugin: react@1.3
```

is insufficient.

Users need to know what source location supports the conclusion.

## Mitigation

Important claims require human-readable evidence chains.

Plugin tests should validate evidence presence, not just relationships.

---

# 130. Risk R-127 — Data Correlation Across Sources Uses Unstable Names

**Impact:** High
**Likelihood:** High

## Description

Names change more frequently than semantic identity.

## Mitigation

Resolvers should use multiple signals:

```text
external IDs
schemas
types
paths
runtime links
configuration
names
```

Names alone should rarely establish high-confidence identity.

---

# 131. Risk R-128 — Graph Queries Depend Too Much on Plugin-Specific Kinds

**Impact:** High
**Likelihood:** Medium

## Description

If React and Vue represent concepts differently, generic queries fail.

## Mitigation

Use core semantic kinds alongside plugin-specific detail.

Example:

```text
Entity kind:
  core:component

attributes:
  framework = react
```

rather than always:

```text
react:component
```

---

# 132. Risk R-129 — Query Planner Has Hidden Expensive Operations

**Impact:** Medium
**Likelihood:** Medium

## Description

A simple natural-language query could accidentally launch:

* semantic search;
* large graph traversal;
* AI investigation.

## Mitigation

Query plans should have cost estimates.

Interactive queries have resource budgets.

Expensive investigation is explicitly signaled or scheduled separately.

---

# 133. Risk R-130 — AI Investigation Latency Hurts Interaction

**Impact:** Medium
**Likelihood:** High

## Description

External model calls may take much longer than local search.

## Mitigation

Return deterministic results first where possible.

AI enrichments are optional additions.

Do not make basic MCP lookup wait for enrichment.

---

# 134. Risk R-131 — Concurrent Reindex and Query Produce Inconsistent Results

**Impact:** High
**Likelihood:** Medium

## Description

An MCP query may traverse half-old, half-new graph state during an update.

## Mitigation

Commit candidate batches transactionally.

Use snapshot-consistent reads where practical.

Large multi-stage enrichments may expose explicit index revision numbers.

---

# 135. Risk R-132 — Multiple Sources Disagree About the Same System

**Impact:** High
**Likelihood:** High

## Description

Examples:

```text
OpenAPI says endpoint exists
runtime says 404
code contains implementation
Confluence says deprecated
```

## Mitigation

Conflict is expected and must remain representable.

Source type and freshness should influence resolved interpretation.

Do not flatten contradictions.

---

# 136. Risk R-133 — Deleted Knowledge Lingers

**Impact:** High
**Likelihood:** High

## Description

Stale relationships can survive artifact deletion if downstream derivations are not correctly re-evaluated.

## Mitigation

Deletion propagation is a first-class incremental test case.

Tombstone artifact first.

Invalidate dependent derivations.

Only retain historical knowledge where explicitly intended.

---

# 137. Risk R-134 — Cascading Deletes Remove Valid Shared Knowledge

**Impact:** High
**Likelihood:** Medium

## Description

An entity may have evidence from several artifacts.

Removing one should not delete the entity if others still support it.

## Mitigation

Entities have multiple provenance entries.

Deletion removes support, then recalculates entity validity/confidence.

---

# 138. Risk R-135 — Knowledge Graph Loses Source Location After Refactoring

**Impact:** Medium
**Likelihood:** High

## Description

Stable semantic identity may persist while source location changes.

## Mitigation

Identity and source location remain separate.

Update primary location without changing semantic identity when confidently resolved.

---

# 139. Risk R-136 — Concepts Become Circular Definitions

**Impact:** Medium
**Likelihood:** Medium

## Description

Concept A may be defined through B while B is inferred through A.

## Mitigation

Concept-resolution derivations obey DAG rules even if semantic concept relationships themselves contain cycles.

---

# 140. Risk R-137 — Inconsistent Naming Across Plugins

**Impact:** Medium
**Likelihood:** High

## Description

Different plugins may emit:

```text
postgres
PostgreSQL
postgresql
Postgres
```

as separate technologies.

## Mitigation

Core normalization dictionaries for common global entities.

Resolvers map aliases.

Preserve original source labels as attributes.

---

# 141. Risk R-138 — Core Normalization Becomes a Giant Lookup Table

**Impact:** Medium
**Likelihood:** Medium

## Description

Central canonical-name mapping can grow without bound.

## Mitigation

Normalization registries are extensible through plugins.

Core only owns widely universal identities.

---

# 142. Risk R-139 — Excessive Network Calls During Indexing

**Impact:** Medium
**Likelihood:** High

## Description

External connectors may repeatedly fetch unchanged content.

## Mitigation

Use:

* ETags;
* revisions;
* timestamps;
* fingerprints;
* cached snapshots.

SourceProvider contract supports cheap discovery before fetch.

---

# 143. Risk R-140 — External Source Rate Limits

**Impact:** Medium
**Likelihood:** High

## Description

Confluence, Figma and model providers may throttle requests.

## Mitigation

Per-source rate limits.

Backoff.

Incremental synchronization.

Avoid full refetches unnecessarily.

---

# 144. Risk R-141 — Large Figma Files Are Expensive

**Impact:** Medium
**Likelihood:** High

## Description

Complex Figma files can contain enormous node trees.

## Mitigation

Fetch only relevant node types where provider permits.

Cache snapshots.

Index high-level components before deep descendants.

---

# 145. Risk R-142 — Design Token Extraction Produces Duplicates

**Impact:** Medium
**Likelihood:** High

## Description

The same conceptual token may exist in:

* Figma;
* CSS;
* Tailwind;
* theme JSON.

## Mitigation

Keep source-specific token entities and resolve them to design concepts.

Do not physically merge automatically.

---

# 146. Risk R-143 — Storybook Is Not Representative of Production

**Impact:** Medium
**Likelihood:** High

## Description

Storybook states may not match actual usage.

## Mitigation

Represent:

```text
documented/rendered state
```

separately from:

```text
observed production usage
```

Use both as evidence.

---

# 147. Risk R-144 — Production UI Cannot Be Crawled Reliably

**Impact:** Medium
**Likelihood:** High

## Description

Authentication and stateful navigation may prevent generic crawling.

## Mitigation

Application crawling is plugin/config driven.

Support explicit entry URLs and browser profiles.

Do not require it for design-system intelligence.

---

# 148. Risk R-145 — User-Defined Rules Conflict With Framework Rules

**Impact:** Medium
**Likelihood:** Medium

## Description

Example:

```text
framework infers repository
human says gateway
```

## Mitigation

Conflict remains visible.

Human claim has precedence in resolved mode.

Raw mode exposes both.

---

# 149. Risk R-146 — Human Annotations Become Required for Basic Accuracy

**Impact:** High
**Likelihood:** Medium

## Description

This signals failure of the automatic system.

## Mitigation

Track correction rates per inference type.

Treat high correction frequency as quality metric and engineering issue.

---

# 150. Risk R-147 — Investigation Features Become Chatbot-Centric

**Impact:** Medium
**Likelihood:** Medium

## Description

The system could drift toward generic conversational AI rather than structured software intelligence.

## Mitigation

Investigators return structured:

* entities;
* relationships;
* claims;
* evidence.

Natural-language summaries are secondary.

---

# 151. Risk R-148 — Product Depends on Summaries Rather Than Graph Data

**Impact:** Critical
**Likelihood:** Low

## Description

If architecture understanding is stored mainly as generated prose, it becomes difficult to update or query reliably.

## Mitigation

Summaries are projections.

Canonical knowledge remains structured.

---

# 152. Risk R-149 — Project Boundaries Are Unclear

**Impact:** Medium
**Likelihood:** Medium

## Description

One logical project may depend on shared corporate services not actually owned by it.

Should those be indexed?

## Mitigation

Allow external entities without requiring full source ownership.

Example:

```text
Stripe
CorporateIdentityService
SharedKafka
```

may exist as boundary Entities with partial knowledge.

---

# 153. Risk R-150 — The System Attempts Infinite Transitive Indexing

**Impact:** Critical
**Likelihood:** Medium

## Description

If every dependency and every linked system is recursively indexed, scope becomes unbounded.

## Mitigation

Every Source must be explicitly configured.

Discovery may discover relationships to external entities, but shall not automatically create new Sources without explicit configuration.

---

# 154. Risk Management Process

Risk management shall be continuous rather than a one-time architecture exercise.

Every significant architecture or milestone review should update:

* likelihood;
* impact;
* mitigation status;
* owner;
* observed evidence.

Recommended state model:

```text
identified
mitigating
accepted
resolved
materialized
```

---

# 155. Risk Register Fields

The actual operational risk register should track:

```text
ID
Title
Category
Impact
Likelihood
Priority
Owner
Mitigation
Contingency
Status
Last reviewed
Milestone affected
```

---

# 156. Milestone Risk Gates

Before each major milestone is considered complete, relevant risks should be tested explicitly.

## Milestone 1 Gate

Validate:

* stable identity;
* incremental invalidation;
* TypeScript scale;
* SQLite performance;
* MCP context bounds.

## Milestone 2 Gate

Validate:

* ontology extensibility;
* framework plugin composition;
* architecture inference precision.

## Milestone 3 Gate

Validate:

* source freshness;
* connector failure isolation;
* source caching;
* external API stability.

## Milestone 4 Gate

Validate:

* false concept matches;
* conflict semantics;
* human correction;
* concept explosion.

## Milestone 5 Gate

Validate:

* Figma mapping accuracy;
* screenshot noise;
* rendering reliability;
* design token deduplication.

## Milestone 6 Gate

Validate:

* runtime data volume;
* runtime/static relationship distinction;
* trace retention.

## Milestone 7 Gate

Validate:

* Context Pack recall;
* Context Pack precision;
* MCP token budgets;
* query planner cost.

## Milestone 8 Gate

Validate:

* rule feedback loops;
* stale learned rules;
* knowledge gap noise.

## Milestone 9 Gate

Validate:

* provider variance;
* AI provenance;
* external-data boundaries;
* AI-off operation.

## Milestone 10 Gate

Validate:

* large dataset scale;
* migrations;
* storage cleanup;
* worker recovery;
* headless concurrency.

---

# 157. Architecture Kill Criteria

Some findings should cause immediate architectural reconsideration rather than incremental patching.

Examples:

### Kill criterion A

Incremental and full rebuilds repeatedly produce materially different canonical graphs.

This means invalidation architecture is not trustworthy.

### Kill criterion B

Cross-source identity resolution cannot expose sufficient evidence to distinguish strong and weak mappings.

This means the Concept architecture is inadequate.

### Kill criterion C

Most plugins require direct database access or core modifications.

This means the Plugin SDK is incorrectly designed.

### Kill criterion D

Large real-world projects exceed local-machine resources even with bounded indexing.

This means persistence or execution architecture requires redesign.

### Kill criterion E

Agents perform better using raw filesystem search than Context Packs across representative tasks.

This means retrieval/context architecture is not adding value.

### Kill criterion F

Users cannot determine whether a statement is fact, inference, documentation, AI output, or stale evidence.

This means provenance UX has failed.

---

# 158. Risk Philosophy

Context Fabric should not attempt to eliminate uncertainty.

That is impossible in a system combining static code, dynamic runtime behavior, documentation, design intent, databases, and AI inference.

The goal is instead to make uncertainty **explicit, inspectable, bounded, and correctable**.

The most dangerous failure mode is not:

> The system does not know.

The most dangerous failure mode is:

> The system believes something incorrect and presents it as fact.

Therefore the architecture should favor:

```text
unknown
```

over unjustified certainty,

```text
relationship
```

over destructive merge,

```text
evidence
```

over opaque classification,

and:

```text
proposed
```

over silently accepted inference.

---

# 159. Final Risk Assessment

The project is technically feasible, but the dominant difficulty is not parsing files or serving MCP.

The dominant difficulty is maintaining a coherent and trustworthy representation while information arrives from many sources with different semantics and confidence levels.

The highest-value engineering investments are therefore:

1. robust identity semantics;
2. deterministic provenance;
3. incremental invalidation correctness;
4. plugin isolation;
5. query/context quality;
6. explicit uncertainty;
7. performance benchmarking from early milestones;
8. disciplined scope control.

If those are handled correctly, the remaining complexity is primarily additive engineering.

If they are handled poorly, adding more sources and intelligence will amplify errors faster than it increases understanding.
