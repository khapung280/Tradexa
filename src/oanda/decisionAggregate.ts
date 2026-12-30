import { classifyStrategyDecisions, type StrategyVerdict } from "../jforex/liveCandles.js";

const STRATEGY_IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;

export type OandaDecisionStatus = "CONFIRMED_BUY" | "CONFIRMED_SELL" | "NO_CONFIRMED_SIGNAL" | "NOT_EVALUATED";

export type OandaStrategyDecision = {
  readonly strategyId: (typeof STRATEGY_IDS)[number];
  readonly timeframe: "H1" | "H4";
  readonly decision: "buy" | "sell" | "hold" | "flat";
  readonly candleTimeUtc: string;
  readonly evidence: string;
};

export type OandaDecisionProvenance = {
  readonly provider: "oanda";
  readonly environment: "practice";
  readonly instrument: "EUR_USD";
  readonly priceComponent: "bid";
  readonly source: "oanda_rest_candle";
};

export type OandaAggregateDecision = {
  readonly verdict: StrategyVerdict | null;
  readonly status: OandaDecisionStatus;
  readonly reason: string;
  readonly decisions: readonly OandaStrategyDecision[];
  readonly buyStrategies: readonly string[];
  readonly sellStrategies: readonly string[];
  readonly ordersEnabled: false;
  readonly orderAuthorized: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly signalEligible: false;
  readonly activeProvider: "jforex";
  readonly cutover: "not_approved";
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

/**
 * Read-only view of `classifyStrategyDecisions`.
 * It does not recalculate indicators and it does not create an order.
 */
export function aggregateOandaStrategyDecisions(input: {
  provenance: OandaDecisionProvenance;
  hourlyStatus: "valid" | string;
  fourHourStatus: "valid" | string;
  decisions: readonly OandaStrategyDecision[];
}): OandaAggregateDecision {
  const decisions = input.decisions;
  if (!validProvenance(input.provenance)) {
    return closed(decisions, null, "NOT_EVALUATED", "invalid_provenance");
  }
  if (!completeDecisionSet(decisions)) {
    return closed(decisions, null, "NOT_EVALUATED", "incomplete_decisions");
  }
  const verdict = classifyStrategyDecisions(
    input.hourlyStatus as "valid",
    input.fourHourStatus as "valid",
    decisions.map((item) => ({ id: item.strategyId, decision: item.decision })),
  );
  return closed(decisions, verdict, statusFor(verdict), reasonFor(verdict, decisions));
}

function closed(
  decisions: readonly OandaStrategyDecision[],
  verdict: StrategyVerdict | null,
  status: OandaDecisionStatus,
  reason: string,
): OandaAggregateDecision {
  const entries = decisions.filter((item) => item.decision === "buy" || item.decision === "sell");
  return {
    ...CLOSED,
    verdict,
    status,
    reason,
    decisions,
    buyStrategies: [...new Set(entries.filter((item) => item.decision === "buy").map((item) => item.strategyId))],
    sellStrategies: [...new Set(entries.filter((item) => item.decision === "sell").map((item) => item.strategyId))],
  };
}

function statusFor(verdict: StrategyVerdict): OandaDecisionStatus {
  if (verdict === "BUY CANDIDATE") return "CONFIRMED_BUY";
  if (verdict === "SELL CANDIDATE") return "CONFIRMED_SELL";
  if (verdict === "INSUFFICIENT DATA") return "NOT_EVALUATED";
  return "NO_CONFIRMED_SIGNAL";
}

function reasonFor(verdict: StrategyVerdict, decisions: readonly OandaStrategyDecision[]): string {
  if (verdict === "INSUFFICIENT DATA") return "insufficient_data";
  if (verdict === "STRATEGY DISAGREEMENT") return "strategy_disagreement";
  const entries = decisions.filter((item) => item.decision === "buy" || item.decision === "sell");
  if (entries.length === 0) return "no_entries";
  if (entries.every((item) => item.strategyId === "EMA_TREND")) return "ema_trend_only";
  if (entries.length === 1) return "single_entry";
  if (verdict === "BUY CANDIDATE" || verdict === "SELL CANDIDATE") return "confirmed";
  return "no_confirmed_signal";
}

function validProvenance(value: OandaDecisionProvenance): boolean {
  return value.provider === "oanda"
    && value.environment === "practice"
    && value.instrument === "EUR_USD"
    && value.priceComponent === "bid"
    && value.source === "oanda_rest_candle";
}

function completeDecisionSet(decisions: readonly OandaStrategyDecision[]): boolean {
  if (decisions.length !== 10) return false;
  const keys = new Set(decisions.map((item) => `${item.timeframe}:${item.strategyId}`));
  if (keys.size !== 10) return false;
  return STRATEGY_IDS.every((id) => keys.has(`H1:${id}`) && keys.has(`H4:${id}`));
}
