import assert from "node:assert/strict";
import test from "node:test";
import { trayPresentation } from "../apps/desktop/tray-status.js";
import type { IndexActivity } from "../core/live.js";

const activity = (overrides: Partial<IndexActivity> = {}): IndexActivity => ({
  id: "activity-1", at: "2026-08-02T12:00:00.000Z", stage: "parsing", action: "checking",
  label: "Parsing TypeScript", detail: "14,829 / 23,174 artifacts", ...overrides
});

test("tray presentation reports idle state and permits a new run", () => {
  assert.deepEqual(trayPresentation({ status: "idle", activities: [] }), {
    tooltip: "Context Fabric — Idle", statusLabel: "Idle", canStartRun: true
  });
});

test("tray presentation exposes current background progress", () => {
  const presentation = trayPresentation({ status: "active", activities: [activity()] });
  assert.equal(presentation.canStartRun, false);
  assert.match(presentation.statusLabel, /Working · Parsing TypeScript/);
  assert.match(presentation.tooltip, /14,829 \/ 23,174 artifacts/);
});

test("tray presentation prefers a concrete stage and bounds native tooltip length", () => {
  const presentation = trayPresentation({ status: "active", activities: [
    activity({ stage: "operation", label: "Indexing project" }),
    activity({ label: "Resolving symbols ".repeat(10), detail: "complete ".repeat(30) })
  ] });
  assert.match(presentation.statusLabel, /Resolving symbols/);
  assert.ok(presentation.tooltip.length <= 127);
});
