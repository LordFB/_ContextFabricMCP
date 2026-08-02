import { randomId } from "./ids.js";

export type IndexActivityStage = "operation" | "discovery" | "fingerprint" | "parsing" | "extraction" | "resolution" | "enrichment" | "persistence";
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
  private runningOperations = 0;
  constructor(private readonly capacity = 240) {}
  record(input: IndexActivityInput | IndexActivity): IndexActivity {
    const activity = materializeActivity(input); this.entries.push(activity); if (this.entries.length > this.capacity) this.entries.splice(0, this.entries.length - this.capacity);
    if (activity.stage === "operation" && activity.action === "started") this.runningOperations++;
    if (activity.stage === "operation" && ["completed", "failed"].includes(activity.action)) this.runningOperations = Math.max(0, this.runningOperations - 1);
    this.sequenceValue++; return activity;
  }
  snapshot(limit = 120): { sequence: number; status: "active" | "idle"; activities: IndexActivity[]; resources: { mainRssMb: number; mainHeapMb: number; workerRssMb?: number } } {
    const memory = process.memoryUsage(), activities = this.entries.slice(-Math.max(1, Math.min(limit, this.capacity))).reverse(), workerRssMb = activities.find(item => item.workerRssMb)?.workerRssMb;
    return { sequence: this.sequenceValue, status: this.runningOperations ? "active" : "idle", activities, resources: { mainRssMb: Math.round(memory.rss / 1_048_576), mainHeapMb: Math.round(memory.heapUsed / 1_048_576), ...(workerRssMb ? { workerRssMb } : {}) } };
  }
}

/** Samples hot per-file signals while retaining how many real actions were coalesced. */
export class ThrottledActivitySink {
  private lastAt = 0;
  private skipped = 0;
  constructor(private readonly sink?: IndexActivitySink, private readonly minimumIntervalMs = 75) {}
  emit(activity: IndexActivityInput, force = false): void {
    if (!this.sink) return; const now = performance.now();
    if (!force && this.lastAt > 0 && now - this.lastAt < this.minimumIntervalMs) { this.skipped++; return; }
    this.sink({ ...activity, ...(this.skipped ? { coalesced: this.skipped } : {}) }); this.skipped = 0; this.lastAt = now;
  }
}
