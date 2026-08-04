import { randomId } from "./ids.js";

export type IndexActivityStage = "operation" | "indexing" | "discovery" | "fingerprint" | "parsing" | "extraction" | "resolution" | "enrichment" | "persistence";
export interface IndexActivity {
  id: string;
  at: string;
  operationId?: string;
  stage: IndexActivityStage;
  action: "started" | "checking" | "changed" | "unchanged" | "created" | "completed" | "failed";
  label: string;
  detail?: string;
  coalesced?: number;
  graphChanged?: boolean;
  workerRssMb?: number;
  progress?: { current: number; total?: number; unit: string };
}
export type IndexActivityInput = Omit<IndexActivity, "id" | "at" | "workerRssMb"> & { id?: string; at?: string; workerRssMb?: number };
export type IndexActivitySink = (activity: IndexActivityInput) => void;

export function materializeActivity(activity: IndexActivityInput): IndexActivity {
  return { ...activity, id: activity.id ?? randomId(), at: activity.at ?? new Date().toISOString(), workerRssMb: activity.workerRssMb ?? Math.round(process.memoryUsage().rss / 1_048_576) };
}

/** Bounded ephemeral lifecycle telemetry; never canonical project knowledge. */
export class LiveActivityBuffer {
  private readonly entries: IndexActivity[] = [];
  private sequenceValue = 0;
  private runningOperation: string | undefined;
  constructor(private readonly capacity = 240) {}
  record(input: IndexActivityInput | IndexActivity): IndexActivity {
    const activity = materializeActivity(input), lifecycleKey = `${activity.operationId ?? ""}\u0000${activity.stage}\u0000${activity.label}`;
    if (activity.stage === "operation" && activity.action === "started") {
      this.entries.splice(0); this.runningOperation = activity.operationId ?? lifecycleKey;
    }
    if (activity.stage === "operation" && ["completed", "failed"].includes(activity.action)) {
      if (!activity.operationId || !this.runningOperation || activity.operationId === this.runningOperation) { this.entries.splice(0); this.runningOperation = undefined; }
    }
    const existingIndex = this.entries.findIndex(entry => `${entry.operationId ?? ""}\u0000${entry.stage}\u0000${entry.label}` === lifecycleKey);
    if (["started", "checking"].includes(activity.action)) {
      if (existingIndex >= 0) this.entries[existingIndex] = activity; else this.entries.push(activity);
    } else if (existingIndex >= 0) this.entries.splice(existingIndex, 1);
    if (this.entries.length > this.capacity) this.entries.splice(0, this.entries.length - this.capacity);
    this.sequenceValue++; return activity;
  }
  snapshot(limit = 120): { sequence: number; status: "active" | "idle"; activities: IndexActivity[]; resources: { mainRssMb: number; mainHeapMb: number; workerRssMb?: number } } {
    const memory = process.memoryUsage(), activities = this.entries.slice(-Math.max(1, Math.min(limit, this.capacity))).reverse(), workerRssMb = activities.find(item => item.workerRssMb)?.workerRssMb;
    return { sequence: this.sequenceValue, status: this.runningOperation ? "active" : "idle", activities, resources: { mainRssMb: Math.round(memory.rss / 1_048_576), mainHeapMb: Math.round(memory.heapUsed / 1_048_576), ...(workerRssMb ? { workerRssMb } : {}) } };
  }
}

/** Samples hot per-file signals while retaining how many real actions were coalesced. */
export class ThrottledActivitySink {
  private lastAt = 0;
  private skipped = 0;
  private deliveredActiveKey: string | undefined;
  constructor(private readonly sink?: IndexActivitySink, private readonly minimumIntervalMs = 75) {}
  emit(activity: IndexActivityInput, force = false): void {
    if (!this.sink) return; const now = performance.now(), key = `${activity.operationId ?? ""}\u0000${activity.stage}\u0000${activity.label}`;
    const active = ["started", "checking"].includes(activity.action), closesDeliveredActivity = !active && key === this.deliveredActiveKey;
    if (!force && !closesDeliveredActivity && this.lastAt > 0 && now - this.lastAt < this.minimumIntervalMs) { this.skipped++; return; }
    this.sink({ ...activity, ...(this.skipped ? { coalesced: this.skipped } : {}) }); this.skipped = 0; this.lastAt = now;
    if (active) this.deliveredActiveKey = key; else if (closesDeliveredActivity) this.deliveredActiveKey = undefined;
  }
}
