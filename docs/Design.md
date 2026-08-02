# Context Fabric Design Language

## Product Coherence, Visual System, Interaction Model & UI Architecture

**Document version:** 0.1
**Status:** Design Baseline
**Applies to:** Electron desktop application, headless admin surfaces, embedded diagrams, MCP documentation, diagnostics, setup flows, generated reports
**Primary product character:** Dense, technical, calm, inspectable, evidence-first

---

# 1. Purpose

Context Fabric is a complex technical product.

It contains:

* source exploration;
* architecture graphs;
* search;
* domain models;
* runtime flows;
* design-system intelligence;
* database inspection;
* source health;
* AI-assisted inference;
* diagnostics;
* MCP configuration;
* annotations;
* knowledge quality.

Without a strict design language, these capabilities will quickly feel like separate tools living inside one shell.

The design system must therefore solve two problems simultaneously:

1. make large amounts of technical information understandable;
2. make every part of Context Fabric feel like one coherent product.

The guiding principle is:

> **Complex information, calmly presented.**

Context Fabric should feel more like an excellent engineering instrument than a generic SaaS dashboard.

---

# 2. Product Character

The UI should communicate:

* precision;
* depth;
* reliability;
* restraint;
* technical competence;
* inspectability;
* calm confidence.

It should not feel:

* playful;
* decorative;
* futuristic for its own sake;
* "AI-themed";
* overly corporate;
* marketing-heavy;
* gamified;
* visually noisy.

The ideal emotional character is:

```text
GitHub
+
Linear
+
excellent database tooling
+
an architecture workbench
+
a professional IDE inspector
```

without directly imitating any one of them.

---

# 3. Design Principles

## 3.1 Information is the interface

The product exists to reveal structure.

Decoration must never compete with:

* relationships;
* source evidence;
* hierarchy;
* confidence;
* provenance;
* state.

Whitespace, typography and contrast should primarily organize information.

---

## 3.2 Dense, not cramped

Context Fabric is an expert tool.

It should display more information than a conventional SaaS dashboard.

But density must remain structured.

Good density:

```text
Name          Type        Source         Confidence
Customer      Concept     7 sources      High
```

Bad density:

```text
dozens of unrelated chips
multiple border boxes
unnecessary icons
decorative metadata
```

Density comes from hierarchy and alignment, not compression alone.

---

## 3.3 Evidence is always reachable

Every important conclusion should visually imply:

> You can inspect why this is true.

Architecture relationships, AI classifications, design mappings and inferred concepts should never appear as unexplained magic.

Evidence is a first-class interaction.

---

## 3.4 Uncertainty is part of the visual language

Context Fabric must clearly distinguish:

```text
Observed
Resolved
Inferred
Proposed
Conflicted
Stale
Unknown
```

without turning every screen into warning-colored chaos.

The UI needs one consistent semantic vocabulary for certainty.

---

## 3.5 Progressive disclosure

The default view shows the useful answer.

Secondary detail appears when requested.

Example:

```text
CustomerRepository
Repository · 94% confidence
```

then expansion reveals:

```text
Evidence
- imports PrismaClient
- called by CustomerService
- no UI imports
- matches project repository naming rule
```

Never make users parse all evidence before they can understand the result.

---

## 3.6 Spatial consistency

The same kind of thing should appear in the same place.

Recommended universal panel structure:

```text
┌───────────────────────────────────────┐
│ Object identity                      │
│ Name / type / status                 │
├───────────────────────────────────────┤
│ Primary content                      │
│                                       │
├───────────────────────────────────────┤
│ Evidence / metadata / relationships   │
└───────────────────────────────────────┘
```

Inspectors should behave similarly across:

* files;
* symbols;
* routes;
* database tables;
* Figma components;
* concepts;
* claims;
* sources.

---

# 4. Primary Visual Concept

The visual language should derive from the idea of a **fabric of connected evidence**.

This should influence structure subtly, not become decorative branding.

Core visual motifs:

* nodes;
* edges;
* layers;
* references;
* paths;
* evidence stacks;
* semantic grouping.

The UI should generally use:

* flat surfaces;
* subtle borders;
* restrained elevation;
* strong alignment;
* semantic highlighting;
* thin graph edges;
* compact metadata.

Avoid excessive floating cards.

---

# 5. Color Philosophy

Color should encode meaning rather than decoration.

The base UI should remain largely neutral.

Suggested structure:

```text
Neutral palette
  80–90% of the interface

Accent
  active selection / interaction

Semantic colors
  status and knowledge states only

Entity colors
  limited category differentiation
```

Do not create a rainbow ontology where every entity type has a unique saturated color.

---

# 6. Base Theme

Context Fabric should support:

* dark;
* light;
* system theme.

Dark mode should be treated as a first-class engineering environment rather than an inversion of light mode.

Recommended character:

## Dark

* deep neutral background;
* slightly elevated working surfaces;
* restrained borders;
* high-legibility text;
* low-glare contrast.

## Light

* off-white rather than pure white;
* soft neutral separators;
* dark neutral text;
* restrained surface elevation.

Pure black and pure white should rarely be used as large surfaces.

---

# 7. Semantic Color Model

Semantic meaning must remain consistent globally.

Recommended semantic classes:

### Accent

Used for:

* active navigation;
* selected entities;
* interactive focus;
* primary actions.

One primary accent only.

---

### Positive / Verified

Used sparingly for:

* verified knowledge;
* successful source sync;
* passing diagnostics.

---

### Warning / Uncertain

Used for:

* low confidence;
* stale information;
* incomplete evidence;
* partial mappings.

---

### Negative / Conflict

Used for:

* errors;
* conflicting claims;
* source failures;
* invalid state.

---

### Informational / Derived

Used for:

* inference;
* generated relationships;
* derived information.

---

### Proposed / AI

AI-generated knowledge should have a visually distinct but restrained treatment.

It should not use flashy "AI gradient" styling.

A subtle semantic indicator is enough:

```text
AI proposed
Claude · 87%
```

The design should communicate provenance, not novelty.

---

# 8. Knowledge-State Visual Grammar

This should be one of the most rigid rules in the product.

| State          | Meaning                                      | Visual treatment              |
| -------------- | -------------------------------------------- | ----------------------------- |
| Observed       | Direct deterministic evidence                | Normal/high-confidence state  |
| Resolved       | Multiple facts successfully correlated       | Normal with resolution marker |
| Inferred       | Derived from evidence                        | Subtle derived indicator      |
| Human verified | Explicit human knowledge                     | Strong verification marker    |
| AI proposed    | Model-generated suggestion                   | Proposed marker               |
| Stale          | Evidence may no longer reflect current state | Muted warning                 |
| Conflicted     | Active evidence disagrees                    | Conflict marker               |
| Unknown        | System cannot determine                      | Neutral incomplete state      |

These same states should appear identically in:

* tables;
* graph edges;
* inspectors;
* Context Pack views;
* knowledge-quality screens.

---

# 9. Typography

Typography must optimize for technical scanning.

Use two families:

```text
UI sans
Monospace
```

## UI sans

Used for:

* navigation;
* headings;
* labels;
* prose;
* metadata.

Character:

* neutral;
* high legibility;
* low personality;
* strong numeral support.

## Monospace

Used for:

* filenames;
* symbols;
* paths;
* routes;
* code;
* SQL;
* configuration values;
* IDs where visible.

Monospace should not be used for every technical label.

Example:

```text
CustomerService              UI sans
src/customer/service.ts      monospace
getCustomer(id)              monospace
Repository                   UI sans
```

---

# 10. Type Scale

The interface should use a deliberately narrow type scale.

Example hierarchy:

```text
12  supporting metadata
13  compact table/body
14  default UI/body
16  section heading
20  inspector/page title
28  major project heading
```

Avoid giant dashboard headings.

Context Fabric is an operational tool, not a landing page.

---

# 11. Font Weight

Use weight to establish hierarchy before size.

Recommended:

```text
Regular      normal content
Medium       labels / selected states
Semibold     section titles
Bold         rare
```

Avoid large quantities of bold technical text.

---

# 12. Spacing System

Use a strict spacing scale.

Recommended base:

```text
4
8
12
16
24
32
48
```

Do not invent arbitrary local spacing.

Compact UI elements can use 4–8px spacing.

Major structural areas should use 16–32px.

---

# 13. Radius

Context Fabric should not look excessively soft.

Recommended:

```text
small controls     4–6px
panels             6–8px
dialogs            8–10px
```

Avoid pill-shaped containers except:

* tags;
* status;
* compact filters.

Buttons should generally not look like capsules.

---

# 14. Borders

Borders are an important organizing primitive.

Use thin neutral separators frequently instead of card shadows.

Preferred:

```text
1px subtle border
```

Use elevation only when surfaces genuinely overlap:

* menus;
* popovers;
* dialogs;
* floating graph controls.

---

# 15. Layout Architecture

The desktop shell should remain highly stable.

Recommended structure:

```text
┌────────────────────────────────────────────────────────────┐
│ Top Bar                                                    │
├──────────┬─────────────────────────────────┬───────────────┤
│          │                                 │               │
│ Primary  │          Main Workspace         │   Inspector   │
│ Nav      │                                 │               │
│          │                                 │               │
├──────────┴─────────────────────────────────┴───────────────┤
│ Optional status / indexing activity                        │
└────────────────────────────────────────────────────────────┘
```

---

# 16. Primary Navigation

The first version should resist exposing every technical subsystem as a separate top-level destination.

Recommended top-level navigation:

```text
Overview
Explore
Search
Architecture
Quality
Sources
```

Secondary views appear contextually.

Examples:

```text
Architecture
  Domains
  Flows
  APIs
  Data
  Design System
  Infrastructure
```

This reduces navigation overload.

---

# 17. Overview

The Overview should answer:

> What is this system, and what does Context Fabric currently understand about it?

Recommended structure:

```text
Project identity

Applications
Domains
Technologies
External systems
Data systems

Knowledge quality
Source freshness
Recent indexing activity
```

Overview should not become a KPI dashboard.

Avoid meaningless cards such as:

```text
Entities: 2,431,285
Relationships: 7,812,991
```

unless the numbers are diagnostically useful.

---

# 18. Explore

Explore is the universal object browser.

It should support multiple trees/projections:

```text
Files
Packages
Domains
Components
Endpoints
Database
Concepts
```

The left pane selects an object.

The main pane provides contextual visualization.

The right inspector shows evidence and metadata.

This becomes the product's "workbench."

---

# 19. Inspector Pattern

Every inspectable object should use the same skeleton.

## Header

```text
CustomerRepository

Class · TypeScript
Repository · 94% inferred
```

Actions:

```text
Open source
Trace
Find usages
Context
```

## Summary

Key information relevant to that entity type.

## Relationships

Grouped:

```text
Calls
Called by
Uses
Writes to
Represents
Documented by
```

## Evidence

Source-backed reasoning.

## Metadata

Lower-value technical details.

Consistency here will make the entire application feel learnable.

---

# 20. Tables

Tables will be one of the dominant UI primitives.

Requirements:

* compact rows;
* clear column alignment;
* sticky headers;
* keyboard navigation;
* sortable columns;
* filterable fields;
* row virtualization;
* resizable columns.

Do not place every value inside a chip.

Example:

```text
NAME                 TYPE       ROLE          CONFIDENCE
CustomerRepository   Class      Repository    94%
InvoiceGateway       Class      Gateway       87%
Button               Component  Primitive     Verified
```

Only use status chips where the status itself benefits from shape.

---

# 21. Entity Identity Presentation

Entity identity should be visually predictable.

Preferred pattern:

```text
Icon   CustomerService
       Class · TypeScript
       src/customer/service.ts
```

Names should dominate.

Kinds are secondary.

Paths and implementation details are tertiary.

---

# 22. Icons

Icons should support recognition, not decorate every label.

Use a coherent single icon family.

Core icons:

* file;
* directory;
* package;
* class;
* function;
* component;
* route;
* database;
* table;
* concept;
* documentation;
* Figma;
* external system;
* source;
* claim;
* warning.

Avoid assigning separate custom icons to every framework.

Framework logos may appear in technology screens but not dominate the product language.

---

# 23. Graph Language

Graph rendering needs its own design system.

Without strict rules, every architecture screen will become inconsistent.

## Nodes

Node shape should primarily encode entity family.

Recommended:

```text
rounded rectangle     concrete technical entity
rectangle/group       package/application/system
circle or compact node concept/domain entity
document shape        documentation artifact
```

Do not use many exotic shapes.

---

# 24. Graph Node Content

Default node:

```text
┌──────────────────────────┐
│ CustomerService          │
│ Service · TypeScript     │
└──────────────────────────┘
```

Selected:

```text
┌──────────────────────────┐
│ CustomerService          │
│ Service · TypeScript     │
│ 18 relationships         │
└──────────────────────────┘
```

Graph nodes must stay concise.

Detailed metadata belongs in the inspector.

---

# 25. Graph Edge Grammar

Line style should encode epistemic meaning.

Example:

```text
solid        observed/direct
dashed       inferred
dotted       proposed/weak
```

Line weight may indicate emphasis, not confidence.

Direction arrow indicates relationship direction.

Labels remain concise:

```text
calls
writes
renders
represents
```

---

# 26. Runtime Flow Presentation

Runtime traces should favor left-to-right progression.

Example:

```text
UI
│
▼
Hook
│
▼
API client
│
▼
Endpoint
│
▼
Service
│
▼
Database
```

On wide screens:

```text
UI → Client → API → Service → Repository → DB → Event → Worker
```

Observed and static paths must remain visually distinguishable.

---

# 27. Domain View

Domain concepts should appear calmer and more abstract than implementation nodes.

Example:

```text
               Customer
                  │
       ┌──────────┼──────────┐
       │          │          │
    UI model   REST model   DB model
```

The visual hierarchy should make it obvious that:

```text
Customer
```

is semantic,

while:

```text
CustomerDTO
```

is implementation.

---

# 28. Evidence UI

Evidence should use one reusable component throughout the product.

Example:

```text
Why does Context Fabric believe this?

✓ CustomerRepository imports PrismaClient
  src/customer/repository.ts:4

✓ Called by CustomerService
  src/customer/service.ts:31

~ Matches project repository convention
  learned rule: *Repository
```

Direct evidence and inferred evidence should visually differ.

---

# 29. Provenance UI

Compact provenance format:

```text
Observed · TypeScript extractor
Resolved · Prisma resolver
Inferred · Architecture analyzer
Proposed · Claude
Verified · Jane Doe
```

This format should appear everywhere the user might reasonably question a conclusion.

---

# 30. Confidence Presentation

Avoid presenting confidence as false precision everywhere.

Preferred:

```text
High
Medium
Low
```

with numeric score available on hover/details.

Technical/diagnostic views may expose:

```text
0.94
```

Default human-facing inspector:

```text
High confidence
```

---

# 31. Knowledge Quality Language

Knowledge Quality must avoid gamification.

Do not use:

```text
94% AWESOME!
```

Prefer:

```text
Knowledge coverage

Symbol resolution        96%
Database mappings        91%
Design mappings          74%
Runtime linkage          48%
```

Unresolved information should be treated as work to inspect, not failure.

---

# 32. Search Experience

Search should be one of the strongest interactions.

Universal shortcut:

```text
Cmd/Ctrl + K
```

or equivalent search-first entry.

Search supports:

```text
CustomerRepository
"cancel subscription"
type:component Button
uses:Stripe
writes:customers.status
```

The UI should not force users to decide between lexical, semantic or graph search first.

The engine chooses.

---

# 33. Search Results

Results should group by meaningful category.

Example:

```text
Best match

CustomerRepository
Class · src/customer/repository.ts


Related symbols

CustomerService
getCustomer
CustomerDTO


Domain

Customer


Documentation

Customer Management
Confluence


Database

customers
public.customers
```

This demonstrates the product's cross-layer intelligence immediately.

---

# 34. Search Highlighting

Highlight matched text carefully.

Do not color entire rows.

The search result should preserve hierarchy:

```text
CustomerRepository
```

with the matching substring emphasized.

Semantic matches should not fake literal highlights.

They may show:

```text
Semantic match
```

in metadata.

---

# 35. Command Palette

A global command palette should allow:

```text
Go to symbol
Go to source
Open domain
Trace entity
Generate context
Refresh source
Open settings
```

This should use the same search infrastructure where possible.

---

# 36. Context Pack UI

Context Packs should visually resemble curated technical dossiers.

Recommended structure:

```text
Subscription Cancellation

Summary

Entry points
Implementation
Data
Events
Tests
Documentation
Design
Unresolved
```

Every item links to its source entity.

The UI should reveal why each item was included.

---

# 37. Source Screens

Source configuration is operational, not conceptual.

The design should reflect that.

Example:

```text
Confluence
Connected

Last sync          12 min ago
Artifacts          482
Freshness          Current
Errors             0
```

Actions:

```text
Refresh
Configure
Disable
```

Avoid excessive visual branding for each connector.

---

# 38. Source Health

Use a consistent state system:

```text
Connected
Syncing
Stale
Unavailable
Authentication required
Disabled
```

These same words should appear in:

* source cards;
* overview;
* diagnostics;
* tooltips.

Terminology must not drift.

---

# 39. Setup Experience

Initial setup should be progressive.

Recommended sequence:

```text
1. Choose project roots
2. Index local project
3. Explore initial understanding
4. Add external sources
5. Optional AI providers
```

Do not demand configuration of Confluence, Figma, databases and AI before the user can see value.

The first useful result should come from local source indexing.

---

# 40. Empty States

Empty states should explain what information is missing.

Good:

```text
No runtime evidence indexed

Add OpenTelemetry, HAR, Playwright traces,
or runtime logs to distinguish observed
execution from static possibilities.
```

Bad:

```text
Nothing here yet 🚀
```

---

# 41. Error States

Errors should be technical and actionable.

Preferred:

```text
PostgreSQL introspection failed

Connection succeeded, but schema metadata
could not be read.

Permission denied for information_schema.tables

Retry
Open source settings
View details
```

Avoid vague:

```text
Something went wrong.
```

---

# 42. Loading States

Indexing may take significant time.

Use meaningful progressive state:

```text
Indexing TypeScript
14,829 / 23,174 artifacts

Resolving symbols
8,120 complete

Available now:
Search
File explorer
Basic symbols
```

The product should become useful incrementally.

Do not block the entire UI behind a global spinner.

---

# 43. Background Activity

A subtle persistent indicator should communicate background work.

Example:

```text
Indexing · 4 jobs
```

Clicking opens activity.

Avoid constant animated visual noise.

---

# 44. Motion

Motion should clarify state transitions.

Use motion for:

* panel opening;
* graph expansion;
* node tracing;
* list insertion;
* inspector change;
* source status transitions.

Avoid:

* decorative looping animation;
* excessive spring effects;
* animated gradients;
* dramatic page transitions.

Recommended durations:

```text
100–150 ms controls
150–220 ms panels
200–300 ms graph transitions
```

---

# 45. Graph Motion

Graph transitions are especially important.

When expanding a node:

1. existing nodes remain spatially stable;
2. new nodes appear around the selected node;
3. edges animate subtly;
4. camera movement is minimal.

Never completely rearrange the graph after every interaction.

Spatial memory is valuable.

---

# 46. Keyboard-First Interaction

The application should be highly usable without a mouse.

Core expectations:

```text
Cmd/Ctrl + K      Search / command
Cmd/Ctrl + P      Quick file/entity open
Esc               Close inspector/dialog
Enter             Inspect selected result
Arrow keys        Navigate lists
```

Exact shortcuts may change, but keyboard support is a design requirement.

---

# 47. Selection Model

One consistent selection state globally.

Selected row, graph node, tree item and search item should use the same accent treatment.

Avoid separate arbitrary selection colors per view.

---

# 48. Hover Model

Hover should reveal affordance but never contain essential information exclusively.

Useful hover content:

* full path;
* exact confidence;
* timestamp;
* edge evidence summary.

Core state remains visible without hover.

---

# 49. Multi-Pane Behavior

The UI should support resizing.

Recommended:

```text
navigation      fixed/minimal resize
main workspace  flexible
inspector       resizable
```

Inspector may collapse completely.

Remember pane sizes between sessions.

---

# 50. Tabs

Use tabs sparingly.

Tabs are appropriate inside an inspected entity:

```text
Overview
Relationships
Evidence
Source
```

Avoid nested tabs inside tabs.

Prefer vertical section flow where possible.

---

# 51. Chips and Tags

Chips should be reserved for:

* filters;
* compact state;
* small classification sets.

Bad:

```text
[TypeScript] [Class] [Public] [Async] [Service]
```

for every entity.

Prefer text hierarchy:

```text
CustomerService
Class · TypeScript · Service
```

---

# 52. Tooltips

Tooltips should define unfamiliar semantics.

Examples:

```text
Resolved
Multiple independent observations identify these
entities as corresponding representations.
```

Do not use tooltips to compensate for unclear primary labels.

---

# 53. Terminology

Terminology must match the knowledge model exactly.

Preferred canonical vocabulary:

```text
Source
Artifact
Entity
Relationship
Observation
Claim
Concept
Evidence
Knowledge Gap
Context Pack
Investigation
```

Do not alternate casually between:

```text
item/object/node/entity
```

unless technically distinct.

---

# 54. User-Facing vs Internal Vocabulary

Not every internal term belongs prominently in the UI.

Example:

Internal:

```text
Artifact
```

User-facing context may say:

```text
Source file
Confluence page
Database table
Figma component
```

Use domain-specific labels when obvious.

The canonical vocabulary becomes visible in advanced inspector/diagnostic contexts.

---

# 55. AI Language

AI must be treated like another inference producer.

Preferred:

```text
Proposed by Claude
```

not:

```text
✨ AI Insight
```

Preferred:

```text
AI-assisted classification
```

not:

```text
Magic architecture analysis
```

The product should remain intellectually serious.

---

# 56. Annotation UX

Human corrections should be easy but deliberate.

Example:

```text
Architecture role

Repository
Service
Gateway
Other

✓ Mark as verified
```

The UI should explain consequences:

```text
Human verification takes precedence over
automated classification.
```

---

# 57. Conflict UX

Conflicts should show alternatives side by side.

Example:

```text
Architecture role is disputed

Repository
  Architecture analyzer
  confidence: High

Gateway
  Human annotation
  verified

Resolved interpretation:
Gateway
```

The losing claim remains inspectable.

---

# 58. Stale Knowledge UX

Stale knowledge should remain readable.

Do not grey it into illegibility.

Example:

```text
Confluence evidence
Stale · last synced 12 days ago
```

The warning is secondary to the content.

---

# 59. Entity Family Visuals

Use a small number of family-level distinctions.

Suggested families:

```text
Code
Domain
Data
UI/Design
Runtime
Documentation
Infrastructure
External
```

Family treatment may influence:

* subtle icon accent;
* graph node marker;
* grouping.

Do not assign unique colors to every entity kind.

---

# 60. Code Surfaces

Source-code viewers should feel IDE-grade.

Requirements:

* syntax highlighting;
* line numbers;
* selectable ranges;
* linked symbols;
* evidence highlighting;
* relationship gutter where useful.

Do not rebuild a complete editor.

Context Fabric is an inspector.

---

# 61. Source Highlighting

When navigating from evidence:

```text
Claim
  ↓
src/customer/repository.ts:42
```

the exact source region should be highlighted.

The highlight should clearly differ from current text selection.

---

# 62. Design-System Screen

This surface may be more visual but must still obey the product language.

Recommended layout:

```text
Component catalog
Token browser
Figma mapping
Story coverage
Diagnostics
```

Component previews should sit inside neutral frames.

Do not allow colorful UI previews to contaminate surrounding navigation hierarchy.

---

# 63. Component Preview Cards

A preview item:

```text
Button

Primary · Default

Code       Button.tsx
Figma      Button / Primary
Storybook  Components/Button

Mapped · High confidence
```

Actions appear on hover/selection.

---

# 64. Database Screen

The database UI should use familiar technical conventions.

Example:

```text
customers

id             uuid           PK
account_id     uuid           FK → accounts.id
email          text
status         customer_state
created_at     timestamptz
```

Relationship visualization can appear alongside.

Do not over-abstract database structures.

---

# 65. API Screen

API presentation should show:

```text
GET /customers/{id}

Implemented by
CustomerController.getCustomer

Called by
customerApi.getCustomer

Response
CustomerDTO

Data
customers
```

HTTP method should have subtle semantic distinction but not dominate the page.

---

# 66. Architecture Screen

Architecture should begin with semantic grouping, not raw dependency graph.

Default levels:

```text
Applications
Domains
Layers
External systems
```

Drill down progressively.

The first architecture screen should remain understandable at a glance.

---

# 67. Flow Screen

Flow visualization should behave like debugging software.

Core controls:

```text
Start
End
Relationship types
Observed only
Confidence threshold
Maximum depth
```

Path details belong in the inspector.

---

# 68. Knowledge Quality Screen

Organize into:

```text
Coverage
Unresolved
Conflicts
Stale knowledge
Low-confidence mappings
Diagnostics
```

This screen is an engineering maintenance surface.

It should prioritize actionability.

---

# 69. Dashboard Copy Style

Text should be:

* concise;
* literal;
* technical;
* calm.

Prefer:

```text
No matching implementation found.
```

over:

```text
We couldn't find anything here!
```

Prefer:

```text
3 unresolved mappings
```

over:

```text
You have 3 issues to fix.
```

The product reports system state; it does not scold.

---

# 70. Buttons

Primary actions should be rare.

Typical button hierarchy:

```text
Primary
Secondary
Ghost
Danger
```

Primary examples:

```text
Add source
Save
Connect
```

Most inspector actions should be secondary/ghost:

```text
Trace
Open source
Generate context
```

---

# 71. Destructive Actions

Destructive actions apply mostly to Context Fabric state:

```text
Remove source
Delete annotation
Clear index
```

Use explicit labels.

Avoid generic:

```text
Delete
```

when:

```text
Remove PostgreSQL source
```

is clearer.

---

# 72. Forms

Forms should favor vertical layouts.

Each field contains:

```text
Label
Input
Optional explanation/error
```

Avoid overly large inputs.

Technical configuration fields often benefit from monospace.

---

# 73. Settings Architecture

Settings should be divided into:

```text
Project
Indexing
Sources
AI Providers
MCP
Appearance
Advanced
```

Plugin-generated settings can appear beneath their Source/Plugin context rather than a giant global plugin configuration page.

---

# 74. Responsive Behavior

Desktop is primary.

The design need not optimize for mobile.

Minimum useful desktop width should be defined.

Recommended:

```text
1280px comfortable
1024px supported with collapsed inspector
```

At narrow widths:

* inspector becomes overlay;
* graph sidebars collapse;
* primary nav compresses.

---

# 75. Accessibility

Even a dense engineering tool must support accessibility.

Requirements:

* keyboard operation;
* clear focus rings;
* semantic labels;
* sufficient text contrast;
* color never sole carrier of status;
* reduced-motion support;
* screen-reader labels for icons;
* graph information available in non-visual form.

---

# 76. Status Without Color

Every semantic state must include shape/text/icon in addition to color.

Example:

```text
✓ Verified
~ Inferred
! Conflict
○ Unknown
```

Exact symbols may differ, but state cannot rely solely on red/green distinctions.

---

# 77. Design Tokens

The Context Fabric UI itself should be entirely token-driven.

Token categories:

```text
color
typography
spacing
radius
border
shadow
motion
z-index
size
```

Semantic tokens should be preferred over raw values.

Example:

```text
color.background.canvas
color.background.surface
color.border.default
color.text.primary
color.text.secondary
color.state.warning
color.selection.background
```

not:

```text
gray-850
yellow-400
```

inside components.

---

# 78. Token Layering

Use three layers:

```text
Primitive
  ↓
Semantic
  ↓
Component
```

Example:

```text
neutral.900
  ↓
background.canvas
  ↓
graph.canvas.background
```

Components should primarily consume semantic/component tokens.

---

# 79. Component Architecture

Core component categories:

## Primitives

```text
Button
Input
Select
Checkbox
Tooltip
Popover
Dialog
Tabs
Badge
Separator
```

## Data components

```text
Table
Tree
VirtualList
CodeViewer
PropertyList
EntityList
EvidenceList
```

## Knowledge components

```text
EntityLabel
RelationshipLabel
ConfidenceIndicator
ProvenanceIndicator
KnowledgeState
EvidencePanel
ConceptLabel
SourceReference
```

## Visualization

```text
KnowledgeGraph
FlowTrace
ArchitectureMap
MetricBar
Timeline
```

Domain components should be built from these primitives.

---

# 80. Knowledge Components Are First-Class

A major coherence opportunity is defining components that encode the Context Fabric ontology.

Example:

```text
<EntityLabel />
<KnowledgeState />
<EvidenceLink />
<Confidence />
<SourceAge />
<Relationship />
```

Every feature uses them.

This prevents one screen saying:

```text
AI confidence 94%
```

while another invents:

```text
Likely
```

with unrelated styling.

---

# 81. Design-System Repository Structure

Recommended UI structure:

```text
packages/ui/
  tokens/
  primitives/
  data/
  knowledge/
  graph/
  layouts/
  icons/

apps/desktop/
  features/
```

Feature code should consume shared UI components.

Feature-specific copies of core controls should be prohibited.

---

# 82. Component Documentation

The Context Fabric design system should have its own Storybook.

Each component documents:

```text
Purpose
Variants
States
Keyboard behavior
Accessibility
Do / Don't
```

Important knowledge components should include realistic data examples.

---

# 83. Visual Regression

Use visual regression testing for:

* primitives;
* table density;
* inspector states;
* knowledge badges;
* graph nodes;
* light/dark modes.

The product itself cares about design-system quality; its own design system should model that rigor.

---

# 84. UX Consistency Tests

Beyond visual snapshots, test behavioral consistency.

Examples:

```text
Esc closes inspectors consistently
Cmd+K always opens global search
entity click always opens inspector
source reference always navigates to evidence
```

These interaction invariants matter as much as color.

---

# 85. Graph Design Tokens

Graphs require explicit tokens too.

Examples:

```text
graph.node.background
graph.node.border
graph.edge.observed
graph.edge.inferred
graph.edge.proposed
graph.selection
graph.hover
graph.group.background
```

Do not hardcode graph colors independently from the rest of the application.

---

# 86. Data Visualization Rules

Charts should be rare.

Use them only where quantitative trends matter:

* indexing throughput;
* source freshness;
* coverage;
* query latency.

Avoid decorative dashboard charts.

For most system knowledge:

```text
table
graph
flow
tree
```

is more useful than a chart.

---

# 87. Metric Presentation

Metrics should have:

```text
value
label
optional comparison/context
```

Example:

```text
96%
Symbol resolution
```

Do not put every metric in a large floating card.

Use inline metric groups.

---

# 88. MCP Surface Coherence

MCP configuration should use the same vocabulary as the rest of the product.

Example:

```text
MCP Server
Running

Transport
HTTP

Endpoint
http://localhost:...

Available capabilities
Search
Inspect
Trace
Context
```

Do not expose internal protocol implementation jargon unless advanced mode is enabled.

---

# 89. Generated MCP Documentation

Generated MCP documentation should follow the same conceptual language.

Tool descriptions should say:

```text
Inspect an indexed entity and its relationships.
```

not:

```text
Get node object by entity ID.
```

MCP is another interface to the same product model.

---

# 90. Notification System

Notifications should be rare.

Use:

* toast for completed explicit actions;
* inline status for persistent failures;
* activity panel for background indexing.

Do not toast every successful indexing event.

---

# 91. Modal Usage

Modals should be limited to tasks requiring focus:

* source configuration;
* destructive confirmation;
* authentication;
* annotation editing where needed.

Inspection belongs in panels, not modal dialogs.

---

# 92. Breadcrumbs

Use breadcrumbs where hierarchy is meaningful.

Example:

```text
Applications / Web / src / customer / CustomerService
```

Do not force breadcrumbs onto domain concepts with no physical hierarchy.

---

# 93. Linking

Almost everything should be navigable.

Examples:

```text
entity name       → inspector
source path       → source view
database table    → database inspector
Figma component   → design inspector
claim evidence    → exact evidence
relationship      → trace context
```

The system should reward exploration.

---

# 94. Back Navigation

Deep exploration requires reliable navigation history.

Standard back/forward behavior should preserve:

* selected entity;
* view;
* filters;
* graph camera where practical.

---

# 95. Pinning

Users should be able to pin important entities or inspector panels during comparison.

Potential use:

```text
Button implementation
vs
Figma Button
```

or:

```text
old architecture
vs
new mapping
```

This is an advanced but valuable workbench capability.

---

# 96. Comparison Pattern

Use a standard comparison layout:

```text
LEFT                      RIGHT
Figma Button              React Button

Variants                   Variants
Tokens                     Tokens
Dimensions                 Rendered state

         Differences
```

This can later serve:

* design/code;
* conflicting claims;
* schemas;
* architecture versions.

---

# 97. Density Modes

Consider two density modes:

```text
Comfortable
Compact
```

Default should likely be Compact for the target audience.

Changing density must not alter information architecture.

---

# 98. Theme and Accent Customization

Theme customization should remain constrained.

Allow:

```text
Light
Dark
System
```

and perhaps a small set of accent choices.

Do not permit arbitrary theming that compromises semantic consistency.

---

# 99. Brand Identity

Branding should be understated.

A possible visual symbol is a small connected-node/fabric mark.

The brand should not dominate working surfaces.

Use branding primarily:

* application icon;
* splash/startup;
* About;
* empty project state.

Inside the workbench, information takes priority.

---

# 100. Product Logo Direction

If a logo is created, preferred concepts:

```text
woven connections
layered nodes
structured graph
linked fragments
```

Avoid:

```text
brain
sparkles
robot head
magic wand
generic AI star
```

The product is a technical context system, not an AI chatbot.

---

# 101. Design Anti-Patterns

Avoid the following across the product.

## Card soup

Every piece of information should not live in a rounded rectangle.

## Chip soup

Metadata should not become endless pills.

## Rainbow graphs

Color does not replace structure.

## AI gradients

AI provenance needs clarity, not visual spectacle.

## Giant metrics

Raw entity counts do not define success.

## Hidden evidence

Inferred information must remain inspectable.

## Inconsistent terminology

`Node`, `object`, `thing`, and `entity` cannot arbitrarily mean the same thing.

## Excessive modal dialogs

Exploration should remain spatial.

## Full graph dumps

Default views must be curated.

## Decorative animations

Motion exists to preserve context.

---

# 102. Canonical Screen Grammar

Most product screens should reduce to one of five compositions.

## A. Browse

```text
Navigator | Content | Inspector
```

Examples:

* Explore;
* Database;
* Design System.

## B. Query

```text
Search / filters
Results
Inspector
```

## C. Graph

```text
Controls
Graph
Inspector
```

## D. Operational

```text
Status
Table/list
Diagnostics
```

Examples:

* Sources;
* Index activity.

## E. Detail

```text
Identity
Summary
Sections
Evidence
```

New features should fit one of these before inventing another layout model.

---

# 103. Universal Entity Interaction

Every entity should support a predictable minimum interaction set where applicable:

```text
Inspect
Open source
Find related
Trace
Generate context
Copy reference
```

Features may add actions, but the core set remains consistent.

---

# 104. Universal Evidence Interaction

Any inference shown in the product should support:

```text
Why?
```

Conceptually, not necessarily as a literal button.

One interaction reveals evidence.

A second reveals exact source.

This should become muscle memory.

---

# 105. Coherence Across Feature Teams

Every feature PR should answer:

1. Which canonical screen grammar does this use?
2. Which existing knowledge components are reused?
3. Which knowledge state is represented?
4. How is evidence reached?
5. How does keyboard navigation work?
6. Does terminology match the ontology?
7. Does the view work in light/dark mode?
8. Does it preserve density expectations?
9. Does it introduce a new token?
10. Does that token belong in the global system?

---

# 106. Design Review Checklist

Before a feature is considered complete:

### Visual

* typography hierarchy correct;
* spacing uses token scale;
* colors use semantic tokens;
* borders/radii consistent;
* dark/light tested.

### Interaction

* selection consistent;
* keyboard usable;
* loading state defined;
* empty state defined;
* error state defined.

### Knowledge semantics

* confidence visible where relevant;
* provenance visible where relevant;
* stale/conflicted state represented;
* evidence reachable.

### Architecture

* shared components reused;
* no one-off entity styling;
* no duplicate semantic vocabulary.

---

# 107. Design System Governance

A small set of decisions should require explicit design-system review:

* new global color;
* new typography style;
* new entity-family visual treatment;
* new knowledge state;
* new primary navigation entry;
* new graph edge semantics;
* new interaction primitive.

Most feature development should not require inventing any of these.

---

# 108. First Design-System Milestone

Before broad dashboard implementation, create:

## Tokens

* colors;
* spacing;
* typography;
* radius;
* border;
* motion.

## Primitives

* Button;
* Input;
* Select;
* Badge;
* Tooltip;
* Popover;
* Dialog;
* Tabs;
* Separator.

## Data

* Table;
* Tree;
* VirtualList;
* CodeViewer.

## Knowledge

* EntityLabel;
* RelationshipLabel;
* KnowledgeState;
* ConfidenceIndicator;
* ProvenanceIndicator;
* EvidenceList;
* SourceReference.

## Layout

* ApplicationShell;
* SideNav;
* Inspector;
* Workspace;
* SplitPane.

## Graph

* GraphCanvas;
* EntityNode;
* RelationshipEdge;
* TracePath.

These components should exist before individual feature teams begin creating bespoke equivalents.

---

# 109. Reference Screen Set

The design language should be validated against six reference screens before being considered stable:

1. **Overview**
2. **Search**
3. **Entity Inspector**
4. **Architecture Graph**
5. **Design-System Component Detail**
6. **Knowledge Quality**

If the same visual language works across these, it is likely robust enough for the full application.

---

# 110. Suggested Default Product Tone

The application should feel:

```text
serious
precise
quiet
fast
technical
dense
transparent
```

not:

```text
friendly assistant
AI playground
analytics dashboard
developer toy
enterprise portal
```

The interface is an instrument for understanding complex software.

---

# 111. Final Design Principle

The UI should communicate the same philosophy as the underlying architecture:

```text
Fact
  → relationship
  → evidence
  → interpretation
```

The interface should therefore never ask the user to trust a polished summary blindly.

It should make the summary easy to understand,

the structure easy to explore,

the evidence easy to inspect,

and uncertainty impossible to hide.

The visual identity of Context Fabric is not a color palette.

It is the consistent experience of:

> **Everything is connected, everything is inspectable, and nothing pretends to be more certain than the evidence allows.**
