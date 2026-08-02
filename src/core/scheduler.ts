import type { JsonObject, PluginId } from "../shared/types.js";
import type { KnowledgeDatabase } from "../storage/database.js";
import { randomId } from "./ids.js";

export interface PluginJobRequest {
  type: string;
  pluginId: PluginId;
  priority?: number;
  dedupeKey?: string;
  resourceClass?: "cpu" | "io" | "network" | "browser" | "ai";
  payload?: JsonObject;
}
type Handler = (payload: JsonObject, signal: AbortSignal) => Promise<void>;
interface Queued { id: string; request: PluginJobRequest; controller: AbortController; resolve: () => void; reject: (error: unknown) => void }

export class JobScheduler {
  private readonly handlers = new Map<string, Handler>();
  private readonly queue: Queued[] = [];
  private active = 0;
  constructor(private readonly db: KnowledgeDatabase, private readonly concurrency: number) {
    if (concurrency < 1) throw new Error("Scheduler concurrency must be positive");
  }
  register(type: string, handler: Handler): void { this.handlers.set(type, handler); }
  schedule(request: PluginJobRequest): Promise<void> {
    const id = randomId(), now = new Date().toISOString();
    this.db.raw.prepare("INSERT INTO jobs(id, type, plugin_id, priority, status, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)")
      .run(id, request.type, request.pluginId, request.priority ?? 30, JSON.stringify(request.payload ?? {}), now, now);
    const promise = new Promise<void>((resolve, reject) => this.queue.push({ id, request, controller: new AbortController(), resolve, reject }));
    this.queue.sort((a, b) => (a.request.priority ?? 30) - (b.request.priority ?? 30));
    this.drain();
    return promise;
  }
  private drain(): void {
    while (this.active < this.concurrency && this.queue.length) {
      const job = this.queue.shift(); if (!job) return;
      const handler = this.handlers.get(job.request.type);
      if (!handler) { job.reject(new Error(`No handler for job type ${job.request.type}`)); continue; }
      this.active++;
      this.db.raw.prepare("UPDATE jobs SET status='running', updated_at=? WHERE id=?").run(new Date().toISOString(), job.id);
      handler(job.request.payload ?? {}, job.controller.signal).then(() => {
        this.db.raw.prepare("UPDATE jobs SET status='completed', updated_at=? WHERE id=?").run(new Date().toISOString(), job.id); job.resolve();
      }, error => {
        this.db.raw.prepare("UPDATE jobs SET status='failed', updated_at=? WHERE id=?").run(new Date().toISOString(), job.id); job.reject(error);
      }).finally(() => { this.active--; this.drain(); });
    }
  }
}
