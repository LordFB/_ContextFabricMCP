import { app, BrowserWindow } from "electron";
import { writeFile } from "node:fs/promises";

const [, , url, output, width = "1280", height = "720"] = process.argv;
if (!url || !output) throw new Error("Usage: electron-capture URL OUTPUT [WIDTH HEIGHT]");
await app.whenReady();
const window = new BrowserWindow({ show: false, width: Number(width), height: Number(height), webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
try { await window.loadURL(url); await new Promise(resolve => setTimeout(resolve, 500)); const image = await window.webContents.capturePage(); await writeFile(output, image.toPNG()); }
finally { window.destroy(); app.quit(); }
