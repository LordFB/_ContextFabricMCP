# Requirement Coverage

Audit date: 2026-08-03. The SRS is authoritative; this matrix records the
implementation and executable evidence for every FR/NFR identifier. `Verified`
means local automated or benchmark evidence exists. `Qualified` means the code
and CI coverage exist, but this Windows host cannot supply the final external
platform evidence.

## Functional requirements

| ID | Status | Implementation evidence |
|---|---|---|
| FR-001 | Verified | One `ProjectDescriptor` scopes runtime, storage, plugins, and API; desktop project switching replaces the whole scoped runtime. |
| FR-002 | Verified | User-selectable project root plus explicit bounded dependency roots (`core/config.ts`, desktop Settings, `plugins/dependency-sources.ts`). |
| FR-003 | Verified | `.context-fabric/config.json`, typed configured-source routing, root relocation, safe persistence, and last-root desktop restoration. |
| FR-004 | Verified | Dashboard/core enable, disable, refresh, remove (`core/indexing.ts`, desktop Sources view). |
| FR-005 | Verified | Status, attempts, successes, counts, errors, stale state through `KnowledgeApi.sources`. |
| FR-010 | Verified | Recursive bounded traversal in `FilesystemIndexer`. |
| FR-011 | Verified | Defaults, `.gitignore`, configured ignores, negation handling, and hard exclusions for dotfiles plus agent workspace/runtime-lock state. |
| FR-012 | Verified | SHA-256 file/content fingerprints. |
| FR-013 | Verified | Recursive watcher and single-file update test. |
| FR-014 | Verified | SHA-256 blob store and artifact snapshots. |
| FR-015 | Verified | extractor versions plus artifact/source/full re-index controls. |
| FR-016 | Verified | Text-extension and textual-byte fallback. |
| FR-017 | Verified | `core:opaque` artifacts retain binary snapshots/metadata. |
| FR-020 | Verified | Confluence identity, ancestors, title/body, links, timestamp, source URL, metadata. |
| FR-021 | Verified | Native read-only SQLite and PostgreSQL structural connectors. |
| FR-022 | Verified | Database/schema/table/column/key/constraint/index/view/materialized-view/routine/trigger/comment projections where offered. |
| FR-023 | Verified | Row-data policy is independent and defaults off; schema records expose `rowDataIndexed:false`. |
| FR-024 | Verified | Explicit HTTP/HTTPS document source. |
| FR-025 | Verified | Origin allow-list and `maxPages` bounded crawler. |
| FR-026 | Verified | OpenAPI and GraphQL schema/operation extraction. |
| FR-027 | Verified | Read-only external MCP resource acquisition. |
| FR-028 | Verified | Native Figma file/node provider and external-source path. |
| FR-030 | Verified | Pluggable syntax-aware TypeScript/JavaScript and Python analyzers. |
| FR-031 | Verified | Modules/classes/interfaces/functions/methods/variables/imports/exports/types/inheritance/calls/references. |
| FR-032 | Verified | Compiler-backed TypeScript resolution plus Python syntax analyzer. |
| FR-033 | Verified | Manifests, lock/build/workspace files, imports, source references. |
| FR-034 | Verified | Explicit, bounded, opt-in dependency-source indexing and invalidation test. |
| FR-035 | Verified | Multi-signal framework/technology detection. |
| FR-036 | Verified | Technology entities and claims retain evidence/producers. |
| FR-040 | Verified | `SourceProvider` contract and eight configured provider families. |
| FR-041 | Verified | Validated emitter-based extractor plugins. |
| FR-042 | Verified | Resolver role and TypeScript/domain resolvers. |
| FR-043 | Verified | Enricher role and architecture/design/runtime/domain enrichers. |
| FR-044 | Verified | Investigator role in versioned manifest/host plus saved investigations. |
| FR-045 | Verified | Renderer role, visual-evidence service, and Electron capture renderer. |
| FR-046 | Verified | Per-plugin run records, diagnostics, and failure isolation tests. |
| FR-047 | Verified | API-version manifest validation and compatibility diagnostics. |
| FR-050 | Verified | Namespaced canonical entity registry and stable IDs. |
| FR-051 | Verified | Typed, namespaced, evidence-bearing relationships. |
| FR-052 | Verified | Artifact/observation/entity/relationship/claim/runtime/human evidence model. |
| FR-053 | Verified | Normalized confidence on entities, relations, claims, mappings, rules. |
| FR-054 | Verified | Producer/evidence provenance, normalized multi-artifact projection, survival test. |
| FR-055 | Verified | Persistent conflicts and human resolution. |
| FR-060 | Verified | Cross-layer correlation without name-only entity merging. |
| FR-061 | Verified | Concepts are physically separate from entities. |
| FR-062 | Verified | Typed `concept_mappings` with evidence/method/confidence/state. |
| FR-063 | Verified | Domain resolver and AS-002 evidence. |
| FR-064 | Verified | Evidence-backed architecture-role claims. |
| FR-065 | Verified | Human annotations and independently validated learned rules. |
| FR-070 | Verified | Static `may-call`, routes, imports, data and message edges. |
| FR-071 | Verified | OTel/HAR/Playwright/log/SQL/coverage runtime ingestion. |
| FR-072 | Verified | Probable static and observed runtime edges remain distinguishable. |
| FR-073 | Verified | Retained runtime aggregates and end-to-end flow paths. |
| FR-074 | Verified | Bounded generic `trace` API/MCP/UI query. |
| FR-080 | Verified | React/source/Storybook/Figma component extraction. |
| FR-081 | Verified | Props, variants, states, slots, source and confidence metadata. |
| FR-082 | Verified | CSS/Tailwind/design-token extraction and deduplication. |
| FR-083 | Verified | Storybook index/story ingestion. |
| FR-084 | Verified | Figma file/node/component/variant entities. |
| FR-085 | Verified | Evidence-backed design/code/story mappings; ambiguous matches stay gaps. |
| FR-086 | Verified | PNG screenshot blobs and rendered-state entities. |
| FR-087 | Verified | Viewport/theme/route/story metadata. |
| FR-088 | Verified | Missing/ambiguous/divergent design diagnostics. |
| FR-090 | Verified | Generic annotations target entities, relationships, claims, or concepts. |
| FR-091 | Verified | Canonical/equivalence/ownership/deprecation declarations are stored; core applies known corrections. |
| FR-092 | Verified | Human mappings/claims survive rebuild and supersede conflicting inference. |
| FR-093 | Verified | `component:"human"`, author, timestamps, and human evidence. |
| FR-100 | Verified | Typed, persistent knowledge gaps. |
| FR-101 | Verified | Frequency/confidence/priority/impact-derived quality ordering. |
| FR-102 | Verified | Persistent project-specific learned rules. |
| FR-103 | Verified | Rule origin, evidence, time, confidence, state, review metadata. |
| FR-104 | Verified | Capability-routed providers may propose claims/concepts/relations/rules. |
| FR-105 | Verified | AI source class and provider/model/task/execution provenance. |
| FR-106 | Verified | Grounding evidence is mandatory; AI output remains proposed/conflict-aware. |
| FR-110 | Verified | Capability-oriented provider interface. |
| FR-111 | Verified | Zero or more configured providers; zero-provider acceptance test. |
| FR-112 | Verified | Local/API-key modes plus provider-owned OAuth device login, pending/slow-down handling, refresh, encrypted session persistence, and logout. |
| FR-113 | Verified | Structured output, vision, tool, embedding, streaming, model/context capabilities. |
| FR-114 | Verified | Required-capability filtering before task execution. |
| FR-115 | Verified | Preferred-provider selection in core and dashboard settings. |
| FR-116 | Verified | Global runtime/dashboard disablement; deterministic features remain live. |
| FR-120 | Verified | Indexed artifact text search. |
| FR-121 | Verified | Direct name/qualified-symbol search. |
| FR-122 | Verified | Kind and confidence filters plus typed architecture/domain projections. |
| FR-123 | Verified | Bounded typed graph traversal. |
| FR-124 | Verified | Optional deterministic local embeddings and derived vector blobs. |
| FR-125 | Verified | Lexical/symbol/graph/semantic/concept hybrid planner. |
| FR-126 | Verified | Natural-language terms seed multiple retrieval dimensions/channels. |
| FR-127 | Verified | Confidence and evidence-count bonuses affect Context Pack ranking. |
| FR-128 | Verified | Ready/stale/unavailable source states affect otherwise-equal ranking. |
| FR-130 | Verified | Bounded topic/entity/question Context Packs. |
| FR-131 | Verified | Compact/standard/deep budgets. |
| FR-132 | Verified | Coding/architecture/human consumers. |
| FR-133 | Verified | Artifact references, snapshots, evidence, freshness. |
| FR-134 | Verified | Stable-ID deduplication and bounded selection. |
| FR-140 | Verified | Shared-API MCP server. |
| FR-141 | Verified | Newline-delimited stdio JSON-RPC test. |
| FR-142 | Verified | HTTP JSON-RPC and health test. |
| FR-143 | Verified | Read-only tool/resource surface. |
| FR-144 | Verified | Search, inspect, source, context, architecture, trace. |
| FR-145 | Verified | Stable entity resources. |
| FR-146 | Verified | MCP Context Pack generation. |
| FR-147 | Verified | Evidence/source references in results. |
| FR-148 | Verified | Confidence, status, stale/unresolved/conflict/AI provenance signaling. |
| FR-150 | Verified | Overview covers landscape, freshness, quality, architecture, indexing state. |
| FR-151 | Verified | Universal object browser includes artifacts and extracted knowledge. |
| FR-152 | Verified | Structured inspector: type/metadata/relations/evidence/usages/concepts/confidence/location. |
| FR-153 | Verified | Layered architecture projection. |
| FR-154 | Verified | Domain concepts and technical mappings. |
| FR-155 | Verified | Runtime-flow list and bounded visual path inspection. |
| FR-156 | Verified | Components/Figma/tokens/stories/rendered states/diagnostics. |
| FR-157 | Verified | Database models and graph/domain relations. |
| FR-158 | Verified | Technologies link through inspector to evidence. |
| FR-159 | Verified | One hybrid search/Context Pack interface. |
| FR-160 | Verified | Decomposed quality metrics, gaps, low confidence, stale, conflicts, rules. |
| FR-161 | Verified | Source health view and consistent states/actions. |
| FR-162 | Verified | MCP commands, endpoint, status/policy/tool information. |
| FR-163 | Verified | Provider status, global enablement, preferred selection, OAuth provider configuration, sign-in, and sign-out. |
| FR-170 | Verified | External artifacts store `observed_at`. |
| FR-171 | Verified | Provider revision/version stored and fingerprinted where available. |
| FR-172 | Verified | Source-specific `staleAfterMs` policy. |
| FR-173 | Verified | Mixed freshness is retained, warned, and ranking-adjusted. |
| FR-174 | Verified | Project/source refresh in dashboard and coordinator. |
| FR-180 | Verified | Queued/running/completed/failed job counts and history. |
| FR-181 | Verified | Per-artifact/source/plugin failure isolation tests. |
| FR-182 | Verified | Artifact, source, and complete rebuild operations. |
| FR-183 | Verified | Dashboard extractor/connector diagnostics. |
| FR-184 | Verified | Counts, source breakdown, index bytes, job and stage metrics. |

## Non-functional requirements

| ID | Status | Implementation evidence |
|---|---|---|
| NFR-E01 | Verified | Renderer has no indexing/source access; main/core boundary. |
| NFR-E02 | Verified | Parser workers plus full indexing/enrichment orchestration and isolated dependency/configured-source workers joined before derivation. |
| NFR-E03 | Verified | Sandboxed/context-isolated `.cjs` bridge; GUI assertion smoke. |
| NFR-E04 | Verified | Worker errors are isolated/terminated and persisted as failed operations. |
| NFR-E05 | Verified | Headless watch/MCP services run independently of dashboard interaction; closing the desktop dashboard hides it to the system tray while indexing and MCP continue. |
| NFR-E06 | Verified | Same runtime/coordinator/Knowledge API power desktop and headless modes. |
| NFR-001 | Verified | Watcher/single-file acceptance test. |
| NFR-002 | Verified | p95 gate in tests and full-scale benchmark. |
| NFR-003 | Verified | Full-scale graph p95 benchmark. |
| NFR-004 | Verified | Deterministic Context Pack p95 in full-scale benchmark. |
| NFR-005 | Verified | Background coordinator test proves caller event loop continues; Live graph reads use bounded keyset pages and idle refinement pauses for foreground work. |
| NFR-006 | Verified | Configurable bounded concurrency/resource limits, including 512 MiB dependency and 256 MiB external-source side lanes. |
| NFR-010 | Qualified | Prior core benchmark passed 250k artifacts, 1m entities, and 1m relations; current graph/idle paths pass at 100k artifacts/entities/relations, while the combined current-revision million tier needs a longer phase-separated rerun. |
| NFR-011 | Verified | Single-record update timing, source-scoped invalidation, keyset graph cursors, and durable bounded idle-refinement cursors. |
| NFR-012 | Verified | Database/index bytes in shared operations view. |
| NFR-020 | Verified | Restart persistence test. |
| NFR-021 | Verified | Core transactions, batched ingest, WAL. |
| NFR-022 | Verified | Fingerprint/idempotence and safely restartable jobs. |
| NFR-023 | Verified | Integrity check, corrupt-file recovery, rebuild UI/API. |
| NFR-024 | Verified | Cached snapshots remain usable when external sources fail. |
| NFR-030 | Verified | Versioned plugin-first provider/extractor/resolver/enricher roles. |
| NFR-031 | Verified | Manifest/API compatibility validation. |
| NFR-032 | Verified | Controlled migrations through v16 and persisted-state migration tests. |
| NFR-033 | Verified | Synthetic/source/language/database/runtime/design/reasoning fixtures. |
| NFR-034 | Verified | Incremental-versus-full entity/relationship snapshot equivalence test. |
| NFR-040 | Verified | Structured JSON logger with scoped context. |
| NFR-041 | Verified | Discovery/parsing/extraction/resolution/enrichment/query/queue metrics. |
| NFR-042 | Verified | Claims retain producer and supporting evidence. |
| NFR-050 | Verified | Deterministic tuple-safe stable IDs. |
| NFR-051 | Verified | Repeated indexing is idempotent. |
| NFR-052 | Verified | Multi-artifact provenance merge/survival test. |
| NFR-053 | Verified | Source-scoped tombstones and derived-knowledge propagation. |
| NFR-060 | Verified | Exact symbol test across 100 generated artifacts. |
| NFR-061 | Verified | Search reasons plus Context Pack relevance/confidence/evidence/freshness. |
| NFR-062 | Verified | Semantic projection optional; graph/search work with it disabled. |
| NFR-070 | Verified | Provider-free acceptance and dashboard/MCP operation. |
| NFR-071 | Verified | Provider/model/task/input/execution provenance. |
| NFR-072 | Verified | Evidence required before reasoning execution/persistence. |
| NFR-073 | Verified | Provider failure does not disable deterministic context. |
| NFR-080 | Qualified | Windows Electron 43 smoke passes; PE/ELF/Mach-O packages and their runtime contents are structurally verified; native three-OS package/test CI and Linux GUI smoke are defined but not yet executed in this non-git workspace. |
| NFR-081 | Verified | Separator normalization plus platform-aware case semantics; three-OS tests defined. |
| NFR-082 | Verified | Headless index/watch/MCP modes require no renderer. |
| NFR-S01 | Verified | Passive parsers/read-only catalog and HTTP access; no project execution. |
| NFR-S02 | Verified | Rendering/runtime evidence inputs are explicit configured actions/sources. |
| NFR-S03 | Verified | Project, explicit dependency root, origin allow-list, page/file bounds. |
| NFR-S04 | Verified | MCP exposes no mutation tool. |
| NFR-S05 | Verified | Environment credentials and OS-encrypted OAuth sessions stay outside project config/index records; direct non-persistence test. |

## Acceptance and qualification evidence

- `src/tests/foundation.test.ts` contains direct tests for milestones, invariants,
  AS-001 through AS-010, source controls, optional embeddings, PostgreSQL/Python,
  background orchestration, and multi-source provenance.
- `npm run benchmark:scale -- 100000 100000 100000` qualifies the current Live
  and idle-refinement paths: first page 96.004 ms, cursor-page p95 39.875 ms,
  first refinement 140.610 ms, and steady refinement p95 1.060 ms.
- `npm run benchmark:scale -- 250000 1000000 1000000` is the NFR-010 reference
  qualification for the prior core storage/query path and reports
  graph/search/context p95, RSS, database bytes, WAL, and integrity. The expanded
  current-revision combined million tier remains pending after its four-minute
  end-to-end run timed out before the benchmark emitted phase results.
- `npm run package:matrix` verifies Windows/Linux/macOS x64 package structure,
  executable formats, application contents, and macOS bundle metadata. Its
  manifest distinguishes native Packager output from the unsigned Windows-host
  macOS bundle with materialized framework aliases.
- `.github/workflows/ci.yml` is the outstanding external evidence mechanism for
  NFR-080. Until it runs on actual macOS and Linux hosts, that requirement remains
  deliberately marked `Qualified` rather than `Verified`.
