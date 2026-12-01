import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { candleValueIssue, isWeekendClosureSpan, type LiveCandle } from "./liveCandles.js";

/**
 * Durable record of the last accepted completed candle per timeframe.
 *
 * The journal stores open timestamps only. It is not the DEMO strategy history and it is
 * not a reason to repair missing bars with IHistory.getBars. Prices live in the separate
 * DEMO candle store. A journal entry is bookkeeping, not provenance.
 */
export type CandleJournal = {
  readonly instrument: "EURUSD";
  readonly h1LastAcceptedOpenMs: number | null;
  readonly h4LastAcceptedOpenMs: number | null;
  readonly sessionFingerprint: string | null;
  readonly updatedAtMs: number;
};

export type JournalRead =
  | { status: "ok"; journal: CandleJournal }
  | { status: "missing" }
  | { status: "corrupt"; reason: string };

const HOUR_MS = 3_600_000;
const FOUR_HOUR_MS = 14_400_000;
/** An enumeration larger than this is reported as a range, not silently truncated. */
const MISSING_OPENS_LIMIT = 1_000;

/** Null is a valid "never accepted" state; undefined marks a rejected field. */
function openOrNull(value: unknown, durationMs: number): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value % durationMs !== 0) {
    return undefined;
  }
  return value;
}

export function emptyCandleJournal(): CandleJournal {
  return Object.freeze({
    instrument: "EURUSD" as const,
    h1LastAcceptedOpenMs: null,
    h4LastAcceptedOpenMs: null,
    sessionFingerprint: null,
    updatedAtMs: 0,
  });
}

export function readCandleJournal(path: string): JournalRead {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" ? { status: "missing" } : { status: "corrupt", reason: "journal_unreadable" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: "corrupt", reason: "journal_not_json" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { status: "corrupt", reason: "journal_not_object" };
  }
  const record = parsed as Record<string, unknown>;
  const h1 = openOrNull(record.h1LastAcceptedOpenMs, HOUR_MS);
  const h4 = openOrNull(record.h4LastAcceptedOpenMs, FOUR_HOUR_MS);
  if (record.instrument !== "EURUSD" || h1 === undefined || h4 === undefined) {
    return { status: "corrupt", reason: "journal_fields_invalid" };
  }
  if (typeof record.updatedAtMs !== "number" || !Number.isFinite(record.updatedAtMs) || record.updatedAtMs < 0) {
    return { status: "corrupt", reason: "journal_fields_invalid" };
  }
  const fingerprint = record.sessionFingerprint;
  if (fingerprint !== null && (typeof fingerprint !== "string" || fingerprint.length === 0 || fingerprint.length > 128)) {
    return { status: "corrupt", reason: "journal_fields_invalid" };
  }
  return {
    status: "ok",
    journal: Object.freeze({
      instrument: "EURUSD" as const,
      h1LastAcceptedOpenMs: h1,
      h4LastAcceptedOpenMs: h4,
      sessionFingerprint: fingerprint as string | null,
      updatedAtMs: record.updatedAtMs,
    }),
  };
}

/**
 * Advances one timeframe to a newer accepted open and writes atomically (temp file + rename).
 * The journal only moves forward: an equal or older open is rejected, so a replayed or
 * out-of-order event can never rewind the persisted position.
 */
export function recordAcceptedCandle(path: string, input: {
  timeframe: "H1" | "H4";
  openMs: number;
  sessionFingerprint: string | null;
  nowMs: number;
}): { ok: true; journal: CandleJournal } | { ok: false; reason: string } {
  const duration = input.timeframe === "H1" ? HOUR_MS : FOUR_HOUR_MS;
  if (!Number.isInteger(input.openMs) || input.openMs <= 0 || input.openMs % duration !== 0) {
    return { ok: false, reason: "open_not_aligned" };
  }
  if (input.openMs + duration > input.nowMs) {
    return { ok: false, reason: "bar_not_closed" };
  }
  const read = readCandleJournal(path);
  if (read.status === "corrupt") {
    return { ok: false, reason: read.reason };
  }
  const current = read.status === "ok" ? read.journal : emptyCandleJournal();
  const existing = input.timeframe === "H1" ? current.h1LastAcceptedOpenMs : current.h4LastAcceptedOpenMs;
  if (existing !== null && input.openMs <= existing) {
    return { ok: false, reason: "journal_not_monotonic" };
  }
  const journal: CandleJournal = Object.freeze({
    instrument: "EURUSD" as const,
    h1LastAcceptedOpenMs: input.timeframe === "H1" ? input.openMs : current.h1LastAcceptedOpenMs,
    h4LastAcceptedOpenMs: input.timeframe === "H4" ? input.openMs : current.h4LastAcceptedOpenMs,
    sessionFingerprint: input.sessionFingerprint,
    updatedAtMs: input.nowMs,
  });
  try {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(journal)}\n`);
    renameSync(temporary, path);
  } catch {
    return { ok: false, reason: "journal_write_failed" };
  }
  return { ok: true, journal };
}

/**
 * Classifies the span between the last accepted open and the next observed open.
 * A weekend closure is legitimate. Any other missing interval stays visible.
 * It is not repaired with historical bars and it is not skipped.
 */
export function detectMissingInterval(lastAcceptedOpenMs: number, nextOpenMs: number, durationMs: number): {
  kind: "adjacent" | "weekend_closure" | "missing" | "invalid";
  missingOpens: number[];
  missingCount: number;
} {
  if (
    !Number.isInteger(lastAcceptedOpenMs) || !Number.isInteger(nextOpenMs)
    || lastAcceptedOpenMs <= 0 || nextOpenMs <= lastAcceptedOpenMs
    || durationMs <= 0
    || lastAcceptedOpenMs % durationMs !== 0 || nextOpenMs % durationMs !== 0
  ) {
    return { kind: "invalid", missingOpens: [], missingCount: 0 };
  }
  if (nextOpenMs - lastAcceptedOpenMs === durationMs) {
    return { kind: "adjacent", missingOpens: [], missingCount: 0 };
  }
  if (isWeekendClosureSpan(lastAcceptedOpenMs, nextOpenMs)) {
    return { kind: "weekend_closure", missingOpens: [], missingCount: 0 };
  }
  const missingCount = (nextOpenMs - lastAcceptedOpenMs) / durationMs - 1;
  const missingOpens: number[] = [];
  for (let open = lastAcceptedOpenMs + durationMs; open < nextOpenMs && missingOpens.length < MISSING_OPENS_LIMIT; open += durationMs) {
    missingOpens.push(open);
  }
  return { kind: "missing", missingOpens, missingCount };
}

/** The IHistory.getBars request window for one detected gap: first missing open through last closed open. */
export function planBackfillRequest(lastAcceptedOpenMs: number, lastClosedOpenMs: number, durationMs: number): {
  needed: boolean;
  fromMs: number;
  toMs: number;
} {
  const fromMs = lastAcceptedOpenMs + durationMs;
  if (
    !Number.isInteger(lastAcceptedOpenMs) || lastAcceptedOpenMs <= 0 || lastAcceptedOpenMs % durationMs !== 0
    || !Number.isInteger(lastClosedOpenMs) || lastClosedOpenMs % durationMs !== 0
    || lastClosedOpenMs < fromMs
  ) {
    return { needed: false, fromMs: 0, toMs: 0 };
  }
  return { needed: true, fromMs, toMs: lastClosedOpenMs };
}

export type BackfillChunkResult =
  | { ok: true; candles: LiveCandle[] }
  | {
    ok: false;
    reason:
      | "backfill_empty_response"
      | "backfill_incomplete_coverage"
      | "forming_bar"
      | "invalid_candle"
      | "duplicate"
      | "out_of_order";
  };

/**
 * Validates one backfill chunk against the missing interval, mirroring the adapter's
 * ClosedBarBackfill rules: every bar completed and well-formed, chronological, no
 * duplicates, full coverage from the first missing open to the last closed open with
 * only the weekend closure excused. Any failure rejects the whole chunk and preserves
 * the gap. Zero-volume flat closure bars are skipped, never accepted as data.
 */
export function acceptBackfillChunk(input: {
  lastAcceptedOpenMs: number;
  lastClosedOpenMs: number;
  durationMs: number;
  chunk: readonly LiveCandle[];
  nowMs: number;
}): BackfillChunkResult {
  if (input.chunk.length === 0) {
    return { ok: false, reason: "backfill_empty_response" };
  }
  const candles: LiveCandle[] = [];
  let previous = input.lastAcceptedOpenMs;
  for (const candle of input.chunk) {
    if (candleValueIssue(candle) !== "ok" || !Number.isInteger(candle.timeMs) || candle.timeMs % input.durationMs !== 0) {
      return { ok: false, reason: "invalid_candle" };
    }
    if (candle.timeMs + input.durationMs > input.nowMs) {
      return { ok: false, reason: "forming_bar" };
    }
    if (candle.timeMs === previous) {
      return { ok: false, reason: "duplicate" };
    }
    if (candle.timeMs < previous) {
      return { ok: false, reason: "out_of_order" };
    }
    if (candle.volume === 0) {
      continue;
    }
    const step = candle.timeMs - previous;
    if (step !== input.durationMs && !isWeekendClosureSpan(previous, candle.timeMs)) {
      return { ok: false, reason: "backfill_incomplete_coverage" };
    }
    previous = candle.timeMs;
    candles.push(Object.freeze({ ...candle }));
  }
  if (candles.length === 0) {
    return { ok: false, reason: "backfill_empty_response" };
  }
  if (previous !== input.lastClosedOpenMs) {
    return { ok: false, reason: "backfill_incomplete_coverage" };
  }
  return { ok: true, candles };
}
