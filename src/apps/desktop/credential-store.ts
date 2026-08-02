import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { safeStorage } from "electron";
import type { CredentialStore, ProviderCredential } from "../../core/reasoning.js";

/**
 * Per TAS §94 / NFR-S05: provider sessions live in the OS-protected application
 * store, never in project configuration, Source metadata, or the knowledge DB.
 */
export class ElectronCredentialStore implements CredentialStore {
  private values?: Record<string, string>;
  constructor(private readonly filename: string) {}

  async get(providerId: string): Promise<ProviderCredential | undefined> {
    const encoded = (await this.load())[providerId]; if (!encoded) return undefined;
    try { return JSON.parse(safeStorage.decryptString(Buffer.from(encoded, "base64"))) as ProviderCredential; }
    catch { return undefined; }
  }

  async set(providerId: string, credential: ProviderCredential): Promise<void> {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure credential storage is unavailable on this operating system");
    if (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text") throw new Error("OAuth login requires a Linux secret store such as GNOME Keyring or KWallet; refusing plaintext credential storage");
    const values = await this.load(); values[providerId] = safeStorage.encryptString(JSON.stringify(credential)).toString("base64"); await this.persist(values);
  }

  async delete(providerId: string): Promise<void> { const values = await this.load(); if (providerId in values) { delete values[providerId]; await this.persist(values); } }

  private async load(): Promise<Record<string, string>> {
    if (this.values) return this.values;
    try { this.values = JSON.parse(await readFile(this.filename, "utf8")) as Record<string, string>; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; this.values = {}; }
    return this.values;
  }

  private async persist(values: Record<string, string>): Promise<void> {
    await mkdir(path.dirname(this.filename), { recursive: true }); const temporary = `${this.filename}.tmp`;
    await writeFile(temporary, `${JSON.stringify(values, null, 2)}\n`, { mode: 0o600 }); await rename(temporary, this.filename); this.values = values;
  }
}
