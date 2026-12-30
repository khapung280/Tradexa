import { describe, expect, it } from "vitest";
import { classifyStrategyDecisions } from "../src/jforex/liveCandles.js";
import { aggregateOandaStrategyDecisions, type OandaStrategyDecision } from "../src/oanda/decisionAggregate.js";
import { oandaGenuineSignalStatus, resolveCollectionProvider } from "../src/oanda/marketData.js";

const PROVENANCE = {
  provider: "oanda" as const,
  environment: "practice" as const,
  instrument: "EUR_USD" as const,
  priceComponent: "bid" as const,
  source: "oanda_rest_candle" as const,
};

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;

function row(
  strategyId: (typeof IDS)[number],
  timeframe: "H1" | "H4",
  decision: OandaStrategyDecision["decision"],
): OandaStrategyDecision {
  return {
    strategyId,
    timeframe,
    decision,
    candleTimeUtc: timeframe === "H1" ? "2026-12-15T11:00:00.000Z" : "2026-12-15T08:00:00.000Z",
    evidence: "fixture",
  };
}

function ten(decisions: Partial<Record<(typeof IDS)[number], OandaStrategyDecision["decision"]>>): OandaStrategyDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((id) => row(id, timeframe, decisions[id] ?? "hold")));
}

describe("OANDA ten-decision aggregation", () => {
  it("does not confirm two EMA_TREND sells when the other strategies hold", () => {
    const decisions = ten({ EMA_TREND: "sell" });
    const before = JSON.stringify(decisions);
    const result = aggregateOandaStrategyDecisions({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions,
    });
    expect(JSON.stringify(decisions)).toBe(before);
    expect(result.verdict).toBe("NO VALID SIGNAL");
    expect(result.status).toBe("NO_CONFIRMED_SIGNAL");
    expect(result.reason).toBe("ema_trend_only");
    expect(result.sellStrategies).toEqual(["EMA_TREND"]);
    expect(result.buyStrategies).toEqual([]);
    expect(result.decisions.filter((item) => item.decision === "sell")).toHaveLength(2);
    expect(result.ordersEnabled).toBe(false);
    expect(result.signalEligible).toBe(false);
    expect(result.activeProvider).toBe("jforex");
    expect(result.cutover).toBe("not_approved");
    expect(oandaGenuineSignalStatus(200, 200, 200).eligible).toBe(false);
    expect(resolveCollectionProvider({ MARKET_DATA_PROVIDER: "oanda" }).activeProvider).toBe("jforex");
    expect(classifyStrategyDecisions("valid", "valid", decisions.map((item) => ({ id: item.strategyId, decision: item.decision })))).toBe("NO VALID SIGNAL");
  });

  it("confirms only when the existing rule is satisfied, and rejects disagreement", () => {
    const confirmed = ten({});
    const decisions = confirmed.map((item) => item.strategyId === "RSI" && item.timeframe === "H1" || item.strategyId === "MACD" && item.timeframe === "H4"
      ? { ...item, decision: "sell" as const }
      : item);
    const sell = aggregateOandaStrategyDecisions({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions,
    });
    expect(sell.verdict).toBe("SELL CANDIDATE");
    expect(sell.status).toBe("CONFIRMED_SELL");
    expect(sell.sellStrategies).toEqual(["RSI", "MACD"]);

    const mixed = ten({ EMA_CROSSOVER: "buy", RSI: "sell" });
    const disagreement = aggregateOandaStrategyDecisions({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: mixed,
    });
    expect(disagreement.verdict).toBe("STRATEGY DISAGREEMENT");
    expect(disagreement.status).toBe("NO_CONFIRMED_SIGNAL");
    expect(disagreement.reason).toBe("strategy_disagreement");
  });

  it("does not confirm an incomplete set or a non-OANDA provenance", () => {
    const decisions = ten({ EMA_TREND: "sell" }).slice(0, 9);
    expect(aggregateOandaStrategyDecisions({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions,
    })).toMatchObject({ status: "NOT_EVALUATED", reason: "incomplete_decisions", verdict: null });
    expect(aggregateOandaStrategyDecisions({
      provenance: { ...PROVENANCE, source: "on_bar" },
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: ten({ RSI: "sell", MACD: "sell" }),
    })).toMatchObject({ status: "NOT_EVALUATED", reason: "invalid_provenance" });
    expect(aggregateOandaStrategyDecisions({
      provenance: PROVENANCE,
      hourlyStatus: "insufficient_history",
      fourHourStatus: "valid",
      decisions: ten({ RSI: "sell", MACD: "sell" }),
    })).toMatchObject({ verdict: "INSUFFICIENT DATA", status: "NOT_EVALUATED" });
  });
});
