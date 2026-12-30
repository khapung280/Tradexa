import {
  STOCK_EXIT_METHODOLOGY_VERSION,
  readStockTradePlanConfig,
  type StockTradePlanConfig,
} from "../config/tradePlan.js";
import { stockSession } from "../data/session.js";
import { newYorkParts } from "../data/time.js";
import { stockInstrument, TSLA_INSTRUMENT } from "../instruments/catalog.js";
import { completedTslaCandles, isRegularSessionTimestamp, newYorkDateKey, sessionSlotMinutes } from "../scanner/candles.js";
import { smaAt } from "../scanner/indicators.js";
import type { StockSetupType } from "../scanner/types.js";
import type { StockCandle, StockInstrument, StockQuote } from "../types/market.js";
import { candleCompletion, quoteFreshness, validateQuote } from "../validation/records.js";
import type { StockSignalRecord } from "../entry/types.js";
import type { StockTradePlan, StockTradePlanStatus } from "./types.js";

const RANGE_SLOTS = [9 * 60 + 30, 9 * 60 + 35, 9 * 60 + 40] as const;

export function planTslaExit(input: {
  signal: StockSignalRecord;
  instrument: StockInstrument | null;
  candles1d: readonly StockCandle[];
  candles5m: readonly StockCandle[];
  quote: StockQuote | null;
  config: unknown;
  nowMs: number;
}): StockTradePlan {
  const plannedAtUtc = new Date(input.nowMs).toISOString();
  const session = stockSession(TSLA_INSTRUMENT, input.nowMs);
  const base = emptyPlan(input.signal, plannedAtUtc, session.state);
  const configRead = readStockTradePlanConfig(input.config);
  if (!configRead.ok) {
    return blocked(base, "PLAN_BLOCKED_CONFIGURATION", `CONFIGURATION_REQUIRED: ${configRead.missing.join(", ")}.`);
  }
  const config = configRead.config;
  if (input.instrument === null || stockInstrument(input.instrument.symbol)?.symbol !== "TSLA" || input.signal.symbol !== "TSLA") {
    return blocked(base, "PLAN_BLOCKED_DATA", "Instrument identity is not the validated TSLA catalog record.");
  }
  if (input.signal.feed !== "iex") {
    return blocked(base, "PLAN_BLOCKED_DATA", "Signal feed is not IEX. The planner does not switch feeds.");
  }
  if (input.signal.status !== "CONFIRMED_BUY" || input.signal.direction !== "BUY") {
    if (input.signal.status === "EXPIRED") {
      return blocked(base, "PLAN_EXPIRED", "The confirmed signal is expired. No plan was created.");
    }
    return blocked(base, "PLAN_INVALID", "Only a Phase 3 CONFIRMED_BUY signal can produce a trade plan.");
  }
  if (input.signal.triggerPrice === null || input.signal.triggerCandleTimestampUtc === null) {
    return blocked(base, "PLAN_BLOCKED_DATA", "The confirmed signal has no trigger price or trigger timestamp.");
  }
  if (input.signal.setupType === "none") {
    return blocked(base, "PLAN_INVALID", "The signal has no setup type.");
  }
  const quoteBlock = quoteBlockReason(input.quote, input.signal, input.nowMs);
  if (quoteBlock !== null) {
    return blocked(base, "PLAN_BLOCKED_DATA", quoteBlock);
  }
  const triggerMs = Date.parse(input.signal.triggerCandleTimestampUtc);
  if (!Number.isFinite(triggerMs) || triggerMs > input.nowMs) {
    return blocked(base, "PLAN_BLOCKED_DATA", "The trigger candle timestamp is missing or in the future.");
  }
  const expired = expirationReason(input.signal, config, input.nowMs);
  if (expired !== null) {
    return blocked(base, "PLAN_EXPIRED", expired);
  }
  const daily = completedTslaCandles(input.candles1d, {
    timeframe: "1d",
    provider: input.signal.provider,
    feed: input.signal.feed,
    nowMs: input.nowMs,
  });
  const five = completedTslaCandles(input.candles5m, {
    timeframe: "5m",
    provider: input.signal.provider,
    feed: input.signal.feed,
    nowMs: input.nowMs,
  });
  const triggerCandle = findTriggerCandle(input.signal, daily.candles, five.candles, input.nowMs);
  if (triggerCandle === null) {
    return blocked(base, "PLAN_BLOCKED_DATA", "The completed trigger candle is missing. No candle was invented.");
  }
  if (triggerCandle.close !== input.signal.triggerPrice) {
    return blocked(base, "PLAN_INVALID", "The trigger price does not match the completed trigger candle close.");
  }
  const stop = resolveStop(input.signal.setupType, {
    signal: input.signal,
    daily: daily.candles,
    five: five.candles,
    config,
  });
  if (stop.status !== "ok") {
    return blocked(base, stop.status, stop.explanation);
  }
  const entry = roundCents(input.signal.triggerPrice);
  const stopLoss = floorCents(stop.price);
  if (!(stopLoss < entry)) {
    return blocked(base, "PLAN_INVALID", "Stop Loss is not below the proposed BUY entry.");
  }
  const riskPerShare = roundCents(entry - stopLoss);
  if (!(riskPerShare > 0)) {
    return blocked(base, "PLAN_INVALID", "Risk per share is not positive.");
  }
  const takeProfit = roundCents(entry + riskPerShare * config.targetRMultiple);
  if (!(takeProfit > entry)) {
    return blocked(base, "PLAN_INVALID", "Take Profit is not above the proposed BUY entry.");
  }
  const rewardToRisk = roundCents((takeProfit - entry) / riskPerShare);
  if (rewardToRisk < config.minRewardRisk) {
    return blocked(base, "PLAN_INVALID", `Reward-to-risk ${rewardToRisk} is below the configured minimum ${config.minRewardRisk}.`);
  }
  return {
    ...base,
    status: "PLAN_CREATED",
    entryPrice: entry,
    stopLoss,
    takeProfit,
    riskPerShare,
    rewardToRisk,
    setupInvalidationLevel: stop.invalidation,
    stopMethodology: stop.methodology,
    exitRationale: `${stop.rationale} Target uses ${config.targetRMultiple}R. 1R is a reference example, not a claim of optimality.`,
    holdingRules: holdingRules(input.signal.setupType, config),
    quoteTimestampUtc: input.quote?.providerTimestampUtc ?? null,
    explanation: "PLAN_CREATED is a proposed exit plan. It is not an order and it does not authorize execution.",
  };
}

function resolveStop(
  setupType: StockSetupType,
  input: {
    signal: StockSignalRecord;
    daily: readonly StockCandle[];
    five: readonly StockCandle[];
    config: StockTradePlanConfig;
  },
):
  | { status: "ok"; price: number; invalidation: number; methodology: string; rationale: string }
  | { status: "PLAN_BLOCKED_DATA" | "PLAN_BLOCKED_CONFIGURATION" | "PLAN_INVALID"; explanation: string } {
  if (setupType === "opening_range_breakout") {
    const range = openingRange(input.five, input.signal.triggerCandleTimestampUtc);
    if (range === null) {
      return { status: "PLAN_BLOCKED_DATA", explanation: "Opening-range high or low is missing. No stop was invented." };
    }
    const midpoint = (range.high + range.low) / 2;
    return {
      status: "ok",
      price: midpoint,
      invalidation: range.low,
      methodology: "opening_range_midpoint",
      rationale: `Opening-range midpoint (${range.high} + ${range.low}) / 2 = ${midpoint}, rounded down to the cent.`,
    };
  }
  if (setupType === "breakout_20d") {
    const triggerIndex = input.daily.findIndex((candle) => candle.timestampUtc === input.signal.triggerCandleTimestampUtc);
    if (triggerIndex < 0) {
      return { status: "PLAN_BLOCKED_DATA", explanation: "The 20-day breakout trigger candle is missing from completed daily candles." };
    }
    if (triggerIndex < input.config.breakoutLookback) {
      return { status: "PLAN_BLOCKED_DATA", explanation: "Completed daily history is shorter than the configured breakout lookback. No stop was invented." };
    }
    const window = input.daily.slice(triggerIndex - input.config.breakoutLookback, triggerIndex);
    const structuralLow = Math.min(...window.map((candle) => candle.low));
    if (!Number.isFinite(structuralLow)) {
      return { status: "PLAN_BLOCKED_DATA", explanation: "The breakout structural low could not be read from completed candles." };
    }
    const price = structuralLow - input.config.breakoutStopBuffer;
    return {
      status: "ok",
      price,
      invalidation: structuralLow,
      methodology: "breakout_lookback_low_minus_buffer",
      rationale: `Lowest completed daily low of the ${input.config.breakoutLookback} sessions before the trigger is ${structuralLow}. Stop = ${structuralLow} - buffer ${input.config.breakoutStopBuffer}.`,
    };
  }
  if (setupType === "bull_flag") {
    const triggerIndex = input.daily.findIndex((candle) => candle.timestampUtc === input.signal.triggerCandleTimestampUtc);
    if (triggerIndex < 5) {
      return { status: "PLAN_BLOCKED_DATA", explanation: "Confirmed bull-flag candles are missing. No stop was invented." };
    }
    const flagCandles = input.daily.slice(triggerIndex - 5, triggerIndex);
    if (flagCandles.length !== 5) {
      return { status: "PLAN_BLOCKED_DATA", explanation: "The five confirmed flag candles are incomplete. No stop was invented." };
    }
    const flagLow = Math.min(...flagCandles.map((candle) => candle.low));
    const price = flagLow - input.config.bullFlagStopBuffer;
    return {
      status: "ok",
      price,
      invalidation: flagLow,
      methodology: "bull_flag_structure_low_minus_buffer",
      rationale: `Confirmed flag structure low is ${flagLow}. Stop = ${flagLow} - buffer ${input.config.bullFlagStopBuffer}.`,
    };
  }
  if (setupType === "ma20_reclaim") {
    const triggerIndex = input.daily.findIndex((candle) => candle.timestampUtc === input.signal.triggerCandleTimestampUtc);
    if (triggerIndex < 19) {
      return { status: "PLAN_BLOCKED_DATA", explanation: "SMA20 cannot be calculated from the completed reclaim candles." };
    }
    const closes = input.daily.map((candle) => candle.close);
    const sma20 = smaAt(closes, 20, triggerIndex);
    if (sma20 === null) {
      return { status: "PLAN_BLOCKED_DATA", explanation: "SMA20 is unavailable for the reclaim stop. No stop was invented." };
    }
    const price = sma20 - input.config.ma20StopBuffer;
    return {
      status: "ok",
      price,
      invalidation: sma20,
      methodology: "ma20_reclaim_sma_minus_buffer",
      rationale: `Reclaim invalidation is the trigger-candle SMA20 ${sma20}. Stop = ${sma20} - buffer ${input.config.ma20StopBuffer}. SMA20 is a simple moving average.`,
    };
  }
  const triggerIndex = input.daily.findIndex((candle) => candle.timestampUtc === input.signal.triggerCandleTimestampUtc);
  const bounce = triggerIndex >= 0 ? input.daily[triggerIndex] : undefined;
  const previous = triggerIndex >= 1 ? input.daily[triggerIndex - 1] : undefined;
  if (bounce === undefined || previous === undefined) {
    return { status: "PLAN_BLOCKED_DATA", explanation: "RSI bounce candles are missing. No stop was invented." };
  }
  const structureLow = Math.min(previous.low, bounce.low);
  const price = structureLow - input.config.rsiStopBuffer;
  return {
    status: "ok",
    price,
    invalidation: structureLow,
    methodology: "rsi_bounce_structure_low_minus_buffer",
    rationale: `Bounce structure low is the lower of the previous candle low ${previous.low} and the bounce candle low ${bounce.low}. Stop = ${structureLow} - buffer ${input.config.rsiStopBuffer}.`,
  };
}

function openingRange(
  candles: readonly StockCandle[],
  triggerTimestampUtc: string | null,
): { high: number; low: number } | null {
  if (triggerTimestampUtc === null) {
    return null;
  }
  const sessionDate = newYorkDateKey(triggerTimestampUtc);
  const bySlot = new Map<number, StockCandle>();
  for (const candle of candles) {
    if (newYorkDateKey(candle.timestampUtc) !== sessionDate || !isRegularSessionTimestamp(candle.timestampUtc)) {
      continue;
    }
    const slot = sessionSlotMinutes(candle.timestampUtc);
    if (slot !== null) {
      bySlot.set(slot, candle);
    }
  }
  const rangeBars: StockCandle[] = [];
  for (const slot of RANGE_SLOTS) {
    const bar = bySlot.get(slot);
    if (bar === undefined) {
      return null;
    }
    rangeBars.push(bar);
  }
  return {
    high: Math.max(...rangeBars.map((bar) => bar.high)),
    low: Math.min(...rangeBars.map((bar) => bar.low)),
  };
}

function findTriggerCandle(
  signal: StockSignalRecord,
  daily: readonly StockCandle[],
  five: readonly StockCandle[],
  nowMs: number,
): StockCandle | null {
  const timestamp = signal.triggerCandleTimestampUtc;
  if (timestamp === null) {
    return null;
  }
  const pool = signal.setupType === "opening_range_breakout" ? five : daily;
  const candle = pool.find((item) => item.timestampUtc === timestamp);
  if (candle === undefined) {
    return null;
  }
  if (candle.completion !== "complete" || candleCompletion(candle.timestampUtc, candle.timeframe, nowMs) !== "complete") {
    return null;
  }
  return candle;
}

function quoteBlockReason(quote: StockQuote | null, signal: StockSignalRecord, nowMs: number): string | null {
  if (quote === null) {
    return "A fresh validated quote is required for execution planning. No historical quote was substituted.";
  }
  if (quote.timeliness === "historical") {
    return "A historical quote cannot be used as a current executable price.";
  }
  if (quote.symbol !== "TSLA" || quote.feed !== "iex" || quote.provider !== signal.provider) {
    return "Quote identity, provider, or feed does not match the confirmed IEX TSLA signal.";
  }
  const issues = validateQuote(quote, { provider: signal.provider, feed: "iex" }, nowMs);
  if (issues.length > 0) {
    return issues.map((issue) => issue.detail).join(" ");
  }
  if (quoteFreshness(quote.providerTimestampUtc, nowMs) !== "fresh") {
    return "Supplied quote is stale or has unknown freshness.";
  }
  return null;
}

function expirationReason(signal: StockSignalRecord, config: StockTradePlanConfig, nowMs: number): string | null {
  const triggerDate = signal.triggerCandleTimestampUtc === null ? null : newYorkDateKey(signal.triggerCandleTimestampUtc);
  const nowParts = newYorkParts(nowMs);
  if (triggerDate === null || nowParts === null) {
    return "Session date could not be read from the trigger timestamp.";
  }
  if (signal.setupType === "opening_range_breakout") {
    if (nowParts.dateKey !== triggerDate) {
      return "The opening-range plan expired because the trigger session date has passed.";
    }
    const cutoff = cutoffMinutes(config.tradingSessionCutoff);
    const nowMinutes = nowParts.hour * 60 + nowParts.minute;
    if (cutoff !== null && nowMinutes >= cutoff) {
      return `The opening-range plan expired at the configured session cutoff ${config.tradingSessionCutoff} New York time.`;
    }
  } else if (nowParts.dateKey !== triggerDate) {
    return "The daily plan expired because a later New York session date is now current.";
  }
  return null;
}

function holdingRules(setupType: StockSetupType, config: StockTradePlanConfig): string {
  if (setupType === "opening_range_breakout") {
    return `Opening-range plans are same-session only. Flatten by ${config.tradingSessionCutoff} New York time. A stop is a plan, not a guarantee.`;
  }
  return `Daily setup plans remain valid through the trigger session date. Exit at the stop, the target, or setup invalidation. Session cutoff ${config.tradingSessionCutoff} New York time blocks new opening-range plans. A stop is a plan, not a guarantee.`;
}

function cutoffMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (match === null) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function emptyPlan(signal: StockSignalRecord, plannedAtUtc: string, session: StockTradePlan["session"]): StockTradePlan {
  return {
    planId: `TSLA|plan|${signal.signalId}`,
    signalId: signal.signalId,
    symbol: "TSLA",
    setupType: signal.setupType,
    status: "PLAN_INVALID",
    entryPrice: null,
    stopLoss: null,
    takeProfit: null,
    riskPerShare: null,
    rewardToRisk: null,
    setupInvalidationLevel: null,
    stopMethodology: "none",
    exitRationale: "No exit plan was created.",
    holdingRules: "No holding rule applies until a plan is created.",
    provider: signal.provider,
    feed: signal.feed,
    triggerCandleTimestampUtc: signal.triggerCandleTimestampUtc,
    quoteTimestampUtc: null,
    plannedAtUtc,
    session,
    methodologyVersion: STOCK_EXIT_METHODOLOGY_VERSION,
    explanation: "No plan.",
    orderAuthorized: false,
    executableOrder: false,
  };
}

function blocked(plan: StockTradePlan, status: StockTradePlanStatus, explanation: string): StockTradePlan {
  return { ...plan, status, explanation };
}

export function floorCents(value: number): number {
  return Math.floor(value * 100 + 1e-9) / 100;
}

export function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
