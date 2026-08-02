import { Worker } from "node:worker_threads";
import { randomId } from "./ids.js";

export class WorkerInfrastructure {
  constructor(private readonly limits: { maxOldGenerationSizeMb?: number; timeoutMs?: number } = {}) {}
  run<TInput, TOutput>(operation: "echo" | "sum" | "crash", input: TInput, signal?: AbortSignal): Promise<TOutput> {
    const source = `const { parentPort } = require('node:worker_threads'); parentPort.once('message', ({ operation, input }) => { if(operation === 'crash') throw new Error('fixture worker crash'); const result = operation === 'sum' ? input.reduce((a,b)=>a+b,0) : input; parentPort.postMessage(result); });`;
    const worker = new Worker(source, { eval: true, name: `context-fabric-${randomId()}`, resourceLimits: { maxOldGenerationSizeMb: this.limits.maxOldGenerationSizeMb ?? 256 } });
    return new Promise<TOutput>((resolve, reject) => {
      let settled = false; const finish = (error?: unknown, value?: TOutput) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener("abort", abort); void worker.terminate(); error ? reject(error) : resolve(value as TOutput); };
      const abort = () => finish(signal?.reason ?? new Error("Worker cancelled"));
      const timer = setTimeout(() => finish(new Error("Worker timed out")), this.limits.timeoutMs ?? 30_000);
      signal?.addEventListener("abort", abort, { once: true });
      worker.once("message", value => finish(undefined, value as TOutput)); worker.once("error", error => finish(error)); worker.once("exit", code => { if (code !== 0) finish(new Error(`Worker exited ${code}`)); });
      worker.postMessage({ operation, input });
    });
  }
}
