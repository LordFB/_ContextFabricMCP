import { app, BrowserWindow, dialog, ipcMain, Menu, shell, Tray } from "electron";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_INDEXING_WORKER_MEMORY_MB, effectiveWorkerConcurrency, loadConfig, MAX_WORKER_CONCURRENCY, saveConfig } from "../../core/config.js";
import { ContextFabricRuntime } from "../../core/runtime.js";
import type { LiveGraphCursor } from "../../core/knowledge-api.js";
import { JsonLogger } from "../../core/logger.js";
import { IndexingCoordinator } from "../../core/indexing.js";
import { BackgroundIndexingClient } from "../../core/background-indexing.js";
import { JsonHttpReasoningProvider, type HttpReasoningConfig } from "../../core/reasoning.js";
import { ElectronCredentialStore } from "./credential-store.js";
import { LiveActivityBuffer, type IndexActivityInput } from "../../core/live.js";
import { assertSafeResetDataPaths, clearOwnedApplicationData } from "./reset-data.js";
import { managedDataDirectory, relocateDataDirectory } from "./data-location.js";
import { DesktopMcpHost } from "./mcp-host.js";
import { trayPresentation } from "./tray-status.js";

const here = path.dirname(fileURLToPath(import.meta.url));
let runtime: ContextFabricRuntime | undefined, coordinator: IndexingCoordinator | undefined, backgroundIndexing: BackgroundIndexingClient | undefined;
let dashboard: BrowserWindow | undefined, tray: Tray | undefined, credentialStore: ElectronCredentialStore | undefined;
let liveActivity = new LiveActivityBuffer();
let isQuitting = false, trayRunPending = false, trayPresentationSignature = "";
const desktopMcp = new DesktopMcpHost();
const cliValue = (name: string): string | undefined => process.argv.find(argument => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const captureUrl = cliValue("context-fabric-capture-url"), captureOutput = cliValue("context-fabric-capture-output");

const activeRuntime = (): ContextFabricRuntime => { if (!runtime) throw new Error("No project is open"); return runtime; };
const activeCoordinator = (): IndexingCoordinator => { if (!coordinator) throw new Error("No project is open"); return coordinator; };
const activeBackground = (): BackgroundIndexingClient => { if (!backgroundIndexing) throw new Error("No project is open"); return backgroundIndexing; };
const projectInfo = () => ({ id: activeRuntime().config.project.id, name: activeRuntime().config.project.name, rootPath: activeRuntime().config.project.rootPath, dataDir: activeRuntime().config.dataDir, workerConcurrency: activeRuntime().config.workerConcurrency, maxWorkerConcurrency: MAX_WORKER_CONCURRENCY });
const desktopSettingsPath = () => path.join(app.getPath("userData"), "desktop-settings.json");
const credentialStorePath = () => path.join(app.getPath("userData"), "provider-credentials.json");
const isFilesystemRoot = (value: string): boolean => { const resolved = path.resolve(value); return resolved === path.parse(resolved).root; };

function showDashboard(): void {
  if (!dashboard || dashboard.isDestroyed()) { void createWindow().catch(error => console.error("Could not open dashboard", error)); return; }
  if (dashboard.isMinimized()) dashboard.restore();
  dashboard.show(); dashboard.focus();
}

function restartApplication(): void { isQuitting = true; app.relaunch(); app.quit(); }
function quitApplication(): void { isQuitting = true; app.quit(); }

async function startTrayRun(): Promise<void> {
  if (trayRunPending || liveActivity.snapshot().status === "active") return;
  trayRunPending = true; refreshTray();
  try { await activeBackground().sync(); }
  catch (error) { console.error("Tray indexing run failed", error); }
  finally { trayRunPending = false; refreshTray(); }
}

function refreshTray(): void {
  if (!tray || tray.isDestroyed()) return;
  const presentation = trayPresentation(liveActivity.snapshot(), trayRunPending), signature = JSON.stringify(presentation);
  if (signature === trayPresentationSignature) return;
  trayPresentationSignature = signature; tray.setToolTip(presentation.tooltip);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Context Fabric", click: showDashboard },
    { label: presentation.statusLabel, enabled: false },
    { type: "separator" },
    { label: "Run indexing now", enabled: presentation.canStartRun, click: () => { void startTrayRun(); } },
    { type: "separator" },
    { label: "Restart Context Fabric", click: restartApplication },
    { label: "Close Context Fabric", click: quitApplication }
  ]));
}

function createTray(): void {
  if (tray && !tray.isDestroyed()) return;
  tray = new Tray(path.join(app.getAppPath(), "assets", "context-fabric-icon.png"));
  tray.setTitle("Context Fabric"); tray.on("click", showDashboard); tray.on("double-click", showDashboard); refreshTray();
}

async function clearAllApplicationData(): Promise<void> {
  if (liveActivity.snapshot().status === "active") throw new Error("Wait for the active indexing operation to finish before resetting Context Fabric");
  const current = activeRuntime(), rootPath = path.resolve(current.config.project.rootPath), dataDir = path.resolve(current.config.dataDir);
  const paths = { rootPath, dataDir, desktopSettingsPath: desktopSettingsPath(), credentialStorePath: credentialStorePath() }; assertSafeResetDataPaths(paths);
  await desktopMcp.stop(); coordinator?.close(); runtime?.close(); coordinator = undefined; runtime = undefined; backgroundIndexing = undefined;
  await clearOwnedApplicationData(paths); credentialStore = undefined;
}

async function initialRoot(): Promise<string | undefined> {
  try { const value = JSON.parse(await readFile(desktopSettingsPath(), "utf8")) as { workingDirectory?: string }; if (value.workingDirectory && !isFilesystemRoot(value.workingDirectory) && (await stat(value.workingDirectory)).isDirectory()) return value.workingDirectory; }
  catch (error) { if (!(["ENOENT", "ENOTDIR"] as Array<string | undefined>).includes((error as NodeJS.ErrnoException).code)) console.warn("Could not restore working directory", error); }
  return undefined;
}

async function chooseInitialRoot(): Promise<string | undefined> {
  const restored = await initialRoot(); if (restored) return restored;
  if (process.env.CONTEXT_FABRIC_SMOKE === "1") return process.cwd();
  while (true) {
    const result = await dialog.showOpenDialog({ title: "Choose a Context Fabric working directory", buttonLabel: "Use this folder", message: "Choose one project folder, not an entire drive. Project files remain read-only.", properties: ["openDirectory", "createDirectory"] });
    if (result.canceled || !result.filePaths[0]) return undefined;
    if (!isFilesystemRoot(result.filePaths[0])) return result.filePaths[0];
    await dialog.showMessageBox({ type: "warning", title: "Choose a project folder", message: "An entire filesystem or drive is too broad to use as one Context Fabric project.", detail: "Choose a repository, monorepo, or other bounded project directory inside the drive.", buttons: ["Choose another folder"] });
  }
}

async function openProject(rootPath: string, force = false): Promise<ReturnType<typeof projectInfo>> {
  const selectedRoot = path.resolve(rootPath), selected = await stat(selectedRoot); if (!selected.isDirectory()) throw new Error("Working directory must be a folder");
  if (!force && runtime?.config.project.rootPath === selectedRoot) return projectInfo();
  const config = await loadConfig(selectedRoot), nextRuntime = new ContextFabricRuntime(config, new JsonLogger(), credentialStore), nextActivity = new LiveActivityBuffer();
  const publish = (input: IndexActivityInput) => { const activity = nextActivity.record(input); refreshTray(); if (dashboard && !dashboard.isDestroyed()) dashboard.webContents.send("context-fabric:activity", activity); };
  const nextCoordinator = new IndexingCoordinator(nextRuntime, config.project.rootPath, new JsonLogger(), publish), nextBackground = new BackgroundIndexingClient(config, config.project.rootPath, publish);
  const previousRuntime = runtime, previousCoordinator = coordinator; runtime = nextRuntime; coordinator = nextCoordinator; backgroundIndexing = nextBackground;
  liveActivity = nextActivity;
  trayPresentationSignature = ""; refreshTray();
  await desktopMcp.stop(); previousCoordinator?.close(); previousRuntime?.close();
  const mcp = await desktopMcp.start(nextRuntime.knowledge); if (mcp.status !== "ready") console.warn("Desktop MCP server unavailable", mcp.error);
  await mkdir(path.dirname(desktopSettingsPath()), { recursive: true }); await writeFile(desktopSettingsPath(), `${JSON.stringify({ workingDirectory: selectedRoot }, null, 2)}\n`);
  return projectInfo();
}

function validatedUrl(value: unknown, label: string): string {
  const url = new URL(String(value ?? ""));
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(url.hostname))) throw new Error(`${label} must use HTTPS (HTTP is allowed only for localhost)`);
  return url.toString();
}

async function configureOAuthProvider(input: Record<string, unknown>): Promise<void> {
  const current = activeRuntime(), name = String(input.name ?? "").trim(), model = String(input.model ?? "").trim(), clientId = String(input.clientId ?? "").trim();
  if (!name || !model || !clientId) throw new Error("Provider name, model, and OAuth client ID are required");
  const id = `context.reasoning-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  const provider: HttpReasoningConfig = { id, name, model, auth: "oauth", endpoint: validatedUrl(input.endpoint, "Provider API endpoint"), oauth: {
    clientId, deviceAuthorizationEndpoint: validatedUrl(input.deviceAuthorizationEndpoint, "Device authorization endpoint"), tokenEndpoint: validatedUrl(input.tokenEndpoint, "Token endpoint"),
    scopes: String(input.scopes ?? "").split(/[ ,]+/).map(value => value.trim()).filter(Boolean), ...(String(input.audience ?? "").trim() ? { audience: String(input.audience).trim() } : {})
  } };
  const reasoning = current.config.reasoning ?? { enabled: false, providers: [] }, providers = [...(reasoning.providers ?? []).filter(item => item.id !== id), provider];
  current.config.reasoning = { ...reasoning, providers }; current.reasoning.register(new JsonHttpReasoningProvider(provider, fetch, credentialStore)); await saveConfig(current.config);
}

async function createWindow(): Promise<BrowserWindow> {
  const icon = path.join(app.getAppPath(), "assets", "context-fabric-icon.png");
  const win = new BrowserWindow({ width: 1180, height: 760, minWidth: 780, minHeight: 560, frame: false, autoHideMenuBar: true, title: "Context Fabric", icon, backgroundColor: "#101419", webPreferences: { preload: path.resolve(here, "../../../src/apps/desktop/preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: true } });
  dashboard = win;
  win.on("close", event => { if (!isQuitting) { event.preventDefault(); win.hide(); } });
  win.on("closed", () => { if (dashboard === win) dashboard = undefined; });
  const publishMaximized = () => { if (!win.isDestroyed()) win.webContents.send("context-fabric:window-maximized", win.isMaximized()); };
  win.on("maximize", publishMaximized); win.on("unmaximize", publishMaximized); win.on("enter-full-screen", publishMaximized); win.on("leave-full-screen", publishMaximized);
  if (process.env.CONTEXT_FABRIC_SMOKE === "1") win.webContents.on("preload-error", (_event, preloadPath, error) => console.error("Preload failed", preloadPath, error));
  await win.loadFile(path.resolve(here, "../../../src/apps/desktop/index.html")); return win;
}

function registerIpc(): void {
  const senderWindow = (event: Electron.IpcMainInvokeEvent): BrowserWindow => {
    const win = BrowserWindow.fromWebContents(event.sender); if (!win || win !== dashboard || win.isDestroyed()) throw new Error("Window control is unavailable"); return win;
  };
  ipcMain.handle("context-fabric:window-minimize", event => senderWindow(event).minimize());
  ipcMain.handle("context-fabric:window-toggle-maximize", event => { const win = senderWindow(event); if (win.isMaximized()) win.unmaximize(); else win.maximize(); return win.isMaximized(); });
  ipcMain.handle("context-fabric:window-close", event => senderWindow(event).close());
  ipcMain.handle("context-fabric:window-is-maximized", event => senderWindow(event).isMaximized());
  ipcMain.handle("context-fabric:project", () => projectInfo());
  ipcMain.handle("context-fabric:mcp-status", () => desktopMcp.status());
  ipcMain.handle("context-fabric:choose-working-directory", async () => { const result = await dialog.showOpenDialog(dashboard!, { title: "Choose project working directory", defaultPath: activeRuntime().config.project.rootPath, properties: ["openDirectory", "createDirectory"] }); if (result.canceled || !result.filePaths[0]) return projectInfo(); if (isFilesystemRoot(result.filePaths[0])) { await dialog.showMessageBox(dashboard!, { type: "warning", title: "Choose a project folder", message: "An entire filesystem or drive is too broad to use as one Context Fabric project.", detail: "Choose a repository, monorepo, or other bounded project directory inside the drive.", buttons: ["OK"] }); return projectInfo(); } return openProject(result.filePaths[0]); });
  ipcMain.handle("context-fabric:choose-data-directory", async () => {
    const current = activeRuntime(), oldDataDir = path.resolve(current.config.dataDir), rootPath = current.config.project.rootPath;
    if (liveActivity.snapshot().status === "active") throw new Error("Wait for the active indexing operation to finish before moving index data");
    const currentParent = path.dirname(oldDataDir), defaultPath = path.basename(currentParent) === "Context Fabric Data" ? path.dirname(currentParent) : currentParent;
    const selection = await dialog.showOpenDialog(dashboard!, { title: "Choose where Context Fabric stores index data", buttonLabel: "Use this location", defaultPath, properties: ["openDirectory", "createDirectory"] });
    if (selection.canceled || !selection.filePaths[0]) return projectInfo();
    const nextDataDir = managedDataDirectory(selection.filePaths[0], rootPath); if (path.resolve(nextDataDir) === oldDataDir) return projectInfo();
    const confirmation = await dialog.showMessageBox(dashboard!, { type: "warning", title: "Move Context Fabric data?", message: "Move this project's local index and blobs to the selected location?", detail: `From: ${oldDataDir}\nTo: ${nextDataDir}\n\nProject source files are not changed.`, buttons: ["Move data", "Cancel"], defaultId: 0, cancelId: 1, noLink: true });
    if (confirmation.response !== 0) return projectInfo();
    const config = current.config; let moved = false; await desktopMcp.stop(); coordinator?.close(); runtime?.close(); coordinator = undefined; runtime = undefined; backgroundIndexing = undefined;
    try { await relocateDataDirectory(oldDataDir, nextDataDir); moved = true; config.dataDir = nextDataDir; await saveConfig(config); return await openProject(rootPath); }
    catch (error) {
      try { if (moved) await relocateDataDirectory(nextDataDir, oldDataDir); config.dataDir = oldDataDir; await saveConfig(config); await openProject(rootPath); } catch (rollbackError) { console.error("Data-directory rollback failed", rollbackError); }
      throw error;
    }
  });
  ipcMain.handle("context-fabric:health", async () => { const entities = await activeRuntime().knowledge.search({ text: "", limit: 1 }); return { status: "ready", entities: entities.items.length }; });
  ipcMain.handle("context-fabric:search", (_event, query: string) => activeRuntime().knowledge.search({ text: query, limit: 50, semantic: true }));
  ipcMain.handle("context-fabric:inspect", (_event, id: string) => activeRuntime().knowledge.inspect({ id }));
  ipcMain.handle("context-fabric:source", (_event, id: string) => activeRuntime().knowledge.source({ id }));
  ipcMain.handle("context-fabric:context", (_event, query: string, mode: "compact" | "standard" | "deep" = "standard") => activeRuntime().knowledge.context({ query, mode, consumer: "human" }));
  ipcMain.handle("context-fabric:operations", () => activeRuntime().knowledge.operations());
  ipcMain.handle("context-fabric:overview", () => activeRuntime().knowledge.overview());
  ipcMain.handle("context-fabric:live", async () => { const current = activeRuntime().config, profile = current.resourcePolicy?.profile ?? "shadow"; return { ...liveActivity.snapshot(), profile, configuredConcurrency: current.workerConcurrency, effectiveConcurrency: effectiveWorkerConcurrency(current), graph: await activeRuntime().knowledge.liveGraph() }; });
  ipcMain.handle("context-fabric:live-graph-page", (_event, before?: LiveGraphCursor) => activeRuntime().knowledge.liveGraph(512, before));
  ipcMain.handle("context-fabric:set-resource-profile", async (_event, profile: "shadow" | "performance") => {
    if (!(["shadow", "performance"] as const).includes(profile)) throw new Error("Unsupported resource profile");
    if (liveActivity.snapshot().status === "active") throw new Error("Wait for active indexing to finish before changing Boost mode");
    const current = activeRuntime(), rootPath = current.config.project.rootPath;
    current.config.resourcePolicy = { ...(current.config.resourcePolicy ?? { maxWorkerMemoryMb: 256, indexingWorkerMemoryMb: DEFAULT_INDEXING_WORKER_MEMORY_MB, parserIdleMs: 3_000, activityEventsPerSecond: 12 }), profile };
    await saveConfig(current.config); await openProject(rootPath, true); return { profile };
  });
  ipcMain.handle("context-fabric:set-worker-concurrency", async (_event, value: number) => {
    if (liveActivity.snapshot().status === "active") throw new Error("Wait for active indexing to finish before changing parallel workers");
    const concurrency = Math.floor(Number(value)); if (!Number.isFinite(concurrency) || concurrency < 1 || concurrency > MAX_WORKER_CONCURRENCY) throw new Error(`Parallel workers must be between 1 and ${MAX_WORKER_CONCURRENCY}`);
    const current = activeRuntime(), rootPath = current.config.project.rootPath; current.config.workerConcurrency = concurrency; await saveConfig(current.config); await openProject(rootPath, true); return projectInfo();
  });
  ipcMain.handle("context-fabric:clear-all-data", async () => { const rootPath = activeRuntime().config.project.rootPath; try { await clearAllApplicationData(); } catch (error) { await openProject(rootPath); throw error; } setTimeout(() => { app.relaunch(); app.exit(0); }, 100); return { reset: true }; });
  ipcMain.handle("context-fabric:providers", () => activeRuntime().reasoning.list());
  ipcMain.handle("context-fabric:reasoning-settings", () => ({ enabled: activeRuntime().reasoning.enabled, preferredProvider: activeRuntime().config.reasoning?.preferredProvider ?? "" }));
  ipcMain.handle("context-fabric:set-reasoning-settings", async (_event, enabled: boolean, preferredProvider?: string) => { const current = activeRuntime(); current.config.reasoning = { ...(current.config.reasoning ?? { enabled: false }), enabled, ...(preferredProvider ? { preferredProvider } : {}) }; current.reasoning.configure(enabled, preferredProvider); await saveConfig(current.config); });
  ipcMain.handle("context-fabric:configure-oauth-provider", async (_event, input: Record<string, unknown>) => { await configureOAuthProvider(input); return activeRuntime().reasoning.list(); });
  ipcMain.handle("context-fabric:begin-provider-login", async (_event, providerId: string) => { const challenge = await activeRuntime().reasoning.beginLogin(providerId); await shell.openExternal(challenge.verificationUriComplete ?? challenge.verificationUri); return challenge; });
  ipcMain.handle("context-fabric:poll-provider-login", (_event, loginId: string) => activeRuntime().reasoning.pollLogin(loginId));
  ipcMain.handle("context-fabric:logout-provider", (_event, providerId: string) => activeRuntime().reasoning.logout(providerId));
  ipcMain.handle("context-fabric:sync", () => activeBackground().sync());
  ipcMain.handle("context-fabric:source-enabled", (_event, id: string, enabled: boolean) => activeCoordinator().setSourceEnabled(id, enabled));
  ipcMain.handle("context-fabric:source-remove", (_event, id: string) => activeCoordinator().removeSource(id));
  ipcMain.handle("context-fabric:reindex-artifact", (_event, id: string) => activeBackground().reindexArtifact(id));
  ipcMain.handle("context-fabric:reindex-source", (_event, id: string) => activeBackground().reindexSource(id));
  ipcMain.handle("context-fabric:rebuild", () => activeBackground().rebuild());
  ipcMain.handle("context-fabric:architecture", () => activeRuntime().knowledge.architecture());
  ipcMain.handle("context-fabric:sources", () => activeRuntime().knowledge.sources());
  ipcMain.handle("context-fabric:domain", () => activeRuntime().knowledge.domain());
  ipcMain.handle("context-fabric:annotate", (_event, target, type, value, author) => activeRuntime().knowledge.annotate(target, type, value, author));
  ipcMain.handle("context-fabric:design", () => activeRuntime().knowledge.design());
  ipcMain.handle("context-fabric:runtime", () => activeRuntime().knowledge.runtime());
  ipcMain.handle("context-fabric:trace", (_event, request) => activeRuntime().knowledge.trace(request));
  ipcMain.handle("context-fabric:quality", () => activeRuntime().knowledge.quality());
}

app.whenReady().then(async () => {
  if (captureUrl && captureOutput) {
    const width = Number(cliValue("context-fabric-capture-width") ?? 1280), height = Number(cliValue("context-fabric-capture-height") ?? 720), win = new BrowserWindow({ show: false, width, height, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    try { await win.loadURL(captureUrl); await new Promise(resolve => setTimeout(resolve, 500)); const image = await win.webContents.capturePage(); await writeFile(captureOutput, image.toPNG()); win.destroy(); app.quit(); } catch (error) { console.error(error); win.destroy(); app.exit(1); } return;
  }
  credentialStore = new ElectronCredentialStore(credentialStorePath()); const rootPath = await chooseInitialRoot(); if (!rootPath) { app.quit(); return; } await openProject(rootPath); registerIpc(); dashboard = await createWindow(); createTray();
  if (process.env.CONTEXT_FABRIC_SMOKE === "1") setTimeout(() => { void dashboard!.webContents.executeJavaScript(`(async () => {
    document.querySelector('button[data-view="live"]')?.click();
    await new Promise(resolve => setTimeout(resolve, 5_000));
    return JSON.stringify({ views: document.querySelectorAll('.view').length, bridge: Object.keys(window.contextFabric || {}), settings: Boolean(document.querySelector('#reasoning-enabled')), parallelism: Boolean(document.querySelector('#worker-concurrency') && document.querySelector('#save-worker-concurrency')), reset: Boolean(document.querySelector('#clear-all-data')), storage: Boolean(document.querySelector('#project-data-dir') && document.querySelector('#choose-data-directory')), sources: Boolean(document.querySelector('#source-grid')), project: Boolean(document.querySelector('#project-root')), mcp: Boolean(document.querySelector('#mcp-http-url')), oauth: Boolean(document.querySelector('#oauth-provider-form')), live: Boolean(document.querySelector('#live-graph') && document.querySelector('#activity-feed')), boost: Boolean(document.querySelector('#live-boost[role="switch"]')), customFrame: Boolean(document.querySelector('.window-frame') && document.querySelector('#window-minimize') && document.querySelector('#window-maximize') && document.querySelector('#window-close')), gpuGraph: Boolean(document.querySelector('#live-graph canvas')) && String(document.querySelector('#live-graph-status')?.textContent || '').startsWith('GPU') });
  })()`).then(raw => {
    const state = JSON.parse(String(raw)) as { views: number; bridge: string[]; settings: boolean; parallelism: boolean; reset: boolean; storage: boolean; sources: boolean; project: boolean; mcp: boolean; oauth: boolean; live: boolean; boost: boolean; customFrame: boolean; gpuGraph: boolean };
    const required = ["operations", "context", "rebuild", "clearAllData", "reasoningSettings", "project", "mcpStatus", "chooseWorkingDirectory", "chooseDataDirectory", "beginProviderLogin", "overview", "live", "liveGraphPage", "setResourceProfile", "setWorkerConcurrency", "onActivity", "windowControls"];
    const ok = state.views === 9 && state.settings && state.parallelism && state.reset && state.storage && state.sources && state.project && state.mcp && state.oauth && state.live && state.boost && state.customFrame && state.gpuGraph && required.every(name => state.bridge.includes(name));
    if (!ok) { console.error("Dashboard smoke assertion failed", state); app.exit(1); } else app.quit();
  }, error => { console.error(error); app.exit(1); }); }, 750);
  app.on("activate", showDashboard);
});
app.on("before-quit", () => { isQuitting = true; tray?.destroy(); tray = undefined; desktopMcp.closeNow(); coordinator?.close(); runtime?.close(); });
