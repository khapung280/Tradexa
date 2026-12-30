import { candleValueIssue, MINIMUM_BARS } from "../jforex/liveCandles.js";
import { durationMs, type OandaGranularity } from "./candles.js";
import type { OandaClosePoint } from "./closeSeries.js";
import { classifyOandaStep } from "./session.js";

/**
 * Closed-bar check for OANDA bid candles.
 * Volume zero stays accepted. Weekend holes use the OANDA New York session, not the Dukascopy span.
 */
export function validateOandaClosedSeries(
  candles: readonly OandaClosePoint[],
  timeframe: OandaGranularity,
  nowMs: number,
  minimumBars = MINIMUM_BARS,
): { ok: true; count: number } | { ok: false; reason: string; count: number } {
  if (candles.length === 0) {
    return { ok: false, reason: "insufficient_candles", count: 0 };
  }
  const duration = durationMs(timeframe);
  let previous: number | null = null;
  for (const candle of candles) {
    if (candle.source !== "oanda_rest_candle") {
      return { ok: false, reason: "invalid_provenance", count: candles.length };
    }
    const issue = candleValueIssue(candle);
    if (issue !== "ok") {
      return { ok: false, reason: "invalid_ohlc", count: candles.length };
    }
    if (candle.timeMs % duration !== 0) {
      return { ok: false, reason: "misaligned", count: candles.length };
    }
    if (candle.timeMs + duration > nowMs) {
      return { ok: false, reason: "incomplete", count: candles.length };
    }
    const step = classifyOandaStep(previous, candle.timeMs, duration);
    if (step === "gap") {
      return { ok: false, reason: "unexpected_gap", count: candles.length };
    }
    if (step === "duplicate" || step === "out_of_order") {
      return { ok: false, reason: step, count: candles.length };
    }
    previous = candle.timeMs;
  }
  if (candles.length < minimumBars) {
    return { ok: false, reason: "insufficient_candles", count: candles.length };
  }
  return { ok: true, count: candles.length };
}
