import { createHash } from "node:crypto";
import { watch, type Dirent, type FSWatcher } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { getHeapStatistics } from "node:v8";
import { CoreKnowledgeEmitter } from "../core/emitter.js";
import { stableId } from "../core/ids.js";
import type { Logger } from "../core/logger.js";
import type { ContextFabricRuntime } from "../core/runtime.js";
import type { Evidence, ProducerRef } from "../shared/types.js";
import type { TypeScriptFacts } from "./typescript-analysis.js";
import { invalidateArtifactKnowledge } from "../core/invalidation.js";
import { ThrottledActivitySink, type IndexActivitySink } from "../core/live.js";

const EXTRACTOR_VERSION = "3";
const JAVASCRIPT_TYPESCRIPT_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"]);
const CODE_EXTENSIONS = new Set([...JAVASCRIPT_TYPESCRIPT_EXTENSIONS, ".php"]);
const TEXT_EXTENSIONS = new Set([...CODE_EXTENSIONS, ".json", ".md", ".txt", ".css", ".html", ".yaml", ".yml"]);
export const ABSOLUTE_MAX_FILE_BYTES = 50 * 1024 * 1024;
export const DEFAULT_MAX_FILE_BYTES = ABSOLUTE_MAX_FILE_BYTES;
// Per SRS §9.2 / FR-011, agent runtime state is outside the project corpus.
// Known dependency lockfiles remain indexable per FR-033; dotfiles and
// transient *.lock files are not stable project artifacts and can otherwise
// keep watches busy.
const AGENT_DIRECTORY_SEGMENTS = new Set([".agent", ".agents", ".aider", ".claude", ".codex", ".continue", ".cursor", ".gemini", ".roo", ".windsurf"]);
const DEPENDENCY_LOCKFILES = new Set(["bun.lock", "cargo.lock", "composer.lock", "flake.lock", "gemfile.lock", "mix.lock", "pipfile.lock", "poetry.lock", "pubspec.lock", "uv.lock", "yarn.lock"]);
const FILE_SCAN_ACTIVITY_LABEL = "Files scanned";
// Applied before project .gitignore/config rules so generated dependency and
// build trees never become the accidental default corpus of a large project.
// An explicitly configured dependency root can still point inside one of these
// directories because matching is relative to that root.
const DEFAULT_IGNORES = [
  ".git", ".hg", ".svn", ".context-fabric", "$RECYCLE.BIN", "System Volume Information", "Recovery", ".Trash-*", "lost+found",
  "node_modules", "bower_components", ".pnpm-store", ".yarn", ".venv", "venv", "site-packages", "vendor", "Pods",
  ".next", ".nuxt", ".svelte-kit", ".astro", ".angular", ".vercel", ".output", "dist", "build", "out", "release", ".electron-package-cache", ".package-temp", "target", "bin", "obj", "DerivedData",
  ".cache", ".parcel-cache", ".turbo", ".vite", ".eslintcache", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".phpunit.cache", "storage/framework/cache", "storage/framework/views", "bootstrap/cache", "var/cache", ".gradle", "coverage",
  "*.bundle.js", "*.bundle.mjs", "*.bundle.cjs", "*.min.js", "*.min.mjs", "*.min.cjs", "*.js.map", "*.css.map"
];
const DEFAULT_IGNORE_SEGMENTS = new Set(DEFAULT_IGNORES);
const DEFAULT_IGNORE_NAMES = new Set(DEFAULT_IGNORES.filter(value => !value.includes("*") && !value.includes("/")).map(value => process.platform === "win32" ? value.toLocaleLowerCase() : value));
const DEFAULT_COMPLEX_IGNORES = DEFAULT_IGNORES.filter(value => value.includes("*") || value.includes("/"));

export interface SyncResult { discovered: number; indexed: number; unchanged: number; deleted: number; diagnostics: string[]; timings?: { discoveryMs: number; indexingMs: number; deletionMs: number; totalMs: number } }
export interface FilesystemIndexerOptions { sourceKind?: "filesystem" | "dependency"; logicalPrefix?: string; maxFiles?: number; maxFileBytes?: number; parserIdleMs?: number; parserMemoryMb?: number; parserConcurrency?: number; fingerprintConcurrency?: number; discoveryConcurrency?: number; activityIntervalMs?: number; activity?: IndexActivitySink }
interface FileIndexPrior { artifact_id: unknown; fingerprint: unknown; extractor_version: unknown; indexed_at: unknown; size_bytes: unknown }

function fingerprint(content: Uint8Array): string { return createHash("sha256").update(content).digest("hex"); }
function normalize(relativePath: string): string { return relativePath.split(path.sep).join("/"); }
function isHardIgnored(relativePath: string, isFile = true): boolean {
  const parts = normalize(relativePath).split("/").filter(Boolean), leaf = parts.at(-1)?.toLocaleLowerCase() ?? "";
  return parts.some(part => AGENT_DIRECTORY_SEGMENTS.has(part.toLocaleLowerCase()))
    || isFile && (leaf.startsWith(".") || leaf.endsWith(".lock") && !DEPENDENCY_LOCKFILES.has(leaf));
}
function filesystemKey(filePath: string): string { const resolved = path.resolve(filePath); return process.platform === "win32" ? resolved.toLocaleLowerCase() : resolved; }
function heapPressure(): { pressured: boolean; usedMb: number; limitMb: number } { const used = process.memoryUsage().heapUsed, limit = getHeapStatistics().heap_size_limit; return { pressured: used >= limit * .72, usedMb: Math.round(used / 1_048_576), limitMb: Math.round(limit / 1_048_576) }; }

class IgnoreMatcher {
  private readonly rules: Array<{ negate: boolean; regex: RegExp }>;
  constructor(patterns: string[]) {
    this.rules = patterns.filter(x => x.trim() && !x.trim().startsWith("#")).map(raw => {
      const trimmed = raw.trim(), negate = trimmed.startsWith("!"), value = (negate ? trimmed.slice(1) : trimmed).replace(/^\//, "").replace(/\/$/, "");
      const escaped = value.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "§§").replace(/\*/g, "[^/]*").replace(/§§/g, ".*");
      return { negate, regex: new RegExp(`(?:^|/)${escaped}(?:/|$)`) };
    });
  }
  ignores(relativePath: string): boolean {
    let ignored = false;
    for (const rule of this.rules) if (rule.regex.test(relativePath)) ignored = !rule.negate;
    return ignored;
  }
}

class TypeScriptWorkerClient {
  private worker: Worker | undefined;
  private idleTimer: NodeJS.Timeout | undefined;
  private nextId = 1;
  private analysesSinceStart = 0;
  // Amortize the expensive TypeScript module cold-start while retaining a
  // bounded recycle point for exceptionally large repositories.
  private readonly maxAnalysesPerWorker = 512;
  private readonly pending = new Map<number, { worker: Worker; resolve: (facts: TypeScriptFacts) => void; reject: (error: unknown) => void }>();
  constructor(private readonly idleMs = 3_000, private readonly memoryMb = 192) {}
  get active(): boolean { return Boolean(this.worker); }
  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    // Keep the parser referenced while callers await it. Unref'ing here lets a
    // parent indexing worker exit with code 13 when this is its only live handle.
    const worker = new Worker(new URL("./typescript-worker.js", import.meta.url), { name: "context-fabric-typescript", resourceLimits: { maxOldGenerationSizeMb: this.memoryMb } }); this.worker = worker; this.analysesSinceStart = 0;
    worker.on("message", result => {
      const request = this.pending.get(Number(result.id)); if (!request || request.worker !== worker) return;
      this.pending.delete(Number(result.id)); this.analysesSinceStart++; result.ok ? request.resolve(result.facts as TypeScriptFacts) : request.reject(new Error(String(result.error)));
      if (!this.pending.size && this.analysesSinceStart >= this.maxAnalysesPerWorker) { if (this.worker === worker) this.worker = undefined; void worker.terminate(); }
      else if (!this.pending.size) this.scheduleIdleStop();
    });
    worker.on("error", error => { for (const [id, request] of this.pending) if (request.worker === worker) { request.reject(error); this.pending.delete(id); } if (this.worker === worker) this.worker = undefined; });
    worker.on("exit", code => {
      if (this.worker === worker) this.worker = undefined;
      if (code !== 0) { const error = new Error(`TypeScript parser worker exited with code ${code}`); for (const [id, request] of this.pending) if (request.worker === worker) { request.reject(error); this.pending.delete(id); } }
    }); return worker;
  }
  analyze(fileName: string, content: string): Promise<TypeScriptFacts> {
    if (this.idleTimer) clearTimeout(this.idleTimer); const id = this.nextId++, worker = this.ensureWorker();
    return new Promise((resolve, reject) => { this.pending.set(id, { worker, resolve, reject }); worker.postMessage({ id, fileName, content }); });
  }
  private scheduleIdleStop(): void { if (this.idleTimer) clearTimeout(this.idleTimer); this.idleTimer = setTimeout(() => { const worker = this.worker; this.worker = undefined; if (worker) void worker.terminate(); }, this.idleMs); this.idleTimer.unref(); }
  close(): void { if (this.idleTimer) clearTimeout(this.idleTimer); const worker = this.worker; this.worker = undefined; if (worker) void worker.terminate(); }
}

class TypeScriptWorkerPool {
  private readonly workers: TypeScriptWorkerClient[];
  private next = 0;
  constructor(concurrency: number, idleMs: number, memoryMb: number) {
    this.workers = Array.from({ length: concurrency }, () => new TypeScriptWorkerClient(idleMs, memoryMb));
  }
  get active(): boolean { return this.workers.some(worker => worker.active); }
  analyze(fileName: string, content: string): Promise<TypeScriptFacts> {
    return this.workers[this.next++ % this.workers.length]!.analyze(fileName, content);
  }
  close(): void { for (const worker of this.workers) worker.close(); }
}

export class FilesystemIndexer {
  readonly sourceId: string;
  private readonly producer: ProducerRef;
  private readonly emit: CoreKnowledgeEmitter;
  private readonly analysis: TypeScriptWorkerPool;
  private readonly activity: ThrottledActivitySink;
  private readonly fingerprintConcurrency: number;
  private readonly parserConcurrency: number;
  private readonly discoveryConcurrency: number;
  private scanDiagnostics: string[] = [];
  private syncProgress: { current: number; total?: number } = { current: 0 };
  constructor(private readonly runtime: ContextFabricRuntime, private readonly root: string, private readonly logger: Logger, private readonly options: FilesystemIndexerOptions = {}) {
    this.sourceId = stableId(runtime.config.project.id, "source", path.resolve(root));
    this.producer = { pluginId: "context.filesystem", pluginVersion: EXTRACTOR_VERSION, component: "extractor" };
    this.emit = new CoreKnowledgeEmitter(runtime.database, runtime.blobs, runtime.config.project.id, this.producer);
    const parserMemoryMb = options.parserMemoryMb ?? 192, memoryMb = runtime.config.resourcePolicy?.indexingWorkerMemoryMb ?? 4_096;
    const parserMemoryBound = Math.max(1, Math.floor(Math.max(parserMemoryMb, memoryMb - 256) / parserMemoryMb));
    this.parserConcurrency = Math.max(1, Math.min(8, parserMemoryBound, options.parserConcurrency ?? runtime.config.workerConcurrency));
    this.analysis = new TypeScriptWorkerPool(this.parserConcurrency, options.parserIdleMs ?? 3_000, parserMemoryMb); this.activity = new ThrottledActivitySink(options.activity, options.activityIntervalMs ?? 75);
    const maxFileMb = Math.max(1, (options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES) / 1_048_576);
    const memoryBound = Math.max(1, Math.floor(Math.max(128, memoryMb - 256) / maxFileMb));
    this.fingerprintConcurrency = Math.max(1, Math.min(16, memoryBound, options.fingerprintConcurrency ?? Math.max(4, runtime.config.workerConcurrency * 4)));
    this.discoveryConcurrency = Math.max(1, Math.min(64, options.discoveryConcurrency ?? Math.max(8, runtime.config.workerConcurrency * 8)));
  }

  resourceState(): { parserWorkerActive: boolean; parserConcurrency: number; fingerprintConcurrency: number; discoveryConcurrency: number } { return { parserWorkerActive: this.analysis.active, parserConcurrency: this.parserConcurrency, fingerprintConcurrency: this.fingerprintConcurrency, discoveryConcurrency: this.discoveryConcurrency }; }
  resetProgress(): void { this.syncProgress = { current: 0 }; }
  progressState(): { current: number; total?: number } { return { ...this.syncProgress }; }

  async sync(extraIgnores: string[] = []): Promise<SyncResult> {
    this.scanDiagnostics = [];
    this.resetProgress();
    const syncStartedMs = performance.now();
    this.activity.emit({ stage: "discovery", action: "started", label: FILE_SCAN_ACTIVITY_LABEL, detail: `0 files · ${this.root}` }, true);
    const gitignore = await readFile(path.join(this.root, ".gitignore"), "utf8").catch(() => "");
    const matcher = new IgnoreMatcher([...gitignore.split(/\r?\n/), ...extraIgnores]);
    const defaultComplexMatcher = new IgnoreMatcher(DEFAULT_COMPLEX_IGNORES);
    const files: string[] = [], discoveryDiagnostics: string[] = []; let discoveryMemoryBounded = false;
    const directories: Array<{ absolute: string; relative: string }> = [{ absolute: this.root, relative: "" }];
    let activeDirectories = 0, discoverySettled = false;
    await new Promise<void>((resolve, reject) => {
      const settle = (): void => { if (!discoverySettled) { discoverySettled = true; resolve(); } };
      const fail = (error: unknown): void => { if (!discoverySettled) { discoverySettled = true; reject(error); } };
      const scan = async (directory: { absolute: string; relative: string }): Promise<void> => {
        if (discoveryMemoryBounded || this.options.maxFiles !== undefined && files.length >= this.options.maxFiles) return;
        let entries: Dirent[];
        try { entries = await readdir(directory.absolute, { withFileTypes: true }); }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (!["EACCES", "EPERM", "ENOENT"].includes(String(code))) throw error;
          const relative = directory.relative || ".", message = `${relative}: skipped inaccessible directory (${code})`;
          if (discoveryDiagnostics.length < 100) discoveryDiagnostics.push(message);
          this.logger.log("warning", "Filesystem directory skipped", { directory: directory.absolute, code }); return;
        }
        for (const entry of entries) {
          const absolute = path.join(directory.absolute, entry.name), relative = directory.relative ? `${directory.relative}/${entry.name}` : entry.name;
          const ignoreName = process.platform === "win32" ? entry.name.toLocaleLowerCase() : entry.name;
          if (isHardIgnored(entry.name, entry.isFile()) || DEFAULT_IGNORE_NAMES.has(ignoreName) || defaultComplexMatcher.ignores(relative) || matcher.ignores(relative)) continue;
          if (entry.isDirectory()) directories.push({ absolute, relative });
          else if (entry.isFile()) {
            files.push(absolute); this.syncProgress.current = files.length; this.activity.emit({ stage: "discovery", action: "checking", label: FILE_SCAN_ACTIVITY_LABEL, detail: `${files.length.toLocaleString()} files · ${relative}` });
            if (files.length % 4_096 === 0) { const memory = heapPressure(); if (memory.pressured) { discoveryMemoryBounded = true; directories.length = 0; discoveryDiagnostics.push(`Discovery paused at ${files.length} files because heap usage reached ${memory.usedMb}/${memory.limitMb} MiB.`); return; } }
            if (this.options.maxFiles !== undefined && files.length >= this.options.maxFiles) { directories.length = 0; return; }
          }
        }
      };
      const pump = (): void => {
        if (discoverySettled) return;
        while (!discoveryMemoryBounded && activeDirectories < this.discoveryConcurrency && directories.length && !(this.options.maxFiles !== undefined && files.length >= this.options.maxFiles)) {
          const directory = directories.shift()!; activeDirectories++;
          void scan(directory).then(() => { activeDirectories--; if (!activeDirectories && !directories.length) settle(); else pump(); }, fail);
        }
        if (!activeDirectories && (!directories.length || discoveryMemoryBounded || this.options.maxFiles !== undefined && files.length >= this.options.maxFiles)) settle();
      };
      pump();
    });
    const discoveryCompletedMs = performance.now();
    this.syncProgress = { current: 0, total: files.length };
    this.activity.emit({ stage: "discovery", action: "completed", label: FILE_SCAN_ACTIVITY_LABEL, detail: `${files.length.toLocaleString()} files · ${this.root}` }, true);
    this.upsertSource();
    const result: SyncResult = { discovered: files.length, indexed: 0, unchanged: 0, deleted: 0, diagnostics: discoveryDiagnostics };
    if (this.options.maxFiles !== undefined && files.length >= this.options.maxFiles) result.diagnostics.push(`Source reached configured maxFiles=${this.options.maxFiles}; dependency traversal was bounded.`);
    const seen = new Set(files.map(filesystemKey));
    const priorByPath = new Map<string, FileIndexPrior>();
    for (const row of this.runtime.database.raw.prepare(`SELECT state.absolute_path,state.artifact_id,state.fingerprint,state.extractor_version,state.indexed_at,artifact.size_bytes
      FROM file_index_state state JOIN artifacts artifact ON artifact.id=state.artifact_id WHERE state.source_id=?`).all(this.sourceId)) priorByPath.set(filesystemKey(String(row.absolute_path)), row as unknown as FileIndexPrior);
    let processed = 0, nextFile = 0, indexingMemoryBounded = false;
    const runLane = async (): Promise<void> => {
      while (!indexingMemoryBounded) {
        const index = nextFile++; if (index >= files.length) return; const file = files[index]!;
        try { (await this.indexFile(file, false, priorByPath.get(filesystemKey(file)) ?? null)) ? result.indexed++ : result.unchanged++; }
        catch (error) { const message = `${file}: ${error instanceof Error ? error.message : String(error)}`; result.diagnostics.push(message); this.logger.log("warning", "Artifact indexing failed", { file, message }); }
        processed++; this.syncProgress.current = processed;
        if (processed % 64 === 0) { const memory = heapPressure(); if (memory.pressured) { indexingMemoryBounded = true; result.diagnostics.push(`Indexing checkpointed after ${processed}/${files.length} files because heap usage reached ${memory.usedMb}/${memory.limitMb} MiB; refresh again to resume incrementally.`); } }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.fingerprintConcurrency, files.length) }, () => runLane()));
    this.syncProgress.current = processed;
    const indexingCompletedMs = performance.now();
    result.diagnostics.push(...this.scanDiagnostics);
    const indexed = this.runtime.database.raw.prepare("SELECT artifact_id, absolute_path FROM file_index_state WHERE source_id=?").all(this.sourceId);
    const discoveryComplete = !discoveryMemoryBounded && !(this.options.maxFiles !== undefined && files.length >= this.options.maxFiles);
    if (discoveryComplete) for (const row of indexed) if (!seen.has(filesystemKey(String(row.absolute_path)))) { this.invalidate(String(row.artifact_id), true); result.deleted++; }
    const deletionCompletedMs = performance.now();
    result.timings = { discoveryMs: Math.round(discoveryCompletedMs - syncStartedMs), indexingMs: Math.round(indexingCompletedMs - discoveryCompletedMs), deletionMs: Math.round(deletionCompletedMs - indexingCompletedMs), totalMs: Math.round(deletionCompletedMs - syncStartedMs) };
    const completed = new Date().toISOString(), status = result.diagnostics.length ? "degraded" : "ready";
    this.runtime.database.raw.prepare("UPDATE sources SET status=?,last_sync_at=?,last_successful_sync_at=?,updated_at=?,error=? WHERE id=?")
      .run(status, completed, completed, completed, result.diagnostics.length ? result.diagnostics.join("\n").slice(0, 4000) : null, this.sourceId);
    this.activity.emit({ stage: "persistence", action: "completed", label: "Filesystem source committed", detail: `${result.indexed} changed · ${result.unchanged} unchanged · ${result.deleted} deleted`, graphChanged: result.indexed > 0 || result.deleted > 0 }, true);
    return result;
  }

  async reindexArtifact(artifactId: string): Promise<boolean> {
    const row = this.runtime.database.raw.prepare("SELECT absolute_path FROM file_index_state WHERE artifact_id=? AND source_id=?").get(artifactId, this.sourceId);
    if (!row) return false;
    this.runtime.database.raw.prepare("UPDATE file_index_state SET extractor_version='' WHERE artifact_id=?").run(artifactId);
    return this.indexFile(String(row.absolute_path));
  }

  watch(onUpdate?: (result: SyncResult) => void, options: { signalOnly?: boolean } = {}): FSWatcher {
    let timer: NodeJS.Timeout | undefined; const defaultMatcher = new IgnoreMatcher(DEFAULT_IGNORES), pending = new Set<string>();
    const watcher = watch(this.root, { recursive: true }, (_event, fileName) => {
      if (!fileName || isHardIgnored(String(fileName)) || defaultMatcher.ignores(normalize(String(fileName))) || normalize(String(fileName)).split("/").some(part => DEFAULT_IGNORE_SEGMENTS.has(part))) return;
      pending.add(String(fileName)); if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const changed = [...pending]; pending.clear();
        if (options.signalOnly) { onUpdate?.({ discovered: changed.length, indexed: 0, unchanged: 0, deleted: 0, diagnostics: [] }); return; }
        void (async (): Promise<SyncResult> => {
          const result: SyncResult = { discovered: changed.length, indexed: 0, unchanged: 0, deleted: 0, diagnostics: [] };
          for (const relative of changed) {
            const absolute = path.join(this.root, relative);
            try { const value = await stat(absolute); if (value.isFile()) (await this.indexFile(absolute, true)) ? result.indexed++ : result.unchanged++; }
            catch (error) {
              if ((error as NodeJS.ErrnoException).code === "ENOENT") { const prior = this.runtime.database.raw.prepare("SELECT artifact_id FROM file_index_state WHERE absolute_path=? AND source_id=?").get(path.resolve(absolute), this.sourceId); if (prior) { this.invalidate(String(prior.artifact_id), true); result.deleted++; } }
              else { const message = `${relative}: ${error instanceof Error ? error.message : String(error)}`; result.diagnostics.push(message); }
            }
          }
          return result;
        })().then(result => onUpdate?.(result))
          .catch(error => this.logger.log("warning", "Incremental filesystem update failed", { files: changed.length, message: String(error) }));
      }, 150);
    });
    return watcher;
  }
  close(): void { this.analysis.close(); }

  private upsertSource(): void {
    const now = new Date().toISOString();
    const kind = this.options.sourceKind ?? "filesystem", provider = kind === "dependency" ? "context.dependency-filesystem" : "context.filesystem";
    this.runtime.database.raw.prepare("INSERT INTO sources(id, project_id, provider_id, kind, name, config_ref, status, metadata_json, created_at, updated_at, last_sync_at) VALUES (?, ?, ?, ?, ?, ?, 'syncing', ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status='syncing', metadata_json=excluded.metadata_json, updated_at=excluded.updated_at,last_sync_at=excluded.last_sync_at")
      .run(this.sourceId, this.runtime.config.project.id, provider, kind, path.basename(this.root), this.root, JSON.stringify({ explicit: true, maxFiles: this.options.maxFiles ?? null, maxFileBytes: this.options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES, staleAfterMs: 7 * 86_400_000 }), now, now, now);
  }

  async indexFile(absolutePath: string, forceFingerprint = false, knownPrior?: FileIndexPrior | null): Promise<boolean> {
    const relativeLabel = normalize(path.relative(this.root, absolutePath));
    if (isHardIgnored(relativeLabel)) {
      const prior = this.runtime.database.raw.prepare("SELECT artifact_id FROM file_index_state WHERE absolute_path=? AND source_id=?").get(path.resolve(absolutePath), this.sourceId);
      if (prior) this.invalidate(String(prior.artifact_id), true);
      return false;
    }
    this.activity.emit({ stage: "fingerprint", action: "checking", label: path.basename(relativeLabel), detail: relativeLabel });
    const fileStat = await stat(absolutePath), maxFileBytes = this.options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    if (fileStat.size > maxFileBytes) return this.indexOversizedFile(absolutePath, fileStat.size, fileStat.mtimeMs, maxFileBytes, knownPrior);
    const resolvedPath = path.resolve(absolutePath);
    const prior = knownPrior === undefined ? this.runtime.database.raw.prepare(`SELECT state.artifact_id,state.fingerprint,state.extractor_version,state.indexed_at,artifact.size_bytes
      FROM file_index_state state JOIN artifacts artifact ON artifact.id=state.artifact_id WHERE state.absolute_path=?`).get(resolvedPath) as FileIndexPrior | undefined : knownPrior ?? undefined;
    const indexedAt = Date.parse(String(prior?.indexed_at ?? ""));
    // FR-012: retain the durable content hash, but avoid rereading bytes when
    // filesystem metadata proves the file has not changed since that hash was
    // committed. Watch events force hashing to cover coarse timestamp filesystems.
    if (!forceFingerprint && prior?.extractor_version === EXTRACTOR_VERSION && Number(prior.size_bytes) === fileStat.size && Number.isFinite(indexedAt) && fileStat.mtimeMs <= indexedAt) {
      this.activity.emit({ stage: "fingerprint", action: "unchanged", label: path.basename(relativeLabel), detail: `${relativeLabel} · metadata unchanged` }); return false;
    }
    const bytes = await readFile(absolutePath), hash = fingerprint(bytes);
    if (prior?.fingerprint === hash && prior?.extractor_version === EXTRACTOR_VERSION) {
      this.runtime.database.raw.prepare("UPDATE file_index_state SET indexed_at=? WHERE absolute_path=?").run(new Date().toISOString(), resolvedPath);
      this.activity.emit({ stage: "fingerprint", action: "unchanged", label: path.basename(relativeLabel), detail: relativeLabel }); return false;
    }
    this.activity.emit({ stage: "fingerprint", action: "completed", label: path.basename(relativeLabel), detail: `${relativeLabel} · ${fileStat.size.toLocaleString()} bytes` });
    if (prior) this.invalidate(String(prior.artifact_id), false);
    const localRelative = normalize(path.relative(this.root, absolutePath)), relative = this.options.logicalPrefix ? `${this.options.logicalPrefix.replace(/\/$/, "")}/${localRelative}` : localRelative, extension = path.extname(absolutePath).toLowerCase();
    const textual = TEXT_EXTENSIONS.has(extension) || bytes.every((value, index) => index > 8192 || value === 9 || value === 10 || value === 13 || value >= 32);
    const artifact = await this.emit.emitArtifact({ sourceId: this.sourceId, artifactType: CODE_EXTENSIONS.has(extension) ? "core:source-code" : textual ? "core:text" : "core:opaque",
      uri: pathToFileURL(absolutePath).href, name: relative, mediaType: textual ? extension === ".json" ? "application/json" : "text/plain" : "application/octet-stream", content: bytes,
      metadata: { relativePath: relative, extension } });
    const evidence: Evidence[] = [{ kind: "artifact", refId: artifact.id, explanation: `Filesystem snapshot ${hash}` }];
    const fileEntity = await this.emit.emitEntity({ kind: "core:file", name: path.basename(relative), qualifiedName: relative,
      identity: { strategy: "artifact-local", scope: this.sourceId, key: relative }, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: "whole artifact" } },
      attributes: { extension, contentHash: hash }, evidence, confidence: 1 });
    this.activity.emit({ stage: "extraction", action: "created", label: path.basename(relative), detail: relative, graphChanged: true });
    if (JAVASCRIPT_TYPESCRIPT_EXTENSIONS.has(extension)) await this.indexTypeScript(absolutePath, relative, bytes.toString("utf8"), artifact.id, fileEntity.id, evidence);
    if (path.basename(relative) === "package.json") await this.indexManifest(relative, bytes.toString("utf8"), artifact.id, fileEntity.id, evidence);
    this.runtime.database.raw.prepare("INSERT INTO file_index_state(artifact_id, absolute_path, fingerprint, extractor_version, indexed_at, source_id) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(absolute_path) DO UPDATE SET artifact_id=excluded.artifact_id, fingerprint=excluded.fingerprint, extractor_version=excluded.extractor_version, indexed_at=excluded.indexed_at, source_id=excluded.source_id")
      .run(artifact.id, path.resolve(absolutePath), hash, EXTRACTOR_VERSION, new Date().toISOString(), this.sourceId);
    this.activity.emit({ stage: "persistence", action: "changed", label: path.basename(relative), detail: relative, graphChanged: true });
    return true;
  }

  private async indexOversizedFile(absolutePath: string, sizeBytes: number, mtimeMs: number, maxFileBytes: number, knownPrior?: FileIndexPrior | null): Promise<boolean> {
    const localRelative = normalize(path.relative(this.root, absolutePath)), relative = this.options.logicalPrefix ? `${this.options.logicalPrefix.replace(/\/$/, "")}/${localRelative}` : localRelative;
    const extension = path.extname(absolutePath).toLowerCase(), textual = TEXT_EXTENSIONS.has(extension);
    const hash = createHash("sha256").update(`metadata-only:${sizeBytes}:${mtimeMs}`).digest("hex");
    const message = `${relative}: content omitted because ${sizeBytes} bytes exceeds maxFileBytes=${maxFileBytes}`;
    if (this.scanDiagnostics.length < 100) this.scanDiagnostics.push(message);
    this.logger.log("warning", "Oversized artifact indexed as metadata only", { file: absolutePath, sizeBytes, maxFileBytes });
    const prior = knownPrior === undefined ? this.runtime.database.raw.prepare("SELECT artifact_id, fingerprint, extractor_version FROM file_index_state WHERE absolute_path=?").get(path.resolve(absolutePath)) : knownPrior ?? undefined;
    if (prior?.fingerprint === hash && prior?.extractor_version === EXTRACTOR_VERSION) {
      this.activity.emit({ stage: "fingerprint", action: "unchanged", label: path.basename(relative), detail: message }); return false;
    }
    this.activity.emit({ stage: "fingerprint", action: "completed", label: path.basename(relative), detail: message });
    if (prior) this.invalidate(String(prior.artifact_id), false);
    const artifact = await this.emit.emitArtifact({ sourceId: this.sourceId, artifactType: CODE_EXTENSIONS.has(extension) ? "core:source-code" : textual ? "core:text" : "core:opaque",
      uri: pathToFileURL(absolutePath).href, name: relative, mediaType: textual ? extension === ".json" ? "application/json" : "text/plain" : "application/octet-stream",
      metadata: { relativePath: relative, extension, sizeBytes, contentOmitted: true, omissionReason: "max-file-bytes", maxFileBytes } });
    const evidence: Evidence[] = [{ kind: "artifact", refId: artifact.id, explanation: `Filesystem metadata snapshot ${hash}; content omitted at ${sizeBytes} bytes` }];
    await this.emit.emitEntity({ kind: "core:file", name: path.basename(relative), qualifiedName: relative,
      identity: { strategy: "artifact-local", scope: this.sourceId, key: relative }, primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: "whole artifact" } },
      attributes: { extension, contentHash: hash, sizeBytes, contentOmitted: true }, evidence, confidence: 1 });
    this.runtime.database.raw.prepare("INSERT INTO file_index_state(artifact_id, absolute_path, fingerprint, extractor_version, indexed_at, source_id) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(absolute_path) DO UPDATE SET artifact_id=excluded.artifact_id, fingerprint=excluded.fingerprint, extractor_version=excluded.extractor_version, indexed_at=excluded.indexed_at, source_id=excluded.source_id")
      .run(artifact.id, path.resolve(absolutePath), hash, EXTRACTOR_VERSION, new Date().toISOString(), this.sourceId);
    this.activity.emit({ stage: "persistence", action: "changed", label: path.basename(relative), detail: message, graphChanged: true });
    return true;
  }

  private async indexTypeScript(file: string, relative: string, content: string, artifactId: string, fileEntityId: string, evidence: Evidence[]): Promise<void> {
    const extension = path.extname(file).toLowerCase(), language = [".js", ".jsx", ".mjs", ".cjs"].includes(extension) ? "javascript" : "typescript";
    this.activity.emit({ stage: "parsing", action: "started", label: path.basename(relative), detail: `${language === "javascript" ? "JavaScript" : "TypeScript"} syntax analysis` });
    const facts = await this.analysis.analyze(file, content);
    const lineEvidence = (line: number, column: number): Evidence[] => [{ kind: "artifact", artifactFragment: { artifactId, locator: { type: "source-range", start: { line, column }, end: { line, column: column + 1 } } } }];
    await this.runtime.database.transactionAsync(async () => {
      for (const symbol of facts.symbols) {
      const entity = await this.emit.emitEntity({ kind: symbol.kind, name: symbol.name, qualifiedName: `${relative}#${symbol.name}`,
        identity: { strategy: "artifact-local", scope: relative, key: `${symbol.kind}:${symbol.container ? `${symbol.container}.` : ""}${symbol.name}` }, primaryArtifact: { artifactId, locator: { type: "source-range", start: { line: symbol.line, column: symbol.column }, end: { line: symbol.line, column: symbol.column + symbol.name.length } } },
        attributes: { exported: symbol.exported, language, line: symbol.line, column: symbol.column, ...(symbol.container ? { container: symbol.container } : {}) }, evidence: lineEvidence(symbol.line, symbol.column), confidence: 1 });
      if (symbol.exported) await this.emit.emitRelationship({ type: "core:exports", source: { entityId: fileEntityId }, target: { entityId: entity.id }, status: "observed", evidence: lineEvidence(symbol.line, symbol.column), confidence: 1 });
      }
      for (const item of facts.imports) {
      const target = await this.emit.emitEntity({ kind: "core:module", name: item.specifier, qualifiedName: item.specifier,
        identity: { strategy: "qualified-name", scope: this.runtime.config.project.id, key: item.specifier }, attributes: { external: !item.specifier.startsWith(".") }, evidence: lineEvidence(item.line, item.column), confidence: 1 });
      await this.emit.emitRelationship({ type: "core:imports", source: { entityId: fileEntityId }, target: { entityId: target.id }, status: "observed", evidence: lineEvidence(item.line, item.column), attributes: { names: item.names }, confidence: 1 });
      }
      const insert = this.runtime.database.raw.prepare("INSERT OR IGNORE INTO symbol_references(artifact_id, symbol, line, column_number, kind) VALUES (?, ?, ?, ?, ?)");
      for (const ref of facts.references) insert.run(artifactId, ref.symbol, ref.line, ref.column, ref.kind);
    });
    this.activity.emit({ stage: "parsing", action: "completed", label: path.basename(relative), detail: `${facts.symbols.length} symbols · ${facts.imports.length} imports · ${facts.references.length} references`, graphChanged: facts.symbols.length > 0 || facts.imports.length > 0 });
  }

  private async indexManifest(relative: string, content: string, artifactId: string, fileEntityId: string, evidence: Evidence[]): Promise<void> {
    const manifest = JSON.parse(content) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    await this.runtime.database.transactionAsync(async () => { for (const [name, version] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
      const target = await this.emit.emitEntity({ kind: "core:package", name, qualifiedName: name,
        identity: { strategy: "qualified-name", scope: "npm", key: name }, attributes: { requestedVersion: version }, evidence, confidence: 1 });
      await this.emit.emitRelationship({ type: "core:depends-on", source: { entityId: fileEntityId }, target: { entityId: target.id }, status: "observed", evidence,
        attributes: { manifest: relative, requestedVersion: version }, confidence: 1 });
    } });
  }

  private invalidate(artifactId: string, deleted: boolean): void {
    invalidateArtifactKnowledge(this.runtime.database, artifactId, deleted);
    if (deleted) this.runtime.database.raw.prepare("DELETE FROM file_index_state WHERE artifact_id=?").run(artifactId);
  }
}
