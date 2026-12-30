import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderIntegrationError } from "./errors.js";
import type { IntegrationDocument } from "./types.js";

export function readJsonFile(path: string, what: string): unknown {
  if (!existsSync(path)) throw new TraderIntegrationError(`no ${what} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderIntegrationError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
}

export function readIntegrationDocument(path: string): IntegrationDocument | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as IntegrationDocument;
  } catch {
    throw new TraderIntegrationError(`${path} is not valid JSON`);
  }
}

export function writeIntegrationDocument(path: string, doc: IntegrationDocument): void {
  atomicWriteJson(path, doc);
}
