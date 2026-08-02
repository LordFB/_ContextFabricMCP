import { parentPort } from "node:worker_threads";
import { analyzeTypeScript } from "./typescript-analysis.js";

parentPort?.on("message", ({ id, fileName, content }: { id: number; fileName: string; content: string }) => {
  try { parentPort?.postMessage({ id, ok: true, facts: analyzeTypeScript(fileName, content) }); }
  catch (error) { parentPort?.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) }); }
});
