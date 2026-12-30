import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { persistSizeProposal, persistRiskConfiguration } from "../src/stocks/budget/persist.ts";
import { sizeTslaPosition } from "../src/stocks/budget/size.ts";
import { STOCK_BUDGET_METHODOLOGY_VERSION, type StockTradePlanConfig } from "../src/stocks/config/tradePlan.ts";
import { evaluateTslaEntries } from "../src/stocks/entry/engine.ts";
import { persistTradePlan } from "../src/stocks/exit/persist.ts";
import { planTslaExit } from "../src/stocks/exit/plan.ts";
import { TSLA_INSTRUMENT } from "../src/stocks/instruments/catalog.ts";
import { newYorkParts } from "../src/stocks/data/time.ts";
import { StockMarketStore } from "../src/stocks/storage/store.ts";
import type { StockSignalRecord } from "../src/stocks/entry/types.ts";
import type { StockCandle, StockQuote } from "../src/stocks/types/market.ts";

const RETRIEVED = "2026-12-18T21:00:00.000Z";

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

function fiveMinute(slotUtc: string, values: { open: number; high: number; low: number; close: number }): StockCandle {
  return candle({ timestampUtc: slotUtc, timeframe: "5m", volume: 1200, ...values });
}

function orbBars(): StockCandle[] {
  return [
    fiveMinute("2026-12-18T14:30:00.000Z", { open: 100, high: 101, low: 99, close: 100.5 }),
    fiveMinute("2026-12-18T14:35:00.000Z", { open: 100.5, high: 102, low: 100, close: 101.5 }),
    fiveMinute("2026-12-18T14:40:00.000Z", { open: 101.5, high: 101.8, low: 100.8, close: 101.2 }),
    fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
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

function freshQuote(nowMs: number, ask: number): StockQuote {
  return {
    symbol: "TSLA",
    bid: ask - 0.1,
    ask,
    lastTradePrice: ask - 0.05,
    providerTimestampUtc: new Date(nowMs - 1000).toISOString(),
    receivedAtUtc: new Date(nowMs).toISOString(),
    feed: "iex",
    provider: "fixture",
    freshness: "fresh",
    timeliness: "real_time",
  };
}

function confirmed(setupType: string, candles1d: StockCandle[], candles5m: StockCandle[], nowMs: number): StockSignalRecord {
  const result = evaluateTslaEntries({
    candles1d,
    candles5m,
    nowMs,
    provider: "fixture",
    feed: "iex",
  });
  const signal = result.signals.find((item) => item.setupType === setupType);
  if (signal === undefined) {
    throw new Error(`missing ${setupType} signal`);
  }
  return signal;
}

describe("stock exit planner", () => {
  const orbNow = Date.parse("2026-12-18T15:00:00.000Z");
  const dailyNow = Date.parse("2026-12-18T21:05:00.000Z");

  it("sets the opening-range midpoint stop and a 1R target", () => {
    const candles5m = orbBars();
    const candles1d = dailySeries(Array.from({ length: 30 }, () => 100));
    const signal = confirmed("opening_range_breakout", candles1d, candles5m, orbNow);
    const original = JSON.stringify(signal);
    const plan = planTslaExit({
      signal,
      instrument: TSLA_INSTRUMENT,
      candles1d,
      candles5m,
      quote: freshQuote(orbNow, 102.4),
      config: fixtureConfig(),
      nowMs: orbNow,
    });
    expect(signal.status).toBe("CONFIRMED_BUY");
    expect(plan.status).toBe("PLAN_CREATED");
    expect(plan.entryPrice).toBe(102.4);
    expect(plan.stopLoss).toBe(100.5);
    expect(plan.riskPerShare).toBe(1.9);
    expect(plan.takeProfit).toBe(104.3);
    expect(plan.rewardToRisk).toBe(1);
    expect(plan.stopMethodology).toBe("opening_range_midpoint");
    expect(plan.orderAuthorized).toBe(false);
    expect(plan.executableOrder).toBe(false);
    expect(JSON.stringify(signal)).toBe(original);
  });

  it("plans structural stops for the four daily setups", () => {
    const breakoutCloses = Array.from({ length: 30 }, () => 100);
    breakoutCloses[29] = 105;
    const breakoutDaily = dailySeries(breakoutCloses);
    const breakout = planTslaExit({
      signal: confirmed("breakout_20d", breakoutDaily, [], dailyNow),
      instrument: TSLA_INSTRUMENT,
      candles1d: breakoutDaily,
      candles5m: [],
      quote: freshQuote(dailyNow, 105),
      config: fixtureConfig(),
      nowMs: dailyNow,
    });
    expect(breakout.status).toBe("PLAN_CREATED");
    expect(breakout.stopMethodology).toBe("breakout_lookback_low_minus_buffer");
    expect(breakout.stopLoss).toBe(98.5);
    expect(breakout.takeProfit).toBe(111.5);

    const flagDaily = dailySeries([...bullFlagCloses(), 112]);
    const flag = planTslaExit({
      signal: confirmed("bull_flag", flagDaily, [], dailyNow),
      instrument: TSLA_INSTRUMENT,
      candles1d: flagDaily,
      candles5m: [],
      quote: freshQuote(dailyNow, 112),
      config: fixtureConfig(),
      nowMs: dailyNow,
    });
    expect(flag.status).toBe("PLAN_CREATED");
    expect(flag.stopMethodology).toBe("bull_flag_structure_low_minus_buffer");
    expect(flag.setupInvalidationLevel).toBe(109);
    expect(flag.stopLoss).toBe(108.75);

    const reclaimCloses = Array.from({ length: 30 }, () => 100);
    reclaimCloses[28] = 90;
    reclaimCloses[29] = 110;
    const reclaimDaily = dailySeries(reclaimCloses);
    const reclaim = planTslaExit({
      signal: confirmed("ma20_reclaim", reclaimDaily, [], dailyNow),
      instrument: TSLA_INSTRUMENT,
      candles1d: reclaimDaily,
      candles5m: [],
      quote: freshQuote(dailyNow, 110),
      config: fixtureConfig(),
      nowMs: dailyNow,
    });
    expect(reclaim.status).toBe("PLAN_CREATED");
    expect(reclaim.stopMethodology).toBe("ma20_reclaim_sma_minus_buffer");
    expect(reclaim.stopLoss).not.toBeNull();
    expect((reclaim.stopLoss ?? 0) < 110).toBe(true);

    const bounceCloses = Array.from({ length: 30 }, (_, index) => 100 - index);
    bounceCloses[29] = (bounceCloses[28] ?? 0) + 1;
    const bounceDaily = dailySeries(bounceCloses);
    const bounce = planTslaExit({
      signal: confirmed("rsi_oversold_bounce", bounceDaily, [], dailyNow),
      instrument: TSLA_INSTRUMENT,
      candles1d: bounceDaily,
      candles5m: [],
      quote: freshQuote(dailyNow, bounceCloses[29] ?? 73),
      config: fixtureConfig(),
      nowMs: dailyNow,
    });
    expect(bounce.status).toBe("PLAN_CREATED");
    expect(bounce.stopMethodology).toBe("rsi_bounce_structure_low_minus_buffer");
    expect((bounce.stopLoss ?? 0) < (bounce.entryPrice ?? 0)).toBe(true);
  });

  it("blocks missing configuration, missing range levels, stale quotes, and invalid stop direction", () => {
    const candles5m = orbBars();
    const candles1d = dailySeries(Array.from({ length: 30 }, () => 100));
    const signal = confirmed("opening_range_breakout", candles1d, candles5m, orbNow);
    const dailyNow = Date.parse("2026-12-18T21:05:00.000Z");
    expect(planTslaExit({
      signal,
      instrument: TSLA_INSTRUMENT,
      candles1d,
      candles5m,
      quote: freshQuote(orbNow, 102.4),
      config: {},
      nowMs: orbNow,
    }).status).toBe("PLAN_BLOCKED_CONFIGURATION");

    expect(planTslaExit({
      signal,
      instrument: TSLA_INSTRUMENT,
      candles1d,
      candles5m: candles5m.slice(1),
      quote: freshQuote(orbNow, 102.4),
      config: fixtureConfig(),
      nowMs: orbNow,
    }).status).toBe("PLAN_BLOCKED_DATA");

    const stale: StockQuote = {
      ...freshQuote(orbNow, 102.4),
      providerTimestampUtc: "2026-12-18T14:00:00.000Z",
      freshness: "stale",
    };
    expect(planTslaExit({
      signal,
      instrument: TSLA_INSTRUMENT,
      candles1d,
      candles5m,
      quote: stale,
      config: fixtureConfig(),
      nowMs: orbNow,
    }).status).toBe("PLAN_BLOCKED_DATA");

    const historical: StockQuote = {
      ...freshQuote(orbNow, 102.4),
      timeliness: "historical",
    };
    expect(planTslaExit({
      signal,
      instrument: TSLA_INSTRUMENT,
      candles1d,
      candles5m,
      quote: historical,
      config: fixtureConfig(),
      nowMs: orbNow,
    }).explanation).toContain("historical quote");

    const breakoutCloses = Array.from({ length: 30 }, () => 100);
    breakoutCloses[29] = 105;
    const invertedDaily = dailySeries(breakoutCloses).map((item, index, all) => (
      index >= all.length - 11 && index < all.length - 1 ? { ...item, open: 106, high: 107, low: 106, close: 106 } : item
    ));
    expect(planTslaExit({
      signal: confirmed("breakout_20d", dailySeries(breakoutCloses), [], dailyNow),
      instrument: TSLA_INSTRUMENT,
      candles1d: invertedDaily,
      candles5m: [],
      quote: freshQuote(dailyNow, 105),
      config: fixtureConfig({ breakoutStopBuffer: 0 }),
      nowMs: dailyNow,
    }).status).toBe("PLAN_INVALID");
  });

  it("rejects a non-positive risk distance and a target that fails the minimum reward-to-risk", () => {
    const candles5m = orbBars();
    const candles1d = dailySeries(Array.from({ length: 30 }, () => 100));
    const signal = confirmed("opening_range_breakout", candles1d, candles5m, orbNow);
    const breakoutCloses = Array.from({ length: 30 }, () => 100);
    breakoutCloses[29] = 105;
    const zeroRiskDaily = dailySeries(breakoutCloses).map((item, index, all) => (
      index >= all.length - 11 && index < all.length - 1 ? { ...item, open: 105.5, high: 106, low: 105.5, close: 105.5 } : item
    ));
    const zeroRisk = planTslaExit({
      signal: confirmed("breakout_20d", dailySeries(breakoutCloses), [], dailyNow),
      instrument: TSLA_INSTRUMENT,
      candles1d: zeroRiskDaily,
      candles5m: [],
      quote: freshQuote(dailyNow, 105),
      config: fixtureConfig({ breakoutStopBuffer: 0.5 }),
      nowMs: dailyNow,
    });
    expect(zeroRisk.status).toBe("PLAN_INVALID");

    const tightTarget = planTslaExit({
      signal,
      instrument: TSLA_INSTRUMENT,
      candles1d,
      candles5m,
      quote: freshQuote(orbNow, 102.4),
      config: fixtureConfig({ minRewardRisk: 2, targetRMultiple: 1 }),
      nowMs: orbNow,
    });
    expect(tightTarget.status).toBe("PLAN_INVALID");
  });
});

describe("stock position sizing", () => {
  const orbNow = Date.parse("2026-12-18T15:00:00.000Z");
  const dailyNow = Date.parse("2026-12-18T21:05:00.000Z");

  function orbPlan(config: StockTradePlanConfig = fixtureConfig()) {
    const candles5m = orbBars();
    const candles1d = dailySeries(Array.from({ length: 30 }, () => 100));
    const signal = confirmed("opening_range_breakout", candles1d, candles5m, orbNow);
    return planTslaExit({
      signal,
      instrument: TSLA_INSTRUMENT,
      candles1d,
      candles5m,
      quote: freshQuote(orbNow, 102.4),
      config,
      nowMs: orbNow,
    });
  }

  it("sizes whole shares from max loss and keeps estimated loss within the configured amount", () => {
    const config = fixtureConfig();
    const plan = orbPlan(config);
    const proposal = sizeTslaPosition({
      plan,
      quote: freshQuote(orbNow, 102.4),
      config,
      nowMs: orbNow,
    });
    expect(proposal.status).toBe("SIZE_PROPOSED");
    expect(proposal.proposedShares).toBe(26);
    expect(proposal.bindingConstraint).toBe("risk_based_quantity");
    expect(proposal.estimatedMaximumLoss).toBe(49.4);
    expect((proposal.estimatedMaximumLoss ?? 0) <= config.maxLossPerTrade).toBe(true);
    expect(proposal.orderAuthorized).toBe(false);
    expect(proposal.executableOrder).toBe(false);
  });

  it("applies exposure, max-order, and buying-power caps", () => {
    const exposure = sizeTslaPosition({
      plan: orbPlan(fixtureConfig({ maxPositionExposurePct: 10 })),
      quote: freshQuote(orbNow, 102.4),
      config: fixtureConfig({ maxPositionExposurePct: 10 }),
      nowMs: orbNow,
    });
    expect(exposure.bindingConstraint).toBe("maximum_position_exposure");
    expect(exposure.proposedShares).toBe(4);

    const orderCap = sizeTslaPosition({
      plan: orbPlan(fixtureConfig({ maxOrderValue: 250 })),
      quote: freshQuote(orbNow, 102.4),
      config: fixtureConfig({ maxOrderValue: 250 }),
      nowMs: orbNow,
    });
    expect(orderCap.bindingConstraint).toBe("maximum_order_value");
    expect(orderCap.proposedShares).toBe(2);

    const buyingPower = sizeTslaPosition({
      plan: orbPlan(fixtureConfig({ availableBuyingPower: 300, cashBuyingPowerBufferPct: 0 })),
      quote: freshQuote(orbNow, 102.4),
      config: fixtureConfig({ availableBuyingPower: 300, cashBuyingPowerBufferPct: 0 }),
      nowMs: orbNow,
    });
    expect(buyingPower.bindingConstraint).toBe("available_buying_power");
    expect(buyingPower.proposedShares).toBe(2);
  });

  it("includes fees and slippage in maximum loss and supports fractional shares", () => {
    const costed = fixtureConfig({ feePerShare: 0.01, slippagePerShare: 0.02 });
    const costedProposal = sizeTslaPosition({
      plan: orbPlan(costed),
      quote: freshQuote(orbNow, 102.4),
      config: costed,
      nowMs: orbNow,
    });
    expect(costedProposal.status).toBe("SIZE_PROPOSED");
    expect(costedProposal.estimatedFees).toBeGreaterThan(0);
    expect(costedProposal.estimatedSlippage).toBeGreaterThan(0);
    expect((costedProposal.estimatedMaximumLoss ?? 0) <= costed.maxLossPerTrade).toBe(true);

    const fractional = fixtureConfig({ fractionalSharePermission: true, maxLossPerTrade: 5 });
    const fractionalProposal = sizeTslaPosition({
      plan: orbPlan(fractional),
      quote: freshQuote(orbNow, 102.4),
      config: fractional,
      nowMs: orbNow,
    });
    expect(fractionalProposal.fractionalShares).toBe(true);
    expect(fractionalProposal.proposedShares).toBeCloseTo(2.631, 3);
  });

  it("returns CONFIGURATION_REQUIRED when sizing limits are missing", () => {
    const proposal = sizeTslaPosition({
      plan: orbPlan(),
      quote: freshQuote(orbNow, 102.4),
      config: { stockAccountEquity: 5000 },
      nowMs: orbNow,
    });
    expect(proposal.status).toBe("CONFIGURATION_REQUIRED");
  });

  it("stores one plan per signal and one size proposal per plan", () => {
    const config = fixtureConfig();
    const plan = orbPlan(config);
    const proposal = sizeTslaPosition({
      plan,
      quote: freshQuote(orbNow, 102.4),
      config,
      nowMs: orbNow,
    });
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-exit-"));
    const store = new StockMarketStore(join(dir, "tradexa-stocks.db"));
    expect(persistRiskConfiguration(store, {
      configId: "TSLA|config|fixture",
      storedAtUtc: "2026-12-18T15:00:00.000Z",
      methodologyVersion: STOCK_BUDGET_METHODOLOGY_VERSION,
      config,
    })).toBe("inserted");
    expect(persistTradePlan(store, plan)).toBe("inserted");
    expect(persistTradePlan(store, plan)).toBe("duplicate");
    expect(persistSizeProposal(store, proposal)).toBe("inserted");
    expect(persistSizeProposal(store, proposal)).toBe("duplicate");
    expect(store.readTradePlans("TSLA")).toHaveLength(1);
    store.close();
  });
});
