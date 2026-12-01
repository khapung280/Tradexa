import { verifyCandleDataset } from "./candleProvenance.js";
import { ema, macd, rsi } from "../analysis/indicators.js";
import { listStrategies } from "../backtest/strategies.js";
import type { StrategyBar } from "../backtest/types.js";
import { DEFAULT_LIVE_MAX_AGE_MS } from "../decision/freshness.js";

export const LIVE_CANDLE_PROVENANCE = "DUKASCOPY_LIVE" as const;
export const HISTORICAL_CANDLE_PROVENANCE = "DUKASCOPY_HISTORICAL" as const;
export const MOCK_CANDLE_PROVENANCE = "MOCK" as const;

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
export const MINIMUM_BARS = 200;

export type CandleProvenance =
  | typeof LIVE_CANDLE_PROVENANCE
  | typeof HISTORICAL_CANDLE_PROVENANCE
  | typeof MOCK_CANDLE_PROVENANCE;

export type LiveCandle = {
  timeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type CandleSeriesStatus =
  | "valid"
  | "missing_bars"
  | "incomplete"
  | "invalid_timestamp"
  | "future_timestamp"
  | "forming_bar"
  | "duplicate"
  | "out_of_order"
  | "excessive_gap"
  | "insufficient_history"
  | "stale"
  | "wrong_provenance";

export type StrategyVerdict = "BUY CANDIDATE" | "SELL CANDIDATE" | "NO VALID SIGNAL" | "STRATEGY DISAGREEMENT" | "INSUFFICIENT DATA";

export function parseLiveCandles(encoded: string): LiveCandle[] {
  if (encoded.trim().length === 0) {
    return [];
  }
  return encoded.split(";").map((row) => {
    const parts = row.split(",");
    return {
      timeMs: Number(parts[0]),
      open: Number(parts[1]),
      high: Number(parts[2]),
      low: Number(parts[3]),
      close: Number(parts[4]),
      volume: Number(parts[5]),
    };
  });
}

export function validateClosedBarStructure(
  candles: readonly LiveCandle[],
  durationMs: number,
  nowMs: number,
  minimumBars = MINIMUM_BARS,
): { status: CandleSeriesStatus; candles: LiveCandle[] } {
  if (candles.length === 0) {
    return { status: "missing_bars", candles: [] };
  }
  const accepted: LiveCandle[] = [];
  let previous = Number.NEGATIVE_INFINITY;
  for (const candle of candles) {
    if (!complete(candle)) {
      return { status: "incomplete", candles: [] };
    }
    if (candle.timeMs <= 0) {
      return { status: "invalid_timestamp", candles: [] };
    }
    if (candle.timeMs > nowMs) {
      return { status: "future_timestamp", candles: [] };
    }
    if (candle.timeMs + durationMs > nowMs) {
      return { status: "forming_bar", candles: [] };
    }
    if (candle.volume === 0) {
      continue;
    }
    if (previous !== Number.NEGATIVE_INFINITY) {
      if (candle.timeMs === previous) {
        return { status: "duplicate", candles: [] };
      }
      if (candle.timeMs < previous) {
        return { status: "out_of_order", candles: [] };
      }
      if (candle.timeMs - previous !== durationMs && !isWeekendClosureSpan(previous, candle.timeMs)) {
        return { status: "excessive_gap", candles: [] };
      }
    }
    previous = candle.timeMs;
    accepted.push(candle);
  }
  if (accepted.length < minimumBars) {
    return { status: "insufficient_history", candles: [] };
  }
  const latest = accepted[accepted.length - 1];
  if (latest === undefined) {
    return { status: "missing_bars", candles: [] };
  }
  const age = nowMs - (latest.timeMs + durationMs);
  if (age < 0 || age > DEFAULT_LIVE_MAX_AGE_MS) {
    return { status: "stale", candles: [] };
  }
  return { status: "valid", candles: accepted };
}

/**
 * Rejects every caller-supplied label. `DUKASCOPY_LIVE` and `MOCK` are not live provenance.
 * Closed-bar structure is `validateClosedBarStructure`. No function here mints a live dataset.
 */
export function validateLiveClosedBars(
  _candles: readonly LiveCandle[],
  _durationMs: number,
  _nowMs: number,
  _provenance: unknown,
  _minimumBars = MINIMUM_BARS,
): { status: CandleSeriesStatus; candles: LiveCandle[] } {
  return { status: "wrong_provenance", candles: [] };
}

const UNVERIFIED_STRATEGY = {
  verdict: "INSUFFICIENT DATA" as const,
  hourlyStatus: "wrong_provenance" as const,
  fourHourStatus: "wrong_provenance" as const,
  hourlyClose: null,
  fourHourClose: null,
  decisions: [] as { timeframe: "H1" | "H4"; id: string; decision: string }[],
};

/** Runs the strategy only after `verifyCandleDataset`. A raw array is not evaluated. */
export function evaluateVerifiedBars(input: {
  dataset: unknown;
  nowMs: number;
}): {
  verdict: StrategyVerdict;
  hourlyStatus: CandleSeriesStatus;
  fourHourStatus: CandleSeriesStatus;
  hourlyClose: string | null;
  fourHourClose: string | null;
  decisions: { timeframe: "H1" | "H4"; id: string; decision: string }[];
} {
  const verified = verifyCandleDataset(input.dataset);
  if (verified === null) {
    return UNVERIFIED_STRATEGY;
  }
  const hourly = validateClosedBarStructure(verified.hourly, HOUR_MS, input.nowMs);
  const fourHour = validateClosedBarStructure(verified.fourHour, 4 * HOUR_MS, input.nowMs);
  const decisions = [
    ...decisionsFor("H1", hourly.candles),
    ...decisionsFor("H4", fourHour.candles),
  ];
  return {
    verdict: classifyStrategyDecisions(hourly.status, fourHour.status, decisions),
    hourlyStatus: hourly.status,
    fourHourStatus: fourHour.status,
    hourlyClose: closeText(hourly.candles, HOUR_MS),
    fourHourClose: closeText(fourHour.candles, 4 * HOUR_MS),
    decisions,
  };
}

/**
 * Runs the existing closed-candle strategies on caller arrays.
 * It does not accept a provenance string and it does not create live provenance.
 */
export function evaluateClosedCandleStrategies(input: {
  hourly: readonly LiveCandle[];
  fourHour: readonly LiveCandle[];
  nowMs: number;
}): {
  verdict: StrategyVerdict;
  hourlyStatus: CandleSeriesStatus;
  fourHourStatus: CandleSeriesStatus;
  hourlyClose: string | null;
  fourHourClose: string | null;
  decisions: { timeframe: "H1" | "H4"; id: string; decision: string }[];
} {
  const hourly = validateClosedBarStructure(input.hourly, HOUR_MS, input.nowMs);
  const fourHour = validateClosedBarStructure(input.fourHour, 4 * HOUR_MS, input.nowMs);
  const decisions = [
    ...decisionsFor("H1", hourly.candles),
    ...decisionsFor("H4", fourHour.candles),
  ];
  return {
    verdict: classifyStrategyDecisions(hourly.status, fourHour.status, decisions),
    hourlyStatus: hourly.status,
    fourHourStatus: fourHour.status,
    hourlyClose: closeText(hourly.candles, HOUR_MS),
    fourHourClose: closeText(fourHour.candles, 4 * HOUR_MS),
    decisions,
  };
}

/** Raw candles and a caller provenance string are ignored. Only a verified dataset is evaluated. */
export function evaluateClosedStrategies(input: {
  hourly: readonly LiveCandle[];
  fourHour: readonly LiveCandle[];
  nowMs: number;
  provenance: unknown;
  dataset?: unknown;
}): {
  verdict: StrategyVerdict;
  hourlyStatus: CandleSeriesStatus;
  fourHourStatus: CandleSeriesStatus;
  hourlyClose: string | null;
  fourHourClose: string | null;
  decisions: { timeframe: "H1" | "H4"; id: string; decision: string }[];
} {
  const verified = verifyCandleDataset(input.dataset);
  if (verified === null) {
    return UNVERIFIED_STRATEGY;
  }
  return evaluateVerifiedBars({ dataset: verified, nowMs: input.nowMs });
}

export function classifyStrategyDecisions(
  hourlyStatus: CandleSeriesStatus,
  fourHourStatus: CandleSeriesStatus,
  decisions: readonly { id: string; decision: string }[],
): StrategyVerdict {
  if (hourlyStatus !== "valid" || fourHourStatus !== "valid") {
    return "INSUFFICIENT DATA";
  }
  const entries = decisions.filter((item) => item.decision === "buy" || item.decision === "sell");
  const directions = new Set(entries.map((item) => item.decision));
  if (directions.size > 1) {
    return "STRATEGY DISAGREEMENT";
  }
  if (entries.length === 0) {
    return "NO VALID SIGNAL";
  }
  if (entries.length === 1 && decisions.some((item) => item.decision === "hold" || item.decision === "flat")) {
    return "NO VALID SIGNAL";
  }
  if (entries.every((item) => item.id === "EMA_TREND")) {
    return "NO VALID SIGNAL";
  }
  return directions.has("buy") ? "BUY CANDIDATE" : "SELL CANDIDATE";
}

function decisionsFor(timeframe: "H1" | "H4", candles: readonly LiveCandle[]): { timeframe: "H1" | "H4"; id: string; decision: string }[] {
  if (candles.length === 0) {
    return [];
  }
  const closes = candles.map((candle) => candle.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsi14 = rsi(closes, 14);
  const points = macd(closes);
  const index = candles.length - 1;
  const candle = candles[index];
  if (candle === undefined) {
    return [];
  }
  const bar: StrategyBar = {
    index,
    timeMs: candle.timeMs,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    ema20: ema20[index] ?? null,
    ema50: ema50[index] ?? null,
    ema200: ema200[index] ?? null,
    previousEma20: ema20[index - 1] ?? null,
    previousEma50: ema50[index - 1] ?? null,
    previousEma200: ema200[index - 1] ?? null,
    rsi14: rsi14[index] ?? null,
    previousRsi14: rsi14[index - 1] ?? null,
    macd: points[index]?.macd ?? null,
    macdSignal: points[index]?.signal ?? null,
    previousMacd: points[index - 1]?.macd ?? null,
    previousMacdSignal: points[index - 1]?.signal ?? null,
    previousClose: candles[index - 1]?.close ?? null,
  };
  return listStrategies().map((strategy) => ({
    timeframe,
    id: strategy.id,
    decision: strategy.onBar(bar, "flat"),
  }));
}

function closeText(candles: readonly LiveCandle[], durationMs: number): string | null {
  const latest = candles[candles.length - 1];
  if (latest === undefined) {
    return null;
  }
  return new Date(latest.timeMs + durationMs).toISOString();
}

function complete(candle: LiveCandle): boolean {
  return candleValueIssue(candle) === "ok";
}

/** Numeric failure and OHLC failure stay distinct. A zero volume is a stored flat minute, not a hole. */
export function candleValueIssue(candle: LiveCandle): "ok" | "number" | "ohlc" {
  const values = [candle.open, candle.high, candle.low, candle.close, candle.volume, candle.timeMs];
  if (!values.every((value) => Number.isFinite(value)) || candle.open <= 0 || candle.high <= 0 || candle.low <= 0 || candle.close <= 0 || candle.volume < 0) {
    return "number";
  }
  if (candle.high < candle.low || candle.high < candle.open || candle.high < candle.close || candle.low > candle.open || candle.low > candle.close) {
    return "ohlc";
  }
  return "ok";
}

/**
 * Dukascopy EURUSD close used by the chunk planner: Friday 22:00 UTC through Sunday 21:59 UTC.
 * This does not invent a holiday calendar.
 */
export function isClosedForexMinute(timeMs: number): boolean {
  const date = new Date(timeMs);
  const weekday = date.getUTCDay();
  const hour = date.getUTCHours();
  if (weekday === 6) {
    return true;
  }
  if (weekday === 5 && hour >= 22) {
    return true;
  }
  return weekday === 0 && hour < 22;
}

/**
 * Dense minutes stay continuous, including the flat weekend minutes already stored in production.
 * A jump is continuous only when every minute between two open minutes is inside that weekend close.
 * A missing weekday minute is not a closure.
 */
export function continuesHistoricalMinute(previous: number, current: number): boolean {
  if (!Number.isInteger(previous) || !Number.isInteger(current) || previous % MINUTE_MS !== 0 || current % MINUTE_MS !== 0 || current <= previous) {
    return false;
  }
  if (current - previous === MINUTE_MS) {
    return true;
  }
  if (isClosedForexMinute(previous) || isClosedForexMinute(current)) {
    return false;
  }
  for (let time = previous + MINUTE_MS; time < current; time += MINUTE_MS) {
    if (!isClosedForexMinute(time)) {
      return false;
    }
  }
  return true;
}

export function isWeekendClosureSpan(previous: number, current: number): boolean {
  const span = current - previous;
  if (span < 20 * HOUR_MS || span > 72 * HOUR_MS) {
    return false;
  }
  return day(previous) === 5 && (day(current) === 0 || day(current) === 1);
}

function day(timeMs: number): number {
  return new Date(timeMs).getUTCDay();
}
