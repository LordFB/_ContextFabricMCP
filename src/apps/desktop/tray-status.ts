import type { IndexActivity } from "../../core/live.js";

export interface TrayActivitySnapshot {
  status: "active" | "idle";
  activities: IndexActivity[];
}

export interface TrayPresentation {
  tooltip: string;
  statusLabel: string;
  canStartRun: boolean;
}

const compact = (value: string, maximum: number): string => {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length <= maximum ? normalized : `${normalized.slice(0, Math.max(0, maximum - 1)).trimEnd()}…`;
};

/** Ephemeral desktop-shell presentation only; canonical progress stays in Core. */
export function trayPresentation(snapshot: TrayActivitySnapshot, runPending = false): TrayPresentation {
  if (snapshot.status === "idle" && !runPending) return { tooltip: "Context Fabric — Idle", statusLabel: "Idle", canStartRun: true };

  const current = snapshot.activities.find(activity => ["started", "checking"].includes(activity.action) && activity.stage !== "operation")
    ?? snapshot.activities.find(activity => ["started", "checking"].includes(activity.action));
  const label = compact(current?.label ?? (runPending ? "Starting indexing" : "Indexing"), 54);
  const detail = current?.detail ? compact(current.detail, 54) : undefined;
  const tooltip = compact(["Context Fabric — Working", label, detail].filter(Boolean).join("\n"), 127);
  return { tooltip, statusLabel: `Working · ${label}`, canStartRun: false };
}
