import { DEFAULT_STOCK_DATABASE_PATH } from "../storage/store.js";
import type { StockCandle, StockFeedId, StockProviderId } from "../types/market.js";
import type { StockSetupType } from "../scanner/types.js";
import { inspectStoredTslaHistory, inventoryFromCandles } from "./inventory.js";
import { StockMarketStore } from "../storage/store.js";
import { metricsFor } from "./metrics.js";
import { runSeededMonteCarlo } from "./montecarlo.js";
import { evaluateOutOfSample } from "./oos.js";
import { replayHistoricalSignals } from "./replay.js";
import {
  STOCK_TIMEMACHINE_DEFAULT_REPLAYS,
  STOCK_TIMEMACHINE_DEFAULT_SEED,
  STOCK_TIMEMACHINE_MIN_SESSIONS,
  STOCK_TIMEMACHINE_MIN_TRADES,
  STOCK_TIMEMACHINE_VERSION,
  type StockCostScenarioResult,
  type StockEvidenceState,
  type StockTimeMachineConfig,
  type StockTimeMachineReport,
  type StockTimeMachineRun,
} from "./types.js";

const SETUPS: readonly StockSetupType[] = [
  "opening_range_breakout",
  "breakout_20d",
  "bull_flag",
  "ma20_reclaim",
  "rsi_oversold_bounce",
];

export function defaultTimeMachineConfig(overrides: Partial<StockTimeMachineConfig> = {}): StockTimeMachineConfig {
  return {
    seed: STOCK_TIMEMACHINE_DEFAULT_SEED,
    monteCarloReplays: STOCK_TIMEMACHINE_DEFAULT_REPLAYS,
    minSessions: STOCK_TIMEMACHINE_MIN_SESSIONS,
    minTrades: STOCK_TIMEMACHINE_MIN_TRADES,
    inSampleFraction: 0.7,
    higherSlippagePerShare: 0.05,
    modeledSpread: 0.02,
    walkForwardBlocks: 3,
    ...overrides,
  };
}

export function runTslaTimeMachine(input: {
  candles1d: readonly StockCandle[];
  candles5m: readonly StockCandle[];
  provider: StockProviderId;
  feed: StockFeedId;
  tradeConfig: unknown;
  timeMachineConfig?: StockTimeMachineConfig;
  fixtureLabeled: boolean;
  startedAtUtc: string;
  inspectStored?: boolean;
  dbPath?: string;
}): StockTimeMachineRun {
  const timeMachineConfig = input.timeMachineConfig ?? defaultTimeMachineConfig();
  const inventory = input.inspectStored === true
    ? inspectStoredTslaHistory({ dbPath: input.dbPath ?? DEFAULT_STOCK_DATABASE_PATH, provider: input.provider, feed: input.feed })
    : inventoryFromCandles({
      databasePresent: false,
      provider: input.provider,
      feed: input.feed,
      candles1m: [],
      candles5m: input.candles5m,
      candles1d: input.candles1d,
      newsItems: 0,
    });
  const tradeConfig = input.tradeConfig as { feePerShare?: number; slippagePerShare?: number } | null;
  const baseSlippage = typeof tradeConfig?.slippagePerShare === "number" ? tradeConfig.slippagePerShare : null;
  const reports: StockTimeMachineReport[] = [];
  if (baseSlippage === null) {
    const empty = emptyReport(input, inventory.status === "INSUFFICIENT_DATA" ? "INSUFFICIENT_DATA" : "INSUFFICIENT_EVIDENCE", "CONFIGURATION_REQUIRED: slippagePerShare is missing.");
    return {
      runId: runId(input, timeMachineConfig),
      startedAtUtc: input.startedAtUtc,
      inventory,
      reports: [empty],
      fixtureLabeled: input.fixtureLabeled,
      orderAuthorized: false,
    };
  }
  const base = replayHistoricalSignals({
    ...input,
    timeMachineConfig,
    slippagePerShare: baseSlippage,
    modeledSpread: timeMachineConfig.modeledSpread,
  });
  const higher = replayHistoricalSignals({
    ...input,
    timeMachineConfig,
    slippagePerShare: timeMachineConfig.higherSlippagePerShare,
    modeledSpread: timeMachineConfig.modeledSpread,
  });
  const wider = replayHistoricalSignals({
    ...input,
    timeMachineConfig,
    slippagePerShare: baseSlippage,
    modeledSpread: timeMachineConfig.modeledSpread * 2,
  });
  const sourceStart = input.candles1d[0]?.timestampUtc ?? input.candles5m[0]?.timestampUtc ?? null;
  const sourceEnd = input.candles1d[input.candles1d.length - 1]?.timestampUtc ?? input.candles5m[input.candles5m.length - 1]?.timestampUtc ?? null;
  for (const setup of [...SETUPS, "combined"] as const) {
    const trades = setup === "combined" ? base.trades : base.trades.filter((trade) => trade.setupType === setup);
    const detections = setup === "combined"
      ? SETUPS.reduce((sum, item) => sum + base.counts.detections[item], 0)
      : base.counts.detections[setup];
    const confirmed = setup === "combined"
      ? SETUPS.reduce((sum, item) => sum + base.counts.confirmed[item], 0)
      : base.counts.confirmed[setup];
    const metrics = metricsFor(setup, trades, detections, confirmed);
    const monteCarlo = runSeededMonteCarlo(trades, timeMachineConfig, `${sourceStart ?? "none"}..${sourceEnd ?? "none"}`);
    const outOfSample = evaluateOutOfSample(trades, timeMachineConfig);
    const costScenarios = [
      scenario("base", baseSlippage, timeMachineConfig.modeledSpread, trades),
      scenario("higher_slippage", timeMachineConfig.higherSlippagePerShare, timeMachineConfig.modeledSpread, setup === "combined" ? higher.trades : higher.trades.filter((trade) => trade.setupType === setup)),
      scenario("wider_modeled_spread", baseSlippage, timeMachineConfig.modeledSpread * 2, setup === "combined" ? wider.trades : wider.trades.filter((trade) => trade.setupType === setup)),
    ];
    const evidence = assessEvidence({
      fixtureLabeled: input.fixtureLabeled,
      inventoryInsufficient: !input.fixtureLabeled && inventory.status === "INSUFFICIENT_DATA",
      metricsSample: metrics.sampleSize,
      minTrades: timeMachineConfig.minTrades,
      expectancy: metrics.expectancyR,
      outOfSample,
    });
    reports.push({
      runId: `${runId(input, timeMachineConfig)}|${setup}`,
      symbol: "TSLA",
      setupType: setup,
      evidence,
      plan: null,
      metrics,
      trades,
      monteCarlo,
      outOfSample,
      costScenarios,
      conclusionsChangeAcrossCosts: costConclusionsChange(costScenarios),
      provider: input.provider,
      feed: input.feed,
      sourceStartUtc: sourceStart,
      sourceEndUtc: sourceEnd,
      limitations: [
        ...base.limitations,
        input.fixtureLabeled ? "These results are fixture results, not live or historical TSLA performance." : "Real TSLA history was evaluated only from stored candles.",
        "IEX volume is iex_only and is not consolidated market volume.",
        "A POSITIVE_HISTORICAL_RESULT does not authorize an order or prove future profitability.",
      ],
      methodologyVersion: STOCK_TIMEMACHINE_VERSION,
      note: "Historical replay, Monte Carlo scenarios, and broker paper fills are separate. This run is research only.",
      orderAuthorized: false,
    });
  }
  return {
    runId: runId(input, timeMachineConfig),
    startedAtUtc: input.startedAtUtc,
    inventory,
    reports,
    fixtureLabeled: input.fixtureLabeled,
    orderAuthorized: false,
  };
}

export function evaluateStoredTslaTimeMachine(input: {
  dbPath?: string;
  provider?: StockProviderId;
  feed?: StockFeedId;
  tradeConfig: unknown;
  timeMachineConfig?: StockTimeMachineConfig;
  startedAtUtc: string;
}): StockTimeMachineRun {
  const dbPath = input.dbPath ?? DEFAULT_STOCK_DATABASE_PATH;
  const provider = input.provider ?? "alpaca";
  const feed = input.feed ?? "iex";
  const inventory = inspectStoredTslaHistory({ dbPath, provider, feed });
  if (!inventory.sufficientForRealEvaluation) {
    return {
      runId: `TSLA|tm|stored|insufficient`,
      startedAtUtc: input.startedAtUtc,
      inventory,
      reports: [emptyReport({ provider, feed }, "INSUFFICIENT_DATA", "Stored TSLA history is insufficient for a real historical evaluation. No additional history was downloaded.")],
      fixtureLabeled: false,
      orderAuthorized: false,
    };
  }
  const store = new StockMarketStore(dbPath);
  try {
    return runTslaTimeMachine({
      candles1d: store.readCandles("TSLA", "1d", provider, feed),
      candles5m: store.readCandles("TSLA", "5m", provider, feed),
      provider,
      feed,
      tradeConfig: input.tradeConfig,
      fixtureLabeled: false,
      startedAtUtc: input.startedAtUtc,
      inspectStored: true,
      dbPath,
      ...(input.timeMachineConfig === undefined ? {} : { timeMachineConfig: input.timeMachineConfig }),
    });
  } finally {
    store.close();
  }
}

function assessEvidence(input: {
  fixtureLabeled: boolean;
  inventoryInsufficient: boolean;
  metricsSample: number;
  minTrades: number;
  expectancy: number | null;
  outOfSample: ReturnType<typeof evaluateOutOfSample>;
}): StockEvidenceState {
  if (input.inventoryInsufficient || input.metricsSample === 0) {
    return "INSUFFICIENT_DATA";
  }
  if (input.metricsSample < input.minTrades || input.outOfSample.status === "INSUFFICIENT_EVIDENCE") {
    return "INSUFFICIENT_EVIDENCE";
  }
  const inSample = input.outOfSample.inSampleExpectancyR;
  const outSample = input.outOfSample.outOfSampleExpectancyR;
  if (inSample !== null && outSample !== null && Math.sign(inSample) !== Math.sign(outSample) && inSample !== 0 && outSample !== 0) {
    return "MIXED_HISTORICAL_RESULT";
  }
  if ((input.expectancy ?? 0) < 0) {
    return "NEGATIVE_HISTORICAL_RESULT";
  }
  if ((input.expectancy ?? 0) > 0) {
    return "POSITIVE_HISTORICAL_RESULT";
  }
  return "MIXED_HISTORICAL_RESULT";
}

function scenario(
  name: StockCostScenarioResult["name"],
  slippagePerShare: number,
  modeledSpread: number,
  trades: readonly { fillStatus: string; netRAfterCosts: number | null }[],
): StockCostScenarioResult {
  const filled = trades.filter((trade) => trade.fillStatus === "filled" && trade.netRAfterCosts !== null);
  const net = filled.reduce((sum, trade) => sum + (trade.netRAfterCosts ?? 0), 0);
  return {
    name,
    slippagePerShare,
    modeledSpread,
    spreadObserved: false,
    expectancyR: filled.length === 0 ? null : net / filled.length,
    netRAfterCosts: filled.length === 0 ? null : net,
  };
}

function costConclusionsChange(scenarios: readonly StockCostScenarioResult[]): boolean {
  const signs = scenarios.map((item) => Math.sign(item.expectancyR ?? 0));
  return new Set(signs).size > 1;
}

function runId(
  input: { provider: StockProviderId; feed: StockFeedId; candles1d: readonly StockCandle[]; candles5m: readonly StockCandle[] },
  config: StockTimeMachineConfig,
): string {
  const first = input.candles1d[0]?.timestampUtc ?? input.candles5m[0]?.timestampUtc ?? "none";
  const last = input.candles1d[input.candles1d.length - 1]?.timestampUtc ?? input.candles5m[input.candles5m.length - 1]?.timestampUtc ?? "none";
  return `TSLA|tm|${input.provider}|${input.feed}|${first}|${last}|${config.seed}|${STOCK_TIMEMACHINE_VERSION}`;
}

function emptyReport(
  input: { provider: StockProviderId; feed: StockFeedId },
  evidence: StockEvidenceState,
  limitation: string,
): StockTimeMachineReport {
  return {
    runId: `TSLA|tm|blocked`,
    symbol: "TSLA",
    setupType: "combined",
    evidence,
    plan: null,
    metrics: metricsFor("combined", [], 0, 0),
    trades: [],
    monteCarlo: runSeededMonteCarlo([], defaultTimeMachineConfig(), "none"),
    outOfSample: evaluateOutOfSample([], defaultTimeMachineConfig()),
    costScenarios: [],
    conclusionsChangeAcrossCosts: false,
    provider: input.provider,
    feed: input.feed,
    sourceStartUtc: null,
    sourceEndUtc: null,
    limitations: [limitation],
    methodologyVersion: STOCK_TIMEMACHINE_VERSION,
    note: "Historical replay was not run.",
    orderAuthorized: false,
  };
}
