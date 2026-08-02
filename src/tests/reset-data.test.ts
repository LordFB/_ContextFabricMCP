import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { clearOwnedApplicationData } from "../apps/desktop/reset-data.js";

const missing = async (filename: string) => { try { await access(filename); return false; } catch { return true; } };

test("app reset removes only Context Fabric-owned data", async () => {
  const temporary = await mkdtemp(path.join(process.cwd(), ".test-context-fabric-reset-")), project = path.join(temporary, "project"), dataDir = path.join(project, ".context-fabric", "data"), userData = path.join(temporary, "user-data");
  const source = path.join(project, "source.ts"), config = path.join(project, ".context-fabric", "config.json"), settings = path.join(userData, "desktop-settings.json"), credentials = path.join(userData, "provider-credentials.json");
  try {
    await mkdir(dataDir, { recursive: true }); await mkdir(userData, { recursive: true });
    await writeFile(source, "export const retained = true;\n"); await writeFile(config, "{}"); await writeFile(path.join(dataDir, "knowledge.sqlite"), "index"); await writeFile(settings, "{}"); await writeFile(credentials, "{}");
    await clearOwnedApplicationData({ rootPath: project, dataDir, desktopSettingsPath: settings, credentialStorePath: credentials });
    assert.equal(await missing(dataDir), true); assert.equal(await missing(config), true); assert.equal(await missing(settings), true); assert.equal(await missing(credentials), true); assert.equal(await missing(source), false);
    await assert.rejects(() => clearOwnedApplicationData({ rootPath: project, dataDir: project, desktopSettingsPath: settings, credentialStorePath: credentials }), /unsafe data directory/);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});
