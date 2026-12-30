import { usEquityRegularCloseLocal } from "../../stocks/data/session.js";
import { newYorkParts, parseUtcTimestamp } from "../../stocks/data/time.js";
import type { TraderScannerCandle } from "../types.js";

export type NormalizedDailyBars =
  | { readonly ok: true; readonly candles: readonly TraderScannerCandle[] }
  | { readonly ok: false; readonly reason: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nextDateKey(dateKey: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/**
 * Alpaca daily bars are stamped at the start of the America/New_York session day.
 * During standard time that instant is 05:00 UTC; during daylight time it is 04:00 UTC.
 * A 04:00 UTC stamp in winter is 23:00 on the previous New York date, so the session
 * date is advanced by one day. Completion uses the regular cash close, not +24h.
 */
export function traderScannerDailyCompletion(timestampUtc: string, nowMs: number): "complete" | "incomplete" {
  const stamped = Date.parse(timestampUtc);
  if (!Number.isFinite(stamped) || stamped > nowMs) return "incomplete";
  const bar = newYorkParts(stamped);
  const now = newYorkParts(nowMs);
  if (bar === null || now === null) return "incomplete";
  const sessionDate = bar.hour === 23 ? nextDateKey(bar.dateKey) : bar.dateKey;
  if (sessionDate === null) return "incomplete";
  if (sessionDate < now.dateKey) return "complete";
  if (sessionDate > now.dateKey) return "incomplete";
  const closeLocal = usEquityRegularCloseLocal(sessionDate);
  const closeMinutes = closeLocal === "13:00" ? 13 * 60 : 16 * 60;
  return now.hour * 60 + now.minute >= closeMinutes ? "complete" : "incomplete";
}

export function normalizeAlpacaDailyBar(value: unknown, symbol: string, nowMs: number): TraderScannerCandle | null {
  const row = asRecord(value);
  if (row === null) return null;
  const timestampUtc = typeof row.t === "string" ? parseUtcTimestamp(row.t) : null;
  const open = finiteNumber(row.o);
  const high = finiteNumber(row.h);
  const low = finiteNumber(row.l);
  const close = finiteNumber(row.c);
  if (timestampUtc === null || open === null || high === null || low === null || close === null) return null;
  if (!(high >= low && high >= open && high >= close && low <= open && low <= close && close > 0)) return null;
  const volume = row.v === undefined || row.v === null ? null : finiteNumber(row.v);
  if (row.v !== undefined && row.v !== null && volume === null) return null;
  return {
    symbol,
    timestampUtc,
    open,
    high,
    low,
    close,
    volume,
    completion: traderScannerDailyCompletion(timestampUtc, nowMs),
  };
}

export function normalizeAlpacaDailyBars(bars: readonly unknown[], symbol: string, nowMs: number): NormalizedDailyBars {
  const candles: TraderScannerCandle[] = [];
  const seen = new Set<string>();
  for (const bar of bars) {
    const candle = normalizeAlpacaDailyBar(bar, symbol, nowMs);
    if (candle === null) return { ok: false, reason: "invalid_history" };
    if (seen.has(candle.timestampUtc)) return { ok: false, reason: "duplicate_candles" };
    seen.add(candle.timestampUtc);
    candles.push(candle);
  }
  candles.sort((left, right) => Date.parse(left.timestampUtc) - Date.parse(right.timestampUtc));
  return { ok: true, candles };
}

export function completedDailyCandles(candles: readonly TraderScannerCandle[]): TraderScannerCandle[] {
  return candles.filter((candle) => candle.completion === "complete");
}

export function readAlpacaBarsBySymbol(value: unknown): { readonly bars: Readonly<Record<string, readonly unknown[]>>; readonly nextPageToken: string | null } | null {
  const root = asRecord(value);
  if (root === null) return null;
  const nextPageToken = typeof root.next_page_token === "string" && root.next_page_token.trim() !== ""
    ? root.next_page_token
    : null;
  if (Array.isArray(root.bars)) {
    const symbol = typeof root.symbol === "string" ? root.symbol.trim().toUpperCase() : null;
    if (symbol === null) return null;
    return { bars: { [symbol]: root.bars }, nextPageToken };
  }
  const grouped = asRecord(root.bars);
  if (grouped === null) return null;
  const bars: Record<string, readonly unknown[]> = {};
  for (const [symbol, rows] of Object.entries(grouped)) {
    if (!Array.isArray(rows)) return null;
    bars[symbol.trim().toUpperCase()] = rows;
  }
  return { bars, nextPageToken };
}

export function readAlpacaLatestBarsBySymbol(value: unknown): Readonly<Record<string, unknown>> | null {
  const root = asRecord(value);
  if (root === null) return null;
  const grouped = asRecord(root.bars);
  if (grouped === null) return null;
  const bars: Record<string, unknown> = {};
  for (const [symbol, row] of Object.entries(grouped)) {
    bars[symbol.trim().toUpperCase()] = row;
  }
  return bars;
}
