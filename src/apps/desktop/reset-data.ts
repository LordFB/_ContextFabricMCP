import { rm } from "node:fs/promises";
import path from "node:path";

export interface ResetDataPaths { rootPath: string; dataDir: string; desktopSettingsPath: string; credentialStorePath: string }

export function assertSafeResetDataPaths(paths: ResetDataPaths): void {
  const rootPath = path.resolve(paths.rootPath), dataDir = path.resolve(paths.dataDir), filesystemRoot = path.parse(dataDir).root;
  if (dataDir === filesystemRoot || dataDir === rootPath || dataDir.split(path.sep).filter(Boolean).length < 2) {
    throw new Error("Refusing to clear an unsafe data directory; choose a dedicated Context Fabric data directory first");
  }
}

export async function clearOwnedApplicationData(paths: ResetDataPaths): Promise<void> {
  assertSafeResetDataPaths(paths);
  const rootPath = path.resolve(paths.rootPath), dataDir = path.resolve(paths.dataDir);
  // Only paths owned by Context Fabric are removed. The selected project root
  // itself and every project source file remain outside these exact targets.
  await rm(dataDir, { recursive: true, force: true });
  await rm(path.join(rootPath, ".context-fabric", "config.json"), { force: true });
  await rm(path.resolve(paths.desktopSettingsPath), { force: true });
  await rm(path.resolve(paths.credentialStorePath), { force: true });
}
