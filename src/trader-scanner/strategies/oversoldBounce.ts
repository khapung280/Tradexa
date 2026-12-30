import { rsi } from "../../analysis/indicators.js";
import type { TraderScannerRules } from "../config.js";
import { volumeAvailable } from "../candles.js";
import { scoreTraderScannerConditions } from "../scoring.js";
import type { TraderScannerCandle, TraderScannerCondition } from "../types.js";

const CONDITIONS: readonly TraderScannerCondition[] = [
  { id: "rsi_oversold", label: "Previous completed RSI(14) is strictly below the oversold threshold.", weight: 25 },
  { id: "reversal", label: "The latest completed close is strictly above the previous completed close.", weight: 30 },
  { id: "stabilization", label: "The latest candle holds the prior low or closes above its open.", weight: 20 },
  { id: "volume", label: "Latest volume is at least the recent average, when volume is available.", weight: 15 },
  { id: "not_rsi_only", label: "An RSI threshold cross alone is not treated as a bounce.", weight: 10 },
];

export type OversoldBounceDetection =
  | {
      readonly matched: true;
      readonly detectionPrice: number;
      readonly invalidationLevel: number;
      readonly setupScore: number;
      readonly conditionsSatisfied: readonly string[];
      readonly conditionsMissing: readonly string[];
      readonly limitations: readonly string[];
    }
  | { readonly matched: false; readonly reason: string };

export function detectOversoldBounce(candles: readonly TraderScannerCandle[], rules: TraderScannerRules): OversoldBounceDetection {
  if (candles.length < rules.rsiPeriod + 2) {
    return { matched: false, reason: "insufficient_history" };
  }
  const closes = candles.map((candle) => candle.close);
  const series = rsi(closes, rules.rsiPeriod);
  const latest = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  const previousRsi = series[series.length - 2];
  if (latest === undefined || previous === undefined || previousRsi === undefined || previousRsi === null) {
    return { matched: false, reason: "insufficient_history" };
  }
  if (!(previousRsi < rules.rsiOversold)) {
    return { matched: false, reason: "rsi_not_oversold" };
  }
  if (!(latest.close > previous.close)) {
    return { matched: false, reason: "falling_without_reversal" };
  }
  const stabilized = latest.low >= previous.low || latest.close > latest.open;
  if (!stabilized) {
    return { matched: false, reason: "no_stabilization" };
  }
  const satisfied = new Set<string>(["rsi_oversold", "reversal", "stabilization", "not_rsi_only"]);
  const limitations: string[] = [];
  const recent = candles.slice(-6, -1);
  if (!volumeAvailable(latest) || recent.some((candle) => !volumeAvailable(candle))) {
    limitations.push("Volume was missing. Volume confirmation was not assumed.");
  } else {
    const average = recent.reduce((sum, candle) => sum + (candle.volume ?? 0), 0) / recent.length;
    if ((latest.volume ?? 0) >= average) satisfied.add("volume");
  }
  const scored = scoreTraderScannerConditions(CONDITIONS, satisfied);
  return {
    matched: true,
    detectionPrice: latest.close,
    invalidationLevel: Math.min(latest.low, previous.low),
    setupScore: scored.setupScore,
    conditionsSatisfied: scored.conditionsSatisfied,
    conditionsMissing: scored.conditionsMissing,
    limitations,
  };
}
