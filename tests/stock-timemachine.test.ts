import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STOCK_BUDGET_METHODOLOGY_VERSION, type StockTradePlanConfig } from "../src/stocks/config/tradePlan.ts";
import { newYorkParts } from "../src/stocks/data/time.ts";
import { persistTimeMachineRun } from "../src/stocks/timemachine/persist.ts";
import { inspectStoredTslaHistory, inventoryFromCandles } from "../src/stocks/timemachine/inventory.ts";
import { metricsFor } from "../src/stocks/timemachine/metrics.ts";
import { runSeededMonteCarlo } from "../src/stocks/timemachine/montecarlo.ts";
import { evaluateOutOfSample } from "../src/stocks/timemachine/oos.ts";
import { replayHistoricalSignals, visibleCandles } from "../src/stocks/timemachine/replay.ts";
import { defaultTimeMachineConfig, evaluateStoredTslaTimeMachine, runTslaTimeMachine } from "../src/stocks/timemachine/run.ts";
import { simulateHistoricalTrade } from "../src/stocks/timemachine/simulate.ts";
import type { StockHistoricalTrade } from "../src/stocks/timemachine/types.ts";
import { StockMarketStore } from "../src/stocks/storage/store.ts";
import type { StockTradePlan } from "../src/stocks/exit/types.ts";
import type { StockCandle } from "../src/stocks/types/market.ts";

const RETRIEVED = "2026-12-18T21:00:00.000Z";
const FIXTURE_NOTE = "fixture";

function candle(overrides: Partial<StockCandle> & Pick<StockCandle, "timestampUtc" | "timeframe" | "close">): StockCandle {
  const close = overrides.close;
  return {
    symbol: "TSLA",
    open: overrides.open ?? close,
    high: overrides.high ?? close,
    low: overrides.low ?? close,
    volume: 1000,
    provider: "fixture",
    feed: "iex",
    completion: "complete",
    retrievedAtUtc: RETRIEVED,
    timeliness: "historical",
    volumeScope: "fixture",
    ...overrides,
  };
}

function weekdayKeys(endDate: string, count: number): string[] {
  const keys: string[] = [];
  let ms = Date.parse(`${endDate}T17:00:00.000Z`);
  while (keys.length < count) {
    const parts = newYorkParts(ms);
    if (parts !== null && parts.weekday !== "Sat" && parts.weekday !== "Sun") {
      keys.push(parts.dateKey);
    }
    ms -= 24 * 60 * 60 * 1000;
  }
  return keys.reverse();
}

function dailySeries(closes: readonly number[], endDate = "2026-12-18"): StockCandle[] {
  const keys = weekdayKeys(endDate, closes.length);
  return closes.map((close, index) => candle({
    timestampUtc: `${keys[index]}T05:00:00.000Z`,
    timeframe: "1d",
    open: close,
    high: close + 1,
    low: close - 1,
    close,
  }));
}

function fiveMinute(slotUtc: string, values: { open: number; high: number; low: number; close: number; completion?: StockCandle["completion"] }): StockCandle {
  return candle({ timestampUtc: slotUtc, timeframe: "5m", volume: 1200, ...values });
}

function orbRange(): StockCandle[] {
  return [
    fiveMinute("2026-12-18T14:30:00.000Z", { open: 100, high: 101, low: 99, close: 100.5 }),
    fiveMinute("2026-12-18T14:35:00.000Z", { open: 100.5, high: 102, low: 100, close: 101.5 }),
    fiveMinute("2026-12-18T14:40:00.000Z", { open: 101.5, high: 101.8, low: 100.8, close: 101.2 }),
  ];
}

function bullFlagCloses(): number[] {
  const closes = Array.from({ length: 30 }, () => 100);
  closes[14] = 100;
  closes[24] = 111;
  closes[25] = 110;
  closes[26] = 110.5;
  closes[27] = 111;
  closes[28] = 110.2;
  closes[29] = 110.8;
  return closes;
}

function fixtureConfig(overrides: Partial<StockTradePlanConfig> = {}): StockTradePlanConfig {
  return {
    stockAccountEquity: 5000,
    maxLossPerTrade: 50,
    maxDailyLoss: 150,
    maxPositionExposurePct: 75,
    maxOrderValue: 4000,
    minRewardRisk: 1,
    cashBuyingPowerBufferPct: 10,
    availableBuyingPower: 5000,
    fractionalSharePermission: false,
    tradingSessionCutoff: "15:55",
    targetRMultiple: 1,
    feePerShare: 0,
    slippagePerShare: 0,
    breakoutLookback: 10,
    breakoutStopBuffer: 0.5,
    bullFlagStopBuffer: 0.25,
    ma20StopBuffer: 0.25,
    rsiStopBuffer: 0.25,
    ...overrides,
  };
}

function fixturePlan(overrides: Partial<StockTradePlan> = {}): StockTradePlan {
  return {
    planId: "TSLA|plan|fixture",
    signalId: "TSLA|signal|fixture",
    symbol: "TSLA",
    setupType: "opening_range_breakout",
    status: "PLAN_CREATED",
    entryPrice: 102.4,
    stopLoss: 100.5,
    takeProfit: 104.3,
    riskPerShare: 1.9,
    rewardToRisk: 1,
    setupInvalidationLevel: 99,
    stopMethodology: "opening_range_midpoint",
    exitRationale: "fixture plan",
    holdingRules: "Opening-range plans are same-session only. Flatten by 15:55 New York time.",
    provider: "fixture",
    feed: "iex",
    triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
    quoteTimestampUtc: "2026-12-18T14:49:59.000Z",
    plannedAtUtc: "2026-12-18T14:50:00.000Z",
    session: "regular",
    methodologyVersion: "tradexa-stock-exit-v1",
    explanation: "fixture",
    orderAuthorized: false,
    executableOrder: false,
    ...overrides,
  };
}

function replay(input: {
  candles1d: StockCandle[];
  candles5m: StockCandle[];
  tradeConfig?: unknown;
  slippagePerShare?: number;
  modeledSpread?: number;
}) {
  return replayHistoricalSignals({
    candles1d: input.candles1d,
    candles5m: input.candles5m,
    provider: "fixture",
    feed: "iex",
    tradeConfig: input.tradeConfig ?? fixtureConfig(),
    timeMachineConfig: defaultTimeMachineConfig({ monteCarloReplays: 20, minSessions: 2, minTrades: 2 }),
    slippagePerShare: input.slippagePerShare ?? 0,
    modeledSpread: input.modeledSpread ?? 0,
  });
}

function syntheticTrade(index: number, netR: number): StockHistoricalTrade {
  const day = String(index + 1).padStart(2, "0");
  return {
    tradeId: `TSLA|hist|fixture|${index}`,
    signalId: `TSLA|signal|fixture|${index}`,
    symbol: "TSLA",
    setupType: "breakout_20d",
    triggerCandleTimestampUtc: `2026-11-${day}T05:00:00.000Z`,
    planId: `TSLA|plan|fixture|${index}`,
    plannedEntry: 100,
    stopLoss: 99,
    takeProfit: 101,
    targetR: 1,
    fillStatus: "filled",
    fillResolution: "next_daily_open_lower_resolution",
    fillTimestampUtc: `2026-11-${day}T14:30:00.000Z`,
    fillPrice: 100,
    exitReason: netR > 0 ? "target" : "stop",
    exitTimestampUtc: `2026-11-${day}T20:00:00.000Z`,
    exitPrice: netR > 0 ? 101 : 99,
    rMultiple: netR,
    netRAfterCosts: netR,
    mfe: 1,
    mae: 0.5,
    holdingMs: 19_800_000,
    ambiguousSameCandle: false,
    gapThroughStop: false,
    costAssumption: "fixture",
    sourceCandleTimestamps: [`2026-11-${day}T05:00:00.000Z`],
    note: "Synthetic fixture trade, not historical TSLA performance.",
  };
}

describe("stock time machine fixtures", () => {
  it("replays chronologically and hides future candles from the signal engine", () => {
    const candles5m = [
      ...orbRange(),
      fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
      fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.5, high: 102.8, low: 102.2, close: 102.6 }),
      fiveMinute("2026-12-18T14:55:00.000Z", { open: 102.6, high: 110, low: 102.4, close: 109 }),
    ];
    const atTriggerComplete = Date.parse("2026-12-18T14:50:00.000Z");
    const visible = visibleCandles(candles5m, atTriggerComplete);
    expect(visible.map((item) => item.timestampUtc)).toEqual([
      "2026-12-18T14:30:00.000Z",
      "2026-12-18T14:35:00.000Z",
      "2026-12-18T14:40:00.000Z",
      "2026-12-18T14:45:00.000Z",
    ]);
    expect(visible.some((item) => item.timestampUtc === "2026-12-18T14:55:00.000Z")).toBe(false);
    const beforeComplete = visibleCandles(candles5m, Date.parse("2026-12-18T14:47:00.000Z"));
    expect(beforeComplete.some((item) => item.timestampUtc === "2026-12-18T14:45:00.000Z")).toBe(false);

    const result = replay({
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      candles5m,
    });
    const orb = result.trades.find((trade) => trade.setupType === "opening_range_breakout");
    expect(orb?.fillTimestampUtc).toBe("2026-12-18T14:50:00.000Z");
    expect(orb?.fillPrice).toBe(102.5);
    expect(orb?.sourceCandleTimestamps.includes("2026-12-18T14:45:00.000Z")).toBe(true);
    expect(FIXTURE_NOTE).toBe("fixture");
  }, 20_000);

  it("replays all five setup types from fixtures", () => {
    const orb = replay({
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.5, high: 104.5, low: 102.2, close: 104.3 }),
      ],
    });
    expect(orb.counts.confirmed.opening_range_breakout).toBe(1);
    expect(orb.trades[0]?.setupType).toBe("opening_range_breakout");
    expect(orb.trades[0]?.fillStatus).toBe("filled");

    const breakoutCloses = Array.from({ length: 30 }, () => 100);
    breakoutCloses[29] = 105;
    const breakoutDaily = [
      ...dailySeries(breakoutCloses),
      candle({ timestampUtc: "2026-12-21T05:00:00.000Z", timeframe: "1d", open: 105.2, high: 112, low: 104, close: 104.5 }),
    ];
    const breakout = replay({ candles1d: breakoutDaily, candles5m: [] });
    expect(breakout.counts.confirmed.breakout_20d).toBeGreaterThanOrEqual(1);
    expect(breakout.trades.find((trade) => trade.setupType === "breakout_20d")?.fillResolution).toBe("next_daily_open_lower_resolution");

    const flagDaily = [
      ...dailySeries([...bullFlagCloses(), 112]),
      candle({ timestampUtc: "2026-12-21T05:00:00.000Z", timeframe: "1d", open: 112.2, high: 116, low: 110, close: 110.5 }),
    ];
    const flag = replay({ candles1d: flagDaily, candles5m: [] });
    expect(flag.counts.confirmed.bull_flag).toBeGreaterThanOrEqual(1);
    expect(flag.trades.find((trade) => trade.setupType === "bull_flag")?.fillStatus).toBe("filled");

    const reclaimCloses = Array.from({ length: 30 }, () => 100);
    reclaimCloses[28] = 90;
    reclaimCloses[29] = 110;
    const reclaim = replay({
      candles1d: [
        ...dailySeries(reclaimCloses),
        candle({ timestampUtc: "2026-12-21T05:00:00.000Z", timeframe: "1d", open: 110.2, high: 120, low: 109, close: 109.5 }),
      ],
      candles5m: [],
    });
    expect(reclaim.counts.confirmed.ma20_reclaim).toBeGreaterThanOrEqual(1);
    expect(reclaim.trades.find((trade) => trade.setupType === "ma20_reclaim")?.fillStatus).toBe("filled");

    const bounceCloses = Array.from({ length: 30 }, (_, index) => 100 - index);
    bounceCloses[29] = (bounceCloses[28] ?? 0) + 1;
    const bounce = replay({
      candles1d: [
        ...dailySeries(bounceCloses),
        candle({ timestampUtc: "2026-12-21T05:00:00.000Z", timeframe: "1d", open: 73.2, high: 80, low: 73, close: 73.5 }),
      ],
      candles5m: [],
    });
    expect(bounce.counts.confirmed.rsi_oversold_bounce).toBeGreaterThanOrEqual(1);
    expect(bounce.trades.find((trade) => trade.setupType === "rsi_oversold_bounce")?.fillStatus).toBe("filled");
  }, 20_000);

  it("fills an opening-range trade at the next 5-minute open and a daily setup at the next session", () => {
    const orb = simulateHistoricalTrade({
      signalId: "orb-next",
      setupType: "opening_range_breakout",
      triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
      plan: fixturePlan(),
      candles5m: [
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.7, high: 103, low: 102.4, close: 102.8 }),
        fiveMinute("2026-12-18T14:55:00.000Z", { open: 102.8, high: 104.4, low: 102.6, close: 104.3 }),
      ],
      candles1d: [],
      config: fixtureConfig(),
      slippagePerShare: 0,
      modeledSpread: 0,
    });
    expect(orb.fillResolution).toBe("next_5m_open");
    expect(orb.fillTimestampUtc).toBe("2026-12-18T14:50:00.000Z");
    expect(orb.fillPrice).toBe(102.7);
    expect(orb.fillPrice).not.toBe(102.4);

    const dailyPlan = fixturePlan({
      setupType: "breakout_20d",
      entryPrice: 105,
      stopLoss: 98.5,
      takeProfit: 111.5,
      riskPerShare: 6.5,
      triggerCandleTimestampUtc: "2026-12-18T05:00:00.000Z",
      holdingRules: "Daily setup plans remain valid through the trigger session date.",
    });
    const nextSession = simulateHistoricalTrade({
      signalId: "daily-5m",
      setupType: "breakout_20d",
      triggerCandleTimestampUtc: "2026-12-18T05:00:00.000Z",
      plan: dailyPlan,
      candles5m: [
        fiveMinute("2026-12-21T14:30:00.000Z", { open: 105.4, high: 106, low: 105.1, close: 105.8 }),
        fiveMinute("2026-12-21T14:35:00.000Z", { open: 105.8, high: 111.6, low: 105.6, close: 111.5 }),
      ],
      candles1d: [
        candle({ timestampUtc: "2026-12-18T05:00:00.000Z", timeframe: "1d", open: 105, high: 106, low: 104, close: 105 }),
        candle({ timestampUtc: "2026-12-21T05:00:00.000Z", timeframe: "1d", open: 105.1, high: 112, low: 105, close: 111 }),
      ],
      config: fixtureConfig(),
      slippagePerShare: 0,
      modeledSpread: 0,
    });
    expect(nextSession.fillResolution).toBe("next_session_5m_open");
    expect(nextSession.fillTimestampUtc).toBe("2026-12-21T14:30:00.000Z");
    expect(nextSession.fillPrice).toBe(105.4);

    const dailyOnly = simulateHistoricalTrade({
      signalId: "daily-open",
      setupType: "breakout_20d",
      triggerCandleTimestampUtc: "2026-12-18T05:00:00.000Z",
      plan: dailyPlan,
      candles5m: [],
      candles1d: [
        candle({ timestampUtc: "2026-12-18T05:00:00.000Z", timeframe: "1d", open: 105, high: 106, low: 104, close: 105 }),
        candle({ timestampUtc: "2026-12-21T05:00:00.000Z", timeframe: "1d", open: 105.3, high: 112, low: 105, close: 111.5 }),
      ],
      config: fixtureConfig(),
      slippagePerShare: 0,
      modeledSpread: 0,
    });
    expect(dailyOnly.fillResolution).toBe("next_daily_open_lower_resolution");
    expect(dailyOnly.fillPrice).toBe(105.3);
    expect(dailyOnly.note.length).toBeGreaterThan(0);
  });

  it("assumes stop first on an ambiguous candle and fills a gap through the stop at the open", () => {
    const ambiguous = simulateHistoricalTrade({
      signalId: "ambig",
      setupType: "opening_range_breakout",
      triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
      plan: fixturePlan(),
      candles5m: [
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.5, high: 102.8, low: 102.2, close: 102.6 }),
        fiveMinute("2026-12-18T14:55:00.000Z", { open: 102.6, high: 104.5, low: 100.4, close: 101 }),
      ],
      candles1d: [],
      config: fixtureConfig(),
      slippagePerShare: 0,
      modeledSpread: 0,
    });
    expect(ambiguous.exitReason).toBe("stop");
    expect(ambiguous.ambiguousSameCandle).toBe(true);
    expect(ambiguous.exitPrice).toBe(100.5);

    const gap = simulateHistoricalTrade({
      signalId: "gap",
      setupType: "opening_range_breakout",
      triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
      plan: fixturePlan(),
      candles5m: [
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.5, high: 102.8, low: 102.2, close: 102.6 }),
        fiveMinute("2026-12-18T14:55:00.000Z", { open: 100.1, high: 100.3, low: 99.8, close: 100 }),
      ],
      candles1d: [],
      config: fixtureConfig(),
      slippagePerShare: 0.05,
      modeledSpread: 0,
    });
    expect(gap.exitReason).toBe("stop");
    expect(gap.gapThroughStop).toBe(true);
    expect(gap.exitPrice).toBe(100.05);
    expect(gap.exitPrice).not.toBe(100.5);
  });

  it("records target-first, time exits, MFE, MAE, fees, and slippage", () => {
    const target = simulateHistoricalTrade({
      signalId: "target",
      setupType: "opening_range_breakout",
      triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
      plan: fixturePlan(),
      candles5m: [
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.5, high: 103.2, low: 102.1, close: 103 }),
        fiveMinute("2026-12-18T14:55:00.000Z", { open: 103, high: 104.4, low: 102.9, close: 104.3 }),
      ],
      candles1d: [],
      config: fixtureConfig(),
      slippagePerShare: 0,
      modeledSpread: 0,
    });
    expect(target.exitReason).toBe("target");
    expect(target.mfe).toBeCloseTo(104.4 - 102.5, 8);
    expect(target.mae).toBeCloseTo(102.5 - 102.1, 8);

    const timed = simulateHistoricalTrade({
      signalId: "time",
      setupType: "opening_range_breakout",
      triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
      plan: fixturePlan(),
      candles5m: [
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.5, high: 102.8, low: 102.2, close: 102.6 }),
        fiveMinute("2026-12-18T20:50:00.000Z", { open: 102.6, high: 102.9, low: 102.3, close: 102.7 }),
      ],
      candles1d: [],
      config: fixtureConfig(),
      slippagePerShare: 0,
      modeledSpread: 0,
    });
    expect(timed.exitReason).toBe("time");
    expect(timed.exitTimestampUtc).toBe("2026-12-18T20:50:00.000Z");

    const costed = simulateHistoricalTrade({
      signalId: "cost",
      setupType: "opening_range_breakout",
      triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
      plan: fixturePlan(),
      candles5m: [
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.5, high: 104.4, low: 102.4, close: 104.3 }),
      ],
      candles1d: [],
      config: fixtureConfig({ feePerShare: 0.01, slippagePerShare: 0.02 }),
      slippagePerShare: 0.02,
      modeledSpread: 0.04,
    });
    expect(costed.fillPrice).toBeCloseTo(102.5 + 0.02 + 0.02, 8);
    expect(costed.netRAfterCosts ?? 0).toBeLessThan(costed.rMultiple ?? 0);
    expect(costed.costAssumption).toContain("not an observed historical bid/ask");
  });

  it("does not invent a fill when the next eligible bar is missing", () => {
    const missing = simulateHistoricalTrade({
      signalId: "missing",
      setupType: "opening_range_breakout",
      triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
      plan: fixturePlan(),
      candles5m: [
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
        fiveMinute("2026-12-18T14:55:00.000Z", { open: 102.8, high: 104.4, low: 102.6, close: 104.3 }),
      ],
      candles1d: [],
      config: fixtureConfig(),
      slippagePerShare: 0,
      modeledSpread: 0,
    });
    expect(missing.fillStatus).toBe("unfilled");
    expect(missing.fillPrice).toBeNull();
    expect(missing.note).toContain("No simulated fill was invented");
  });

  it("keeps Monte Carlo seeded and refuses a sample that is too small", () => {
    const small = runSeededMonteCarlo(
      [syntheticTrade(0, 1), syntheticTrade(1, -1)],
      defaultTimeMachineConfig(),
      "fixture-window",
    );
    expect(small.status).toBe("INSUFFICIENT_DATA");
    expect(small.replays).toBe(0);

    const trades = Array.from({ length: 20 }, (_, index) => syntheticTrade(index, index % 2 === 0 ? 1 : -0.5));
    const config = defaultTimeMachineConfig({ monteCarloReplays: 200, minSessions: 20, minTrades: 20, seed: 19 });
    const first = runSeededMonteCarlo(trades, config, "fixture-window");
    const second = runSeededMonteCarlo(trades, config, "fixture-window");
    const other = runSeededMonteCarlo(trades, { ...config, seed: 7 }, "fixture-window");
    expect(first.status).toBe("COMPLETED");
    expect(first.seed).toBe(19);
    expect(first.replays).toBe(200);
    expect(first.expectancyMedian).toBe(second.expectancyMedian);
    expect(first.maxDrawdownP95).toBe(second.maxDrawdownP95);
    expect(first.note).toContain("not guaranteed probabilities");
    expect(other.seed).toBe(7);
  });

  it("keeps out-of-sample trades chronological and reports insufficient evidence for a tiny sample", () => {
    const tiny = evaluateOutOfSample([syntheticTrade(0, 1)], defaultTimeMachineConfig());
    expect(tiny.status).toBe("INSUFFICIENT_EVIDENCE");

    const trades = Array.from({ length: 20 }, (_, index) => syntheticTrade(index, index < 14 ? 1 : -1));
    const result = evaluateOutOfSample(trades, defaultTimeMachineConfig({ minTrades: 20, inSampleFraction: 0.7, walkForwardBlocks: 3 }));
    expect(result.status).toBe("COMPLETED");
    expect(result.inSampleTrades).toBe(14);
    expect(result.outOfSampleTrades).toBe(6);
    expect(result.inSampleExpectancyR).toBe(1);
    expect(result.outOfSampleExpectancyR).toBe(-1);
    expect(result.walkForward).toHaveLength(3);
    expect(result.winRateInterval).not.toBeNull();
    expect(Date.parse(result.walkForward[0]?.startUtc ?? "")).toBeLessThan(Date.parse(result.walkForward[2]?.startUtc ?? ""));
  });

  it("labels IEX coverage, missing history, and insufficient stored TSLA data", () => {
    const inventory = inventoryFromCandles({
      databasePresent: true,
      provider: "fixture",
      feed: "iex",
      candles1m: [],
      candles5m: [
        fiveMinute("2026-12-18T14:30:00.000Z", { open: 100, high: 101, low: 99, close: 100.5 }),
        fiveMinute("2026-12-18T14:40:00.000Z", { open: 101.5, high: 101.8, low: 100.8, close: 101.2 }),
      ],
      candles1d: dailySeries(Array.from({ length: 10 }, () => 100)),
      newsItems: 0,
    });
    expect(inventory.feed).toBe("iex");
    expect(inventory.volumeScopeNote).toContain("iex_only");
    expect(inventory.missing5mIntervals).toBeGreaterThan(0);
    expect(inventory.incompleteSessions).toContain("2026-12-18");
    expect(inventory.status).toBe("INSUFFICIENT_DATA");

    const missing = inspectStoredTslaHistory({ dbPath: join(tmpdir(), "tradexa-stocks-missing-phase5.db") });
    expect(missing.databasePresent).toBe(false);
    expect(missing.status).toBe("INSUFFICIENT_DATA");
    expect(missing.candles1d).toBe(0);

    const stored = evaluateStoredTslaTimeMachine({
      dbPath: join(tmpdir(), "tradexa-stocks-missing-phase5.db"),
      tradeConfig: fixtureConfig(),
      startedAtUtc: "2026-12-19T05:30:00.000Z",
    });
    expect(stored.inventory.status).toBe("INSUFFICIENT_DATA");
    expect(stored.reports[0]?.evidence).toBe("INSUFFICIENT_DATA");
    expect(stored.fixtureLabeled).toBe(false);
    expect(stored.orderAuthorized).toBe(false);
  });

  it("does not mix detections with confirmed triggers and stores one run per input set", () => {
    const run = runTslaTimeMachine({
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.5, high: 104.5, low: 102.2, close: 104.3 }),
      ],
      provider: "fixture",
      feed: "iex",
      tradeConfig: fixtureConfig(),
      timeMachineConfig: defaultTimeMachineConfig({ monteCarloReplays: 20 }),
      fixtureLabeled: true,
      startedAtUtc: "2026-12-19T05:30:00.000Z",
    });
    const orb = run.reports.find((report) => report.setupType === "opening_range_breakout");
    expect(run.fixtureLabeled).toBe(true);
    expect(orb?.limitations.some((line) => line.includes("fixture results"))).toBe(true);
    expect(orb?.metrics.confirmedTriggers).toBe(1);
    expect(orb?.metrics.detections).toBeGreaterThanOrEqual(orb?.metrics.confirmedTriggers ?? 0);
    expect(orb?.metrics.filledTrades).toBe(1);
    expect(orb?.evidence).toBe("INSUFFICIENT_EVIDENCE");
    expect(orb?.orderAuthorized).toBe(false);
    expect(orb?.costScenarios.every((scenario) => scenario.spreadObserved === false)).toBe(true);

    const missingConfig = replay({
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      candles5m: orbRange(),
      tradeConfig: { stockAccountEquity: 5000 },
    });
    expect(missingConfig.limitations[0]).toContain("CONFIGURATION_REQUIRED");
    expect(missingConfig.trades).toHaveLength(0);

    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-tm-"));
    const store = new StockMarketStore(join(dir, "tradexa-stocks.db"));
    expect(persistTimeMachineRun(store, run)).toBe("inserted");
    expect(persistTimeMachineRun(store, run)).toBe("duplicate");
    store.close();
    expect(STOCK_BUDGET_METHODOLOGY_VERSION).toContain("budget");
  }, 20_000);

  it("computes expectancy and drawdown from filled fixture trades only", () => {
    const trades = [syntheticTrade(0, 1), syntheticTrade(1, -0.5), syntheticTrade(2, 0.5)];
    const metrics = metricsFor("breakout_20d", trades, 5, 3);
    expect(metrics.detections).toBe(5);
    expect(metrics.confirmedTriggers).toBe(3);
    expect(metrics.filledTrades).toBe(3);
    expect(metrics.expectancyR).toBeCloseTo((1 - 0.5 + 0.5) / 3, 8);
    expect(metrics.maxDrawdownR).toBeCloseTo(0.5, 8);
    expect(metrics.winRate).toBeCloseTo(2 / 3, 8);
  });
});
