import { describe, expect, it } from "vitest";
import { aggregateOandaStrategyDecisions, type OandaStrategyDecision } from "../src/oanda/decisionAggregate.ts";
import { assessPracticeOrderReadiness, type PracticeOrderReadiness, type PracticeOrderReadinessInput } from "../src/oanda/orderReadiness.ts";
import { buildPracticeMarketOrder, classifyPracticeExecutionOutcome, practiceOrderHostAllowed, reconcilePracticeBrokerState } from "../src/oanda/practiceOrder.ts";
import { assessPracticeTradeRisk, type PracticeRiskAssessment } from "../src/oanda/practiceRisk.ts";

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;
const NOW = Date.UTC(2026, 11, 15, 16, 0, 0);
const CLIENT = "practice-order-001";

function decisions(sides: Partial<Record<(typeof IDS)[number], "buy" | "sell">>): OandaStrategyDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: sides[strategyId] ?? "hold" as const,
    candleTimeUtc: "2026-12-15T15:00:00.000Z",
    evidence: "unit",
  })));
}

function proposal(sides: Partial<Record<(typeof IDS)[number], "buy" | "sell">>, prices: { bid: number; ask: number; stop: number; target: number }) {
  const input: PracticeOrderReadinessInput = {
    aggregate: aggregateOandaStrategyDecisions({
      provenance: { provider: "oanda", environment: "practice", instrument: "EUR_USD", priceComponent: "bid", source: "oanda_rest_candle" },
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: decisions(sides),
    }),
    evidenceStatus: "EVIDENCE_VALID",
    h1Freshness: "fresh",
    h4Freshness: "fresh",
    intelligenceDirection: "flat",
    risk: {
      summary: { currency: "USD", balance: 10_000, nav: 100_000, unrealizedPL: 0, marginUsed: 0, marginAvailable: 50_000, openTradeCount: { available: true, value: 0 } },
      instrument: { name: "EUR_USD", displayPrecision: 5, pipLocation: -4, minimumTradeSize: 1, tradeUnitsPrecision: 0, maximumOrderUnits: { available: true, value: 200_000 }, marginRate: { available: true, value: 0.02 } },
      riskPercent: 2,
      bid: prices.bid,
      ask: prices.ask,
      stopLossPrice: prices.stop,
      takeProfitPrice: prices.target,
      quoteToAccountRate: null,
      accountObservedAtMs: NOW,
      quoteObservedAtMs: NOW,
      nowMs: NOW,
      dailyLoss: { currency: "USD", loss: 0 },
      emergencyHalt: "separately_cleared",
      idempotencyKey: CLIENT,
      existingIntentKeys: [],
    },
  };
  const readiness = assessPracticeOrderReadiness(input);
  const direction = readiness.direction ?? "BUY";
  const risk = assessPracticeTradeRisk({ ...input.risk, direction });
  return { readiness, risk, prices };
}

function order(readiness: PracticeOrderReadiness, risk: PracticeRiskAssessment, prices: { bid: number; ask: number; stop: number; target: number }, keys: readonly string[] = []) {
  return buildPracticeMarketOrder({
    readiness,
    risk,
    instrument: { name: "EUR_USD", displayPrecision: 5, pipLocation: -4, minimumTradeSize: 1, tradeUnitsPrecision: 0, maximumOrderUnits: { available: true, value: 200_000 }, marginRate: { available: true, value: 0.02 } },
    bid: prices.bid,
    ask: prices.ask,
    stopLossPrice: prices.stop,
    takeProfitPrice: prices.target,
    clientOrderId: CLIENT,
    existingIntentKeys: keys,
  });
}

describe("OANDA practice order builder", () => {
  it("builds a disabled buy and sell payload with broker-side protection", () => {
    const buyPrices = { bid: 1.09990, ask: 1.10000, stop: 1.09500, target: 1.10500 };
    const buy = proposal({ RSI: "buy", MACD: "buy" }, buyPrices);
    const buyOrder = order(buy.readiness, buy.risk, buyPrices);
    expect(buyOrder.ok).toBe(true);
    if (!buyOrder.ok) return;
    expect(buyOrder.payload.order.units).toBe("40000");
    expect(buyOrder.payload.order.stopLossOnFill.price).toBe("1.09500");
    expect(buyOrder.payload.order.takeProfitOnFill.price).toBe("1.10500");
    expect(buyOrder.payload.order.clientExtensions.id).toBe(CLIENT);
    expect(buyOrder.orderAuthorized).toBe(false);
    expect(buyOrder.orderSubmitted).toBe(false);

    const sellPrices = { bid: 1.10000, ask: 1.10010, stop: 1.10500, target: 1.09500 };
    const sell = proposal({ RSI: "sell", EMA_RSI: "sell" }, sellPrices);
    const sellOrder = order(sell.readiness, sell.risk, sellPrices);
    expect(sellOrder.ok).toBe(true);
    if (!sellOrder.ok) return;
    expect(sellOrder.payload.order.units).toBe("-40000");
  });

  it("rejects invalid evidence, a missing target, and a duplicate intent", () => {
    const prices = { bid: 1.09990, ask: 1.10000, stop: 1.09500, target: 1.10500 };
    const built = proposal({ RSI: "buy", MACD: "buy" }, prices);
    expect(order({ ...built.readiness, evidenceStatus: "EVIDENCE_INVALID" }, built.risk, prices).ok).toBe(false);
    expect(order(built.readiness, built.risk, { ...prices, target: Number.NaN })).toMatchObject({ ok: false, reason: "missing_stop_or_target" });
    expect(order(built.readiness, built.risk, prices, [CLIENT])).toMatchObject({ ok: false, reason: "duplicate_intent" });
    const disagreed = proposal({ RSI: "buy", EMA_TREND: "sell" }, prices);
    expect(order(disagreed.readiness, built.risk, prices).ok).toBe(false);
  });

  it("classifies rejection, unknown transport, and fills without treating HTTP success as a completed fill", () => {
    expect(classifyPracticeExecutionOutcome({ httpStatus: 400, body: { errorCode: "UNITS_INVALID", errorMessage: "secret" }, failure: "none", expectedUnits: 40000, expectedClientOrderId: CLIENT })).toMatchObject({ status: "ORDER_REJECTED", reason: "UNITS_INVALID", retryAllowed: false, orderFilled: false });
    expect(classifyPracticeExecutionOutcome({ httpStatus: 503, body: null, failure: "none", expectedUnits: 40000, expectedClientOrderId: CLIENT }).status).toBe("EXECUTION_STATUS_UNKNOWN");
    expect(classifyPracticeExecutionOutcome({ httpStatus: null, body: null, failure: "timeout", expectedUnits: 40000, expectedClientOrderId: CLIENT })).toMatchObject({ status: "EXECUTION_STATUS_UNKNOWN", retryAllowed: false });
    expect(classifyPracticeExecutionOutcome({ httpStatus: null, body: null, failure: "connection", expectedUnits: 40000, expectedClientOrderId: CLIENT }).reason).toBe("connection");
    const partial = classifyPracticeExecutionOutcome({
      httpStatus: 201,
      failure: "none",
      expectedUnits: 40000,
      expectedClientOrderId: CLIENT,
      body: { orderFillTransaction: { clientOrderID: CLIENT, units: "10000", tradeOpened: { units: "10000" }, stopLossOnFill: { price: "1.09500" }, takeProfitOnFill: { price: "1.10500" } } },
    });
    expect(partial.status).toBe("PARTIAL_FILL_REQUIRES_RECONCILIATION");
    expect(partial.orderFilled).toBe(false);
    const full = classifyPracticeExecutionOutcome({
      httpStatus: 201,
      failure: "none",
      expectedUnits: 40000,
      expectedClientOrderId: CLIENT,
      body: { orderFillTransaction: { clientOrderID: CLIENT, units: "40000", tradeOpened: { units: "40000" }, stopLossOnFill: { price: "1.09500" }, takeProfitOnFill: { price: "1.10500" } } },
    });
    expect(full.status).toBe("FULL_FILL_REQUIRES_VERIFICATION");
    expect(full.orderFilled).toBe(false);
  });

  it("keeps incomplete or conflicting broker reads unknown and rejects the live host", () => {
    const matched = reconcilePracticeBrokerState(matchInputs());
    expect(matched).toMatchObject({ status: "BROKER_FIELDS_MATCH", orderFilled: false, orderAuthorized: false });
    expect(reconcilePracticeBrokerState({ ...matchInputs(), stopPrice: null }).status).toBe("EXECUTION_STATUS_UNKNOWN");
    expect(reconcilePracticeBrokerState({ ...matchInputs(), transactionClientOrderId: "other-order" }).status).toBe("EXECUTION_STATUS_UNKNOWN");
    expect(practiceOrderHostAllowed("https://api-fxpractice.oanda.com")).toBe(true);
    expect(practiceOrderHostAllowed("https://api-fxtrade.oanda.com")).toBe(false);
  });
});

function matchInputs() {
  return {
    clientOrderId: CLIENT,
    expectedUnits: 40000,
    expectedDirection: "BUY" as const,
    expectedStop: "1.09500",
    expectedTarget: "1.10500",
    transactionClientOrderId: CLIENT,
    orderState: "FILLED",
    tradeUnits: 40000,
    tradePrice: "1.10005",
    stopPrice: "1.09500",
    targetPrice: "1.10500",
    positionUnits: 40000,
    marginUsed: 880,
  };
}
