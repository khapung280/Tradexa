import type { EvidenceStatus, EvidencedStrategyDecision, OandaEvidenceReport, TrendClass } from "./candidateEvidence.js";
import type { OandaDecisionProvenance, OandaDecisionStatus } from "./decisionAggregate.js";
import { assessOandaMarketIntelligence, unavailableOandaIntelligence, type IntelligenceCandle, type OandaIntelligenceSection } from "./marketIntelligence.js";

export type ReportDecision = "BUY" | "SELL" | "NO_SIGNAL";

export type OandaSignalReport = {
  readonly metadata: {
    readonly generatedAtUtc: string;
    readonly provider: "oanda";
    readonly environment: "practice";
    readonly instrument: "EUR_USD";
    readonly priceComponent: "bid";
    readonly source: "oanda_rest_candle";
    readonly acquisition: "historical_rest" | "forward_rest";
    readonly ledgerStatus: string;
    readonly accountFingerprintRef: string | null;
    readonly h1LatestCandleUtc: string | null;
    readonly h4LatestCandleUtc: string | null;
  };
  readonly h1: readonly ReportRow[];
  readonly h4: readonly ReportRow[];
  readonly combined: {
    readonly totalDecisions: number;
    readonly buyCount: number;
    readonly sellCount: number;
    readonly noSignalCount: number;
    readonly uniqueBuyStrategies: readonly string[];
    readonly uniqueSellStrategies: readonly string[];
    readonly uniqueStrategyCount: number;
    readonly timeframeAlignment: "agreement" | "disagreement";
    readonly classifierVerdict: string | null;
    readonly classifierReason: string;
    readonly finalStatus: OandaDecisionStatus;
    readonly evidenceStatus: EvidenceStatus;
    readonly explanation: string;
  };
  readonly intelligence: OandaIntelligenceSection;
  readonly ordersEnabled: false;
  readonly orderAuthorized: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly signalEligible: false;
  readonly activeProvider: "jforex";
  readonly cutover: "not_approved";
};

export type ReportRow = {
  readonly strategyId: string;
  readonly timeframe: "H1" | "H4";
  readonly decision: ReportDecision;
  readonly originalDecision: string;
  readonly candleTimeUtc: string;
  readonly indicators: EvidencedStrategyDecision["indicators"];
  readonly trend: TrendClass | null;
  readonly evidenceStatus: EvidenceStatus;
};

const CLOSED = {
  ordersEnabled: false,
  orderAuthorized: false,
  executionAvailable: false,
  liveTrading: false,
  signalEligible: false,
  activeProvider: "jforex",
  cutover: "not_approved",
} as const;

/** Formats an existing evidence result. It does not recalculate indicators or change decisions. */
export function buildOandaSignalReport(input: {
  generatedAtUtc: string;
  provenance: OandaDecisionProvenance & { acquisition: "historical_rest" | "forward_rest" };
  ledgerStatus: string;
  accountFingerprint: string;
  decisions: readonly EvidencedStrategyDecision[];
  evidence: OandaEvidenceReport;
  intelligence?: OandaIntelligenceSection;
  candles?: { h1: readonly IntelligenceCandle[]; h4: readonly IntelligenceCandle[]; nowMs: number };
}): OandaSignalReport {
  const decisions = input.decisions;
  const h1 = decisions.filter((item) => item.timeframe === "H1").map((item) => row(item, input.evidence));
  const h4 = decisions.filter((item) => item.timeframe === "H4").map((item) => row(item, input.evidence));
  const counts = count(decisions);
  return {
    ...CLOSED,
    metadata: {
      generatedAtUtc: input.generatedAtUtc,
      provider: "oanda",
      environment: "practice",
      instrument: "EUR_USD",
      priceComponent: "bid",
      source: "oanda_rest_candle",
      acquisition: input.provenance.acquisition,
      ledgerStatus: input.ledgerStatus,
      accountFingerprintRef: maskFingerprint(input.accountFingerprint),
      h1LatestCandleUtc: h1[0]?.candleTimeUtc ?? null,
      h4LatestCandleUtc: h4[0]?.candleTimeUtc ?? null,
    },
    h1,
    h4,
    combined: {
      ...counts,
      uniqueStrategyCount: input.evidence.uniqueStrategies.length,
      timeframeAlignment: alignment(decisions),
      classifierVerdict: input.evidence.classifier.verdict,
      classifierReason: input.evidence.classifier.reason,
      finalStatus: input.evidence.status,
      evidenceStatus: input.evidence.evidenceStatus,
      explanation: explain(input.evidence),
    },
    intelligence: attachIntelligence(input),
  };
}

function attachIntelligence(input: {
  decisions: readonly EvidencedStrategyDecision[];
  evidence: OandaEvidenceReport;
  intelligence?: OandaIntelligenceSection;
  candles?: { h1: readonly IntelligenceCandle[]; h4: readonly IntelligenceCandle[]; nowMs: number };
}): OandaIntelligenceSection {
  if (input.intelligence !== undefined) return input.intelligence;
  if (input.candles === undefined) return unavailableOandaIntelligence("not_supplied");
  try {
    return assessOandaMarketIntelligence({
      h1: input.candles.h1,
      h4: input.candles.h4,
      nowMs: input.candles.nowMs,
      evidenceStatus: input.evidence.evidenceStatus,
      classifierVerdict: input.evidence.classifier.verdict,
      classifierReason: input.evidence.classifier.reason,
      decisions: input.decisions.map((item) => ({ strategyId: item.strategyId, timeframe: item.timeframe, decision: item.decision })),
    });
  } catch {
    return unavailableOandaIntelligence("intelligence_failed");
  }
}

function row(decision: EvidencedStrategyDecision, evidence: OandaEvidenceReport): ReportRow {
  return {
    strategyId: decision.strategyId,
    timeframe: decision.timeframe,
    decision: decision.decision === "buy" ? "BUY" : decision.decision === "sell" ? "SELL" : "NO_SIGNAL",
    originalDecision: decision.decision,
    candleTimeUtc: decision.candleTimeUtc,
    indicators: decision.indicators,
    trend: decision.strategyId === "EMA_TREND" ? evidence.trend[decision.timeframe] : null,
    evidenceStatus: evidence.evidenceStatus,
  };
}

function count(decisions: readonly EvidencedStrategyDecision[]) {
  const buy = decisions.filter((item) => item.decision === "buy");
  const sell = decisions.filter((item) => item.decision === "sell");
  return {
    totalDecisions: decisions.length,
    buyCount: buy.length,
    sellCount: sell.length,
    noSignalCount: decisions.length - buy.length - sell.length,
    uniqueBuyStrategies: [...new Set(buy.map((item) => item.strategyId))],
    uniqueSellStrategies: [...new Set(sell.map((item) => item.strategyId))],
  };
}

function alignment(decisions: readonly EvidencedStrategyDecision[]): "agreement" | "disagreement" {
  const ids = new Set(decisions.map((item) => item.strategyId));
  for (const id of ids) {
    const h1 = decisions.find((item) => item.strategyId === id && item.timeframe === "H1")?.decision;
    const h4 = decisions.find((item) => item.strategyId === id && item.timeframe === "H4")?.decision;
    const side = (value: string | undefined) => value === "buy" || value === "sell" ? value : "none";
    if (side(h1) !== "none" && side(h4) !== "none" && side(h1) !== side(h4)) return "disagreement";
  }
  return "agreement";
}

function explain(evidence: OandaEvidenceReport): string {
  if (evidence.evidenceStatus === "EVIDENCE_INVALID") return "Evidence does not match the recorded strategy decisions.";
  if (evidence.evidenceStatus === "EVIDENCE_INCOMPLETE") return "Required evidence is missing, so no candidate can be confirmed.";
  if (evidence.classifier.reason === "ema_trend_only") {
    return `EMA_TREND is the only contributing strategy. H1 is ${evidence.trend.H1} and H4 is ${evidence.trend.H4}. One strategy on two timeframes is not two independent confirmations. The classifier returned NO VALID SIGNAL, so the final status is NO_CONFIRMED_SIGNAL.`;
  }
  if (evidence.classifier.reason === "strategy_disagreement") return "The existing classifier returned STRATEGY DISAGREEMENT, so there is no confirmed candidate.";
  if (evidence.classifier.reason === "confirmed") {
    return `The existing classifier returned ${evidence.classifier.verdict} from ${evidence.uniqueStrategies.join(", ")}.`;
  }
  if (evidence.classifier.verdict === null) return "The decision set was not evaluated.";
  return `The existing classifier returned ${evidence.classifier.verdict}.`;
}

export function unavailableOandaSignalReport(input: { generatedAtUtc: string; ledgerStatus: string; reason: string }): OandaSignalReport {
  return {
    ...CLOSED,
    metadata: {
      generatedAtUtc: input.generatedAtUtc,
      provider: "oanda",
      environment: "practice",
      instrument: "EUR_USD",
      priceComponent: "bid",
      source: "oanda_rest_candle",
      acquisition: "historical_rest",
      ledgerStatus: input.ledgerStatus,
      accountFingerprintRef: null,
      h1LatestCandleUtc: null,
      h4LatestCandleUtc: null,
    },
    h1: [],
    h4: [],
    combined: {
      totalDecisions: 0,
      buyCount: 0,
      sellCount: 0,
      noSignalCount: 0,
      uniqueBuyStrategies: [],
      uniqueSellStrategies: [],
      uniqueStrategyCount: 0,
      timeframeAlignment: "agreement",
      classifierVerdict: null,
      classifierReason: input.reason,
      finalStatus: "NOT_EVALUATED",
      evidenceStatus: "EVIDENCE_INCOMPLETE",
      explanation: "The OANDA ledger could not be read, so no candidate was confirmed.",
    },
    intelligence: unavailableOandaIntelligence(input.reason),
  };
}

function maskFingerprint(value: string): string | null {
  if (!/^[0-9a-f]{64}$/.test(value)) return null;
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}
