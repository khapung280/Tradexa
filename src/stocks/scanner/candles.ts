import { stockSession } from "../data/session.js";
import { newYorkParts } from "../data/time.js";
import { TSLA_INSTRUMENT } from "../instruments/catalog.js";
import { candleCompletion, rejectMixedFeeds, validateCandle } from "../validation/records.js";
import type { StockCandle, StockFeedId, StockProviderId, StockTimeframe } from "../types/market.js";
import type { StockScanIssue } from "./types.js";

export function completedTslaCandles(
  candles: readonly StockCandle[],
  input: {
    timeframe: StockTimeframe;
    provider: StockProviderId;
    feed: StockFeedId;
    nowMs: number;
  },
): { candles: StockCandle[]; issues: StockScanIssue[] } {
  const issues: StockScanIssue[] = [];
  if (input.feed !== "iex") {
    issues.push({ code: "feed_rejected", detail: "Phase 2 scanner accepts the IEX feed only." });
    return { candles: [], issues };
  }
  issues.push(...rejectMixedFeeds(candles, input.feed));
  const kept: StockCandle[] = [];
  for (const candle of candles) {
    if (candle.symbol !== "TSLA" || candle.timeframe !== input.timeframe) {
      continue;
    }
    const completion = candleCompletion(candle.timestampUtc, candle.timeframe, input.nowMs);
    if (completion !== "complete" || candle.completion !== "complete") {
      issues.push({
        code: "incomplete_candle",
        detail: `Incomplete ${candle.timeframe} candle ${candle.timestampUtc} was not scanned.`,
      });
      continue;
    }
    const candleIssues = validateCandle({ ...candle, completion }, { provider: input.provider, feed: input.feed });
    if (candleIssues.length > 0) {
      issues.push(...candleIssues);
      continue;
    }
    kept.push({ ...candle, completion: "complete" });
  }
  kept.sort((left, right) => Date.parse(left.timestampUtc) - Date.parse(right.timestampUtc));
  return { candles: kept, issues };
}

export function newYorkDateKey(timestampUtc: string): string | null {
  return newYorkParts(Date.parse(timestampUtc))?.dateKey ?? null;
}

export function sessionSlotMinutes(timestampUtc: string): number | null {
  const parts = newYorkParts(Date.parse(timestampUtc));
  if (parts === null) {
    return null;
  }
  return parts.hour * 60 + parts.minute;
}

export function tradingDayStatus(nowMs: number): { open: boolean; dateKey: string | null; reason: string } {
  const session = stockSession(TSLA_INSTRUMENT, nowMs);
  const parts = newYorkParts(nowMs);
  if (parts === null) {
    return { open: false, dateKey: null, reason: "Session clock could not be read." };
  }
  if (parts.weekday === "Sat" || parts.weekday === "Sun") {
    return { open: false, dateKey: parts.dateKey, reason: "Weekend. US equity regular session is closed." };
  }
  if (session.note.startsWith("NYSE 2026 holiday")) {
    return { open: false, dateKey: parts.dateKey, reason: session.note };
  }
  return { open: true, dateKey: parts.dateKey, reason: session.note };
}

export function isRegularSessionTimestamp(timestampUtc: string): boolean {
  const parts = newYorkParts(Date.parse(timestampUtc));
  if (parts === null) {
    return false;
  }
  const session = stockSession(TSLA_INSTRUMENT, Date.parse(timestampUtc));
  if (parts.weekday === "Sat" || parts.weekday === "Sun" || session.note.startsWith("NYSE 2026 holiday")) {
    return false;
  }
  const minutes = parts.hour * 60 + parts.minute;
  const closeMinutes = session.regularCloseLocal === "13:00" ? 13 * 60 : 16 * 60;
  return minutes >= 9 * 60 + 30 && minutes < closeMinutes;
}
