import { readFileSync, existsSync } from "node:fs";
import { TraderEntryError } from "./errors.js";
import { parseHhmm } from "./time.js";
import { DEFAULT_ENTRY_CONFIG, type TraderEntryConfig } from "./types.js";

export function readTraderEntryConfig(path = "trader/config.json"): TraderEntryConfig {
  const cfg = { ...DEFAULT_ENTRY_CONFIG };
  if (!existsSync(path)) {
    parseHhmm(cfg.noEntriesBefore, "no_entries_before");
    parseHhmm(cfg.noEntriesAfter, "no_entries_after");
    return cfg;
  }
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderEntryError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
  if (doc === null || typeof doc !== "object") throw new TraderEntryError(`${path} is not valid JSON: expected an object`);
  const record = doc as Record<string, unknown>;
  const before = typeof record.no_entries_before === "string" && record.no_entries_before.trim() !== ""
    ? record.no_entries_before
    : cfg.noEntriesBefore;
  const after = typeof record.no_entries_after === "string" && record.no_entries_after.trim() !== ""
    ? record.no_entries_after
    : cfg.noEntriesAfter;
  parseHhmm(before, "no_entries_before");
  parseHhmm(after, "no_entries_after");
  return { noEntriesBefore: before, noEntriesAfter: after };
}
