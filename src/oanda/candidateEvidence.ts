import { crossoverFromDiffs } from "../analysis/indicators.js";
import { listStrategies } from "../backtest/strategies.js";
import type { StrategyBar } from "../backtest/types.js";
import { candleValueIssue } from "../jforex/liveCandles.js";
import {
  aggregateOandaStrategyDecisions,
  type OandaAggregateDecision,
  type OandaDecisionProvenance,
  type OandaDecisionStatus,
  type OandaStrategyDecision,
} from "./decisionAggregate.js";

export type EvidenceStatus = "EVIDENCE_VALID" | "EVIDENCE_INVALID" | "EVIDENCE_INCOMPLETE" | "NOT_APPLICABLE";

export type TrendClass = "CONTINUOUS_TREND_BUY" | "CONTINUOUS_TREND_SELL" | "NO_TREND_SIGNAL";

export type OandaIndicatorEvidence = {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly ema20: number | null;
  readonly ema50: number | null;
  readonly ema200: number | null;
  readonly previousEma20: number | null;
  readonly previousEma50: number | null;
  readonly previousEma200: number | null;
  readonly previousClose: number | null;
  readonly rsi14: number | null;
  readonly previousRsi14: number | null;
  readonly macd: number | null;
  readonly macdSignal: number | null;
  readonly previousMacd: number | null;
  readonly previousMacdSignal: number | null;
};

export type EvidencedStrategyDecision = OandaStrategyDecision & {
  readonly indicators: OandaIndicatorEvidence;
};

export type OandaEvidenceReport = {
  readonly classifier: OandaAggregateDecision;
  readonly status: OandaDecisionStatus;
  readonly evidenceStatus: EvidenceStatus;
  readonly reason: string;
  readonly uniqueStrategies: readonly string[];
  readonly trend: { readonly H1: TrendClass; readonly H4: TrendClass };
  readonly ordersEnabled: false;
  readonly signalEligible: false;
  readonly activeProvider: "jforex";
  readonly cutover: "not_approved";
};

const STRATEGIES = listStrategies();

/** Replays the existing strategy function. It does not recompute indicators or place an order. */
export function validateOandaCandidateEvidence(input: {
  provenance: OandaDecisionProvenance;
  hourlyStatus: "valid" | string;
  fourHourStatus: "valid" | string;
  decisions: readonly EvidencedStrategyDecision[];
}): OandaEvidenceReport {
  const classifier = aggregateOandaStrategyDecisions(input);
  const trend = {
    H1: trendClass(input.decisions.find((item) => item.timeframe === "H1" && item.strategyId === "EMA_TREND")),
    H4: trendClass(input.decisions.find((item) => item.timeframe === "H4" && item.strategyId === "EMA_TREND")),
  };
  if (classifier.reason === "invalid_provenance" || classifier.reason === "incomplete_decisions") {
    return report(classifier, classifier.status, classifier.reason === "invalid_provenance" ? "EVIDENCE_INVALID" : "EVIDENCE_INCOMPLETE", classifier.reason, trend);
  }
  const failure = evidenceFailure(input.decisions);
  if (failure !== null) {
    return report(classifier, "NOT_EVALUATED", failure.status, failure.reason, trend);
  }
  return report(classifier, classifier.status, "EVIDENCE_VALID", classifier.reason, trend);
}

export function trendClass(decision: EvidencedStrategyDecision | undefined): TrendClass {
  if (decision === undefined || !finiteEvidence(decision.indicators)) return "NO_TREND_SIGNAL";
  const { ema20, ema50, ema200, close } = decision.indicators;
  if (ema20 === null || ema50 === null || ema200 === null) return "NO_TREND_SIGNAL";
  if (ema20 > ema50 && ema50 > ema200 && close > ema20) return "CONTINUOUS_TREND_BUY";
  if (ema20 < ema50 && ema50 < ema200 && close < ema20) return "CONTINUOUS_TREND_SELL";
  return "NO_TREND_SIGNAL";
}

function evidenceFailure(decisions: readonly EvidencedStrategyDecision[]): { status: EvidenceStatus; reason: string } | null {
  for (const decision of decisions) {
    if (!Number.isFinite(Date.parse(decision.candleTimeUtc))) {
      return { status: "EVIDENCE_INCOMPLETE", reason: "invalid_timestamp" };
    }
    if (!finiteEvidence(decision.indicators)) {
      return { status: "EVIDENCE_INVALID", reason: "non_finite_indicator" };
    }
    if (candleValueIssue({
      timeMs: Date.parse(decision.candleTimeUtc),
      open: decision.indicators.open,
      high: decision.indicators.high,
      low: decision.indicators.low,
      close: decision.indicators.close,
      volume: decision.indicators.volume,
    }) !== "ok") {
      return { status: "EVIDENCE_INVALID", reason: "invalid_ohlc" };
    }
    const strategy = STRATEGIES.find((item) => item.id === decision.strategyId);
    if (strategy === undefined) {
      return { status: "EVIDENCE_INVALID", reason: "unknown_strategy" };
    }
    const replay = strategy.onBar(barFrom(decision), "flat");
    if (replay !== decision.decision) {
      return { status: "EVIDENCE_INVALID", reason: "decision_mismatch" };
    }
  }
  return null;
}

function barFrom(decision: EvidencedStrategyDecision): StrategyBar {
  const values = decision.indicators;
  return {
    index: 0,
    timeMs: Date.parse(decision.candleTimeUtc),
    open: values.open,
    high: values.high,
    low: values.low,
    close: values.close,
    ema20: values.ema20,
    ema50: values.ema50,
    ema200: values.ema200,
    previousEma20: values.previousEma20,
    previousEma50: values.previousEma50,
    previousEma200: values.previousEma200,
    rsi14: values.rsi14,
    previousRsi14: values.previousRsi14,
    macd: values.macd,
    macdSignal: values.macdSignal,
    previousMacd: values.previousMacd,
    previousMacdSignal: values.previousMacdSignal,
    previousClose: values.previousClose,
  };
}

function finiteEvidence(values: OandaIndicatorEvidence): boolean {
  const numbers = [
    values.open, values.high, values.low, values.close, values.volume,
    values.ema20, values.ema50, values.ema200, values.previousEma20, values.previousEma50, values.previousEma200,
    values.previousClose, values.rsi14, values.previousRsi14, values.macd, values.macdSignal,
    values.previousMacd, values.previousMacdSignal,
  ];
  return numbers.every((value) => value === null || Number.isFinite(value));
}

export function emaCrossoverDirection(values: OandaIndicatorEvidence): "bullish" | "bearish" | "none" | "incomplete" {
  if (values.ema20 === null || values.ema50 === null || values.previousEma20 === null || values.previousEma50 === null) {
    return "incomplete";
  }
  return crossoverFromDiffs(values.previousEma20 - values.previousEma50, values.ema20 - values.ema50);
}

function report(
  classifier: OandaAggregateDecision,
  status: OandaDecisionStatus,
  evidenceStatus: EvidenceStatus,
  reason: string,
  trend: { H1: TrendClass; H4: TrendClass },
): OandaEvidenceReport {
  return {
    classifier,
    status,
    evidenceStatus,
    reason,
    uniqueStrategies: [...new Set([...classifier.buyStrategies, ...classifier.sellStrategies])],
    trend,
    ordersEnabled: false,
    signalEligible: false,
    activeProvider: "jforex",
    cutover: "not_approved",
  };
}
