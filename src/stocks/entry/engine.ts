import { stockSession } from "../data/session.js";
import { TSLA_INSTRUMENT } from "../instruments/catalog.js";
import { analyzeTsla } from "../analyst/analyze.js";
import type { StockMarketAnalysis } from "../analyst/types.js";
import type { StockNewsItem } from "../news/types.js";
import { completedTslaCandles, isRegularSessionTimestamp, newYorkDateKey, sessionSlotMinutes, tradingDayStatus } from "../scanner/candles.js";
import { smaAt, wilderRsi } from "../scanner/indicators.js";
import type { StockSetupType } from "../scanner/types.js";
import type { StockCandle, StockFeedId, StockProviderId, StockQuote } from "../types/market.js";
import { findMissingIntervals, quoteFreshness } from "../validation/records.js";
import type { StockEntryResult, StockEntryTrigger, StockSignalRecord, StockSignalStatus } from "./types.js";

const RANGE_SLOTS = [9 * 60 + 30, 9 * 60 + 35, 9 * 60 + 40] as const;

export function evaluateTslaEntries(input: {
  candles1d: readonly StockCandle[];
  candles5m: readonly StockCandle[];
  nowMs: number;
  provider: StockProviderId;
  feed: StockFeedId;
  quote?: StockQuote | null;
  news?: readonly StockNewsItem[] | null;
  analysis?: StockMarketAnalysis;
}): StockEntryResult {
  const evaluatedAtUtc = new Date(input.nowMs).toISOString();
  const analysis = input.analysis ?? analyzeTsla(input);
  const session = stockSession(TSLA_INSTRUMENT, input.nowMs);
  const daily = completedTslaCandles(input.candles1d, {
    timeframe: "1d",
    provider: input.provider,
    feed: input.feed,
    nowMs: input.nowMs,
  });
  const five = completedTslaCandles(input.candles5m, {
    timeframe: "5m",
    provider: input.provider,
    feed: input.feed,
    nowMs: input.nowMs,
  });
  const freshness = input.quote == null ? "historical" : quoteFreshness(input.quote.providerTimestampUtc, input.nowMs);
  const blocked = dataBlockReason({
    feed: input.feed,
    dailyIssues: daily.issues,
    fiveIssues: five.issues,
    fiveCandles: five.candles,
    quote: input.quote ?? null,
    freshness,
  });
  const signals: StockSignalRecord[] = [];
  const triggers: StockEntryTrigger[] = [];
  const evaluations = [
    evaluateOrb(five.candles, input.nowMs),
    evaluateBreakout20d(daily.candles),
    evaluateBullFlag(daily.candles),
    evaluateMa20(daily.candles),
    evaluateRsiBounce(daily.candles),
  ];
  for (const evaluation of evaluations) {
    const confirmed = evaluation.status === "TRIGGERED" && blocked === null && evaluation.trigger !== null;
    const status: StockSignalStatus = blocked !== null && evaluation.status !== "NO_SETUP"
      ? "BLOCKED_BY_DATA"
      : confirmed
        ? "CONFIRMED_BUY"
        : evaluation.status;
    const trigger = evaluation.trigger;
    if (trigger !== null) {
      triggers.push(trigger);
    }
    signals.push({
      signalId: signalId(evaluation.setupType, trigger?.triggerCandleTimestampUtc ?? evaluation.watchCandleUtc ?? evaluatedAtUtc, input.provider, input.feed),
      symbol: "TSLA",
      direction: status === "CONFIRMED_BUY" ? "BUY" : "NONE",
      setupType: evaluation.setupType,
      status,
      triggerPrice: trigger?.triggerPrice ?? null,
      triggerCandleTimestampUtc: trigger?.triggerCandleTimestampUtc ?? null,
      provider: input.provider,
      feed: input.feed,
      providerTimestampUtc: trigger?.providerTimestampUtc ?? null,
      retrievedAtUtc: trigger?.retrievedAtUtc ?? null,
      session: session.state,
      analysisId: analysis.analysisId,
      setupConditions: evaluation.setupConditions,
      triggerConditions: evaluation.triggerConditions,
      contradictoryEvidence: analysis.conflictingEvidence,
      invalidationCondition: evaluation.invalidationCondition,
      expirationCondition: evaluation.expirationCondition,
      explanation: blocked !== null && evaluation.status !== "NO_SETUP"
        ? `${blocked} Setup detection is not a confirmed signal.`
        : status === "CONFIRMED_BUY"
          ? `${evaluation.explanation} CONFIRMED_BUY does not authorize an order.`
          : evaluation.explanation,
      freshness,
      timeliness: trigger === null ? "historical" : "historical",
      orderAuthorized: false,
    });
  }
  if (signals.every((signal) => signal.status === "NO_SETUP")) {
    signals.push({
      signalId: signalId("none", evaluatedAtUtc, input.provider, input.feed),
      symbol: "TSLA",
      direction: "NONE",
      setupType: "none",
      status: blocked === null ? "NO_SETUP" : "BLOCKED_BY_DATA",
      triggerPrice: null,
      triggerCandleTimestampUtc: null,
      provider: input.provider,
      feed: input.feed,
      providerTimestampUtc: null,
      retrievedAtUtc: null,
      session: session.state,
      analysisId: analysis.analysisId,
      setupConditions: [],
      triggerConditions: [],
      contradictoryEvidence: analysis.conflictingEvidence,
      invalidationCondition: "No setup is active.",
      expirationCondition: "No setup is active.",
      explanation: blocked ?? "No TSLA setup is active. No confirmed trigger means NO TRADE.",
      freshness,
      timeliness: "historical",
      orderAuthorized: false,
    });
  }
  return {
    symbol: "TSLA",
    evaluatedAtUtc,
    analysisId: analysis.analysisId,
    signals,
    triggers,
    note: "CONFIRMED_BUY means an entry trigger passed Phase 3 signal rules. It does not authorize an order.",
  };
}

type Evaluation = {
  setupType: StockSetupType;
  status: StockSignalStatus;
  trigger: StockEntryTrigger | null;
  watchCandleUtc: string | null;
  setupConditions: readonly string[];
  triggerConditions: readonly string[];
  invalidationCondition: string;
  expirationCondition: string;
  explanation: string;
};

function evaluateOrb(candles: readonly StockCandle[], nowMs: number): Evaluation {
  const base = emptyEval("opening_range_breakout", "A later completed 5-minute close at or below the opening-range high invalidates the breakout.", "The opening-range setup expires at the regular session close.");
  const day = tradingDayStatus(nowMs);
  const sessionDate = newYorkDateKey(new Date(nowMs).toISOString());
  const dayCandles = candles.filter((candle) => newYorkDateKey(candle.timestampUtc) === sessionDate && isRegularSessionTimestamp(candle.timestampUtc));
  if (!day.open && dayCandles.length === 0) {
    return { ...base, explanation: day.reason };
  }
  const bySlot = new Map<number, StockCandle>();
  for (const candle of dayCandles) {
    const slot = sessionSlotMinutes(candle.timestampUtc);
    if (slot !== null && slot % 5 === 0) {
      bySlot.set(slot, candle);
    }
  }
  const rangeBars: StockCandle[] = [];
  for (const slot of RANGE_SLOTS) {
    const bar = bySlot.get(slot);
    if (bar === undefined) {
      return { ...base, status: "BLOCKED_BY_DATA", explanation: "Opening-range candles are missing. No candle was invented." };
    }
    rangeBars.push(bar);
  }
  const rangeHigh = Math.max(...rangeBars.map((bar) => bar.high));
  const rangeLow = Math.min(...rangeBars.map((bar) => bar.low));
  const later = [...bySlot.entries()].filter(([slot]) => slot >= 9 * 60 + 45).sort((left, right) => left[0] - right[0]);
  let expected = 9 * 60 + 45;
  let breakout: StockCandle | null = null;
  let invalidated = false;
  for (const [slot, candle] of later) {
    if (slot !== expected) {
      return { ...base, status: "BLOCKED_BY_DATA", explanation: "A 5-minute interval is missing after the opening range. No candle was invented." };
    }
    if (breakout === null && candle.close > rangeHigh) {
      breakout = candle;
    } else if (breakout !== null && candle.close <= rangeHigh) {
      invalidated = true;
    }
    expected += 5;
  }
  const session = stockSession(TSLA_INSTRUMENT, nowMs);
  const closeMinutes = session.regularCloseLocal === "13:00" ? 13 * 60 : 16 * 60;
  const partsMinutes = sessionSlotMinutes(new Date(nowMs).toISOString()) ?? 0;
  const expired = partsMinutes >= closeMinutes || !day.open;
  const setupConditions = [
    "Opening range uses completed 5-minute candles at 09:30, 09:35, and 09:40 New York time.",
    `Range high ${rangeHigh}; range low ${rangeLow}.`,
  ];
  if (breakout === null) {
    return {
      ...base,
      status: expired ? "EXPIRED" : "WATCHING",
      watchCandleUtc: rangeBars[2]?.timestampUtc ?? null,
      setupConditions,
      triggerConditions: ["No completed 5-minute candle has closed strictly above the range high."],
      explanation: expired
        ? "The opening range formed, but no completed close broke the range high before expiration."
        : "Opening range is complete. Waiting for a completed 5-minute close strictly above the range high. A wick is not a trigger.",
    };
  }
  const trigger = toTrigger(breakout, "opening_range_breakout", breakout.close, [
    "The first subsequent completed 5-minute candle closed strictly above the opening-range high.",
    "A wick above the range is not sufficient.",
  ]);
  if (invalidated) {
    return {
      ...base,
      status: "INVALIDATED",
      trigger,
      setupConditions,
      triggerConditions: trigger.conditions,
      explanation: "A later completed 5-minute candle closed back at or below the opening-range high.",
    };
  }
  if (expired) {
    return {
      ...base,
      status: "EXPIRED",
      trigger,
      setupConditions,
      triggerConditions: trigger.conditions,
      explanation: "The opening-range close trigger occurred, and the regular session has ended.",
    };
  }
  return {
    ...base,
    status: "TRIGGERED",
    trigger,
    setupConditions,
    triggerConditions: trigger.conditions,
    explanation: `Opening-range trigger candle ${breakout.timestampUtc} closed at ${breakout.close}.`,
  };
}

function evaluateBreakout20d(candles: readonly StockCandle[]): Evaluation {
  const base = emptyEval("breakout_20d", "A later completed daily close at or below the previous 20-day closing high invalidates the breakout.", "The daily breakout signal expires when a newer completed daily candle becomes the latest session.");
  if (candles.length < 21) {
    return { ...base, status: "BLOCKED_BY_DATA", explanation: "Twenty-day breakout needs 21 completed daily candles." };
  }
  const latest = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  if (latest === undefined || previous === undefined) {
    return base;
  }
  const window = candles.slice(-21, -1).map((candle) => candle.close);
  const referenceHigh = Math.max(...window);
  if (latest.close > referenceHigh) {
    const trigger = toTrigger(latest, "breakout_20d", latest.close, [
      `Latest completed daily close ${latest.close} is strictly above the previous 20-day closing high ${referenceHigh}.`,
    ]);
    return {
      ...base,
      status: "TRIGGERED",
      trigger,
      setupConditions: ["Completed daily candles only. Incomplete daily candles are ignored."],
      triggerConditions: trigger.conditions,
      explanation: `20-day closing-high breakout on ${latest.timestampUtc}.`,
    };
  }
  const priorWindow = candles.slice(-22, -2).map((candle) => candle.close);
  if (priorWindow.length === 20 && previous.close > Math.max(...priorWindow)) {
    if (latest.close <= Math.max(...priorWindow)) {
      return { ...base, status: "INVALIDATED", explanation: "A later completed daily close is at or below the prior 20-day closing high." };
    }
    return { ...base, status: "EXPIRED", explanation: "A newer completed daily candle is now the latest session." };
  }
  return { ...base, explanation: "No completed daily close is strictly above the previous 20 completed daily closes." };
}

function evaluateBullFlag(candles: readonly StockCandle[]): Evaluation {
  const base = emptyEval("bull_flag", "A completed daily close below the consolidation low invalidates the watching flag.", "The bull-flag watch expires if a later completed daily candle neither breaks out nor remains a valid flag.");
  if (candles.length < 30) {
    return { ...base, status: candles.length === 0 ? "NO_SETUP" : "BLOCKED_BY_DATA", explanation: "Bull flag needs 30 completed daily candles." };
  }
  const latestIndex = candles.length - 1;
  const previousIndex = latestIndex - 1;
  const latest = candles[latestIndex];
  if (latest === undefined) {
    return base;
  }
  if (previousIndex >= 29 && flagAt(candles, previousIndex)) {
    const flagCandles = candles.slice(previousIndex - 4, previousIndex + 1);
    const upper = Math.max(...flagCandles.map((candle) => candle.close));
    const lower = Math.min(...flagCandles.map((candle) => candle.close));
    if (latest.close < lower) {
      return { ...base, status: "INVALIDATED", setupConditions: flagConditions(candles, previousIndex), explanation: "A later completed daily close fell below the bull-flag consolidation low." };
    }
    if (latest.close > upper) {
      const trigger = toTrigger(latest, "bull_flag", latest.close, [
        `Subsequent completed daily close ${latest.close} is strictly above the consolidation upper close ${upper}.`,
      ]);
      return {
        ...base,
        status: "TRIGGERED",
        trigger,
        setupConditions: flagConditions(candles, previousIndex),
        triggerConditions: trigger.conditions,
        explanation: `Bull-flag breakout on ${latest.timestampUtc}.`,
      };
    }
    return {
      ...base,
      status: "WATCHING",
      watchCandleUtc: candles[previousIndex]?.timestampUtc ?? null,
      setupConditions: flagConditions(candles, previousIndex),
      triggerConditions: [`Latest completed close ${latest.close} is not strictly above consolidation upper close ${upper}.`],
      explanation: "Bull flag remains WATCHING until a subsequent completed daily close breaks the consolidation high.",
    };
  }
  if (flagAt(candles, latestIndex)) {
    const five = candles.slice(-5);
    return {
      ...base,
      status: "WATCHING",
      watchCandleUtc: latest.timestampUtc,
      setupConditions: flagConditions(candles, latestIndex),
      triggerConditions: [`Waiting for a subsequent completed daily close strictly above the consolidation upper close ${Math.max(...five.map((candle) => candle.close))}.`],
      explanation: "Bull flag pattern detected. Initial detection stays WATCHING and is not a BUY signal.",
    };
  }
  for (let end = previousIndex - 1; end >= 29; end -= 1) {
    if (flagAt(candles, end)) {
      return { ...base, status: "EXPIRED", setupConditions: flagConditions(candles, end), explanation: "The bull-flag watch is older than one subsequent completed daily candle without a confirmed breakout on the latest bar." };
    }
  }
  return { ...base, explanation: "No bull-flag setup is active." };
}

function evaluateMa20(candles: readonly StockCandle[]): Evaluation {
  const base = emptyEval("ma20_reclaim", "A later completed daily close at or below SMA20 invalidates the reclaim.", "The reclaim signal expires when a newer completed daily candle becomes the latest session.");
  if (candles.length < 21) {
    return { ...base, status: "BLOCKED_BY_DATA", explanation: "SMA20 reclaim needs 21 completed daily candles." };
  }
  const closes = candles.map((candle) => candle.close);
  const latest = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  if (latest === undefined || previous === undefined) {
    return base;
  }
  const ma20 = smaAt(closes, 20, closes.length - 1);
  const ma20Prev = smaAt(closes, 20, closes.length - 2);
  if (ma20 === null || ma20Prev === null) {
    return { ...base, status: "BLOCKED_BY_DATA", explanation: "SMA20 could not be calculated." };
  }
  if (previous.close < ma20Prev && latest.close > ma20) {
    const trigger = toTrigger(latest, "ma20_reclaim", latest.close, [
      `Previous close ${previous.close} at ${previous.timestampUtc} was below SMA20 ${ma20Prev}.`,
      `Latest close ${latest.close} at ${latest.timestampUtc} is above SMA20 ${ma20}.`,
      "SMA20 is a simple moving average, not an EMA.",
    ]);
    return {
      ...base,
      status: "TRIGGERED",
      trigger,
      setupConditions: ["Phase 2 SMA20 formula is unchanged."],
      triggerConditions: trigger.conditions,
      explanation: `SMA20 reclaim confirmed on ${latest.timestampUtc}.`,
    };
  }
  const earlier = candles[candles.length - 3];
  const ma20Earlier = smaAt(closes, 20, closes.length - 3);
  if (earlier !== undefined && ma20Earlier !== null && earlier.close < ma20Earlier && previous.close > ma20Prev) {
    if (latest.close <= ma20) {
      return { ...base, status: "INVALIDATED", explanation: "A later completed daily close is at or below SMA20." };
    }
    return { ...base, status: "EXPIRED", explanation: "A newer completed daily candle is now the latest session." };
  }
  return { ...base, explanation: "No SMA20 reclaim trigger is present on the latest completed daily candle." };
}

function evaluateRsiBounce(candles: readonly StockCandle[]): Evaluation {
  const base = emptyEval("rsi_oversold_bounce", "A later completed daily close below the bounce candle close invalidates the bounce.", "The bounce signal expires when a newer completed daily candle becomes the latest session.");
  if (candles.length < 16) {
    return { ...base, status: "BLOCKED_BY_DATA", explanation: "RSI bounce needs enough completed daily candles for Wilder RSI 14." };
  }
  const closes = candles.map((candle) => candle.close);
  const series = wilderRsi(closes, 14);
  const latest = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  const latestRsi = series[series.length - 1];
  const previousRsi = series[series.length - 2];
  if (latest === undefined || previous === undefined || latestRsi === undefined || previousRsi === undefined || latestRsi === null || previousRsi === null) {
    return { ...base, status: "BLOCKED_BY_DATA", explanation: "Wilder RSI 14 is unavailable." };
  }
  if (previousRsi < 30 && latest.close > previous.close) {
    const trigger = toTrigger(latest, "rsi_oversold_bounce", latest.close, [
      `Previous RSI ${previousRsi} at ${previous.timestampUtc} was below 30.`,
      `Latest close ${latest.close} at ${latest.timestampUtc} is higher than previous close ${previous.close}.`,
      `Latest RSI ${latestRsi}.`,
    ]);
    return {
      ...base,
      status: "TRIGGERED",
      trigger,
      setupConditions: ["Phase 2 Wilder RSI 14 formula is unchanged."],
      triggerConditions: trigger.conditions,
      explanation: `RSI oversold bounce confirmed on ${latest.timestampUtc}.`,
    };
  }
  const priorRsi = series[series.length - 3];
  const earlier = candles[candles.length - 3];
  if (earlier !== undefined && priorRsi !== undefined && priorRsi !== null && priorRsi < 30 && previous.close > earlier.close) {
    if (latest.close < previous.close) {
      return { ...base, status: "INVALIDATED", explanation: "A later completed daily close is below the bounce candle close." };
    }
    return { ...base, status: "EXPIRED", explanation: "A newer completed daily candle is now the latest session." };
  }
  return { ...base, explanation: "No RSI oversold bounce trigger is present on the latest completed daily candle." };
}

function flagAt(candles: readonly StockCandle[], endIndex: number): boolean {
  if (endIndex < 15) {
    return false;
  }
  const start = candles[endIndex - 15]?.close;
  const poleEnd = candles[endIndex - 5]?.close;
  const lastFive = candles.slice(endIndex - 4, endIndex + 1).map((candle) => candle.close);
  const latest = candles[endIndex]?.close;
  if (start === undefined || poleEnd === undefined || latest === undefined || lastFive.length !== 5 || !(start > 0) || !(latest > 0)) {
    return false;
  }
  const run = poleEnd / start - 1;
  const range5 = (Math.max(...lastFive) - Math.min(...lastFive)) / latest;
  return run > 0.10 && range5 < 0.05;
}

function flagConditions(candles: readonly StockCandle[], endIndex: number): string[] {
  const start = candles[endIndex - 15]?.close;
  const poleEnd = candles[endIndex - 5]?.close;
  const lastFive = candles.slice(endIndex - 4, endIndex + 1).map((candle) => candle.close);
  return [
    "Phase 2 bull-flag definition is unchanged.",
    `Pole start close ${start}; pole end close ${poleEnd}.`,
    `Consolidation closes: ${lastFive.join(", ")}.`,
    `Consolidation upper close boundary ${Math.max(...lastFive)}.`,
  ];
}

function dataBlockReason(input: {
  feed: StockFeedId;
  dailyIssues: readonly { code: string; detail: string }[];
  fiveIssues: readonly { code: string; detail: string }[];
  fiveCandles: readonly StockCandle[];
  quote: StockQuote | null;
  freshness: string;
}): string | null {
  if (input.feed !== "iex") {
    return "Feed is not IEX. The engine does not switch to SIP.";
  }
  if (input.quote !== null && input.quote.symbol !== "TSLA") {
    return "Quote instrument identity is not TSLA.";
  }
  if (input.quote !== null && input.freshness !== "fresh") {
    return "Supplied quote is stale or has unknown freshness.";
  }
  if (input.dailyIssues.some((issue) => issue.code === "mixed_feed" || issue.code === "feed_mismatch" || issue.code === "feed_rejected")) {
    return "Daily candles failed feed consistency checks.";
  }
  if (input.fiveIssues.some((issue) => issue.code === "mixed_feed" || issue.code === "feed_mismatch" || issue.code === "feed_rejected")) {
    return "Five-minute candles failed feed consistency checks.";
  }
  if (findMissingIntervals(input.fiveCandles, "5m").length > 0) {
    return "Five-minute candles have a missing regular-session interval.";
  }
  return null;
}

function toTrigger(candle: StockCandle, setupType: StockSetupType, price: number, conditions: readonly string[]): StockEntryTrigger {
  return {
    triggerId: `TSLA|${setupType}|trigger|${candle.timestampUtc}|${candle.provider}|${candle.feed}`,
    symbol: "TSLA",
    setupType,
    triggerPrice: price,
    triggerCandleTimestampUtc: candle.timestampUtc,
    provider: candle.provider,
    feed: candle.feed,
    providerTimestampUtc: candle.timestampUtc,
    retrievedAtUtc: candle.retrievedAtUtc,
    conditions,
  };
}

function signalId(setupType: string, candleTimestampUtc: string, provider: string, feed: string): string {
  return `TSLA|${setupType}|${candleTimestampUtc}|${provider}|${feed}`;
}

function emptyEval(setupType: StockSetupType, invalidationCondition: string, expirationCondition: string): Evaluation {
  return {
    setupType,
    status: "NO_SETUP",
    trigger: null,
    watchCandleUtc: null,
    setupConditions: [],
    triggerConditions: [],
    invalidationCondition,
    expirationCondition,
    explanation: "No setup.",
  };
}
