import { describe, expect, it } from "vitest";
import { aggregateOandaStrategyDecisions, type OandaStrategyDecision } from "../src/oanda/decisionAggregate.ts";
import { assessPracticeOrderReadiness, type PracticeOrderReadinessInput } from "../src/oanda/orderReadiness.ts";
import { approvePracticeIntent, type PracticeAuthorizationLedger } from "../src/oanda/practiceAuthorization.ts";
import { attemptPracticeOrder, practiceExecutionEndpointAllowed, practiceReconcileEndpointAllowed, readPracticeBrokerVerification, submitPracticeOrder, type PracticeExecutionTransport } from "../src/oanda/practiceExecution.ts";
import { PRACTICE_REST_ORIGIN, oandaEndpointAllowed } from "../src/oanda/marketData.ts";
import { oandaPracticeReadEndpointAllowed } from "../src/oanda/practiceRead.ts";
import { assessPracticeTradeRisk } from "../src/oanda/practiceRisk.ts";

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;
const NOW = Date.UTC(2026, 11, 15, 16, 0, 0);
const KEY = "practice-exec-001";
const ACCOUNT = "101-001-1234567-001";

function decisions(sides: Partial<Record<(typeof IDS)[number], "buy" | "sell">>): OandaStrategyDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: sides[strategyId] ?? "hold" as const,
    candleTimeUtc: "2026-12-15T15:00:00.000Z",
    evidence: "unit",
  })));
}

function context() {
  const prices = { bid: 1.09990, ask: 1.10000, stop: 1.09500, target: 1.10500 };
  const input: PracticeOrderReadinessInput = {
    aggregate: aggregateOandaStrategyDecisions({
      provenance: { provider: "oanda", environment: "practice", instrument: "EUR_USD", priceComponent: "bid", source: "oanda_rest_candle" },
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: decisions({ RSI: "buy", MACD: "buy" }),
    }),
    evidenceStatus: "EVIDENCE_VALID",
    h1Freshness: "fresh",
    h4Freshness: "fresh",
    intelligenceDirection: "up",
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
      idempotencyKey: KEY,
      existingIntentKeys: [],
    },
  };
  const readiness = assessPracticeOrderReadiness(input);
  const risk = assessPracticeTradeRisk({ ...input.risk, direction: "BUY" });
  const book: PracticeAuthorizationLedger = { records: [] };
  approvePracticeIntent(book, {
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
  return { readiness, risk, prices, book };
}

function fakeTransport(result: { status: number; body: string } | { failure: "timeout" | "connection" }): { transport: PracticeExecutionTransport; calls: number } {
  const state = { calls: 0 };
  const transport: PracticeExecutionTransport = async (request) => {
    state.calls += 1;
    expect(request.url.startsWith(`${PRACTICE_REST_ORIGIN}/`)).toBe(true);
    expect(request.url.includes("api-fxtrade")).toBe(false);
    return result;
  };
  return { transport, get calls() { return state.calls; } } as { transport: PracticeExecutionTransport; calls: number };
}

describe("OANDA practice execution transport", () => {
  it("does not call a transport or the network from the disabled runtime entry", async () => {
    const originalFetch = globalThis.fetch;
    let networkCalls = 0;
    globalThis.fetch = (async () => {
      networkCalls += 1;
      throw new Error("network disabled");
    }) as typeof fetch;
    try {
      const result = await submitPracticeOrder();
      expect(result).toMatchObject({
        status: "EXECUTION_DISABLED",
        transportCalls: 0,
        orderSubmitted: false,
        orderAuthorized: false,
        ordersEnabled: false,
        executionAvailable: false,
        liveTrading: false,
        signalEligible: false,
      });
      expect(networkCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("accepts only the practice order POST and the read-only verification paths", () => {
    const orderUrl = new URL(`/v3/accounts/${ACCOUNT}/orders`, PRACTICE_REST_ORIGIN);
    const live = new URL(`/v3/accounts/${ACCOUNT}/orders`, "https://api-fxtrade.oanda.com");
    expect(practiceExecutionEndpointAllowed("POST", orderUrl)).toBe(true);
    expect(practiceExecutionEndpointAllowed("POST", live)).toBe(false);
    expect(practiceExecutionEndpointAllowed("GET", orderUrl)).toBe(false);
    expect(practiceExecutionEndpointAllowed("PUT", orderUrl)).toBe(false);
    expect(practiceReconcileEndpointAllowed("GET", new URL(`/v3/accounts/${ACCOUNT}/transactions/10`, PRACTICE_REST_ORIGIN))).toBe(true);
    expect(practiceReconcileEndpointAllowed("GET", new URL(`/v3/accounts/${ACCOUNT}/orders/10`, PRACTICE_REST_ORIGIN))).toBe(true);
    expect(practiceReconcileEndpointAllowed("GET", new URL(`/v3/accounts/${ACCOUNT}/trades/10`, PRACTICE_REST_ORIGIN))).toBe(true);
    expect(practiceReconcileEndpointAllowed("GET", new URL(`/v3/accounts/${ACCOUNT}/positions/EUR_USD`, PRACTICE_REST_ORIGIN))).toBe(true);
    expect(practiceReconcileEndpointAllowed("POST", orderUrl)).toBe(false);
    expect(practiceReconcileEndpointAllowed("GET", new URL(`/v3/accounts/${ACCOUNT}/positions/GBP_USD`, PRACTICE_REST_ORIGIN))).toBe(false);
    expect(oandaEndpointAllowed("POST", `/v3/accounts/${ACCOUNT}/orders`)).toBe(false);
    expect(oandaPracticeReadEndpointAllowed("POST", orderUrl)).toBe(false);
    expect(oandaPracticeReadEndpointAllowed("GET", new URL(`/v3/accounts/${ACCOUNT}/orders/10`, PRACTICE_REST_ORIGIN))).toBe(false);
  });

  it("blocks a missing authorization, a mismatch, and every halt that is not explicitly clear", async () => {
    const { readiness, risk, prices, book } = context();
    const transport = fakeTransport({ status: 201, body: "{}" });
    const base = { transport: transport.transport, host: PRACTICE_REST_ORIGIN, accountId: ACCOUNT, submittedKeys: [] as string[], authorizationLedger: book, nowMs: NOW, readiness, risk, instrument: riskInputInstrument(), bid: prices.bid, ask: prices.ask, stopLossPrice: prices.stop, takeProfitPrice: prices.target, clientOrderId: KEY };
    expect((await attemptPracticeOrder({ ...base, halt: "fail_closed" })).reason).toBe("emergency_halt");
    expect((await attemptPracticeOrder({ ...base, halt: null })).reason).toBe("emergency_halt");
    expect((await attemptPracticeOrder({ ...base, halt: { broken: true } })).reason).toBe("emergency_halt");
    expect((await attemptPracticeOrder({ ...base, halt: "separately_cleared", host: "https://api-fxtrade.oanda.com" })).reason).toBe("host_rejected");
    expect((await attemptPracticeOrder({ ...base, halt: "separately_cleared", authorizationLedger: { records: [] } })).reason).toBe("authorization_missing");
    expect((await attemptPracticeOrder({ ...base, halt: "separately_cleared", nowMs: NOW + 60_000 })).reason).toBe("authorization_expired");
    expect((await attemptPracticeOrder({ ...base, halt: "separately_cleared", stopLossPrice: 1.09000 })).reason).toBe("binding_mismatch");
    const notReady = await attemptPracticeOrder({ ...base, halt: "separately_cleared", readiness: { ...readiness, intentStatus: "NO_CANDIDATE" } });
    expect(notReady).toMatchObject({ reason: "no_candidate", transportCalls: 0 });
    const invalidEvidence = await attemptPracticeOrder({ ...base, halt: "separately_cleared", readiness: { ...readiness, evidenceStatus: "EVIDENCE_INVALID" } });
    expect(invalidEvidence.reason).toBe("invalid_evidence");
    const blockedRisk = await attemptPracticeOrder({ ...base, halt: "separately_cleared", risk: { ...risk, status: "blocked" } });
    expect(blockedRisk.reason).toBe("risk_not_passed");
    expect(transport.calls).toBe(0);
    expect(book.records[0]?.state).toBe("AUTHORIZED_ONCE");
  });

  it("posts once and does not retry a timeout, a 5xx, a 4xx, or a duplicate", async () => {
    const timeout = await runOnce({ failure: "timeout" });
    expect(timeout.result.status).toBe("EXECUTION_STATUS_UNKNOWN");
    expect(timeout.result.retryAllowed).toBe(false);
    expect(timeout.calls).toBe(1);
    const again = await attemptPracticeOrder({ ...timeout.next, transport: timeout.transport });
    expect(again.reason).toBe("duplicate_intent");
    expect(timeout.calls).toBe(1);

    const dropped = await runOnce({ failure: "connection" });
    expect(dropped.result).toMatchObject({ status: "EXECUTION_STATUS_UNKNOWN", reason: "connection", retryAllowed: false, transportCalls: 1 });
    const thrown = await runOnce({ failure: "connection" }, { throwError: true });
    expect(thrown.result).toMatchObject({ status: "EXECUTION_STATUS_UNKNOWN", reason: "connection", retryAllowed: false });
    expect(thrown.calls).toBe(1);
    const rejected = await runOnce({ status: 400, body: JSON.stringify({ errorCode: "UNITS_INVALID" }) });
    expect(rejected.result).toMatchObject({ status: "ORDER_REJECTED", reason: "UNITS_INVALID", retryAllowed: false });
    expect(rejected.calls).toBe(1);
    const unavailable = await runOnce({ status: 503, body: "{}" });
    expect(unavailable.result).toMatchObject({ status: "EXECUTION_STATUS_UNKNOWN", reason: "http_5xx", retryAllowed: false });
    expect(unavailable.calls).toBe(1);
    const partial = await runOnce({ status: 201, body: JSON.stringify({ orderFillTransaction: { clientOrderID: KEY, units: "10000", tradeOpened: { units: "10000" }, stopLossOnFill: { price: "1.09500" }, takeProfitOnFill: { price: "1.10500" } } }) });
    expect(partial.result).toMatchObject({ status: "PARTIAL_FILL_REQUIRES_RECONCILIATION", orderFilled: false, retryAllowed: false });
    const full = await runOnce({ status: 201, body: JSON.stringify({ orderFillTransaction: { clientOrderID: KEY, units: "40000", tradeOpened: { units: "40000" }, stopLossOnFill: { price: "1.09500" }, takeProfitOnFill: { price: "1.10500" } } }) });
    expect(full.result).toMatchObject({ status: "FULL_FILL_REQUIRES_VERIFICATION", orderFilled: false });
  });

  it("verifies a matching broker read and rejects a mismatch without another order", async () => {
    let calls = 0;
    const transport: PracticeExecutionTransport = async (request) => {
      calls += 1;
      expect(request.method).toBe("GET");
      if (request.url.endsWith("/transactions/10")) return { status: 200, body: JSON.stringify({ transaction: { clientOrderID: KEY } }) };
      if (request.url.endsWith("/orders/11")) return { status: 200, body: JSON.stringify({ order: { state: "FILLED" } }) };
      if (request.url.endsWith("/trades/12")) return { status: 200, body: JSON.stringify({ trade: { currentUnits: "40000", price: "1.10005", stopLossOrder: { price: "1.09500" }, takeProfitOrder: { price: "1.10500" } } }) };
      return { status: 200, body: JSON.stringify({ position: { long: { units: "40000" }, marginUsed: "880.00" } }) };
    };
    const matched = await readPracticeBrokerVerification({
      transport,
      host: PRACTICE_REST_ORIGIN,
      accountId: ACCOUNT,
      transactionId: "10",
      orderId: "11",
      tradeId: "12",
      clientOrderId: KEY,
      expectedUnits: 40000,
      expectedDirection: "BUY",
      expectedStop: "1.09500",
      expectedTarget: "1.10500",
    });
    expect(matched).toMatchObject({ status: "BROKER_FIELDS_MATCH", orderFilled: false, transportCalls: 4 });
    const mismatched = await readPracticeBrokerVerification({
      transport,
      host: PRACTICE_REST_ORIGIN,
      accountId: ACCOUNT,
      transactionId: "10",
      orderId: "11",
      tradeId: "12",
      clientOrderId: "different-key",
      expectedUnits: 40000,
      expectedDirection: "BUY",
      expectedStop: "1.09500",
      expectedTarget: "1.10500",
    });
    expect(mismatched.status).toBe("EXECUTION_STATUS_UNKNOWN");
    expect(calls).toBe(8);
    let missingCalls = 0;
    const missing = await readPracticeBrokerVerification({
      transport: async (request) => {
        missingCalls += 1;
        expect(request.method).toBe("GET");
        return { status: 200, body: "{}" };
      },
      host: PRACTICE_REST_ORIGIN,
      accountId: ACCOUNT,
      transactionId: "10",
      orderId: "11",
      tradeId: "12",
      clientOrderId: KEY,
      expectedUnits: 40000,
      expectedDirection: "BUY",
      expectedStop: "1.09500",
      expectedTarget: "1.10500",
    });
    expect(missing).toMatchObject({ status: "EXECUTION_STATUS_UNKNOWN", reason: "broker_verification_incomplete", orderFilled: false });
    expect(missingCalls).toBe(4);
    const live = await readPracticeBrokerVerification({
      transport: async () => {
        throw new Error("live host must not be called");
      },
      host: "https://api-fxtrade.oanda.com",
      accountId: ACCOUNT,
      transactionId: "10",
      orderId: "11",
      tradeId: "12",
      clientOrderId: KEY,
      expectedUnits: 40000,
      expectedDirection: "BUY",
      expectedStop: "1.09500",
      expectedTarget: "1.10500",
    });
    expect(live).toMatchObject({ reason: "host_rejected", transportCalls: 0 });
  });
});

function riskInputInstrument() {
  return { name: "EUR_USD" as const, displayPrecision: 5, pipLocation: -4, minimumTradeSize: 1, tradeUnitsPrecision: 0, maximumOrderUnits: { available: true as const, value: 200_000 }, marginRate: { available: true as const, value: 0.02 } };
}

async function runOnce(
  response: { status: number; body: string } | { failure: "timeout" | "connection" },
  options?: { throwError?: boolean },
) {
  const { readiness, risk, prices, book } = context();
  let calls = 0;
  const transport: PracticeExecutionTransport = async (request) => {
    calls += 1;
    expect(request.method).toBe("POST");
    expect(request.url.startsWith(`${PRACTICE_REST_ORIGIN}/`)).toBe(true);
    expect(request.url.endsWith("/orders")).toBe(true);
    if (options?.throwError) throw new Error("dropped connection");
    return response;
  };
  const submittedKeys: string[] = [];
  const result = await attemptPracticeOrder({
    transport,
    host: PRACTICE_REST_ORIGIN,
    accountId: ACCOUNT,
    submittedKeys,
    authorizationLedger: book,
    halt: "separately_cleared",
    nowMs: NOW,
    readiness,
    risk,
    instrument: riskInputInstrument(),
    bid: prices.bid,
    ask: prices.ask,
    stopLossPrice: prices.stop,
    takeProfitPrice: prices.target,
    clientOrderId: KEY,
  });
  return { result, calls, next: { transport, host: PRACTICE_REST_ORIGIN, accountId: ACCOUNT, submittedKeys, authorizationLedger: book, halt: "separately_cleared" as const, nowMs: NOW, readiness, risk, instrument: riskInputInstrument(), bid: prices.bid, ask: prices.ask, stopLossPrice: prices.stop, takeProfitPrice: prices.target, clientOrderId: KEY } };
}
