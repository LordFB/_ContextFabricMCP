# Context Fabric specification index

This index maps the authoritative documents without replacing them. Anchors use
numbered headings because line numbers move as the specifications evolve.

## 1. Documents

| Path | Lines | Role | Scope |
|---|---:|---|---|
| `../../../docs/SRS.md` | 2,496 | Requirements | Product principles, scope, 175 FR/NFR requirements, milestones, acceptance scenarios. |
| `../../../docs/TAS.md` | 4,170 | Architecture | Canonical types, persistence, pipeline, SDK interfaces, eventing, invariants, implementation order. |
| `../../../docs/Design.md` | 2,966 | Design | Desktop information architecture, graph grammar, motion, tokens, accessibility, review rules. |
| `../../../docs/Risks.md` | 4,186 | Risks | 154 numbered risks, mitigations, validation strategy, and architecture kill criteria. |
| `../../../docs/RequirementCoverage.md` | 208 | Audit | Requirement-by-requirement implementation/evidence status; SRS remains authoritative. |
| `../../../docs/ImplementationStatus.md` | 61 | Status | Current implementation, verified gates, platform qualification, and benchmark results. |

## 2. Non-negotiables

- Observable facts remain separate from inference; inference retains provenance,
  evidence, confidence, producer, time, and source revision (SRS §3.1).
- All sources contribute to one project identity universe (SRS §3.2); external
  systems are read-only while Context Fabric may update its own index and
  knowledge (SRS §3.3).
- The deterministic system, graph traversal, and MCP operation work without AI;
  uncertainty is never silently promoted to fact (SRS §§3.4, 3.6).
- Renderer code never performs indexing/source access and reaches privileged
  Electron APIs only through the application bridge (SRS §14).
- The dashboard and MCP consume the same reusable Knowledge API rather than
  querying storage directly (SRS §18; TAS §142 invariant 18).
- Plugins propose candidates; Core owns persistence, validation, scheduling, and
  lifecycle. Plugins never receive unrestricted writes (TAS §§142–143).
- Artifacts, observations, entities, claims, and concepts remain distinct; name
  equality never merges cross-system entities (TAS §§4, 142–143).
- The semantic project graph and derivation/invalidation graph remain separate
  (TAS §§29, 142–143).
- Search/visual projections are disposable derived state and must point back to
  canonical knowledge (TAS §81; Risks §71 / R-068).
- Bulk paths are streamed/batched with bounded queues (TAS §117). Large graph UI
  queries stay bounded and render progressively; the renderer is not sent a
  single uncontrolled full-graph payload (Risks §17 / R-014).
- Graph views stay curated and purposeful, retain epistemic edge styling, and do
  not become raw hairballs or decorative animation (Design §§23–26, 43–45, 101;
  Risks §56 / R-053).

## 3. Core model

| Concept | Authoritative anchor |
|---|---|
| Project/source/artifact | SRS §§3.2, 6; TAS §§7–10 |
| Observation/evidence/producer | SRS §§3.1, 6; TAS §§11–13 |
| Entity/identity/provenance/lifecycle | TAS §§14–17, 68–74 |
| Semantic relationship | SRS §9.6; TAS §18 |
| Claim/conflict/precedence | TAS §§19–20, 107–112 |
| Concept/domain mapping | TAS §21, §§105–106 |
| Annotation/gap/learned rule | TAS §§22–24 |
| Runtime observation/flow | TAS §§25, 126–127 |
| Knowledge reference/time/version | TAS §§26–28 |
| Derivation dependency | TAS §29 (not a semantic relationship) |
| Context Pack | SRS §9.14; TAS §84 |

## 4. Extension points and interfaces

| Interface | Anchor |
|---|---|
| Shared Knowledge API | SRS §18; TAS §134 |
| Plugin base/lifecycle/services | TAS §§30–37 |
| Source provider and watch events | TAS §§38–41 |
| Extractor/result/determinism | TAS §§42–44; worked example §128 |
| Resolver/result/matching | TAS §§45–48; examples §§130–131 |
| Enricher | TAS §§49–50; example §129 |
| Investigator | TAS §§51–53; example §132 |
| Renderer evidence interface | TAS §§54–55 |
| Reasoning provider | TAS §§56–59 |
| Candidate records/selectors | TAS §§70–75 |
| Event/subscription/backpressure | TAS §§115–117 |

## 5. Subsystem anchors

| Subsystem | Anchor |
|---|---|
| Incremental pipeline/invalidation | SRS §8, §9.17; TAS §§76–80 |
| Storage/transactions/deduplication | SRS §13; TAS §§86–92 |
| Graph storage and indexes | TAS §87 |
| Search/embedding/query/context | SRS §§9.13–9.14; TAS §§81–84 |
| Scheduler/workers/failure | TAS §§62–66, 117–121 |
| Desktop boundary | SRS §14; Risks §16 / R-013 |
| Dashboard | SRS §9.16; Design §§15–22, 102 |
| Graph visuals and interaction | Design §§23–26, 44–48, 85, 101–104 |
| Performance/scalability | SRS §§15.1–15.2 |
| Packaging/portability | SRS §§15.9, 14; Risks §§109–111 |

## 6. Decision-to-risk routing

| Working on | Read first |
|---|---|
| Incremental graph updates | Risks §§10–12 / R-007–R-009, §134 / R-131, §136 / R-133 |
| Large graph queries/rendering | Risks §13 / R-010, §15 / R-012, §17 / R-014, §56 / R-053, §120 / R-117 |
| Query performance projections | Risks §71 / R-068 and TAS §81 |
| Electron integration | Risks §16 / R-013, §§109–111 / R-106–R-108 |
| Plugin or ontology changes | Risks §6 / R-003, §8 / R-005, §67 / R-064 |
| Retrieval/context sizing | Risks §§37–40 / R-034–R-037 |
| Provenance/confidence UI | Risks §4 / R-001, §5 / R-002, §157 criterion F |
| Benchmarking | Risks §§120–121 / R-117–R-118; SRS §§15.1–15.2 |

Stop and reconsider architecture if any Risks §157 kill criterion holds:
incremental/full graphs diverge; identity evidence cannot distinguish mapping
strength; plugins need direct DB/core modification; bounded large projects exceed
local resources; Context Packs underperform raw search; or provenance state is
not understandable.

## 7. Sequence

SRS §21 orders M0 foundation, M1 filesystem/MCP, M2 topology, M3 sources,
M4 identity, M5 design, M6 runtime, M7 context, M8 self-improvement, M9 optional
AI, and M10 hardening. SRS §22 groups these as Useful, Connected, Deep, Adaptive.
Acceptance scenarios are in SRS §25. `ImplementationStatus.md` reports M0–M10
implemented and 49 tests passing; `RequirementCoverage.md` is the detailed audit.
The current qualification gaps are the expanded current-revision NFR-010
million-entity rerun and NFR-080 runtime evidence on native macOS/Linux.

For graph UI work, current exit criteria are: preserve bounded Knowledge API
reads, renderer responsiveness during indexing (NFR-005), million-scale project
architecture (NFR-010), incremental cost proportional to affected knowledge
(NFR-011), stable graph motion (Design §45), and observed/static distinction
(SRS M6; Design §25).

## 8. Gotchas

- Risk numbers do not equal section numbers: R-014 is Risks §17 and R-053 is §56.
- Numbered sections repeat across SRS, TAS, Design, and Risks; always name the doc.
- “Graph” can mean semantic graph, derivation DAG, or disposable UI/query
  projection. They are not interchangeable.
- “Bounded” is a product invariant, not merely a Context Pack size setting.
- A library that can draw millions does not authorize an uncontrolled full graph
  transfer; page/delta delivery and curated working sets are still required.
- `ImplementationStatus.md` is dated 2026-08-03 and may drift after new changes.
- This workspace contains `.git`, but some shells reject its ownership as unsafe;
  use a command-scoped `safe.directory` override for read-only inspection and do
  not claim commit/CI state without checking it.
