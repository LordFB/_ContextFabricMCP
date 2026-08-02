#!/bin/sh
# probe.sh — survey a specification doc set and emit the raw material for index.md
#
# Usage:  sh .claude/skills/spec-driven-implementation/probe.sh [DOCS_DIR]
# Default DOCS_DIR is "docs". Run from the repo root.
#
# This prints six sections. You read the output and WRITE index.md from it --
# the script deliberately does not generate index.md itself, because assigning
# roles and picking the load-bearing anchors requires judgement.

DOCS="${1:-docs}"

if [ ! -d "$DOCS" ]; then
  echo "No such directory: $DOCS" >&2
  echo "Usage: sh probe.sh [DOCS_DIR]" >&2
  exit 1
fi

FILES=$(find "$DOCS" -maxdepth 2 -iname '*.md' 2>/dev/null | sort)

if [ -z "$FILES" ]; then
  echo "No .md files found under $DOCS" >&2
  exit 1
fi

echo "########## 1. DOCUMENTS ##########"
echo "# size + title + subtitle. An empty or tiny file is a stub -- say so in index.md."
for f in $FILES; do
  lines=$(grep -c '' "$f")
  h1=$(grep -m1 '^# ' "$f" 2>/dev/null | sed 's/^# //')
  sub=$(grep -m1 '^## ' "$f" 2>/dev/null | sed 's/^## //')
  printf '%-32s %6s lines | %s | %s\n' "$f" "$lines" "${h1:-<no title>}" "${sub:-}"
done

echo
echo "########## 2. ROLE SCORING ##########"
echo "# Highest column = that document's role. Ties/blanks mean a role is missing."
printf '%-32s %-9s %-9s %-9s %-9s\n' FILE REQUIREMENTS ARCH DESIGN RISK
for f in $FILES; do
  req=$(grep -ciE 'shall|requirement|scope|milestone|acceptance' "$f")
  arch=$(grep -ciE 'interface|```ts|schema|persistence|plugin|api version' "$f")
  des=$(grep -ciE 'color|typography|spacing|layout|visual|hover|motion' "$f")
  risk=$(grep -ciE 'risk|mitigation|contingency|impact:|likelihood' "$f")
  printf '%-32s %-9s %-9s %-9s %-9s\n' "$f" "$req" "$arch" "$des" "$risk"
done

echo
echo "########## 3. HARD RULES ##########"
echo "# Invariants, principles, kill criteria. These constrain every later decision."
echo "# NOTE: more than one document may define invariants -- capture all of them."
grep -rniE '^#+ .*(invariant|hard rule|non-negotiable|constraint|principle|kill criteri|out of scope)' "$DOCS" 2>/dev/null

echo
echo "########## 4. SEQUENCE ##########"
echo "# Milestones, phases, exit criteria, acceptance scenarios = the build order."
grep -rniE '^#+ .*(milestone|phase|exit criteri|acceptance|mvp|delivery|release)' "$DOCS" 2>/dev/null

echo
echo "########## 5. IDENTIFIED ITEMS ##########"
echo "# Stable IDs (R-001, FR-012, AS-003...). Cite these -- they outlive line numbers."
echo "# Prefix counts:"
grep -rhoE '\b[A-Z]{1,5}-[0-9]{2,4}\b' "$DOCS" 2>/dev/null \
  | sed 's/-[0-9]*$//' | sort | uniq -c | sort -rn
echo "# WARNING: ID number rarely equals section number. Verify one before trusting the pattern:"
grep -rnE '^#+ .*\b[A-Z]{1,5}-[0-9]{2,4}\b' "$DOCS" 2>/dev/null | head -3

echo
echo "########## 6. HEADING COUNTS ##########"
echo "# Per-document section totals. Run the grep below to get full anchors for one doc."
for f in $FILES; do
  n=$(grep -cE '^#{1,2} ' "$f")
  printf '%-32s %4s top-level+sub headings\n' "$f" "$n"
done
echo
echo "# Full anchor list for a single document:"
echo "#   grep -nE '^#{1,2} ' $DOCS/<FILE>.md"
