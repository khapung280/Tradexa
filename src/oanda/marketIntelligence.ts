import { atr, atrVolatility, ema, rsi } from "../analysis/indicators.js";
import { candleAgeMs, DEFAULT_LIVE_MAX_AGE_MS } from "../decision/freshness.js";
import type { EvidenceStatus } from "./candidateEvidence.js";

const CLOSED = {
  ordersEnabled: false as const,
  orderAuthorized: false as const,
  executionAvailable: false as const,
  liveTrading: false as const,
  signalEligible: false as const,
  signalAuthorized: false as const,
  activeProvider: "jforex" as const,
  cutover: "not_approved" as const,
  canAuthorizeOrder: false as const,
};

const MINIMUM_BARS = 200;

export type MarketDirection = "up" | "down" | "flat" | "insufficient";
export type MarketRegime = "trending" | "ranging" | "mixed" | "insufficient";
export type VolatilityClass = "high" | "low" | "normal" | "unavailable";
export type MomentumClass = "positive" | "negative" | "neutral" | "insufficient";
export type FreshnessClass = "fresh" | "stale" | "incomplete" | "insufficient";

export type IntelligenceCandle = {
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
};

export type TimeframeIntelligence = {
  readonly direction: MarketDirection;
  readonly regime: MarketRegime;
  readonly volatility: VolatilityClass;
  readonly momentum: MomentumClass;
  readonly emaAligned: boolean | null;
  readonly freshness: FreshnessClass;
};

export type SignalQuality = {
  readonly kind: "signal_quality";
  readonly notAProbability: true;
  readonly scale: "0_to_100_unscaled";
  readonly score: number | null;
  readonly status: "assessed" | "reduced" | "blocked" | "unavailable";
  readonly confirmationBlockedBecause: readonly string[];
};

export type StrategyContext = {
  readonly strategyId: string;
  readonly timeframe: "H1" | "H4";
  readonly decision: string;
};

export type OandaIntelligenceSection = typeof CLOSED & {
  readonly available: boolean;
  readonly reason: string | null;
  readonly regime: MarketRegime | null;
  readonly h1: TimeframeIntelligence | null;
  readonly h4: TimeframeIntelligence | null;
  readonly timeframeTrend: "agreement" | "disagreement" | "mixed" | "insufficient" | null;
  readonly strategyDecisions: readonly StrategyContext[];
  readonly quality: SignalQuality | null;
  readonly summary: string;
  readonly limitations: readonly string[];
};

/** Describes completed candles. It does not create strategy entries or authorize an order. */
export function assessOandaMarketIntelligence(input: {
  h1: readonly IntelligenceCandle[];
  h4: readonly IntelligenceCandle[];
  nowMs: number;
  evidenceStatus: EvidenceStatus;
  classifierVerdict: string | null;
  classifierReason: string;
  decisions: readonly StrategyContext[];
}): OandaIntelligenceSection {
  const h1 = describeTimeframe(input.h1, 3_600_000, input.nowMs);
  const h4 = describeTimeframe(input.h4, 14_400_000, input.nowMs);
  const timeframeTrend = compareDirections(h1.direction, h4.direction);
  const regime = combinedRegime(h1, h4);
  const quality = assessSignalQuality({
    h1,
    h4,
    timeframeTrend,
    evidenceStatus: input.evidenceStatus,
    classifierVerdict: input.classifierVerdict,
    classifierReason: input.classifierReason,
  });
  return {
    ...CLOSED,
    available: true,
    reason: null,
    regime,
    h1,
    h4,
    timeframeTrend,
    strategyDecisions: input.decisions.map((item) => ({ ...item })),
    quality,
    summary: explainIntelligence({ h1, h4, timeframeTrend, regime, quality, classifierVerdict: input.classifierVerdict, classifierReason: input.classifierReason }),
    limitations: limitations(h1, h4, input.evidenceStatus, quality),
  };
}

export function unavailableOandaIntelligence(reason: string): OandaIntelligenceSection {
  return {
    ...CLOSED,
    available: false,
    reason,
    regime: null,
    h1: null,
    h4: null,
    timeframeTrend: null,
    strategyDecisions: [],
    quality: {
      kind: "signal_quality",
      notAProbability: true,
      scale: "0_to_100_unscaled",
      score: null,
      status: "unavailable",
      confirmationBlockedBecause: [reason],
    },
    summary: "Market intelligence is unavailable. Existing strategy calculations are unchanged.",
    limitations: [reason],
  };
}

export function describeTimeframe(candles: readonly IntelligenceCandle[], durationMs: number, nowMs: number): TimeframeIntelligence {
  const latest = candles[candles.length - 1];
  if (latest === undefined || candles.length < MINIMUM_BARS || candles.some((candle) => !finiteBar(candle))) {
    return blank("insufficient");
  }
  if (latest.timeMs + durationMs > nowMs) return blank("incomplete");
  const age = candleAgeMs(nowMs, latest.timeMs + durationMs);
  const freshness: TimeframeIntelligence["freshness"] = age === null || age > DEFAULT_LIVE_MAX_AGE_MS ? "stale" : "fresh";
  const closes = candles.map((candle) => candle.close);
  const ema20 = ema(closes, 20).at(-1) ?? null;
  const ema50 = ema(closes, 50).at(-1) ?? null;
  const ema200 = ema(closes, 200).at(-1) ?? null;
  const rsiValues = rsi(closes, 14);
  const volatility = mapVolatility(atrVolatility(atr(candles, 14)));
  if (ema20 === null || ema50 === null || ema200 === null) {
    return { ...blank(freshness), volatility };
  }
  const up = ema20 > ema50 && ema50 > ema200 && latest.close > ema20;
  const down = ema20 < ema50 && ema50 < ema200 && latest.close < ema20;
  const direction = up ? "up" : down ? "down" : "flat";
  return {
    direction,
    regime: direction === "flat" ? "ranging" : "trending",
    volatility,
    momentum: momentum(rsiValues.at(-1) ?? null, rsiValues.at(-2) ?? null),
    emaAligned: direction === "up" || direction === "down",
    freshness,
  };
}

export function assessSignalQuality(input: {
  h1: TimeframeIntelligence;
  h4: TimeframeIntelligence;
  timeframeTrend: "agreement" | "disagreement" | "mixed" | "insufficient";
  evidenceStatus: EvidenceStatus;
  classifierVerdict: string | null;
  classifierReason: string;
}): SignalQuality {
  const blocked: string[] = [];
  if (input.evidenceStatus === "EVIDENCE_INVALID") blocked.push("invalid_evidence");
  if (input.h1.freshness === "incomplete" || input.h4.freshness === "incomplete") blocked.push("incomplete_candle");
  if (input.h1.freshness === "stale" || input.h4.freshness === "stale") blocked.push("stale_data");
  if (input.h1.freshness === "insufficient" || input.h4.freshness === "insufficient" || input.timeframeTrend === "insufficient") {
    blocked.push("insufficient_data");
  }
  if (blocked.length > 0) {
    const status = blocked.every((reason) => reason === "insufficient_data") ? "unavailable" : "blocked";
    return { kind: "signal_quality", notAProbability: true, scale: "0_to_100_unscaled", score: null, status, confirmationBlockedBecause: blocked };
  }
  let score = 20 + 15;
  score += input.timeframeTrend === "agreement" ? 20 : input.timeframeTrend === "mixed" ? 10 : 0;
  score += input.h1.regime === input.h4.regime ? 20 : 10;
  score += input.h1.volatility !== "unavailable" && input.h4.volatility !== "unavailable" ? 10 : 0;
  const disagreement = input.classifierVerdict === "STRATEGY DISAGREEMENT" || input.classifierReason === "strategy_disagreement";
  score += disagreement ? 0 : 15;
  if (disagreement) blocked.push("strategy_disagreement");
  if (input.timeframeTrend === "disagreement") blocked.push("timeframe_disagreement");
  if (input.classifierReason === "ema_trend_only") blocked.push("ema_trend_only");
  const reduced = blocked.length > 0;
  if (reduced) score = Math.min(score, 40);
  return {
    kind: "signal_quality",
    notAProbability: true,
    scale: "0_to_100_unscaled",
    score,
    status: reduced ? "reduced" : "assessed",
    confirmationBlockedBecause: blocked,
  };
}

function explainIntelligence(input: {
  h1: TimeframeIntelligence;
  h4: TimeframeIntelligence;
  timeframeTrend: OandaIntelligenceSection["timeframeTrend"];
  regime: OandaIntelligenceSection["regime"];
  quality: SignalQuality;
  classifierVerdict: string | null;
  classifierReason: string;
}): string {
  return [
    `Market regime is ${input.regime ?? "insufficient"}.`,
    `H1 direction is ${input.h1.direction} and H4 direction is ${input.h4.direction}.`,
    `Timeframe trend is ${input.timeframeTrend ?? "insufficient"}.`,
    `The existing classifier returned ${input.classifierVerdict ?? "no verdict"} (${input.classifierReason}).`,
    `Signal quality is ${input.quality.status} and is not a probability.`,
    "This context does not create a BUY or SELL and does not authorize an order.",
  ].join(" ");
}

function compareDirections(h1: TimeframeIntelligence["direction"], h4: TimeframeIntelligence["direction"]): "agreement" | "disagreement" | "mixed" | "insufficient" {
  if (h1 === "insufficient" || h4 === "insufficient") return "insufficient";
  if (h1 === "flat" || h4 === "flat") return "mixed";
  return h1 === h4 ? "agreement" : "disagreement";
}

function combinedRegime(h1: TimeframeIntelligence, h4: TimeframeIntelligence): TimeframeIntelligence["regime"] {
  if (h1.regime === "insufficient" || h4.regime === "insufficient") return "insufficient";
  if (h1.regime === h4.regime) return h1.regime;
  return "mixed";
}

function momentum(latest: number | null, previous: number | null): TimeframeIntelligence["momentum"] {
  if (latest === null || previous === null) return "insufficient";
  if (latest > previous && latest >= 50) return "positive";
  if (latest < previous && latest <= 50) return "negative";
  return "neutral";
}

function mapVolatility(label: ReturnType<typeof atrVolatility>): TimeframeIntelligence["volatility"] {
  if (label === "elevated") return "high";
  if (label === "quiet") return "low";
  if (label === "typical") return "normal";
  return "unavailable";
}

function blank(freshness: TimeframeIntelligence["freshness"]): TimeframeIntelligence {
  return { direction: "insufficient", regime: "insufficient", volatility: "unavailable", momentum: "insufficient", emaAligned: null, freshness };
}

function finiteBar(candle: IntelligenceCandle): boolean {
  return [candle.timeMs, candle.open, candle.high, candle.low, candle.close].every((value) => Number.isFinite(value));
}

function limitations(h1: TimeframeIntelligence, h4: TimeframeIntelligence, evidence: EvidenceStatus, quality: SignalQuality): string[] {
  const notes = ["Signal quality is an unscaled context score, not a predicted win rate."];
  if (evidence !== "EVIDENCE_VALID") notes.push(`Evidence status is ${evidence}.`);
  if (h1.freshness !== "fresh" || h4.freshness !== "fresh") notes.push("One or both timeframes are not a fresh completed series.");
  if (quality.confirmationBlockedBecause.length > 0) notes.push(`Confirmation remains blocked: ${quality.confirmationBlockedBecause.join(", ")}.`);
  return notes;
}
