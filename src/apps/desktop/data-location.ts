import { createHash } from "node:crypto";
import { cp, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";

export function managedDataDirectory(baseDirectory: string, projectRoot: string): string {
  const key = createHash("sha256").update(path.resolve(projectRoot)).digest("hex").slice(0, 16);
  return path.join(path.resolve(baseDirectory), "Context Fabric Data", key);
}

export async function relocateDataDirectory(sourceDirectory: string, targetDirectory: string): Promise<void> {
  const source = path.resolve(sourceDirectory), target = path.resolve(targetDirectory); if (source === target) return;
  const targetState = await stat(target).catch(() => undefined);
  if (targetState) {
    if (!targetState.isDirectory() || (await readdir(target)).length) throw new Error(`The managed target already contains data: ${target}`);
    await rm(target, { recursive: true, force: true });
  }
  await mkdir(path.dirname(target), { recursive: true });
  if (!(await stat(source).catch(() => undefined))) { await mkdir(target, { recursive: true }); return; }
  try { await rename(source, target); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    const staging = `${target}.migrating-${process.pid}-${Date.now()}`;
    try { await cp(source, staging, { recursive: true, force: false, errorOnExist: true }); await rename(staging, target); await rm(source, { recursive: true, force: true }); }
    catch (copyError) { await rm(staging, { recursive: true, force: true }); throw copyError; }
  }
}
