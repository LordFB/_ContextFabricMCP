import { access, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { packager } from "@electron/packager";
import { listPackage } from "@electron/asar";
import { App as MacApp } from "../node_modules/@electron/packager/dist/mac.js";

const root = process.cwd(), outputArgument = process.argv.find(argument => argument.startsWith("--out="))?.slice(6), output = path.resolve(root, outputArgument || "release"), requested = process.argv.includes("--matrix")
  ? ["win32", "linux", "darwin"]
  : [process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux"];
const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const electronVersion = String(packageJson.devDependencies.electron).replace(/^[^\d]*/, "");
const appIcon = path.join(root, "assets", "context-fabric-icon");
await mkdir(output, { recursive: true });

const escapedOutput = path.relative(root, output).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("\\", "[\\\\/]");
const ignore = [
  ...(escapedOutput && !escapedOutput.startsWith("..") ? [new RegExp(`^[\\\\/]${escapedOutput}(?:[\\\\/]|$)`)] : []),
  /^[\\/]release(?:[\\/]|$)/, /^[\\/]\.package-temp(?:[\\/]|$)/, /^[\\/]\.electron-package-cache(?:[\\/]|$)/, /^[\\/]\.context-fabric(?:[\\/]|$)/, /^[\\/]\.test-context-fabric-/, /^[\\/]\.git(?:[\\/]|$)/,
  /^[\\/]\.github(?:[\\/]|$)/, /^[\\/]\.agents(?:[\\/]|$)/, /^[\\/]docs(?:[\\/]|$)/, /^[\\/]scripts(?:[\\/]|$)/,
  /^[\\/]dist[\\/](?:tests|benchmarks)(?:[\\/]|$)/, /^[\\/]src[\\/](?!apps(?:[\\/]|$))/,
  /^[\\/]src[\\/]apps[\\/](?!desktop(?:[\\/]|$))/, /^[\\/]src[\\/]apps[\\/]desktop[\\/](?!index\.html$|preload\.cjs$|live-graph\.bundle\.js$)/
];

const outputs = [];
for (const platform of requested) {
  const packaged = await packager({ dir: root, out: output, name: "Context Fabric", executableName: "context-fabric", appVersion: packageJson.version,
    electronVersion, platform, arch: "x64", overwrite: true, prune: true, asar: true, ignore, osxSign: false, appBundleId: "com.contextfabric.desktop",
    icon: appIcon,
    download: { cacheRoot: path.join(root, ".electron-package-cache") } });
  outputs.push(...packaged.map(directory => ({ platform, directory, packagingMode: "electron-packager" })));
}

// Electron's macOS archive uses framework symlinks. On Windows without the
// Create symbolic links privilege, Packager intentionally skips Darwin. For a
// CI-transferable unsigned bundle, extract every real archive member and
// materialize those 14 in-bundle aliases as regular files/directories, then let
// Packager's own MacApp implementation update plists, helpers and app names.
if (process.platform === "win32" && requested.includes("darwin") && !outputs.some(output => output.platform === "darwin")) {
  const run = (command, args) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true }); let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject); child.on("close", code => resolve({ code, stdout, stderr }));
  });
  const findFile = async (directory, filename) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) { const nested = await findFile(absolute, filename); if (nested) return nested; }
      else if (entry.name === filename) return absolute;
    }
  };
  const archive = await findFile(path.join(root, ".electron-package-cache"), `electron-v${electronVersion}-darwin-x64.zip`);
  if (!archive) throw new Error("Downloaded Electron Darwin archive was not found in the package cache");
  const listing = await run("tar", ["-tvf", archive]);
  if (listing.code !== 0) throw new Error(`Could not inspect Darwin archive: ${listing.stderr}`);
  const aliases = listing.stdout.split(/\r?\n/).filter(line => line.startsWith("l")).map(line => {
    const marker = line.indexOf("Electron.app/"); const arrow = line.lastIndexOf(" -> ");
    if (marker < 0 || arrow < marker) throw new Error(`Unrecognized Darwin archive symlink: ${line}`);
    return { name: line.slice(marker, arrow), target: line.slice(arrow + 4) };
  });
  if (!aliases.length) throw new Error("Darwin archive did not contain the expected framework aliases");
  const template = await mkdtemp(path.join(root, ".darwin-template-"));
  try {
    const extracted = await run("tar", ["-xf", archive, "-C", template]);
    if (extracted.code !== 0 && !extracted.stderr.includes("Can't create")) throw new Error(`Could not extract Darwin archive: ${extracted.stderr}`);
    for (const alias of aliases.sort((a, b) => b.name.split("/").length - a.name.split("/").length)) {
      const destination = path.join(template, ...alias.name.split("/"));
      const source = path.resolve(path.dirname(destination), ...alias.target.split("/"));
      const sourceStat = await stat(source);
      if (sourceStat.isDirectory()) await cp(source, destination, { recursive: true }); else await cp(source, destination);
    }
    const prebuiltAsar = outputs.find(item => item.platform === "win32" || item.platform === "linux");
    if (!prebuiltAsar) throw new Error("A native package is required as the source of the platform-independent app.asar");
    const asarPath = path.join(prebuiltAsar.directory, "resources", "app.asar"); await access(asarPath);
    const finalPath = path.join(output, "Context Fabric-darwin-x64"); await rm(finalPath, { recursive: true, force: true });
    const app = new MacApp({ dir: root, out: output, name: "Context Fabric", executableName: "context-fabric", appVersion: packageJson.version,
      electronVersion, platform: "darwin", arch: "x64", prune: true, asar: false, prebuiltAsar: asarPath, osxSign: false,
      appBundleId: "com.contextfabric.desktop", icon: appIcon }, template);
    const directory = await app.create();
    outputs.push({ platform: "darwin", directory, packagingMode: "materialized-framework-aliases" });
  } catch (error) { await rm(template, { recursive: true, force: true }); throw error; }
}
const missingPlatforms = requested.filter(platform => !outputs.some(output => output.platform === platform));
if (missingPlatforms.length) throw new Error(`Electron Packager did not produce requested platform(s): ${missingPlatforms.join(", ")}`);

async function bytes(directory) { let total = 0; for (const entry of await readdir(directory, { withFileTypes: true })) { const absolute = path.join(directory, entry.name); if (entry.isDirectory()) total += await bytes(absolute); else if (entry.isFile()) total += (await stat(absolute)).size; } return total; }
const requiredAsarFiles = ["/assets/context-fabric-icon.png", "/dist/apps/desktop/main.js", "/dist/apps/desktop/credential-store.js", "/dist/core/indexing-worker.js", "/dist/core/derivation-worker.js", "/dist/core/source-sync-worker.js", "/src/apps/desktop/index.html", "/src/apps/desktop/preload.cjs", "/src/apps/desktop/live-graph.bundle.js"];
const manifest = [];
for (const item of outputs) {
  const asarPath = item.platform === "darwin" ? path.join(item.directory, "Context Fabric.app", "Contents", "Resources", "app.asar") : path.join(item.directory, "resources", "app.asar");
  await access(asarPath); const files = listPackage(asarPath).map(file => file.replaceAll("\\", "/")); const missing = requiredAsarFiles.filter(file => !files.includes(file)); if (missing.length) throw new Error(`${item.platform} package is missing: ${missing.join(", ")}`);
  const executable = item.platform === "darwin" ? path.join(item.directory, "Context Fabric.app", "Contents", "MacOS", "context-fabric") : item.platform === "win32" ? path.join(item.directory, "context-fabric.exe") : path.join(item.directory, "context-fabric");
  const executableHeader = (await readFile(executable)).subarray(0, 4).toString("hex");
  const validHeader = item.platform === "win32" ? executableHeader.startsWith("4d5a") : item.platform === "linux" ? executableHeader === "7f454c46" : ["cffaedfe", "feedfacf", "cafebabe", "bebafeca"].includes(executableHeader);
  if (!validHeader) throw new Error(`${item.platform} executable has an unexpected binary header: ${executableHeader}`);
  if (item.platform === "darwin") {
    const contents = path.join(item.directory, "Context Fabric.app", "Contents");
    const infoPlist = await readFile(path.join(contents, "Info.plist"), "utf8");
    for (const [key, value] of [["CFBundleExecutable", "context-fabric"], ["CFBundleIdentifier", "com.contextfabric.desktop"]]) {
      if (!new RegExp(`<key>${key}</key>\\s*<string>${value}</string>`).test(infoPlist)) throw new Error(`Darwin Info.plist is missing expected metadata: ${key}=${value}`);
    }
    const framework = path.join(contents, "Frameworks", "Electron Framework.framework");
    const frameworkBinary = await stat(path.join(framework, "Electron Framework"));
    const currentVersion = await stat(path.join(framework, "Versions", "Current"));
    if (!frameworkBinary.isFile() || frameworkBinary.size < 1_000_000 || !currentVersion.isDirectory()) throw new Error("Darwin framework aliases were not materialized correctly");
  }
  manifest.push({ platform: item.platform, arch: "x64", packagingMode: item.packagingMode, hostPlatformBuilt: item.platform === process.platform,
    directory: path.relative(root, item.directory).replaceAll("\\", "/"), bytes: await bytes(item.directory), executable: path.relative(root, executable).replaceAll("\\", "/"), asarFiles: requiredAsarFiles });
}
await writeFile(path.join(output, "packaging-manifest.json"), `${JSON.stringify({ electronVersion, generatedAt: new Date().toISOString(), packages: manifest }, null, 2)}\n`);
console.log(JSON.stringify({ electronVersion, packages: manifest }, null, 2));
