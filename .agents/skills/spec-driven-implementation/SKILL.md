---
name: spec-driven-implementation
description: Implement a project from a large specification set (requirements/SRS, architecture/TAS, design, risks) without reading thousands of lines every task. Use when implementing, scaffolding, designing, or reviewing code against project specs; when asked where a requirement, interface, type, design token, milestone, or risk is defined; or when a decision must satisfy documented invariants, scope boundaries, or exit criteria. Builds a reusable index.md on first use.
---

# Spec-Driven Implementation

Some projects are specified before they are built — thousands of lines of
requirements, architecture, design language, and risk analysis, written to be
authoritative. The specs are the source of truth, but they are far too large to
re-read per task, and they contain **hard rules that are easy to violate
accidentally**.

This skill is a method for working against such a doc set:

1. **Index once** — survey the docs, write `index.md`, verify every anchor.
2. **Navigate thereafter** — read `index.md`, jump to cited sections, never guess.

The index is the deliverable. Without it, every task re-reads the specs or
invents contracts that are already written down.

## Step 0 — Is there already an index?

```sh
ls .claude/skills/spec-driven-implementation/index.md
```

**If it exists**, read it and go to "Working against the index" below. Trust it,
but treat it as a map, not a substitute — open the cited section before
implementing a contract. If you find it stale or wrong, fix it as you go.

**If not**, build it now (Steps 1–4). Do this once; every later task is cheap.

## Step 1 — Survey

Run the probe from the repo root:

```sh
sh .claude/skills/spec-driven-implementation/probe.sh docs
```

The argument is the docs directory (default `docs`). If specs live elsewhere, or
you don't know yet:

```sh
find . -maxdepth 3 -iname '*.md' -not -path './node_modules/*' | head -40
```

The probe prints six sections: documents and sizes, role scoring, hard rules,
sequence, identified items, and heading counts. Read all six before writing
anything.

## Step 2 — Assign roles

Most spec sets fill four roles. **Match on content, not filename** — an
`SRS.md`, a `PRD.md`, and a `requirements/overview.md` are the same role.

| Role | Owns | Probe signal |
|---|---|---|
| **Requirements** | Scope, functional requirements, milestones, acceptance criteria | `shall`, `requirement`, `scope`, `milestone` |
| **Architecture** | Types, interfaces, storage, pipeline, extension points | `interface`, code fences, `schema`, `persistence` |
| **Design** | Visual system, interaction model, UI structure | `color`, `typography`, `spacing`, `layout` |
| **Risks** | Catalogued risks, mitigations, kill criteria | `risk`, `mitigation`, `contingency`, `impact` |

Role scoring is a hint, not an answer — a risk register discusses architecture
heavily and will score high on both. The **dominant** column wins. Confirm with
the document's own title from probe section 1.

Handle reality:

- **Fewer than four docs** — record which roles are absent. Missing risks means
  no documented kill criteria; missing design means UI decisions are yours to
  make and flag.
- **More than four** — extras (glossary, ADRs, API reference) get their own index
  rows. Don't force them into the four roles.
- **One doc, several roles** — index by section range rather than by file.
- **Empty or stub files** — say so explicitly in the index. A 0-line file that
  looks authoritative is a trap for the next agent.

## Step 3 — Write index.md

Create `.claude/skills/spec-driven-implementation/index.md` with these sections.
Order matters: it runs from "rules you must not break" to "where things live."

**1. Documents** — table of path, line count, role, one-line scope. Flag stubs.

**2. Non-negotiables** — the hard rules, quoted or tightly paraphrased, each with
its anchor. Pull from probe section 3. Lead with the ones an implementer would
plausibly violate by accident — collapsing two distinct model layers, treating an
optional dependency as required, putting logic in a layer specified to have none.
**Check every document**: more than one may declare invariants, and they may not
agree. If they conflict, say so rather than silently picking one.

**3. Core model** — the central data/domain model, plus a concept → anchor lookup
table. This is the most-consulted part of the index; make it dense.

**4. Extension points / interfaces** — every interface an implementer must
satisfy, with anchors. Point at worked examples in the spec if they exist; a
reader should start from those rather than inventing shapes.

**5. Subsystem anchors** — storage, pipeline, scheduling, search, UI, whatever
this project has. Terse: name → anchor.

**6. Decision → risk routing** — a table mapping "working on X" to the risk IDs
to read *first*. This is the highest-value section and the one most often
skipped. Include paired opposing risks (too generic / too specific) together —
they define a corridor, and reading one alone pushes you into the other.
End with kill criteria: findings that should stop work and trigger a
conversation, not a patch.

**7. Sequence** — milestones/phases in order, with exit criteria for the current
and next one spelled out. Note where acceptance scenarios live; those are the
real definition of done.

**8. Gotchas** — traps found while indexing. Always check for these:
  - ID numbers offset from section numbers (`R-001` living in `§4`)
  - Heading numbers reused across documents (`§14` meaning two different things)
  - Stale claims ("doc X is empty" after it was filled)
  - Terms with a specific spec meaning that differs from common usage
  - Whether the repo is under version control

Cite as `<Doc> §N` — heading numbers survive edits that shift line numbers. Add
`file.md:LINE` links for anchors you expect to be followed often.

## Step 4 — Verify before trusting

**Every anchor you write must resolve.** An index with three wrong pointers is
worse than none, because it gets trusted.

```sh
# Sections cited from one doc:
grep -nE '^#{1,2} (4|27|42)\. ' docs/TAS.md

# All cited IDs exist (adjust prefix/pattern):
for r in R-001 R-013 R-034; do
  grep -q "$r" docs/Risks.md || echo "MISSING: $r"
done

# Relative paths resolve from the skill directory:
cd .claude/skills/spec-driven-implementation
for p in ../../../docs/*.md; do [ -f "$p" ] && echo "OK $p" || echo "BAD $p"; done
```

Fix every mismatch before finishing. Then confirm the skill is discoverable:

```sh
grep -m1 '^description:' .claude/skills/spec-driven-implementation/SKILL.md
```

## Working against the index

Once `index.md` exists:

1. **Read the non-negotiables first.** Every time. They are short and they are
   what silent violations look like.
2. **Check scope before adding capability.** In-scope and out-of-scope sections
   exist precisely because scope creep was anticipated.
3. **Read the risk before choosing an approach.** Use the routing table. A
   documented risk usually carries a mitigation — that mitigation is the intended
   design, and rediscovering it costs more than reading it.
4. **Cite the section in code and PRs** — `// per TAS §42 Extractor`. Keeps drift
   visible and tells the next reader where the contract lives.
5. **Follow the sequence.** Each milestone's exit criteria are the acceptance
   test for the next. Skipping ahead builds on unvalidated foundations.
6. **The spec wins over intuition.** These documents encode deliberate positions.
   If one seems wrong, raise it — don't silently deviate.
7. **Surface gaps, don't fill them.** Spec sets at v0.x have holes and
   contradictions. Inventing a resolution and implementing it buries a decision
   the user should make.
8. **Update the index when it drifts.** Sections renumber. If a pointer is stale,
   fix it in the same commit as the code that found it.

## Gotchas

- **The probe scores roles, it doesn't decide them.** A risk register scoring
  high on architecture is normal. Read titles; use judgement.
- **Multiple documents may define "invariants."** The probe's hard-rule sweep
  catches all of them. A hand-written index typically catches one — this is the
  single most common indexing miss.
- **ID numbers ≠ section numbers.** Near-universal in spec sets: risk `R-001`
  sits in section `§4` because front matter occupies `§1–3`. Never compute one
  from the other; grep for the literal ID.
- **ID numbering is often sparse.** 128 requirements can run `FR-001`…`FR-184`
  with gaps. Never write a range like "FR-001…FR-128" from a count — get the
  real maximum with `grep -ohE 'FR-[0-9]+' | sort -u | tail -1`.
- **Beware prefix collisions when counting.** `grep -c 'FR-'` also matches
  `NFR-`. Anchor the pattern (`(^|[^N])FR-`) or the counts silently merge.
- **Top-level numbering is per-document.** `§14` in the architecture doc and
  `§14` in the requirements doc are unrelated. Always name the document.
- **Line numbers rot, heading numbers mostly don't.** Prefer `§N`. Where you do
  cite lines, expect to re-verify after doc edits.
- **`grep -c` counts matching *lines*, not matches.** Fine for scoring, wrong if
  you need true occurrence counts.
- **Specs describe an intended system, not an existing one.** If the repo has no
  source yet, the docs are a plan. Don't let confident prose imply working code —
  check `ls` before claiming anything is implemented.
- **Run the probe from the repo root.** Paths in output are relative to the
  working directory; running elsewhere yields anchors that don't resolve.

## Files

```
.claude/skills/spec-driven-implementation/
  SKILL.md    ← this file: the portable method
  probe.sh    ← doc-set survey; regenerate index.md material anytime
  index.md    ← project-specific, written on first use (Step 3)
```

`SKILL.md` and `probe.sh` are portable — copy them into any spec-driven repo.
`index.md` is project-specific; delete it when copying and re-run Steps 1–4.
