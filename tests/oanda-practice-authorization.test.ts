import { describe, expect, it } from "vitest";
import { aggregateOandaStrategyDecisions, type OandaStrategyDecision } from "../src/oanda/decisionAggregate.ts";
import { assessPracticeOrderReadiness, type PracticeOrderReadinessInput } from "../src/oanda/orderReadiness.ts";
import {
  approvePracticeIntent,
  consumePracticeAuthorization,
  interpretEmergencyHalt,
  type PracticeAuthorizationLedger,
  type PracticeIntentBinding,
} from "../src/oanda/practiceAuthorization.ts";
import * as authorizationModule from "../src/oanda/practiceAuthorization.ts";
import { assessPracticeTradeRisk } from "../src/oanda/practiceRisk.ts";

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;
const NOW = Date.UTC(2026, 11, 15, 16, 0, 0);
const KEY = "practice-auth-001";

function decisions(sides: Partial<Record<(typeof IDS)[number], "buy" | "sell">>): OandaStrategyDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: sides[strategyId] ?? "hold" as const,
    candleTimeUtc: "2026-12-15T15:00:00.000Z",
    evidence: "unit",
  })));
}

function prepared(sides: Partial<Record<(typeof IDS)[number], "buy" | "sell">> = { RSI: "buy", MACD: "buy" }) {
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
    intelligenceDirection: "down",
    risk: {
      summary: { currency: "USD", balance: 10_000, nav: 100_000, unrealizedPL: 0, marginUsed: 0, marginAvailable: 50_000, openTradeCount: { available: true, value: 0 } },
      instrument: { name: "EUR_USD", displayPrecision: 5, pipLocation: -4, minimumTradeSize: 1, tradeUnitsPrecision: 0, maximumOrderUnits: { available: true, value: 200_000 }, marginRate: { available: true, value: 0.02 } },
      riskPercent: 2,
      bid: 1.09990,
      ask: 1.10000,
      stopLossPrice: 1.09500,
      takeProfitPrice: 1.10500,
      quoteToAccountRate: null,
      accountObservedAtMs: NOW,
      quoteObservedAtMs: NOW,
      nowMs: NOW,
      dailyLoss: { currency: "USD", loss: 0 },
      emergencyHalt: "separately_cleared",
      idempotencyKey: KEY,
      existingIntentKeys: [],
    },
  };
  const readiness = assessPracticeOrderReadiness(input);
  const risk = assessPracticeTradeRisk({ ...input.risk, direction: "BUY" });
  return { readiness, risk };
}

function binding(risk: ReturnType<typeof prepared>["risk"], overrides: Partial<PracticeIntentBinding> = {}): PracticeIntentBinding {
  return {
    idempotencyKey: KEY,
    environment: "practice",
    instrument: "EUR_USD",
    direction: "BUY",
    units: "40000",
    stopLossPrice: "1.09500",
    takeProfitPrice: "1.10500",
    riskStatus: "checks_passed",
    tradeUnits: risk.tradeUnits ?? 0,
    riskAmount: risk.riskAmount ?? 0,
    estimatedMargin: risk.estimatedMargin ?? 0,
    ...overrides,
  };
}

function ledger(): PracticeAuthorizationLedger {
  return { records: [] };
}

describe("OANDA practice one-time authorization", () => {
  it("approves one exact intent and consumes it once", () => {
    const { readiness, risk } = prepared();
    const book = ledger();
    const approved = approvePracticeIntent(book, {
      humanApproved: true,
      nowMs: NOW,
      ttlMs: 60_000,
      readiness,
      risk,
      environment: "practice",
      instrument: "EUR_USD",
      units: "40000",
      stopLossPrice: "1.09500",
      takeProfitPrice: "1.10500",
      idempotencyKey: KEY,
    });
    expect(approved.state).toBe("AUTHORIZED_ONCE");
    expect(approved.orderAuthorized).toBe(false);
    expect(approved.transportInvoked).toBe(false);
    const consumed = consumePracticeAuthorization(book, { nowMs: NOW + 1_000, halt: "separately_cleared", binding: binding(risk) });
    expect(consumed).toMatchObject({ state: "AUTHORIZATION_CONSUMED", reason: "consumed_once", orderSubmitted: false, executionAvailable: false });
    expect(consumePracticeAuthorization(book, { nowMs: NOW + 1_000, halt: "separately_cleared", binding: binding(risk) }).reason).toBe("duplicate_consumption");
  });

  it("rejects a changed intent, the wrong environment, and a repeated approval", () => {
    const { readiness, risk } = prepared();
    const book = ledger();
    approvePracticeIntent(book, { humanApproved: true, nowMs: NOW, ttlMs: 60_000, readiness, risk, environment: "practice", instrument: "EUR_USD", units: "40000", stopLossPrice: "1.09500", takeProfitPrice: "1.10500", idempotencyKey: KEY });
    expect(consumePracticeAuthorization(book, { nowMs: NOW, halt: "separately_cleared", binding: binding(risk, { idempotencyKey: "other-key" }) }).reason).toBe("authorization_missing");
    expect(consumePracticeAuthorization(book, { nowMs: NOW, halt: "separately_cleared", binding: binding(risk, { direction: "SELL", units: "-40000" }) }).reason).toBe("binding_mismatch");
    expect(consumePracticeAuthorization(book, { nowMs: NOW, halt: "separately_cleared", binding: binding(risk, { units: "1000" }) }).reason).toBe("binding_mismatch");
    expect(consumePracticeAuthorization(book, { nowMs: NOW, halt: "separately_cleared", binding: binding(risk, { stopLossPrice: "1.09000" }) }).reason).toBe("binding_mismatch");
    expect(approvePracticeIntent(book, { humanApproved: true, nowMs: NOW, ttlMs: 60_000, readiness, risk, environment: "live", instrument: "EUR_USD", units: "40000", stopLossPrice: "1.09500", takeProfitPrice: "1.10500", idempotencyKey: "practice-auth-002" }).reason).toBe("wrong_environment");
    expect(approvePracticeIntent(book, { humanApproved: true, nowMs: NOW, ttlMs: 60_000, readiness, risk, environment: "practice", instrument: "GBP_USD", units: "40000", stopLossPrice: "1.09500", takeProfitPrice: "1.10500", idempotencyKey: "practice-auth-003" }).reason).toBe("wrong_instrument");
    expect(approvePracticeIntent(book, { humanApproved: true, nowMs: NOW, ttlMs: 60_000, readiness, risk, environment: "practice", instrument: "EUR_USD", units: "40000", stopLossPrice: "1.09500", takeProfitPrice: "1.10500", idempotencyKey: KEY }).reason).toBe("repeated_approval");
    expect(book.records).toHaveLength(1);
    expect(book.records[0]?.state).toBe("AUTHORIZED_ONCE");
  });

  it("expires, blocks a halt, and does not treat a cleared halt or a JForex nonce as approval", () => {
    const { readiness, risk } = prepared();
    const book = ledger();
    approvePracticeIntent(book, { humanApproved: true, nowMs: NOW, ttlMs: 60_000, readiness, risk, environment: "practice", instrument: "EUR_USD", units: "40000", stopLossPrice: "1.09500", takeProfitPrice: "1.10500", idempotencyKey: KEY });
    expect(consumePracticeAuthorization(book, { nowMs: NOW + 60_000, halt: "separately_cleared", binding: binding(risk) }).state).toBe("AUTHORIZATION_EXPIRED");
    expect(book.records[0]?.state).toBe("AUTHORIZED_ONCE");
    expect(consumePracticeAuthorization(book, { nowMs: NOW + 1_000, halt: "fail_closed", binding: binding(risk) }).reason).toBe("emergency_halt");
    expect(consumePracticeAuthorization(book, { nowMs: NOW + 1_000, halt: null, binding: binding(risk) }).reason).toBe("emergency_halt");
    expect(consumePracticeAuthorization(book, { nowMs: NOW + 1_000, halt: { detail: "corrupt" }, binding: binding(risk) }).reason).toBe("emergency_halt");
    expect(interpretEmergencyHalt("separately_cleared")).toBe("separately_cleared");
    expect(consumePracticeAuthorization(ledger(), { nowMs: NOW, halt: "separately_cleared", binding: binding(risk) })).toMatchObject({ state: "AUTHORIZATION_REJECTED", reason: "authorization_missing", orderAuthorized: false });
    expect(approvePracticeIntent(book, { humanApproved: true, nowMs: NOW, ttlMs: 60_000, readiness, risk, environment: "practice", instrument: "EUR_USD", units: "40000", stopLossPrice: "1.09500", takeProfitPrice: "1.10500", idempotencyKey: "practice-auth-004", nonceHash: "abc", mode: "manual" } as never).reason).toBe("jforex_authorization_rejected");
    expect(Object.keys(authorizationModule).join(" ")).not.toMatch(/submit|fetch|post/i);
  });
});
