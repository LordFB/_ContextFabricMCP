import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { managedDataDirectory, relocateDataDirectory } from "../apps/desktop/data-location.js";

test("managed storage location is project-specific and migrates existing data", async () => {
  const temporary = await mkdtemp(path.join(process.cwd(), ".test-context-fabric-location-")), source = path.join(temporary, "old-data"), base = path.join(temporary, "large-drive"), first = managedDataDirectory(base, path.join(temporary, "project-a")), second = managedDataDirectory(base, path.join(temporary, "project-b"));
  try {
    assert.notEqual(first, second); assert.ok(first.startsWith(path.resolve(base))); await mkdir(path.join(source, "blobs"), { recursive: true }); await writeFile(path.join(source, "knowledge.sqlite"), "database"); await writeFile(path.join(source, "blobs", "item"), "blob");
    await relocateDataDirectory(source, first); assert.equal(await readFile(path.join(first, "knowledge.sqlite"), "utf8"), "database"); assert.equal(await readFile(path.join(first, "blobs", "item"), "utf8"), "blob"); await assert.rejects(() => access(source));
    await mkdir(second, { recursive: true }); await writeFile(path.join(second, "unrelated.txt"), "keep"); await assert.rejects(() => relocateDataDirectory(first, second), /already contains data/); assert.equal(await readFile(path.join(second, "unrelated.txt"), "utf8"), "keep");
  } finally { await rm(temporary, { recursive: true, force: true }); }
});
