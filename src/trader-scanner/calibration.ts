import { DEFAULT_TRADER_SCANNER_RULES, type TraderScannerRules } from "./config.js";
import { validateTraderScannerCandles } from "./candles.js";
import { evaluateTraderScannerStrategies } from "./evaluate.js";
import {
  EXPERIMENTAL_TRADER_SCANNER_CONFIG,
  evaluateExperimentalTraderScannerStrategies,
} from "./experimental.js";
import type { TraderScannerDataProvider } from "./provider/contract.js";
import { replayTraderScannerHistory, TRADER_SCANNER_REPLAY_FOLLOWTHROUGH_BARS } from "./replay.js";
import type {
  TraderScannerCandle,
  TraderScannerExchange,
  TraderScannerSetupType,
} from "./types.js";
import { TRADER_SCANNER_SETUPS } from "./types.js";
import { filterTraderScannerUniverse } from "./universe.js";

export const TRADER_SCANNER_CALIBRATION_COST_BPS = 10;
export const TRADER_SCANNER_CALIBRATION_SLIPPAGE_BPS = 5;

export type TraderScannerCalibrationSplit = "train" | "validation" | "test";

export type TraderScannerReliabilityMetrics = {
  readonly detections: number;
  readonly continued: number;
  readonly invalidated: number;
  readonly unconfirmed: number;
  readonly insufficientFollowthrough: number;
  readonly labeledSample: number;
  readonly invalidatedOutcomeRate: number | null;
  readonly averageSubsequentMovePct: number | null;
  readonly averageMaePct: number | null;
  readonly averageMfePct: number | null;
  readonly averageNetMovePct: number | null;
};

export type TraderScannerStrategyCalibration = {
  readonly setupType: TraderScannerSetupType;
  readonly baseline: TraderScannerReliabilityMetrics;
  readonly experimental: TraderScannerReliabilityMetrics;
  readonly baselineCurrentMatches: number;
  readonly experimentalCurrentMatches: number;
  readonly baselineRejectionReasons: Readonly<Record<string, number>>;
  readonly experimentalRejectionReasons: Readonly<Record<string, number>>;
};

export type TraderScannerCalibration = {
  readonly status: "available" | "unavailable";
  readonly reason: string | null;
  readonly experimental: typeof EXPERIMENTAL_TRADER_SCANNER_CONFIG;
  readonly productionRules: TraderScannerRules;
  readonly lookAheadUsed: false;
  readonly followthroughBars: number;
  readonly costAssumptionBps: number;
  readonly slippageAssumptionBps: number;
  readonly sample: {
    readonly symbols: number;
    readonly completedBarsMin: number | null;
    readonly evaluatedCloses: number;
    readonly trainEndUtc: string | null;
    readonly validationEndUtc: string | null;
    readonly testEndUtc: string | null;
  };
  readonly strategies: readonly TraderScannerStrategyCalibration[];
  readonly splits: {
    readonly train: { readonly baseline: TraderScannerReliabilityMetrics; readonly experimental: TraderScannerReliabilityMetrics };
    readonly validation: { readonly baseline: TraderScannerReliabilityMetrics; readonly experimental: TraderScannerReliabilityMetrics };
    readonly test: { readonly baseline: TraderScannerReliabilityMetrics; readonly experimental: TraderScannerReliabilityMetrics };
  };
  readonly note: string;
};

type MetricRow = {
  readonly setupType: TraderScannerSetupType;
  readonly split: TraderScannerCalibrationSplit;
  readonly outcome: string;
  readonly subsequentMovePct: number | null;
  readonly maePct: number | null;
  readonly mfePct: number | null;
  readonly netMovePct: number | null;
};

export function chronologicalTraderScannerSplits(timestampsUtc: readonly string[]): {
  readonly trainEndUtc: string | null;
  readonly validationEndUtc: string | null;
  readonly testEndUtc: string | null;
  splitFor(timestampUtc: string): TraderScannerCalibrationSplit;
} {
  const unique = [...new Set(timestampsUtc)].sort();
  const trainEndUtc = unique[Math.max(0, Math.floor(unique.length * 0.5) - 1)] ?? null;
  const validationEndUtc = unique[Math.max(0, Math.floor(unique.length * 0.75) - 1)] ?? trainEndUtc;
  const testEndUtc = unique[unique.length - 1] ?? null;
  return {
    trainEndUtc,
    validationEndUtc,
    testEndUtc,
    splitFor(timestampUtc: string): TraderScannerCalibrationSplit {
      if (trainEndUtc !== null && timestampUtc <= trainEndUtc) return "train";
      if (validationEndUtc !== null && timestampUtc <= validationEndUtc) return "validation";
      return "test";
    },
  };
}

export function relativeVolumeAt(
  candles: readonly TraderScannerCandle[],
  index: number,
  lookback = DEFAULT_TRADER_SCANNER_RULES.breakoutLookback,
): number | null {
  if (index < lookback) return null;
  const latest = candles[index];
  const window = candles.slice(index - lookback, index);
  if (latest === undefined || latest.volume === null || !(latest.volume > 0) || window.length !== lookback) return null;
  if (window.some((candle) => candle.volume === null || !(candle.volume > 0))) return null;
  const average = window.reduce((sum, candle) => sum + (candle.volume ?? 0), 0) / window.length;
  return average > 0 ? latest.volume / average : null;
}

export async function calibrateTraderScanner(input: {
  readonly provider: TraderScannerDataProvider;
  readonly nowMs: number;
  readonly exchange?: TraderScannerExchange | "ALL";
  readonly symbol?: string | null;
  readonly rules?: TraderScannerRules;
}): Promise<TraderScannerCalibration> {
  const rules = input.rules ?? DEFAULT_TRADER_SCANNER_RULES;
  const description = input.provider.describe();
  if (!description.available) {
    return emptyCalibration("unavailable", description.reason ?? "No live provider is configured.");
  }
  const filtered = filterTraderScannerUniverse({
    universe: input.provider.listUniverse(),
    market: "US",
    exchange: input.exchange ?? "ALL",
    symbol: input.symbol ?? null,
    includeEtfs: rules.includeEtfs,
  });
  const baselineRows: MetricRow[] = [];
  const experimentalRows: MetricRow[] = [];
  const timestamps: string[] = [];
  const baselineRejects: Record<TraderScannerSetupType, Record<string, number>> = emptyRejects();
  const experimentalRejects: Record<TraderScannerSetupType, Record<string, number>> = emptyRejects();
  const baselineCurrent: Record<TraderScannerSetupType, number> = emptyCounts();
  const experimentalCurrent: Record<TraderScannerSetupType, number> = emptyCounts();
  let symbols = 0;
  let evaluatedCloses = 0;
  let completedBarsMin: number | null = null;

  for (const instrument of filtered.instruments) {
    const batch = await input.provider.getDailyCandles(instrument.symbol, input.nowMs);
    if ("error" in batch) continue;
    const checked = validateTraderScannerCandles(batch.candles, input.nowMs, rules);
    if (!checked.ok) continue;
    symbols += 1;
    completedBarsMin = completedBarsMin === null ? checked.candles.length : Math.min(completedBarsMin, checked.candles.length);
    for (const candle of checked.candles) timestamps.push(candle.timestampUtc);
    const latestPrefix = checked.candles;
    const baselineLatest = evaluateTraderScannerStrategies(latestPrefix, rules);
    const experimentalLatest = evaluateExperimentalTraderScannerStrategies(latestPrefix, rules);
    for (const evaluation of baselineLatest) {
      if (evaluation.matched) baselineCurrent[evaluation.setupType] += 1;
      else if (evaluation.rejectionReason !== null) {
        baselineRejects[evaluation.setupType][evaluation.rejectionReason] =
          (baselineRejects[evaluation.setupType][evaluation.rejectionReason] ?? 0) + 1;
      }
    }
    for (const evaluation of experimentalLatest) {
      if (evaluation.matched) experimentalCurrent[evaluation.setupType] += 1;
      else if (evaluation.rejectionReason !== null) {
        experimentalRejects[evaluation.setupType][evaluation.rejectionReason] =
          (experimentalRejects[evaluation.setupType][evaluation.rejectionReason] ?? 0) + 1;
      }
    }
  }

  const splits = chronologicalTraderScannerSplits(timestamps);

  for (const instrument of filtered.instruments) {
    const batch = await input.provider.getDailyCandles(instrument.symbol, input.nowMs);
    if ("error" in batch) continue;
    const checked = validateTraderScannerCandles(batch.candles, input.nowMs, rules);
    if (!checked.ok) continue;
    const replay = replayTraderScannerHistory({
      symbol: instrument.symbol,
      exchange: instrument.exchange,
      candles: checked.candles,
      provider: batch.source,
      feed: description.feed,
      rules,
    });
    evaluatedCloses += replay.evaluatedCloses;
    for (const detection of replay.detections) {
      const index = checked.candles.findIndex((candle) => candle.timestampUtc === detection.detectionTimestampUtc);
      const metrics = excursionMetrics(checked.candles, index, detection.evaluation.direction, detection.evaluation.detectionPrice);
      const row: MetricRow = {
        setupType: detection.setupType,
        split: splits.splitFor(detection.detectionTimestampUtc),
        outcome: detection.outcome,
        ...metrics,
      };
      baselineRows.push(row);
      const experimental = evaluateExperimentalTraderScannerStrategies(
        checked.candles.slice(0, index + 1),
        rules,
      ).find((item) => item.setupType === detection.setupType);
      if (experimental?.matched === true) experimentalRows.push(row);
    }
  }

  return {
    status: symbols === 0 ? "unavailable" : "available",
    reason: symbols === 0 ? "No completed daily candles were available for calibration." : null,
    experimental: EXPERIMENTAL_TRADER_SCANNER_CONFIG,
    productionRules: rules,
    lookAheadUsed: false,
    followthroughBars: TRADER_SCANNER_REPLAY_FOLLOWTHROUGH_BARS,
    costAssumptionBps: TRADER_SCANNER_CALIBRATION_COST_BPS,
    slippageAssumptionBps: TRADER_SCANNER_CALIBRATION_SLIPPAGE_BPS,
    sample: {
      symbols,
      completedBarsMin,
      evaluatedCloses,
      trainEndUtc: splits.trainEndUtc,
      validationEndUtc: splits.validationEndUtc,
      testEndUtc: splits.testEndUtc,
    },
    strategies: TRADER_SCANNER_SETUPS.map((setupType) => ({
      setupType,
      baseline: metricsFor(baselineRows.filter((row) => row.setupType === setupType)),
      experimental: metricsFor(experimentalRows.filter((row) => row.setupType === setupType)),
      baselineCurrentMatches: baselineCurrent[setupType],
      experimentalCurrentMatches: experimentalCurrent[setupType],
      baselineRejectionReasons: baselineRejects[setupType],
      experimentalRejectionReasons: experimentalRejects[setupType],
    })),
    splits: {
      train: {
        baseline: metricsFor(baselineRows.filter((row) => row.split === "train")),
        experimental: metricsFor(experimentalRows.filter((row) => row.split === "train")),
      },
      validation: {
        baseline: metricsFor(baselineRows.filter((row) => row.split === "validation")),
        experimental: metricsFor(experimentalRows.filter((row) => row.split === "validation")),
      },
      test: {
        baseline: metricsFor(baselineRows.filter((row) => row.split === "test")),
        experimental: metricsFor(experimentalRows.filter((row) => row.split === "test")),
      },
    },
    note: "Calibration uses completed candles only. Experimental results are isolated and are not production signals. Invalidated-outcome rates are not win rates.",
  };
}

function excursionMetrics(
  candles: readonly TraderScannerCandle[],
  index: number,
  direction: "bullish" | "bearish" | null,
  detectionPrice: number | null,
): { subsequentMovePct: number | null; maePct: number | null; mfePct: number | null; netMovePct: number | null } {
  const future = candles.slice(index + 1, index + 1 + TRADER_SCANNER_REPLAY_FOLLOWTHROUGH_BARS);
  if (index < 0 || future.length < TRADER_SCANNER_REPLAY_FOLLOWTHROUGH_BARS || detectionPrice === null || !(detectionPrice > 0) || direction === null) {
    return { subsequentMovePct: null, maePct: null, mfePct: null, netMovePct: null };
  }
  const last = future[future.length - 1];
  if (last === undefined) return { subsequentMovePct: null, maePct: null, mfePct: null, netMovePct: null };
  const subsequentMovePct = direction === "bearish"
    ? ((detectionPrice - last.close) / detectionPrice) * 100
    : ((last.close - detectionPrice) / detectionPrice) * 100;
  let maePct = 0;
  let mfePct = 0;
  for (const candle of future) {
    if (direction === "bearish") {
      maePct = Math.max(maePct, ((candle.high - detectionPrice) / detectionPrice) * 100);
      mfePct = Math.max(mfePct, ((detectionPrice - candle.low) / detectionPrice) * 100);
    } else {
      maePct = Math.max(maePct, ((detectionPrice - candle.low) / detectionPrice) * 100);
      mfePct = Math.max(mfePct, ((candle.high - detectionPrice) / detectionPrice) * 100);
    }
  }
  const costPct = (TRADER_SCANNER_CALIBRATION_COST_BPS + TRADER_SCANNER_CALIBRATION_SLIPPAGE_BPS) / 100;
  return { subsequentMovePct, maePct, mfePct, netMovePct: subsequentMovePct - costPct };
}

function metricsFor(rows: readonly MetricRow[]): TraderScannerReliabilityMetrics {
  const labeled = rows.filter((row) => row.outcome !== "insufficient_followthrough");
  const invalidated = rows.filter((row) => row.outcome === "invalidated").length;
  return {
    detections: rows.length,
    continued: rows.filter((row) => row.outcome === "continued").length,
    invalidated,
    unconfirmed: rows.filter((row) => row.outcome === "unconfirmed").length,
    insufficientFollowthrough: rows.filter((row) => row.outcome === "insufficient_followthrough").length,
    labeledSample: labeled.length,
    invalidatedOutcomeRate: labeled.length === 0 ? null : invalidated / labeled.length,
    averageSubsequentMovePct: mean(rows.map((row) => row.subsequentMovePct)),
    averageMaePct: mean(rows.map((row) => row.maePct)),
    averageMfePct: mean(rows.map((row) => row.mfePct)),
    averageNetMovePct: mean(rows.map((row) => row.netMovePct)),
  };
}

function mean(values: readonly (number | null)[]): number | null {
  const present = values.filter((value): value is number => value !== null);
  if (present.length === 0) return null;
  return present.reduce((sum, value) => sum + value, 0) / present.length;
}

function emptyCounts(): Record<TraderScannerSetupType, number> {
  return { breakout: 0, bull_flag: 0, bear_flag: 0, oversold_bounce: 0 };
}

function emptyRejects(): Record<TraderScannerSetupType, Record<string, number>> {
  return { breakout: {}, bull_flag: {}, bear_flag: {}, oversold_bounce: {} };
}

function emptyCalibration(status: "unavailable", reason: string): TraderScannerCalibration {
  const empty = metricsFor([]);
  return {
    status,
    reason,
    experimental: EXPERIMENTAL_TRADER_SCANNER_CONFIG,
    productionRules: DEFAULT_TRADER_SCANNER_RULES,
    lookAheadUsed: false,
    followthroughBars: TRADER_SCANNER_REPLAY_FOLLOWTHROUGH_BARS,
    costAssumptionBps: TRADER_SCANNER_CALIBRATION_COST_BPS,
    slippageAssumptionBps: TRADER_SCANNER_CALIBRATION_SLIPPAGE_BPS,
    sample: {
      symbols: 0,
      completedBarsMin: null,
      evaluatedCloses: 0,
      trainEndUtc: null,
      validationEndUtc: null,
      testEndUtc: null,
    },
    strategies: TRADER_SCANNER_SETUPS.map((setupType) => ({
      setupType,
      baseline: empty,
      experimental: empty,
      baselineCurrentMatches: 0,
      experimentalCurrentMatches: 0,
      baselineRejectionReasons: {},
      experimentalRejectionReasons: {},
    })),
    splits: {
      train: { baseline: empty, experimental: empty },
      validation: { baseline: empty, experimental: empty },
      test: { baseline: empty, experimental: empty },
    },
    note: "Calibration uses completed candles only. Experimental results are isolated and are not production signals. Invalidated-outcome rates are not win rates.",
  };
}
