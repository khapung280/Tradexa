import type { TraderScannerRules } from "./config.js";
import type { TraderScannerCandle, TraderScannerFreshness, TraderScannerQuote } from "./types.js";

export type TraderScannerCandleCheck =
  | { readonly ok: true; readonly candles: readonly TraderScannerCandle[]; readonly latest: TraderScannerCandle; readonly freshness: TraderScannerFreshness }
  | { readonly ok: false; readonly code: string; readonly detail: string };

export function validateTraderScannerCandles(
  candles: readonly TraderScannerCandle[],
  nowMs: number,
  rules: TraderScannerRules,
): TraderScannerCandleCheck {
  if (candles.length === 0) {
    return { ok: false, code: "insufficient_history", detail: "No completed daily candles were available. No candle was invented." };
  }
  const completed: TraderScannerCandle[] = [];
  const seen = new Set<string>();
  for (const candle of candles) {
    if (!finiteCandle(candle)) {
      return { ok: false, code: "invalid_candle", detail: "A candle had invalid OHLC values. No price was invented." };
    }
    const stamped = Date.parse(candle.timestampUtc);
    if (!Number.isFinite(stamped)) {
      return { ok: false, code: "invalid_candle", detail: "A candle timestamp was invalid." };
    }
    if (seen.has(candle.timestampUtc)) {
      return { ok: false, code: "duplicate_candles", detail: "Duplicate candle timestamps were rejected. No candle was invented." };
    }
    seen.add(candle.timestampUtc);
    if (candle.completion !== "complete" || stamped > nowMs) {
      return { ok: false, code: "incomplete_candle", detail: "An incomplete candle was rejected. No incomplete bar was scanned." };
    }
    completed.push(candle);
  }
  if (completed.length < rules.minDailyBars) {
    return {
      ok: false,
      code: "insufficient_history",
      detail: `Scan needs ${rules.minDailyBars} completed daily candles. ${completed.length} were available.`,
    };
  }
  const latest = completed[completed.length - 1];
  if (latest === undefined) {
    return { ok: false, code: "insufficient_history", detail: "No completed daily candles were available." };
  }
  const latestMs = Date.parse(latest.timestampUtc);
  if (nowMs - latestMs > rules.staleDailyMaxAgeMs) {
    return { ok: false, code: "stale_data", detail: "The latest completed candle is stale. The symbol was not scanned." };
  }
  return { ok: true, candles: completed, latest, freshness: "fresh" };
}

export function quoteFreshness(quote: TraderScannerQuote | null, receivedAtMs: number, maxAgeMs: number): TraderScannerFreshness {
  if (quote === null || quote.timestampUtc === null) return "unknown";
  const stamped = Date.parse(quote.timestampUtc);
  if (!Number.isFinite(stamped)) return "unknown";
  if (stamped > receivedAtMs) return "stale";
  return receivedAtMs - stamped > maxAgeMs ? "stale" : "fresh";
}

export function volumeAvailable(candle: TraderScannerCandle): boolean {
  return candle.volume !== null && Number.isFinite(candle.volume) && candle.volume > 0;
}

function finiteCandle(candle: TraderScannerCandle): boolean {
  return Number.isFinite(candle.open)
    && Number.isFinite(candle.high)
    && Number.isFinite(candle.low)
    && Number.isFinite(candle.close)
    && candle.high >= candle.low
    && candle.high >= candle.open
    && candle.high >= candle.close
    && candle.low <= candle.open
    && candle.low <= candle.close
    && candle.close > 0;
}
