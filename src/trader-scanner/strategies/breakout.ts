import type { TraderScannerRules } from "../config.js";
import { volumeAvailable } from "../candles.js";
import { scoreTraderScannerConditions } from "../scoring.js";
import type { TraderScannerCandle, TraderScannerCondition } from "../types.js";

const CONDITIONS: readonly TraderScannerCondition[] = [
  { id: "resistance", label: "Resistance is the highest high of the previous completed lookback candles.", weight: 20 },
  { id: "close_above", label: "The latest completed close is strictly above resistance.", weight: 30 },
  { id: "relative_volume", label: "Latest volume is at least the configured relative-volume multiple of the lookback average.", weight: 25 },
  { id: "strength", label: "Breakout strength is positive versus resistance.", weight: 15 },
  { id: "invalidation", label: "Invalidation is the resistance level.", weight: 10 },
];

export type BreakoutDetection =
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

export function detectBreakout(candles: readonly TraderScannerCandle[], rules: TraderScannerRules): BreakoutDetection {
  if (candles.length < rules.breakoutLookback + 1) {
    return { matched: false, reason: "insufficient_history" };
  }
  const latest = candles[candles.length - 1];
  const lookback = candles.slice(-(rules.breakoutLookback + 1), -1);
  if (latest === undefined || lookback.length !== rules.breakoutLookback) {
    return { matched: false, reason: "insufficient_history" };
  }
  const resistance = Math.max(...lookback.map((candle) => candle.high));
  if (!(resistance > 0)) {
    return { matched: false, reason: "invalid_resistance" };
  }
  if (latest.high > resistance && !(latest.close > resistance)) {
    return { matched: false, reason: "false_breakout" };
  }
  if (!(latest.close > resistance)) {
    return { matched: false, reason: "no_breakout" };
  }
  const volumes = lookback.map((candle) => candle.volume).filter((volume): volume is number => volume !== null && Number.isFinite(volume) && volume > 0);
  const limitations: string[] = [];
  const satisfied = new Set<string>(["resistance", "close_above", "invalidation"]);
  if (!volumeAvailable(latest) || volumes.length !== lookback.length) {
    limitations.push("Volume was missing or incomplete. Relative-volume confirmation was not assumed.");
  } else {
    const average = volumes.reduce((sum, volume) => sum + volume, 0) / volumes.length;
    const relative = average > 0 ? (latest.volume ?? 0) / average : 0;
    if (relative >= rules.breakoutRelativeVolume) satisfied.add("relative_volume");
    else return { matched: false, reason: "relative_volume_unconfirmed" };
  }
  if (!satisfied.has("relative_volume")) {
    return { matched: false, reason: "missing_volume" };
  }
  const strength = (latest.close - resistance) / resistance;
  if (strength > 0) satisfied.add("strength");
  const scored = scoreTraderScannerConditions(CONDITIONS, satisfied);
  return {
    matched: true,
    detectionPrice: latest.close,
    invalidationLevel: resistance,
    setupScore: scored.setupScore,
    conditionsSatisfied: scored.conditionsSatisfied,
    conditionsMissing: scored.conditionsMissing,
    limitations,
  };
}
