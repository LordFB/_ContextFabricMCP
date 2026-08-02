import { Worker } from "node:worker_threads";
import type { ContextFabricConfig } from "./config.js";
import type { IndexOperationResult } from "./indexing.js";
import { materializeActivity, type IndexActivity } from "./live.js";

type IndexAction = "sync" | "reindex-artifact" | "reindex-source" | "rebuild";

export class BackgroundIndexingClient {
  private tail: Promise<void> = Promise.resolve();
  private syncInFlight: Promise<IndexOperationResult> | undefined;
  constructor(private readonly config: ContextFabricConfig, private readonly rootPath = config.project.rootPath, private readonly onActivity?: (activity: IndexActivity) => void) {}
  sync(): Promise<IndexOperationResult> {
    if (this.syncInFlight) return this.syncInFlight;
    const operation = this.enqueue("sync"); this.syncInFlight = operation;
    void operation.then(() => { if (this.syncInFlight === operation) this.syncInFlight = undefined; }, () => { if (this.syncInFlight === operation) this.syncInFlight = undefined; });
    return operation;
  }
  reindexArtifact(id: string): Promise<IndexOperationResult> { return this.enqueue("reindex-artifact", id); }
  reindexSource(id: string): Promise<IndexOperationResult> { return this.enqueue("reindex-source", id); }
  rebuild(): Promise<IndexOperationResult> { return this.enqueue("rebuild"); }
  private enqueue(action: IndexAction, id?: string): Promise<IndexOperationResult> {
    const operation = this.tail.then(() => this.runWithLockRetry(action, id));
    this.tail = operation.then(() => undefined, () => undefined); return operation;
  }
  private async runWithLockRetry(action: IndexAction, id?: string): Promise<IndexOperationResult> {
    try { return await this.run(action, id); }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error); if (!/database is locked|SQLITE_BUSY/i.test(message)) throw error;
      this.onActivity?.(materializeActivity({ stage: "persistence", action: "checking", label: "Waiting for SQLite writer", detail: "One bounded retry after the previous worker released its connection" }));
      await new Promise(resolve => setTimeout(resolve, 250)); return this.run(action, id);
    }
  }
  private run(action: IndexAction, id?: string): Promise<IndexOperationResult> {
    // R-012: this is a short-lived ceiling, not retained idle memory. Parser and
    // generic workers keep their lower independent caps.
    const maxMemory = Math.max(256, Math.min(2048, this.config.resourcePolicy?.indexingWorkerMemoryMb ?? 512));
    const worker = new Worker(new URL("./indexing-worker.js", import.meta.url), { name: `context-fabric-${action}`, workerData: { config: this.config, rootPath: this.rootPath, action, ...(id ? { id } : {}) }, resourceLimits: { maxOldGenerationSizeMb: maxMemory } });
    return new Promise((resolve, reject) => {
      let result: IndexOperationResult | undefined, reportedError: Error | undefined, workerError: Error | undefined, terminalActivitySeen = false, watchdog: NodeJS.Timeout | undefined;
      const stopEventually = () => { if (watchdog) return; watchdog = setTimeout(() => { void worker.terminate(); }, 5_000); watchdog.unref(); };
      worker.on("message", message => {
        if (message.type === "activity") { const activity = message.activity as IndexActivity; if (activity.stage === "operation" && ["completed", "failed"].includes(activity.action)) terminalActivitySeen = true; this.onActivity?.(activity); return; }
        if (message.ok) result = message.result as IndexOperationResult; else reportedError = new Error(String(message.error));
        stopEventually();
      });
      worker.once("error", error => { workerError = error; stopEventually(); });
      worker.once("exit", code => {
        if (watchdog) clearTimeout(watchdog);
        const error = workerError ?? reportedError ?? (!result ? new Error(`Index worker exited ${code} without a result`) : code !== 0 ? new Error(`Index worker exited ${code}`) : undefined);
        if (error) {
          if (!terminalActivitySeen) this.onActivity?.(materializeActivity({ stage: "operation", action: "failed", label: `${action} worker stopped`, detail: error.message }));
          reject(error);
        } else resolve(result!);
      });
    });
  }
}
