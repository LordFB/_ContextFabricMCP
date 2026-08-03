import { Worker } from "node:worker_threads";
import { DEFAULT_INDEXING_WORKER_MEMORY_MB, MAX_INDEXING_WORKER_MEMORY_MB, type ContextFabricConfig } from "./config.js";
import type { IndexOperationResult } from "./indexing.js";
import { materializeActivity, type IndexActivity } from "./live.js";

type IndexAction = "sync" | "reindex-artifact" | "reindex-source" | "rebuild";
interface IndexWorkerLike {
  on(event: "message", listener: (message: Record<string, unknown>) => void): this;
  once(event: "error", listener: (error: Error) => void): this;
  once(event: "exit", listener: (code: number) => void): this;
  terminate(): Promise<number>;
}
export interface BackgroundIndexingOptions {
  maxRestarts?: number;
  restartBaseDelayMs?: number;
  workerFactory?: (action: IndexAction, id: string | undefined, maxMemoryMb: number) => IndexWorkerLike;
}
class IndexWorkerFailure extends Error {
  constructor(message: string, readonly recoverable: boolean, readonly code?: string | number, readonly alreadyReported = false) { super(message); this.name = "IndexWorkerFailure"; }
}

export class BackgroundIndexingClient {
  private tail: Promise<void> = Promise.resolve();
  private syncInFlight: Promise<IndexOperationResult> | undefined;
  constructor(private readonly config: ContextFabricConfig, private readonly rootPath = config.project.rootPath, private readonly onActivity?: (activity: IndexActivity) => void, private readonly options: BackgroundIndexingOptions = {}) {}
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
    const maxRestarts = Math.max(0, Math.min(5, this.options.maxRestarts ?? 2)), baseDelay = Math.max(0, Math.min(5_000, this.options.restartBaseDelayMs ?? 250)); let restarts = 0, lockRetryAvailable = true;
    while (true) {
      try { return await this.run(action, id); }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (lockRetryAvailable && /database is locked|SQLITE_BUSY/i.test(message)) {
          lockRetryAvailable = false; this.onActivity?.(materializeActivity({ stage: "persistence", action: "checking", label: "Waiting for SQLite writer", detail: "One bounded retry after the previous worker released its connection" }));
          await this.delay(250); continue;
        }
        const recoverable = error instanceof IndexWorkerFailure && error.recoverable;
        if (recoverable && restarts < maxRestarts) {
          restarts++; const delayMs = baseDelay * 2 ** (restarts - 1);
          this.onActivity?.(materializeActivity({ stage: "operation", action: "checking", label: `Restarting ${action} worker`, detail: `Automatic restart ${restarts}/${maxRestarts} in ${delayMs} ms · ${message}` }));
          await this.delay(delayMs); continue;
        }
        if (!(error instanceof IndexWorkerFailure && error.alreadyReported)) this.onActivity?.(materializeActivity({ stage: "operation", action: "failed", label: `${action} worker stopped`, detail: recoverable ? `${message} · automatic restart limit reached` : message }));
        throw error;
      }
    }
  }
  private delay(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }
  private run(action: IndexAction, id?: string): Promise<IndexOperationResult> {
    // R-012: this is a short-lived ceiling, not retained idle memory. Parser and
    // generic workers keep their lower independent caps.
    const maxMemory = Math.max(512, Math.min(MAX_INDEXING_WORKER_MEMORY_MB, this.config.resourcePolicy?.indexingWorkerMemoryMb ?? DEFAULT_INDEXING_WORKER_MEMORY_MB));
    const worker = this.options.workerFactory?.(action, id, maxMemory) ?? new Worker(new URL("./indexing-worker.js", import.meta.url), { name: `context-fabric-${action}`, workerData: { config: this.config, rootPath: this.rootPath, action, ...(id ? { id } : {}) }, resourceLimits: { maxOldGenerationSizeMb: maxMemory } });
    return new Promise((resolve, reject) => {
      let result: IndexOperationResult | undefined, reportedError: Error | undefined, workerError: Error | undefined, terminalActivitySeen = false, watchdog: NodeJS.Timeout | undefined;
      const stopEventually = () => { if (watchdog) return; watchdog = setTimeout(() => { void worker.terminate(); }, 5_000); watchdog.unref(); };
      worker.on("message", message => {
        if (message.type === "activity") { const activity = message.activity as unknown as IndexActivity; if (activity.stage === "operation" && activity.action === "failed") terminalActivitySeen = true; this.onActivity?.(activity); return; }
        if (message.ok) result = message.result as IndexOperationResult; else reportedError = new Error(String(message.error));
        stopEventually();
      });
      worker.once("error", error => { workerError = error; stopEventually(); });
      worker.once("exit", code => {
        if (watchdog) clearTimeout(watchdog);
        const budgetCheckpoint = reportedError && /Memory budget reached before completing/i.test(reportedError.message);
        const error = reportedError ? new IndexWorkerFailure(reportedError.message, Boolean(budgetCheckpoint), budgetCheckpoint ? "MEMORY_CHECKPOINT" : undefined, terminalActivitySeen) : workerError ? new IndexWorkerFailure(workerError.message, true, (workerError as NodeJS.ErrnoException).code) : !result ? new IndexWorkerFailure(`Index worker exited ${code} without a result`, true, code) : code !== 0 ? new IndexWorkerFailure(`Index worker exited ${code}`, true, code) : undefined;
        if (error) reject(error); else resolve(result!);
      });
    });
  }
}
