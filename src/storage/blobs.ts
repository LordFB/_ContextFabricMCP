import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BlobRef } from "../shared/types.js";

export class BlobStore {
  private readonly readyDirectories = new Set<string>();
  constructor(private readonly root: string) {}
  private pathFor(hash: string): string { return path.join(this.root, "sha256", hash.slice(0, 2), hash); }
  async put(content: Uint8Array, mediaType?: string): Promise<BlobRef> {
    const hash = createHash("sha256").update(content).digest("hex");
    const target = this.pathFor(hash);
    const directory = path.dirname(target);
    if (!this.readyDirectories.has(directory)) { await mkdir(directory, { recursive: true }); this.readyDirectories.add(directory); }
    try { await writeFile(target, content, { flag: "wx" }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    const ref: BlobRef = { hash, sizeBytes: content.byteLength };
    if (mediaType) ref.mediaType = mediaType;
    return ref;
  }
  get(ref: BlobRef): Promise<Buffer> { return readFile(this.pathFor(ref.hash)); }
  async prune(referenced: Set<string>): Promise<{ removed: number; bytes: number }> { let removed = 0, bytes = 0, prefixes: string[] = []; try { prefixes = await readdir(path.join(this.root, "sha256")); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { removed, bytes }; throw error; }
    for (const prefix of prefixes) { const directory = path.join(this.root, "sha256", prefix); for (const entry of await readdir(directory, { withFileTypes: true })) if (entry.isFile() && !referenced.has(entry.name)) { const target = path.join(directory, entry.name); const content = await readFile(target); bytes += content.byteLength; await rm(target); removed++; } } return { removed, bytes }; }
}
