import { createHash, randomUUID } from "node:crypto";

export function randomId(): string { return randomUUID(); }

export function stableId(...identity: string[]): string {
  const hash = createHash("sha256");
  for (const part of identity) hash.update(`${part.length}:${part}`);
  return hash.digest("hex");
}
