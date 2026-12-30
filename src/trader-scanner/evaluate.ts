import { rsi } from "../analysis/indicators.js";
import { DEFAULT_TRADER_SCANNER_RULES, type TraderScannerRules } from "./config.js";
import { volumeAvailable } from "./candles.js";
import { scoreTraderScannerConditions } from "./scoring.js";
import { detectBreakout } from "./strategies/breakout.js";
import { detectBearFlag, detectBullFlag } from "./strategies/flag.js";
import { detectOversoldBounce } from "./strategies/oversoldBounce.js";
import type {
  TraderScannerCandle,
  TraderScannerCondition,
  TraderScannerDirection,
  TraderScannerSetupType,
} from "./types.js";

const BREAKOUT_CONDITIONS: readonly TraderScannerCondition[] = [
  { id: "resistance", label: "Resistance is the highest high of the previous completed lookback candles.", weight: 20 },
  { id: "close_above", label: "The latest completed close is strictly above resistance.", weight: 30 },
  { id: "relative_volume", label: "Latest volume is at least the configured relative-volume multiple of the lookback average.", weight: 25 },
  { id: "strength", label: "Breakout strength is positive versus resistance.", weight: 15 },
  { id: "invalidation", label: "Invalidation is the resistance level.", weight: 10 },
];

const FLAG_CONDITIONS: readonly TraderScannerCondition[] = [
  { id: "impulse", label: "A prior directional impulse meets the configured minimum move.", weight: 25 },
  { id: "flag_range", label: "The later candles form a defined consolidation range.", weight: 25 },
  { id: "retrace", label: "The flag retraces against the impulse without fully reversing it.", weight: 20 },
  { id: "continuation", label: "The latest completed close breaks the flag in the impulse direction.", weight: 20 },
  { id: "invalidation", label: "Invalidation is the opposite side of the flag range.", weight: 10 },
];

const BOUNCE_CONDITIONS: readonly TraderScannerCondition[] = [
  { id: "rsi_oversold", label: "Previous completed RSI(14) is strictly below the oversold threshold.", weight: 25 },
  { id: "reversal", label: "The latest completed close is strictly above the previous completed close.", weight: 30 },
  { id: "stabilization", label: "The latest candle holds the prior low or closes above its open.", weight: 20 },
  { id: "volume", label: "Latest volume is at least the recent average, when volume is available.", weight: 15 },
  { id: "not_rsi_only", label: "An RSI threshold cross alone is not treated as a bounce.", weight: 10 },
];

export type TraderScannerStrategyEvaluation = {
  readonly setupType: TraderScannerSetupType;
  readonly direction: TraderScannerDirection | null;
  readonly matched: boolean;
  readonly rejectionReason: string | null;
  readonly detectionPrice: number | null;
  readonly invalidationLevel: number | null;
  readonly setupScore: number | null;
  readonly conditionsSatisfied: readonly string[];
  readonly conditionsMissing: readonly string[];
  readonly limitations: readonly string[];
};

export function evaluateTraderScannerStrategies(
  candles: readonly TraderScannerCandle[],
  rules: TraderScannerRules = DEFAULT_TRADER_SCANNER_RULES,
): readonly TraderScannerStrategyEvaluation[] {
  const breakout = detectBreakout(candles, rules);
  const bull = detectBullFlag(candles, rules);
  const bear = detectBearFlag(candles, rules);
  const bounce = detectOversoldBounce(candles, rules);
  return [
    breakout.matched
      ? matched("breakout", "bullish", breakout)
      : rejected("breakout", "bullish", breakout.reason, explainBreakout(candles, rules)),
    bull.matched
      ? matched("bull_flag", "bullish", bull)
      : rejected("bull_flag", "bullish", bull.reason, explainFlag(candles, rules, "bullish")),
    bear.matched
      ? matched("bear_flag", "bearish", bear)
      : rejected("bear_flag", "bearish", bear.reason, explainFlag(candles, rules, "bearish")),
    bounce.matched
      ? matched("oversold_bounce", "bullish", bounce)
      : rejected("oversold_bounce", "bullish", bounce.reason, explainBounce(candles, rules)),
  ];
}

function matched(
  setupType: TraderScannerSetupType,
  direction: TraderScannerDirection,
  detection: {
    readonly detectionPrice: number;
    readonly invalidationLevel: number;
    readonly setupScore: number;
    readonly conditionsSatisfied: readonly string[];
    readonly conditionsMissing: readonly string[];
    readonly limitations?: readonly string[];
  },
): TraderScannerStrategyEvaluation {
  return {
    setupType,
    direction,
    matched: true,
    rejectionReason: null,
    detectionPrice: detection.detectionPrice,
    invalidationLevel: detection.invalidationLevel,
    setupScore: detection.setupScore,
    conditionsSatisfied: detection.conditionsSatisfied,
    conditionsMissing: detection.conditionsMissing,
    limitations: detection.limitations ?? [],
  };
}

function rejected(
  setupType: TraderScannerSetupType,
  direction: TraderScannerDirection,
  reason: string,
  explanation: {
    readonly detectionPrice: number | null;
    readonly invalidationLevel: number | null;
    readonly setupScore: number | null;
    readonly conditionsSatisfied: readonly string[];
    readonly conditionsMissing: readonly string[];
    readonly limitations: readonly string[];
  },
): TraderScannerStrategyEvaluation {
  return {
    setupType,
    direction,
    matched: false,
    rejectionReason: reason,
    detectionPrice: explanation.detectionPrice,
    invalidationLevel: explanation.invalidationLevel,
    setupScore: explanation.setupScore,
    conditionsSatisfied: explanation.conditionsSatisfied,
    conditionsMissing: explanation.conditionsMissing,
    limitations: explanation.limitations,
  };
}

function explainBreakout(candles: readonly TraderScannerCandle[], rules: TraderScannerRules) {
  const latest = candles[candles.length - 1];
  if (candles.length < rules.breakoutLookback + 1 || latest === undefined) {
    return emptyExplanation(BREAKOUT_CONDITIONS, ["History was shorter than the breakout lookback."]);
  }
  const lookback = candles.slice(-(rules.breakoutLookback + 1), -1);
  if (lookback.length !== rules.breakoutLookback) {
    return emptyExplanation(BREAKOUT_CONDITIONS, ["History was shorter than the breakout lookback."]);
  }
  const resistance = Math.max(...lookback.map((candle) => candle.high));
  const satisfied = new Set<string>();
  const limitations: string[] = [];
  if (resistance > 0) {
    satisfied.add("resistance");
    satisfied.add("invalidation");
  }
  if (latest.close > resistance) {
    satisfied.add("close_above");
    satisfied.add("strength");
  }
  const volumes = lookback.map((candle) => candle.volume).filter((volume): volume is number => volume !== null && Number.isFinite(volume) && volume > 0);
  if (!volumeAvailable(latest) || volumes.length !== lookback.length) {
    limitations.push("Volume was missing or incomplete. Relative-volume confirmation was not assumed.");
  } else {
    const average = volumes.reduce((sum, volume) => sum + volume, 0) / volumes.length;
    const relative = average > 0 ? (latest.volume ?? 0) / average : 0;
    if (relative >= rules.breakoutRelativeVolume) satisfied.add("relative_volume");
  }
  const scored = scoreTraderScannerConditions(BREAKOUT_CONDITIONS, satisfied);
  return {
    detectionPrice: latest.close,
    invalidationLevel: resistance > 0 ? resistance : null,
    setupScore: scored.setupScore,
    conditionsSatisfied: scored.conditionsSatisfied,
    conditionsMissing: scored.conditionsMissing,
    limitations,
  };
}

function explainFlag(
  candles: readonly TraderScannerCandle[],
  rules: TraderScannerRules,
  direction: TraderScannerDirection,
) {
  const needed = rules.flagPoleBars + rules.flagBars;
  if (candles.length < needed) {
    return emptyExplanation(FLAG_CONDITIONS, ["History was shorter than the flag window."]);
  }
  const window = candles.slice(-needed);
  const pole = window.slice(0, rules.flagPoleBars);
  const flag = window.slice(rules.flagPoleBars);
  const poleStart = pole[0];
  const poleEnd = pole[pole.length - 1];
  const latest = flag[flag.length - 1];
  if (poleStart === undefined || poleEnd === undefined || latest === undefined || !(poleStart.close > 0) || !(latest.close > 0)) {
    return emptyExplanation(FLAG_CONDITIONS, ["History was shorter than the flag window."]);
  }
  const impulsePct = ((poleEnd.close - poleStart.close) / poleStart.close) * 100;
  const priorFlag = flag.slice(0, -1);
  const flagHigh = Math.max(...flag.map((candle) => candle.high));
  const flagLow = Math.min(...flag.map((candle) => candle.low));
  const priorHigh = priorFlag.length === 0 ? flagHigh : Math.max(...priorFlag.map((candle) => candle.high));
  const priorLow = priorFlag.length === 0 ? flagLow : Math.min(...priorFlag.map((candle) => candle.low));
  const flagRangePct = ((flagHigh - flagLow) / latest.close) * 100;
  const poleMove = Math.abs(poleEnd.close - poleStart.close);
  const retrace = direction === "bullish" ? poleEnd.close - flagLow : flagHigh - poleEnd.close;
  const retracePct = poleMove > 0 ? (retrace / poleMove) * 100 : 100;
  const satisfied = new Set<string>();
  if (direction === "bullish" ? impulsePct >= rules.flagMinImpulsePct : impulsePct <= -rules.flagMinImpulsePct) {
    satisfied.add("impulse");
  }
  if (flagRangePct <= rules.flagMaxRangePct && flagHigh > flagLow) satisfied.add("flag_range");
  const reversed = direction === "bullish" ? !(flagLow > poleStart.close) : !(flagHigh < poleStart.close);
  if (retracePct >= 0 && retracePct <= rules.flagMaxRetracePct && !reversed) satisfied.add("retrace");
  const continuation = direction === "bullish" ? latest.close > priorHigh : latest.close < priorLow;
  if (continuation) satisfied.add("continuation");
  if (flagHigh > flagLow) satisfied.add("invalidation");
  const scored = scoreTraderScannerConditions(FLAG_CONDITIONS, satisfied);
  return {
    detectionPrice: latest.close,
    invalidationLevel: flagHigh > flagLow ? (direction === "bullish" ? flagLow : flagHigh) : null,
    setupScore: scored.setupScore,
    conditionsSatisfied: scored.conditionsSatisfied,
    conditionsMissing: scored.conditionsMissing,
    limitations: continuation ? [] : ["Continuation was not confirmed on the latest completed close."],
  };
}

function explainBounce(candles: readonly TraderScannerCandle[], rules: TraderScannerRules) {
  const latest = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  if (candles.length < rules.rsiPeriod + 2 || latest === undefined || previous === undefined) {
    return emptyExplanation(BOUNCE_CONDITIONS, ["History was shorter than the RSI warm-up."]);
  }
  const series = rsi(candles.map((candle) => candle.close), rules.rsiPeriod);
  const previousRsi = series[series.length - 2];
  const satisfied = new Set<string>();
  const limitations: string[] = [];
  if (previousRsi !== undefined && previousRsi !== null && previousRsi < rules.rsiOversold) {
    satisfied.add("rsi_oversold");
  }
  if (latest.close > previous.close) satisfied.add("reversal");
  if (latest.low >= previous.low || latest.close > latest.open) satisfied.add("stabilization");
  if (satisfied.has("rsi_oversold") && satisfied.has("reversal")) satisfied.add("not_rsi_only");
  const recent = candles.slice(-6, -1);
  if (!volumeAvailable(latest) || recent.some((candle) => !volumeAvailable(candle))) {
    limitations.push("Volume was missing. Volume confirmation was not assumed.");
  } else {
    const average = recent.reduce((sum, candle) => sum + (candle.volume ?? 0), 0) / recent.length;
    if ((latest.volume ?? 0) >= average) satisfied.add("volume");
  }
  const scored = scoreTraderScannerConditions(BOUNCE_CONDITIONS, satisfied);
  return {
    detectionPrice: latest.close,
    invalidationLevel: Math.min(latest.low, previous.low),
    setupScore: scored.setupScore,
    conditionsSatisfied: scored.conditionsSatisfied,
    conditionsMissing: scored.conditionsMissing,
    limitations,
  };
}

function emptyExplanation(conditions: readonly TraderScannerCondition[], limitations: readonly string[]) {
  const scored = scoreTraderScannerConditions(conditions, new Set());
  return {
    detectionPrice: null,
    invalidationLevel: null,
    setupScore: scored.setupScore,
    conditionsSatisfied: scored.conditionsSatisfied,
    conditionsMissing: scored.conditionsMissing,
    limitations,
  };
}
