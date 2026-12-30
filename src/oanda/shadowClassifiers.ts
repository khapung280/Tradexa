import { classifyStrategyDecisions } from "../jforex/liveCandles.js";

/**
 * Shadow-only confirmation policies.
 * Production evaluation continues to call `classifyStrategyDecisions`.
 * These functions do not authorize a signal or an order.
 */

export type ShadowSide = "buy" | "sell" | "hold";

export type ShadowDecision = {
  readonly strategyId: string;
  readonly timeframe: "H1" | "H4";
  readonly decision: "buy" | "sell" | "hold" | "flat";
};

export type ShadowPolicyId = "A" | "B" | "C" | "D";

const EVENT_IDS = ["EMA_CROSSOVER", "RSI", "MACD", "EMA_RSI"] as const;

export function classifyShadowPolicy(policy: ShadowPolicyId, decisions: readonly ShadowDecision[]): ShadowSide {
  if (policy === "A") return policyA(decisions);
  if (policy === "B") return policyB(decisions);
  if (policy === "C") return policyC(decisions);
  return policyD(decisions);
}

/** Current production classifier. */
export function policyA(decisions: readonly ShadowDecision[]): ShadowSide {
  const verdict = classifyStrategyDecisions(
    "valid",
    "valid",
    decisions.map((item) => ({ id: item.strategyId, decision: item.decision })),
  );
  if (verdict === "BUY CANDIDATE") return "buy";
  if (verdict === "SELL CANDIDATE") return "sell";
  return "hold";
}

/**
 * Trend direction plus one independent event confirmation.
 * EMA_TREND supplies the direction. An event strategy must agree.
 * EMA_TREND alone is not enough. An opposing event rejects the bar.
 */
export function policyB(decisions: readonly ShadowDecision[]): ShadowSide {
  const trend = uniqueSide(entries(decisions, ["EMA_TREND"]));
  if (trend === null) return "hold";
  const events = entries(decisions, EVENT_IDS);
  if (events.some((item) => item.decision !== trend)) return "hold";
  if (events.some((item) => item.decision === trend)) return trend;
  return "hold";
}

/**
 * Event-strategy confirmation without a second simultaneous entry.
 * One event direction is enough. Trend-only bars stay unconfirmed.
 * An opposing trend or event rejects the bar.
 */
export function policyC(decisions: readonly ShadowDecision[]): ShadowSide {
  const events = entries(decisions, EVENT_IDS);
  const side = uniqueSide(events);
  if (side === null) return "hold";
  const trends = entries(decisions, ["EMA_TREND"]);
  if (trends.some((item) => item.decision !== side)) return "hold";
  return side;
}

/**
 * H1 and H4 EMA_TREND must agree, then one independent event must confirm.
 */
export function policyD(decisions: readonly ShadowDecision[]): ShadowSide {
  const h1 = decisions.find((item) => item.timeframe === "H1" && item.strategyId === "EMA_TREND")?.decision;
  const h4 = decisions.find((item) => item.timeframe === "H4" && item.strategyId === "EMA_TREND")?.decision;
  if ((h1 !== "buy" && h1 !== "sell") || h1 !== h4) return "hold";
  const events = entries(decisions, EVENT_IDS);
  if (events.some((item) => item.decision !== h1)) return "hold";
  if (events.some((item) => item.decision === h1)) return h1;
  return "hold";
}

function entries(
  decisions: readonly ShadowDecision[],
  ids: readonly string[],
): { decision: "buy" | "sell" }[] {
  return decisions.flatMap((item) => {
    if (!ids.includes(item.strategyId)) return [];
    if (item.decision !== "buy" && item.decision !== "sell") return [];
    return [{ decision: item.decision }];
  });
}

function uniqueSide(items: readonly { decision: "buy" | "sell" }[]): "buy" | "sell" | null {
  if (items.length === 0) return null;
  const sides = new Set(items.map((item) => item.decision));
  if (sides.size !== 1) return null;
  return items[0]?.decision ?? null;
}
