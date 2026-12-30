import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isoUtc } from "./time.js";
import type { TraderEntryDocument, TraderEntryResult } from "./types.js";

export const DEFAULT_ENTRY_PATH = "trader/entry.json";

export function entryDocument(result: TraderEntryResult, nowMs: number): TraderEntryDocument {
  const trigger = result.trigger;
  const range = result.openingRange;
  return {
    created_by: "trader-entry",
    symbol: result.symbol,
    setup: result.setup,
    side: "buy",
    date: result.date,
    status: result.status,
    time: trigger?.time ?? null,
    bar_start: trigger?.barStart ?? null,
    bar_index: trigger?.barIndex ?? null,
    price: trigger?.price ?? null,
    level: result.level,
    interval: result.interval,
    opening_range: range === null ? null : { high: range.high, low: range.low, minutes: range.minutes },
    source: result.source,
    feed: result.feed,
    checked_at: isoUtc(nowMs),
    reason: result.reason,
  };
}

export function readEntryDocument(path = DEFAULT_ENTRY_PATH): TraderEntryDocument | null {
  if (!existsSync(path)) return null;
  try {
    const doc = JSON.parse(readFileSync(path, "utf8")) as TraderEntryDocument;
    return doc;
  } catch {
    return null;
  }
}

export function writeEntryDocument(path: string, doc: TraderEntryDocument): { written: boolean; kept: TraderEntryDocument } {
  const existing = readEntryDocument(path);
  if (
    existing !== null
    && existing.status === "triggered"
    && existing.symbol === doc.symbol
    && existing.setup === doc.setup
    && existing.date === doc.date
    && doc.status !== "triggered"
  ) {
    return { written: false, kept: existing };
  }
  if (
    existing !== null
    && existing.status === "triggered"
    && existing.symbol === doc.symbol
    && existing.setup === doc.setup
    && existing.date === doc.date
    && doc.status === "triggered"
    && existing.bar_index === doc.bar_index
  ) {
    return { written: false, kept: existing };
  }
  atomicWriteJson(path, doc);
  return { written: true, kept: doc };
}

export function atomicWriteJson(path: string, doc: unknown): void {
  const dir = dirname(path);
  if (dir !== "" && dir !== ".") mkdirSync(dir, { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  renameSync(temp, path);
}

export function alreadyTriggered(input: {
  readonly path?: string;
  readonly symbol: string;
  readonly setup: string;
  readonly date: string;
}): TraderEntryDocument | null {
  const existing = readEntryDocument(input.path ?? DEFAULT_ENTRY_PATH);
  if (
    existing !== null
    && existing.status === "triggered"
    && existing.symbol === input.symbol
    && existing.setup === input.setup
    && existing.date === input.date
  ) {
    return existing;
  }
  return null;
}
