import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_LIVE_MAX_AGE_MS } from "../decision/freshness.js";
import { parseNativeCsv } from "../market/nativeCandles.js";
import { sealObservedDataset, verifyCandleDataset, type CandleDataset } from "./candleProvenance.js";
import { extendHistoricalMinutes, HISTORICAL_SEGMENT_ROOT } from "./historicalSegments.js";
import { continuesHistoricalMinute, isWeekendClosureSpan, type LiveCandle } from "./liveCandles.js";

/**
 * Read-only ingestion of the production M1 ledger.
 * Files are hashed and parsed. Nothing in the production tree is written.
 * Optional immutable segments are read from outside that tree and composed in memory.
 * The sealed result is historical warm-up, never a live trigger.
 */
export const EXPECTED_M1_LEDGER_SHA256 = "ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const FOUR_HOUR_MS = 14_400_000;
const LOOKBACK_DAYS = 70;
const WARMUP_BARS = 260;
const ROOT = resolve("services/dukascopy-downloader/output/EURUSD_M1_3y_production");
const LEDGER = resolve(ROOT, "EURUSD_M1_3y.ledger.properties");
const STAGING = resolve(ROOT, "EURUSD_M1_3y_staging");

export type HistoricalWarmup = {
  available: boolean;
  reason: string;
  ledgerPresent: boolean;
  ledgerHashMatched: boolean;
  verifiedDayCount: number;
  hourlyBars: number;
  fourHourBars: number;
  lastHourlyTimeMs: number | null;
  lastFourHourTimeMs: number | null;
  verifiedDataset: CandleDataset | null;
  hourly: LiveCandle[];
  fourHour: LiveCandle[];
};

type LedgerDay = {
  date: string;
  status: string;
  rowCount: number;
  sha256: string;
  firstCandle: number;
  lastCandle: number;
};

let cached: { signature: string; value: HistoricalWarmup } | null = null;

export function historicalCatchUpStatus(): {
  blocker: "fixed_production_window_has_no_append_after_last_minute" | "production_m1_ledger_missing";
  windowEndMs: number | null;
  lastSavedMinuteMs: number | null;
} {
  if (!existsSync(LEDGER)) {
    return { blocker: "production_m1_ledger_missing", windowEndMs: null, lastSavedMinuteMs: null };
  }
  const text = readFileSync(LEDGER, "utf8");
  const windowEnd = Number(/^windowEnd=(\d+)$/m.exec(text)?.[1]);
  const savedMinutes = [...text.matchAll(/^day\.\d{4}-\d{2}-\d{2}\.lastCandle=(\d+)$/gm)].map((match) => Number(match[1]));
  const lastSavedMinuteMs = savedMinutes.length === 0 ? null : Math.max(...savedMinutes);
  if (!Number.isFinite(windowEnd) || lastSavedMinuteMs === null || windowEnd !== lastSavedMinuteMs) {
    return { blocker: "fixed_production_window_has_no_append_after_last_minute", windowEndMs: Number.isFinite(windowEnd) ? windowEnd : null, lastSavedMinuteMs };
  }
  return { blocker: "fixed_production_window_has_no_append_after_last_minute", windowEndMs: windowEnd, lastSavedMinuteMs };
}

export function inspectHistoricalWarmup(): HistoricalWarmup {
  const signature = warmupCacheSignature();
  if (cached === null || cached.signature !== signature) {
    cached = { signature, value: loadHistoricalWarmup() };
  }
  return cached.value;
}

/**
 * Freshness of the last stored minute against the existing live-candle age limit.
 * Historical availability is a separate result and is not changed here.
 */
export function historicalWarmupFreshness(lastMinuteMs: number | null, nowMs: number): "unavailable" | "future" | "forming" | "stale" | "fresh" {
  if (lastMinuteMs === null || !Number.isInteger(lastMinuteMs) || !Number.isFinite(nowMs)) {
    return "unavailable";
  }
  if (lastMinuteMs > nowMs) {
    return "future";
  }
  if (lastMinuteMs + MINUTE_MS > nowMs) {
    return "forming";
  }
  return nowMs - (lastMinuteMs + MINUTE_MS) > DEFAULT_LIVE_MAX_AGE_MS ? "stale" : "fresh";
}

/** M1 adjacency only. A missing live candle is not reported as continuous history. */
export function warmupLiveAdjacency(warmupLastMs: number | null, liveFirstMs: number | null): "live_not_observed" | "warmup_missing" | "adjacent" | "gap" {
  if (liveFirstMs === null) {
    return "live_not_observed";
  }
  if (warmupLastMs === null) {
    return "warmup_missing";
  }
  return continuesHistoricalMinute(warmupLastMs, liveFirstMs) ? "adjacent" : "gap";
}

export function aggregateCompleteBuckets(minutes: readonly LiveCandle[], durationMs: number): LiveCandle[] {
  const needed = durationMs / MINUTE_MS;
  const buckets = new Map<number, LiveCandle[]>();
  for (const candle of minutes) {
    const start = candle.timeMs - (candle.timeMs % durationMs);
    const rows = buckets.get(start);
    if (rows === undefined) {
      buckets.set(start, [candle]);
    } else {
      rows.push(candle);
    }
  }
  const completed: LiveCandle[] = [];
  for (const start of [...buckets.keys()].sort((left, right) => left - right)) {
    const rows = buckets.get(start);
    if (rows === undefined || rows.length !== needed) {
      continue;
    }
    const ordered = [...rows].sort((left, right) => left.timeMs - right.timeMs);
    if (ordered[0]?.timeMs !== start || ordered[ordered.length - 1]?.timeMs !== start + durationMs - MINUTE_MS) {
      continue;
    }
    let consecutive = true;
    for (let index = 1; index < ordered.length; index += 1) {
      const current = ordered[index];
      const previous = ordered[index - 1];
      if (current === undefined || previous === undefined || current.timeMs - previous.timeMs !== MINUTE_MS) {
        consecutive = false;
        break;
      }
    }
    if (!consecutive) {
      continue;
    }
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    if (first === undefined || last === undefined) {
      continue;
    }
    let high = first.high;
    let low = first.low;
    let volume = 0;
    for (const row of ordered) {
      high = Math.max(high, row.high);
      low = Math.min(low, row.low);
      volume += row.volume;
    }
    completed.push({ timeMs: start, open: first.open, high, low, close: last.close, volume });
  }
  return completed;
}

export function joinHistoricalWarmup(
  warmupHourly: readonly LiveCandle[],
  warmupFourHour: readonly LiveCandle[],
  liveHourly: readonly LiveCandle[],
  liveFourHour: readonly LiveCandle[],
): { hourly: LiveCandle[]; fourHour: LiveCandle[]; joined: boolean; reason: string } {
  const liveHour = liveHourly[0];
  const liveFour = liveFourHour[0];
  if (liveHour === undefined || liveFour === undefined) {
    return { hourly: [], fourHour: [], joined: false, reason: "live_trigger_not_observed" };
  }
  const historyHour = warmupHourly.filter((candle) => candle.timeMs < liveHour.timeMs);
  const historyFour = warmupFourHour.filter((candle) => candle.timeMs < liveFour.timeMs);
  const previousHour = historyHour[historyHour.length - 1];
  const previousFour = historyFour[historyFour.length - 1];
  if (historyHour.length < 200 || historyFour.length < 200 || previousHour === undefined || previousFour === undefined) {
    return { hourly: [...liveHourly], fourHour: [...liveFourHour], joined: false, reason: "historical_warmup_short" };
  }
  if (!allowedStep(previousHour.timeMs, liveHour.timeMs, HOUR_MS) || !allowedStep(previousFour.timeMs, liveFour.timeMs, FOUR_HOUR_MS)) {
    return { hourly: [...liveHourly], fourHour: [...liveFourHour], joined: false, reason: "warmup_not_adjacent" };
  }
  return {
    hourly: [...historyHour.slice(-WARMUP_BARS), ...liveHourly],
    fourHour: [...historyFour.slice(-WARMUP_BARS), ...liveFourHour],
    joined: true,
    reason: "joined",
  };
}

function loadHistoricalWarmup(): HistoricalWarmup {
  const empty = unavailable("production_m1_ledger_missing", false, false);
  if (!existsSync(LEDGER)) {
    return empty;
  }
  const ledgerBytes = readFileSync(LEDGER);
  const ledgerHash = createHash("sha256").update(ledgerBytes).digest("hex");
  if (ledgerHash !== EXPECTED_M1_LEDGER_SHA256) {
    return unavailable("production_m1_ledger_hash_mismatch", true, false);
  }
  const days = parseLedger(ledgerBytes.toString("utf8"));
  if (days.length === 0) {
    return unavailable("production_m1_ledger_has_no_saved_days", true, true);
  }
  const last = days[days.length - 1];
  if (last === undefined) {
    return unavailable("production_m1_ledger_has_no_saved_days", true, true);
  }
  const startDate = shiftDate(last.date, -(LOOKBACK_DAYS - 1));
  const selected = days.filter((day) => day.date >= startDate);
  const minutes: LiveCandle[] = [];
  for (const day of selected) {
    const file = resolve(STAGING, `${day.date}.csv`);
    if (!existsSync(file)) {
      return unavailable(`production_file_missing:${day.date}`, true, true);
    }
    const bytes = readFileSync(file);
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (hash !== day.sha256) {
      return unavailable(`production_file_hash_mismatch:${day.date}`, true, true);
    }
    let parsed: LiveCandle[];
    try {
      parsed = parseNativeCsv(bytes.toString("utf8"), MINUTE_MS);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "unreadable";
      return unavailable(`production_file_unreadable:${day.date}:${detail}`, true, true);
    }
    if (parsed.length !== day.rowCount) {
      return unavailable(`production_row_count_mismatch:${day.date}`, true, true);
    }
    if (parsed[0]?.timeMs !== day.firstCandle || parsed[parsed.length - 1]?.timeMs !== day.lastCandle) {
      return unavailable(`production_timestamp_mismatch:${day.date}`, true, true);
    }
    for (const candle of parsed) {
      if (!validOhlc(candle)) {
        return unavailable(`production_ohlc_invalid:${day.date}`, true, true);
      }
    }
    minutes.push(...parsed);
  }
  const extended = extendHistoricalMinutes(minutes, HISTORICAL_SEGMENT_ROOT);
  if (!extended.ok) {
    return unavailable(extended.reason, true, true);
  }
  return assessHistoricalMinutes(extended.value, selected.length);
}

/** Aggregates, seals, and rejects a composed minute series. It does not read or write files. */
export function assessHistoricalMinutes(minutes: readonly LiveCandle[], verifiedDayCount = 0): HistoricalWarmup {
  const sequence = checkMinuteSequence(minutes);
  if (sequence !== null) {
    return unavailable(sequence, true, true);
  }
  const hourlyAll = tailAfterGap(aggregateCompleteBuckets(minutes, HOUR_MS), HOUR_MS);
  const fourHourAll = tailAfterGap(aggregateCompleteBuckets(minutes, FOUR_HOUR_MS), FOUR_HOUR_MS);
  const hourly = hourlyAll.slice(-WARMUP_BARS);
  const fourHour = fourHourAll.slice(-WARMUP_BARS);
  if (hourly.length < 200 || fourHour.length < 200) {
    return {
      ...unavailable(`verified_history_shorter_than_200:${hourly.length}:${fourHour.length}`, true, true),
      verifiedDayCount,
      hourlyBars: hourly.length,
      fourHourBars: fourHour.length,
    };
  }
  const ingestedAtMs = minutes[minutes.length - 1]?.timeMs;
  if (ingestedAtMs === undefined) {
    return unavailable("production_minute_missing", true, true);
  }
  const dataset = sealObservedDataset({
    lineage: "historical_file",
    instrument: "EURUSD",
    hourly,
    fourHour,
    ingestionRunId: null,
    ingestedAtMs,
  });
  const verified = verifyCandleDataset(dataset);
  if (verified === null || verified.classification !== "DUKASCOPY_HISTORICAL") {
    return unavailable("historical_warmup_seal_rejected", true, true);
  }
  return {
    available: true,
    reason: "verified_historical_warmup",
    ledgerPresent: true,
    ledgerHashMatched: true,
    verifiedDayCount,
    hourlyBars: hourly.length,
    fourHourBars: fourHour.length,
    lastHourlyTimeMs: hourly[hourly.length - 1]?.timeMs ?? null,
    lastFourHourTimeMs: fourHour[fourHour.length - 1]?.timeMs ?? null,
    verifiedDataset: verified,
    hourly,
    fourHour,
  };
}

function parseLedger(text: string): LedgerDay[] {
  const fields = new Map<string, Map<string, string>>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^day\.(\d{4}-\d{2}-\d{2})\.([A-Za-z0-9]+)=(.*)$/.exec(line);
    if (match === null) {
      continue;
    }
    const date = match[1];
    const key = match[2];
    const value = match[3];
    if (date === undefined || key === undefined || value === undefined) {
      continue;
    }
    const day = fields.get(date) ?? new Map<string, string>();
    day.set(key, value);
    fields.set(date, day);
  }
  const days: LedgerDay[] = [];
  for (const date of [...fields.keys()].sort()) {
    const day = fields.get(date);
    if (day === undefined || day.get("status") !== "DATA_SAVED") {
      continue;
    }
    const rowCount = Number(day.get("rowCount"));
    const firstCandle = Number(day.get("firstCandle"));
    const lastCandle = Number(day.get("lastCandle"));
    const sha256 = day.get("sha256") ?? "";
    if (!Number.isInteger(rowCount) || rowCount <= 0 || !Number.isFinite(firstCandle) || !Number.isFinite(lastCandle) || !/^[0-9a-f]{64}$/.test(sha256)) {
      continue;
    }
    days.push({ date, status: "DATA_SAVED", rowCount, sha256, firstCandle, lastCandle });
  }
  return days;
}

function checkMinuteSequence(minutes: readonly LiveCandle[]): string | null {
  for (let index = 1; index < minutes.length; index += 1) {
    const current = minutes[index];
    const previous = minutes[index - 1];
    if (current === undefined || previous === undefined) {
      return "production_minute_missing";
    }
    if (current.timeMs === previous.timeMs) {
      return `production_duplicate_minute:${current.timeMs}`;
    }
    if (current.timeMs < previous.timeMs) {
      return `production_out_of_order:${current.timeMs}`;
    }
    if (!continuesHistoricalMinute(previous.timeMs, current.timeMs)) {
      return `production_unclassified_gap:${previous.timeMs}:${current.timeMs}`;
    }
  }
  return null;
}

function tailAfterGap(candles: readonly LiveCandle[], durationMs: number): LiveCandle[] {
  let start = 0;
  for (let index = 1; index < candles.length; index += 1) {
    const current = candles[index];
    const previous = candles[index - 1];
    if (current === undefined || previous === undefined) {
      continue;
    }
    if (!allowedStep(previous.timeMs, current.timeMs, durationMs)) {
      start = index;
    }
  }
  return candles.slice(start);
}

function allowedStep(previous: number, current: number, durationMs: number): boolean {
  return current - previous === durationMs || isWeekendClosureSpan(previous, current);
}

function validOhlc(candle: LiveCandle): boolean {
  return candle.open > 0
    && candle.high > 0
    && candle.low > 0
    && candle.close > 0
    && candle.volume >= 0
    && candle.high >= candle.low
    && candle.high >= candle.open
    && candle.high >= candle.close
    && candle.low <= candle.open
    && candle.low <= candle.close;
}

function shiftDate(date: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) {
    return date;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function warmupCacheSignature(): string {
  let ledger = "missing";
  if (existsSync(LEDGER)) {
    const stat = statSync(LEDGER);
    ledger = `${stat.mtimeMs}:${stat.size}`;
  }
  if (!existsSync(HISTORICAL_SEGMENT_ROOT)) {
    return `${ledger}|segments:absent`;
  }
  let names: string[];
  try {
    names = readdirSync(HISTORICAL_SEGMENT_ROOT).sort();
  } catch {
    return `${ledger}|segments:unreadable`;
  }
  const entries = names.map((name) => {
    try {
      const stat = statSync(resolve(HISTORICAL_SEGMENT_ROOT, name));
      return `${name}:${stat.mtimeMs}:${stat.size}`;
    } catch {
      return `${name}:missing`;
    }
  });
  return `${ledger}|${entries.join("|")}`;
}

function unavailable(reason: string, ledgerPresent: boolean, ledgerHashMatched: boolean): HistoricalWarmup {
  return {
    available: false,
    reason,
    ledgerPresent,
    ledgerHashMatched,
    verifiedDayCount: 0,
    hourlyBars: 0,
    fourHourBars: 0,
    lastHourlyTimeMs: null,
    lastFourHourTimeMs: null,
    verifiedDataset: null,
    hourly: [],
    fourHour: [],
  };
}
