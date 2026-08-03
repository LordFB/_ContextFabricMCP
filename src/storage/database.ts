import { mkdirSync, renameSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrations.js";

export class KnowledgeDatabase {
  readonly raw: DatabaseSync;
  readonly recoveredFrom?: string;
  constructor(filePath: string) {
    mkdirSync(path.dirname(filePath), { recursive: true });
    let opened: DatabaseSync | undefined;
    try { opened = this.open(filePath); }
    catch (error) { try { opened?.close(); } catch { /* best effort */ } const message = error instanceof Error ? error.message : String(error); if (!/malformed|not a database|disk image/i.test(message)) throw error;
      const quarantine = `${filePath}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`; renameSync(filePath, quarantine); this.recoveredFrom = quarantine; opened = this.open(filePath); }
    this.raw = opened;
  }
  private open(filePath: string): DatabaseSync { const db = new DatabaseSync(filePath); try { db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA busy_timeout = 30000;"); const check = String(db.prepare("PRAGMA quick_check").get()?.quick_check ?? "ok"); if (check !== "ok") throw new Error(`SQLite database disk image is malformed: ${check}`); migrate(db); return db; } catch (error) { db.close(); throw error; } }
  transaction<T>(work: () => T): T {
    this.raw.exec("BEGIN IMMEDIATE");
    try { const result = work(); this.raw.exec("COMMIT"); return result; }
    catch (error) { this.raw.exec("ROLLBACK"); throw error; }
  }
  async transactionAsync<T>(work: () => Promise<T>): Promise<T> {
    this.raw.exec("BEGIN IMMEDIATE");
    try { const result = await work(); this.raw.exec("COMMIT"); return result; }
    catch (error) { this.raw.exec("ROLLBACK"); throw error; }
  }
  close(): void {
    try { this.raw.exec("PRAGMA wal_checkpoint(PASSIVE)"); } catch { /* shutdown remains best effort */ }
    this.raw.close();
  }
}
