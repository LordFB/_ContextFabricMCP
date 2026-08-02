import type { JsonObject } from "../shared/types.js";

export type LogLevel = "debug" | "info" | "warning" | "error";
export interface LogRecord { timestamp: string; level: LogLevel; message: string; context?: JsonObject }
export interface Logger { log(level: LogLevel, message: string, context?: JsonObject): void }

export class JsonLogger implements Logger {
  constructor(private readonly sink: (line: string) => void = console.log) {}
  log(level: LogLevel, message: string, context?: JsonObject): void {
    const record: LogRecord = { timestamp: new Date().toISOString(), level, message };
    if (context) record.context = context;
    this.sink(JSON.stringify(record));
  }
}
