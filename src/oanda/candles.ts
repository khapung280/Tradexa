import { classifyDemoStep } from "../jforex/demoCandleStore.js";
import { candleValueIssue, type LiveCandle } from "../jforex/liveCandles.js";
import { OANDA_CANDLE_ORIGIN, OANDA_INSTRUMENT } from "./marketData.js";

const HOUR_MS = 3_600_000;
const FOUR_HOUR_MS = 14_400_000;

export type OandaGranularity = "H1" | "H4";

export type OandaAcceptedCandle = LiveCandle & {
  readonly source: typeof OANDA_CANDLE_ORIGIN;
  readonly instrument: typeof OANDA_INSTRUMENT;
  readonly tradexaInstrument: "EURUSD";
  readonly granularity: OandaGranularity;
  readonly priceComponent: "bid";
  readonly complete: true;
  readonly signalEligible: false;
  readonly ledgerWritePermitted: false;
};

export type OandaCandleFailure =
  | "incomplete"
  | "incomplete_before_complete"
  | "invalid_ohlc"
  | "invalid_timestamp"
  | "misaligned"
  | "missing_bid"
  | "invalid_volume"
  | "forming_or_future"
  | "empty";

/**
 * Tradexa's accepted candle is a single BID OHLC series.
 * OANDA's default price component is mid, so callers must request bid and must not copy mid or ask into that series.
 */
export function parseOandaCandle(
  value: unknown,
  granularity: OandaGranularity,
  nowMs: number,
): { ok: true; candle: OandaAcceptedCandle } | { ok: false; reason: OandaCandleFailure } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "invalid_ohlc" };
  }
  const record = value as Record<string, unknown>;
  if (record.complete !== true) {
    return { ok: false, reason: "incomplete" };
  }
  const timeMs = parseOandaTime(record.time);
  if (timeMs === null) {
    return { ok: false, reason: "invalid_timestamp" };
  }
  const duration = durationMs(granularity);
  if (timeMs % duration !== 0) {
    return { ok: false, reason: "misaligned" };
  }
  if (timeMs + duration > nowMs) {
    return { ok: false, reason: "forming_or_future" };
  }
  if (record.bid === null || typeof record.bid !== "object" || Array.isArray(record.bid)) {
    return { ok: false, reason: "missing_bid" };
  }
  const bid = record.bid as Record<string, unknown>;
  const open = parsePrice(bid.o);
  const high = parsePrice(bid.h);
  const low = parsePrice(bid.l);
  const close = parsePrice(bid.c);
  if (open === null || high === null || low === null || close === null) {
    return { ok: false, reason: "invalid_ohlc" };
  }
  if (typeof record.volume !== "number" || !Number.isInteger(record.volume) || record.volume < 0) {
    return { ok: false, reason: "invalid_volume" };
  }
  const candle: OandaAcceptedCandle = {
    source: OANDA_CANDLE_ORIGIN,
    instrument: OANDA_INSTRUMENT,
    tradexaInstrument: "EURUSD",
    granularity,
    priceComponent: "bid",
    complete: true,
    signalEligible: false,
    ledgerWritePermitted: false,
    timeMs,
    open,
    high,
    low,
    close,
    volume: record.volume,
  };
  const issue = candleValueIssue(candle);
  if (issue !== "ok") {
    return { ok: false, reason: "invalid_ohlc" };
  }
  return { ok: true, candle };
}

export function acceptOandaCandleList(
  values: readonly unknown[],
  granularity: OandaGranularity,
  nowMs: number,
): { ok: true; candles: OandaAcceptedCandle[] } | { ok: false; reason: OandaCandleFailure | "duplicate" | "conflicting_candle" | "out_of_order" | "gap" } {
  const candles: OandaAcceptedCandle[] = [];
  let sawIncomplete = false;
  for (const value of values) {
    const parsed = parseOandaCandle(value, granularity, nowMs);
    if (!parsed.ok && parsed.reason === "incomplete") {
      sawIncomplete = true;
      continue;
    }
    if (sawIncomplete) {
      return { ok: false, reason: "incomplete_before_complete" };
    }
    if (!parsed.ok) {
      return parsed;
    }
    candles.push(parsed.candle);
  }
  if (candles.length === 0) {
    return { ok: false, reason: sawIncomplete ? "incomplete" : "empty" };
  }
  const continuity = inspectOandaContinuity(candles, granularity);
  if (!continuity.ok) {
    return continuity;
  }
  return { ok: true, candles };
}

export function inspectOandaContinuity(
  candles: readonly OandaAcceptedCandle[],
  granularity: OandaGranularity,
): { ok: true; continuity: "contiguous" | "weekend_closure" } | { ok: false; reason: "duplicate" | "conflicting_candle" | "out_of_order" | "gap" } {
  const duration = durationMs(granularity);
  let continuity: "contiguous" | "weekend_closure" = "contiguous";
  let previous: OandaAcceptedCandle | undefined;
  for (const candle of candles) {
    if (candle.timeMs % duration !== 0) {
      return { ok: false, reason: "gap" };
    }
    const step = classifyDemoStep(previous?.timeMs ?? null, candle.timeMs, duration);
    if (step === "duplicate") {
      return {
        ok: false,
        reason: previous !== undefined && samePrice(previous, candle) ? "duplicate" : "conflicting_candle",
      };
    }
    if (step === "out_of_order") {
      return { ok: false, reason: "out_of_order" };
    }
    if (step === "gap") {
      return { ok: false, reason: "gap" };
    }
    if (step === "weekend_closure") {
      continuity = "weekend_closure";
    }
    previous = candle;
  }
  return { ok: true, continuity };
}

export function durationMs(granularity: OandaGranularity): number {
  return granularity === "H1" ? HOUR_MS : FOUR_HOUR_MS;
}

/**
 * Keeps the original candle objects inside a half-open window.
 * A candle at `toMs` is excluded. A malformed timestamp rejects the page.
 */
export function retainCandlesInsideWindow(
  candles: readonly unknown[],
  fromMs: number,
  toMs: number,
): { ok: true; candles: unknown[] } | { ok: false; reason: "invalid_timestamp" } {
  const retained: unknown[] = [];
  for (const candle of candles) {
    if (candle === null || typeof candle !== "object" || Array.isArray(candle)) {
      return { ok: false, reason: "invalid_timestamp" };
    }
    const timeMs = parseOandaTime((candle as Record<string, unknown>).time);
    if (timeMs === null) {
      return { ok: false, reason: "invalid_timestamp" };
    }
    if (timeMs >= fromMs && timeMs < toMs) {
      retained.push(candle);
    }
  }
  return { ok: true, candles: retained };
}

export function parseOandaTime(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
  if (match === null) {
    return null;
  }
  const whole = match[1];
  const fraction = match[2] ?? "";
  if (whole === undefined) {
    return null;
  }
  const millis = fraction.slice(0, 3).padEnd(3, "0");
  const iso = `${whole}.${millis}Z`;
  const timeMs = Date.parse(iso);
  if (!Number.isFinite(timeMs)) {
    return null;
  }
  return new Date(timeMs).toISOString() === iso ? timeMs : null;
}

function parsePrice(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d+\.\d{1,10}$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function samePrice(left: LiveCandle, right: LiveCandle): boolean {
  return left.open === right.open && left.high === right.high && left.low === right.low && left.close === right.close && left.volume === right.volume;
}
