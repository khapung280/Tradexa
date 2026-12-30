import type { TraderScannerRules } from "../config.js";
import { scoreTraderScannerConditions } from "../scoring.js";
import type { TraderScannerCandle, TraderScannerCondition, TraderScannerDirection } from "../types.js";

const CONDITIONS: readonly TraderScannerCondition[] = [
  { id: "impulse", label: "A prior directional impulse meets the configured minimum move.", weight: 25 },
  { id: "flag_range", label: "The later candles form a defined consolidation range.", weight: 25 },
  { id: "retrace", label: "The flag retraces against the impulse without fully reversing it.", weight: 20 },
  { id: "continuation", label: "The latest completed close breaks the flag in the impulse direction.", weight: 20 },
  { id: "invalidation", label: "Invalidation is the opposite side of the flag range.", weight: 10 },
];

export type FlagDetection =
  | {
      readonly matched: true;
      readonly direction: TraderScannerDirection;
      readonly detectionPrice: number;
      readonly invalidationLevel: number;
      readonly setupScore: number;
      readonly conditionsSatisfied: readonly string[];
      readonly conditionsMissing: readonly string[];
    }
  | { readonly matched: false; readonly reason: string };

export function detectBullFlag(candles: readonly TraderScannerCandle[], rules: TraderScannerRules): FlagDetection {
  return detectFlag(candles, rules, "bullish");
}

export function detectBearFlag(candles: readonly TraderScannerCandle[], rules: TraderScannerRules): FlagDetection {
  return detectFlag(candles, rules, "bearish");
}

function detectFlag(
  candles: readonly TraderScannerCandle[],
  rules: TraderScannerRules,
  direction: TraderScannerDirection,
): FlagDetection {
  const needed = rules.flagPoleBars + rules.flagBars;
  if (candles.length < needed) {
    return { matched: false, reason: "insufficient_history" };
  }
  const window = candles.slice(-needed);
  const pole = window.slice(0, rules.flagPoleBars);
  const flag = window.slice(rules.flagPoleBars);
  const poleStart = pole[0];
  const poleEnd = pole[pole.length - 1];
  const latest = flag[flag.length - 1];
  if (poleStart === undefined || poleEnd === undefined || latest === undefined || !(poleStart.close > 0) || !(latest.close > 0)) {
    return { matched: false, reason: "insufficient_history" };
  }
  const impulsePct = ((poleEnd.close - poleStart.close) / poleStart.close) * 100;
  if (direction === "bullish" && !(impulsePct >= rules.flagMinImpulsePct)) {
    return { matched: false, reason: "impulse_too_weak" };
  }
  if (direction === "bearish" && !(impulsePct <= -rules.flagMinImpulsePct)) {
    return { matched: false, reason: "impulse_too_weak" };
  }
  const priorFlag = flag.slice(0, -1);
  if (priorFlag.length === 0) {
    return { matched: false, reason: "insufficient_history" };
  }
  const flagHigh = Math.max(...flag.map((candle) => candle.high));
  const flagLow = Math.min(...flag.map((candle) => candle.low));
  const priorHigh = Math.max(...priorFlag.map((candle) => candle.high));
  const priorLow = Math.min(...priorFlag.map((candle) => candle.low));
  const flagRangePct = ((flagHigh - flagLow) / latest.close) * 100;
  if (!(flagRangePct <= rules.flagMaxRangePct) || !(flagHigh > flagLow)) {
    return { matched: false, reason: "flag_range_invalid" };
  }
  const poleMove = Math.abs(poleEnd.close - poleStart.close);
  const retrace = direction === "bullish" ? poleEnd.close - flagLow : flagHigh - poleEnd.close;
  const retracePct = poleMove > 0 ? (retrace / poleMove) * 100 : 100;
  if (!(retracePct >= 0) || retracePct > rules.flagMaxRetracePct) {
    return { matched: false, reason: "flag_retrace_invalid" };
  }
  if (direction === "bullish" && !(flagLow > poleStart.close)) {
    return { matched: false, reason: "flag_reversed_impulse" };
  }
  if (direction === "bearish" && !(flagHigh < poleStart.close)) {
    return { matched: false, reason: "flag_reversed_impulse" };
  }
  const satisfied = new Set<string>(["impulse", "flag_range", "retrace", "invalidation"]);
  const continuation = direction === "bullish" ? latest.close > priorHigh : latest.close < priorLow;
  if (continuation) satisfied.add("continuation");
  const scored = scoreTraderScannerConditions(CONDITIONS, satisfied);
  return {
    matched: true,
    direction,
    detectionPrice: latest.close,
    invalidationLevel: direction === "bullish" ? flagLow : flagHigh,
    setupScore: scored.setupScore,
    conditionsSatisfied: scored.conditionsSatisfied,
    conditionsMissing: scored.conditionsMissing,
  };
}
