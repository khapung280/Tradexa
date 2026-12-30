import { dailyBarComplete, usEquityRegularCloseLocal } from "../data/session.js";
import { newYorkParts } from "../data/time.js";
import { readStockTradePlanConfig, type StockTradePlanConfig } from "../config/tradePlan.js";
import { evaluateTslaEntries } from "../entry/engine.js";
import { planTslaExit } from "../exit/plan.js";
import { TSLA_INSTRUMENT } from "../instruments/catalog.js";
import { scanTsla } from "../scanner/scan.js";
import type { StockSetupType } from "../scanner/types.js";
import type { StockCandle, StockFeedId, StockProviderId, StockQuote } from "../types/market.js";
import { candleCompletion } from "../validation/records.js";
import { simulateHistoricalTrade } from "./simulate.js";
import type { StockHistoricalTrade, StockTimeMachineConfig } from "./types.js";

export type ReplayCounts = {
  detections: Record<StockSetupType, number>;
  confirmed: Record<StockSetupType, number>;
};

export function replayHistoricalSignals(input: {
  candles1d: readonly StockCandle[];
  candles5m: readonly StockCandle[];
  provider: StockProviderId;
  feed: StockFeedId;
  tradeConfig: unknown;
  timeMachineConfig: StockTimeMachineConfig;
  slippagePerShare: number;
  modeledSpread: number;
}): { trades: StockHistoricalTrade[]; counts: ReplayCounts; limitations: string[] } {
  const limitations: string[] = [];
  const configRead = readStockTradePlanConfig(input.tradeConfig);
  if (!configRead.ok) {
    return {
      trades: [],
      counts: emptyCounts(),
      limitations: [`CONFIGURATION_REQUIRED: ${configRead.missing.join(", ")}.`],
    };
  }
  if (input.feed !== "iex") {
    return { trades: [], counts: emptyCounts(), limitations: ["Feed is not IEX. The Time Machine does not switch feeds."] };
  }
  const clocks = evaluationClocks(input.candles1d, input.candles5m);
  const seen = new Set<string>();
  const detected = new Set<string>();
  const trades: StockHistoricalTrade[] = [];
  const counts = emptyCounts();
  for (const nowMs of clocks) {
    const visible1d = visibleCandles(input.candles1d, nowMs);
    const visible5m = visibleCandles(input.candles5m, nowMs);
    const scan = scanTsla({
      candles1d: visible1d,
      candles5m: visible5m,
      nowMs,
      provider: input.provider,
      feed: input.feed,
    });
    for (const observation of scan.observations) {
      const key = `${observation.setupType}|${observation.candleTimestampUtc}|detect`;
      if (!detected.has(key)) {
        detected.add(key);
        counts.detections[observation.setupType] += 1;
      }
    }
    const entries = evaluateTslaEntries({
      candles1d: visible1d,
      candles5m: visible5m,
      nowMs,
      provider: input.provider,
      feed: input.feed,
      quote: null,
    });
    for (const signal of entries.signals) {
      if (signal.status !== "CONFIRMED_BUY" || signal.setupType === "none" || signal.triggerCandleTimestampUtc === null) {
        continue;
      }
      if (seen.has(signal.signalId)) {
        continue;
      }
      seen.add(signal.signalId);
      counts.confirmed[signal.setupType] += 1;
      const quote = modeledQuote(signal.triggerPrice ?? 0, nowMs, input.provider, input.modeledSpread);
      const plan = planTslaExit({
        signal,
        instrument: TSLA_INSTRUMENT,
        candles1d: visible1d,
        candles5m: visible5m,
        quote,
        config: configRead.config,
        nowMs,
      });
      if (plan.status !== "PLAN_CREATED") {
        limitations.push(`Plan for ${signal.signalId} was ${plan.status}: ${plan.explanation}`);
        continue;
      }
      trades.push(simulateHistoricalTrade({
        signalId: signal.signalId,
        setupType: signal.setupType,
        triggerCandleTimestampUtc: signal.triggerCandleTimestampUtc,
        plan,
        candles5m: input.candles5m,
        candles1d: input.candles1d,
        config: configRead.config,
        slippagePerShare: input.slippagePerShare,
        modeledSpread: input.modeledSpread,
      }));
    }
  }
  limitations.push("Planning quotes are modeled from the trigger price because historical bid/ask was not stored.");
  limitations.push("Simulation uses later candles only after the trigger. Signal reconstruction never sees those later candles.");
  return { trades, counts, limitations };
}

export function visibleCandles(candles: readonly StockCandle[], nowMs: number): StockCandle[] {
  return candles.filter((candle) => candleCompletion(candle.timestampUtc, candle.timeframe, nowMs) === "complete" && candle.completion === "complete");
}

function evaluationClocks(daily: readonly StockCandle[], five: readonly StockCandle[]): number[] {
  const clocks = new Set<number>();
  for (const candle of five) {
    clocks.add(Date.parse(candle.timestampUtc) + 300_000);
  }
  for (const candle of daily) {
    clocks.add(dailyCompleteMs(candle.timestampUtc));
  }
  return [...clocks].filter((value) => Number.isFinite(value)).sort((left, right) => left - right);
}

function dailyCompleteMs(timestampUtc: string): number {
  const start = Date.parse(timestampUtc);
  if (!Number.isFinite(start)) {
    return start;
  }
  const stepMs = 60_000;
  const maxStep = 1_999;
  if (dailyBarComplete(timestampUtc, start)) {
    return start;
  }
  let low = 0;
  let high = maxStep;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if (dailyBarComplete(timestampUtc, start + mid * stepMs)) {
      high = mid;
    } else {
      low = mid;
    }
  }
  if (dailyBarComplete(timestampUtc, start + high * stepMs)) {
    return start + high * stepMs;
  }
  const parts = newYorkParts(start);
  if (parts === null) {
    return start;
  }
  const close = usEquityRegularCloseLocal(parts.dateKey) === "13:00" ? 13 : 16;
  return Date.parse(`${parts.dateKey}T${String(close).padStart(2, "0")}:00:00.000Z`);
}

function modeledQuote(price: number, nowMs: number, provider: StockProviderId, modeledSpread: number): StockQuote {
  const half = modeledSpread / 2;
  return {
    symbol: "TSLA",
    bid: Math.max(0.01, price - half),
    ask: price + half,
    lastTradePrice: price,
    providerTimestampUtc: new Date(nowMs - 1_000).toISOString(),
    receivedAtUtc: new Date(nowMs).toISOString(),
    feed: "iex",
    provider,
    freshness: "fresh",
    timeliness: "real_time",
  };
}

function emptyCounts(): ReplayCounts {
  return {
    detections: {
      opening_range_breakout: 0,
      breakout_20d: 0,
      bull_flag: 0,
      ma20_reclaim: 0,
      rsi_oversold_bounce: 0,
    },
    confirmed: {
      opening_range_breakout: 0,
      breakout_20d: 0,
      bull_flag: 0,
      ma20_reclaim: 0,
      rsi_oversold_bounce: 0,
    },
  };
}

export function requireTradeConfig(config: unknown): StockTradePlanConfig | null {
  const read = readStockTradePlanConfig(config);
  return read.ok ? read.config : null;
}
