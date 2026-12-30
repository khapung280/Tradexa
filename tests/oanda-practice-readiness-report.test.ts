import { describe, expect, it } from "vitest";
import { QUOTE_MAX_AGE_MS } from "../src/jforex/conversion.ts";
import { buildPracticeReadinessReport, type PracticeReadinessReport } from "../src/oanda/practiceReadinessReport.ts";
import type { PracticeReadinessSnapshotInput } from "../src/oanda/practiceReadinessSnapshot.ts";
import { unavailableOandaSignalReport, type OandaSignalReport } from "../src/oanda/signalReport.ts";
import type { TimeframeIntelligence } from "../src/oanda/marketIntelligence.ts";
import { handleDashboardRequest } from "../src/web/api.ts";

const NOW = Date.UTC(2026, 11, 16, 10, 52, 30);

const freshFrame: TimeframeIntelligence = {
  direction: "flat",
  regime: "ranging",
  volatility: "normal",
  momentum: "neutral",
  emaAligned: false,
  freshness: "fresh",
};

function signal(overrides: Partial<OandaSignalReport["combined"]> = {}, freshness: TimeframeIntelligence["freshness"] = "fresh"): OandaSignalReport {
  const base = unavailableOandaSignalReport({ generatedAtUtc: new Date(NOW).toISOString(), ledgerStatus: "ok", reason: "unit" });
  const frame = { ...freshFrame, freshness };
  return {
    ...base,
    h1: [{ strategyId: "RSI", timeframe: "H1", decision: "BUY", originalDecision: "buy", candleTimeUtc: "2026-12-16T09:00:00.000Z", indicators: base.h1[0]?.indicators ?? emptyIndicators(), trend: null, evidenceStatus: "EVIDENCE_VALID" }],
    h4: [{ strategyId: "MACD", timeframe: "H4", decision: "BUY", originalDecision: "buy", candleTimeUtc: "2026-12-16T08:00:00.000Z", indicators: base.h1[0]?.indicators ?? emptyIndicators(), trend: null, evidenceStatus: "EVIDENCE_VALID" }],
    combined: {
      ...base.combined,
      buyCount: 2,
      sellCount: 0,
      noSignalCount: 8,
      uniqueBuyStrategies: ["RSI", "MACD"],
      uniqueSellStrategies: [],
      classifierVerdict: "BUY CANDIDATE",
      classifierReason: "confirmed",
      finalStatus: "CONFIRMED_BUY",
      evidenceStatus: "EVIDENCE_VALID",
      ...overrides,
    },
    intelligence: {
      ...base.intelligence,
      available: true,
      reason: null,
      h1: frame,
      h4: frame,
      summary: "Market context only. This does not authorize an order.",
      canAuthorizeOrder: false,
    },
  };
}

function emptyIndicators(): OandaSignalReport["h1"][number]["indicators"] {
  return {
    open: null, high: null, low: null, close: null, volume: null,
    ema20: null, ema50: null, ema200: null, previousEma20: null, previousEma50: null, previousEma200: null, previousClose: null,
    rsi14: null, previousRsi14: null, macd: null, macdSignal: null, previousMacd: null, previousMacdSignal: null,
  };
}

function readiness(overrides: Partial<PracticeReadinessSnapshotInput> = {}): PracticeReadinessSnapshotInput {
  return {
    nowMs: NOW,
    summary: { currency: "USD", balance: 10_000, nav: 100_000, unrealizedPL: 0, marginUsed: 0, marginAvailable: 50_000, openTradeCount: { available: true, value: 0 } },
    instrument: { name: "EUR_USD", displayPrecision: 5, pipLocation: -4, minimumTradeSize: 1, tradeUnitsPrecision: 0, maximumOrderUnits: { available: true, value: 200_000 }, marginRate: { available: true, value: 0.02 } },
    quote: { bid: 1.09990, ask: 1.10000, tradeable: true, quoteObservedAtMs: NOW },
    dailyLoss: { currency: "USD", loss: 0 },
    quoteToAccountRate: null,
    accountObservedAtMs: NOW,
    instrumentObservedAtMs: NOW,
    halt: "separately_cleared",
    ...overrides,
  };
}

function report(signalOverrides: Partial<OandaSignalReport["combined"]> = {}, readinessOverrides: Partial<PracticeReadinessSnapshotInput> = {}, trade: Partial<Parameters<typeof buildPracticeReadinessReport>[0]> = {}): PracticeReadinessReport {
  return buildPracticeReadinessReport({
    generatedAtUtc: new Date(NOW).toISOString(),
    signal: signal(signalOverrides),
    readiness: readiness(readinessOverrides),
    stopLossPrice: 1.09500,
    takeProfitPrice: 1.10500,
    riskPercent: 2,
    idempotencyKey: "practice-report-001",
    existingIntentKeys: [],
    ...trade,
  });
}

function codes(result: PracticeReadinessReport): string[] {
  return result.blockers.map((item) => item.code);
}

describe("OANDA practice readiness report", () => {
  it("builds a structured report and keeps execution disabled", () => {
    const result = report();
    expect(result.generatedAtUtc).toBe("2026-12-16T10:52:30.000Z");
    expect(result.strategy.buyCount).toBe(2);
    expect(result.account.currency).toBe("USD");
    expect(result.market.spread).toBe(0.0001);
    expect(result.risk.limits.maxDailyLoss).toBe(100);
    expect(result.risk.limits.quoteMaxAgeMs).toBe(QUOTE_MAX_AGE_MS);
    expect(result.ordersEnabled).toBe(false);
    expect(result.orderAuthorized).toBe(false);
    expect(result.executionAvailable).toBe(false);
    expect(result.liveTrading).toBe(false);
    expect(result.signalEligible).toBe(false);
    expect(result.executableOrder).toBe(false);
    expect(result.strategy.intelligenceCanAuthorizeOrder).toBe(false);
  });

  it("preserves a report with no confirmed signal", () => {
    const result = report({ finalStatus: "NO_CONFIRMED_SIGNAL", classifierVerdict: "NO VALID SIGNAL", classifierReason: "no_entries", buyCount: 0, uniqueBuyStrategies: [] });
    expect(result.status).toBe("NO_CONFIRMED_SIGNAL");
    expect(codes(result)).toContain("no_entries");
  });

  it("preserves strategy disagreement", () => {
    const result = report({ finalStatus: "NO_CONFIRMED_SIGNAL", classifierVerdict: "STRATEGY DISAGREEMENT", classifierReason: "strategy_disagreement", buyCount: 1, sellCount: 1, uniqueBuyStrategies: ["RSI"], uniqueSellStrategies: ["EMA_TREND"] });
    expect(result.status).toBe("NO_CONFIRMED_SIGNAL");
    expect(result.strategy.disagreement).toBe(true);
    expect(codes(result)).toContain("strategy_disagreement");
    expect(result.orderAuthorized).toBe(false);
  });

  it("reports a missing account without inventing balances", () => {
    const result = report({ }, { summary: null });
    expect(result.status).toBe("ACCOUNT_DATA_NOT_READY");
    expect(result.account.balance).toBeNull();
    expect(result.account.nav).toBeNull();
    expect(codes(result)).toContain("missing_account_summary");
  });

  it("reports a stale account observation", () => {
    const result = report({}, { accountObservedAtMs: NOW - QUOTE_MAX_AGE_MS - 1 });
    expect(result.status).toBe("ACCOUNT_DATA_NOT_READY");
    expect(codes(result)).toContain("stale_account");
  });

  it("reports missing instrument data", () => {
    const result = report({}, { instrument: null });
    expect(result.status).toBe("MARKET_DATA_NOT_READY");
    expect(codes(result)).toContain("missing_instrument");
  });

  it("reports a missing bid and ask", () => {
    const result = report({}, { quote: { bid: null, ask: null, tradeable: true, quoteObservedAtMs: NOW } });
    expect(result.status).toBe("MARKET_DATA_NOT_READY");
    expect(result.market.bid).toBeNull();
    expect(result.market.ask).toBeNull();
    expect(result.market.spread).toBeNull();
    expect(codes(result)).toEqual(expect.arrayContaining(["missing_bid", "missing_ask"]));
  });

  it("reports a stale quote", () => {
    const result = report({}, { quote: { bid: 1.09990, ask: 1.10000, tradeable: true, quoteObservedAtMs: NOW - QUOTE_MAX_AGE_MS - 1 } });
    expect(result.status).toBe("MARKET_DATA_NOT_READY");
    expect(result.market.quoteFresh).toBe(false);
    expect(codes(result)).toContain("stale_quote");
  });

  it("reports an invalid daily loss", () => {
    const result = report({}, { dailyLoss: { currency: "USD", loss: 100 } });
    expect(result.status).toBe("RISK_BLOCKED");
    expect(codes(result)).toContain("daily_loss_limit");
  });

  it("reports a missing conversion rate", () => {
    const result = report({}, { summary: { currency: "CHF", balance: 10_000, nav: 100_000, unrealizedPL: 0, marginUsed: 0, marginAvailable: 50_000, openTradeCount: { available: true, value: 0 } }, dailyLoss: { currency: "CHF", loss: 0 }, quoteToAccountRate: null });
    expect(result.status).toBe("RISK_BLOCKED");
    expect(codes(result)).toContain("conversion_required");
    expect(result.risk.quoteToAccountRate).toBeNull();
  });

  it("reports a fail-closed emergency halt", () => {
    const result = report({}, { halt: "fail_closed" });
    expect(result.status).toBe("RISK_BLOCKED");
    expect(result.risk.emergencyHalt).toBe("fail_closed");
    expect(codes(result)).toContain("emergency_halt");
  });

  it("reports a missing emergency halt", () => {
    const result = report({}, { halt: null });
    expect(result.status).toBe("RISK_BLOCKED");
    expect(result.risk.emergencyHalt).toBe("missing");
    expect(codes(result)).toContain("missing_emergency_halt");
  });

  it("reports a risk rejection", () => {
    const result = report({}, {}, { riskPercent: 3 });
    expect(result.status).toBe("RISK_BLOCKED");
    expect(result.risk.reasons).toContain("risk_percent_limit");
  });

  it("keeps a passing risk at manual review with execution disabled", () => {
    const result = report();
    expect(result.status).toBe("AWAITING_MANUAL_REVIEW");
    expect(result.risk.status).toBe("RISK_PASSED_REQUIRES_MANUAL_REVIEW");
    expect(codes(result)).toContain("execution_disabled");
    expect(result.executableOrder).toBe(false);
    expect(result.orderAuthorized).toBe(false);
  });

  it("shows a supplied retrieval and keeps a failed retrieval from becoming zero", () => {
    const shown = report({}, { dailyLoss: { currency: "USD", loss: 0 } }, {
      transactionRetrieval: {
        ordersEnabled: false, orderAuthorized: false, executionAvailable: false, liveTrading: false, signalEligible: false, executableOrder: false,
        ok: true, reason: null, requests: 2, discoveryRequests: 1, pageRequests: 1, pagesDiscovered: 1, pagesRetrieved: 1,
        expectedCount: 1, uniqueTransactions: 1, rangeComplete: true, dayStartMs: Date.UTC(2026, 11, 16), dayEndMs: Date.UTC(2026, 11, 17),
        netRealized: -4, loss: 4, currency: "USD",
      },
    });
    expect(shown.dailyRealized).toMatchObject({
      utcDate: "2026-12-16", discovery: "validated", pagesDiscovered: 1, pagesRetrieved: 1,
      uniqueTransactions: 1, expectedCount: 1, rangeComplete: true, netRealized: -4, loss: 4, requests: 2,
    });
    expect(shown.executableOrder).toBe(false);
    expect(shown.orderAuthorized).toBe(false);
    const failed = report({}, { dailyLoss: { currency: "USD", loss: 0 } }, {
      transactionRetrieval: {
        ordersEnabled: false, orderAuthorized: false, executionAvailable: false, liveTrading: false, signalEligible: false, executableOrder: false,
        ok: false, reason: "missing_transaction_id", requests: 2, discoveryRequests: 1, pageRequests: 1, pagesDiscovered: 1, pagesRetrieved: 0,
        expectedCount: 1, uniqueTransactions: null, rangeComplete: false, dayStartMs: Date.UTC(2026, 11, 16), dayEndMs: Date.UTC(2026, 11, 17),
        netRealized: null, loss: null, currency: null,
      },
    });
    expect(failed.dailyRealized.loss).toBeNull();
    expect(failed.dailyRealized.netRealized).toBeNull();
    expect(failed.dailyRealized.discovery).toBe("incomplete");
    expect(failed.dailyRealized.reason).toBe("missing_transaction_id");
    expect(failed.orderAuthorized).toBe(false);
    expect(failed.executableOrder).toBe(false);
  });

  it("serves a GET-only readiness report without calling a broker", async () => {
    const original = globalThis.fetch;
    let networkCalls = 0;
    globalThis.fetch = (async () => {
      networkCalls += 1;
      throw new Error("broker disabled");
    }) as typeof fetch;
    try {
      const ready = await handleDashboardRequest({
        method: "GET",
        path: "/api/oanda-readiness",
        search: new URLSearchParams(),
        peer: "127.0.0.1",
        authorization: null,
        nowMs: NOW,
        token: null,
        oandaLedgerPath: "C:/missing-oanda-readiness.jsonl",
        practiceHalt: "fail_closed",
        practiceEnv: {
          OANDA_ENVIRONMENT: "practice",
          OANDA_MARKET_DATA_ENABLED: "true",
          OANDA_API_TOKEN: "practice-token-value",
          OANDA_ACCOUNT_ID: "practice-test-account",
        },
        practiceTransport: async () => {
          throw new Error("reader unavailable");
        },
        practiceSleep: async () => undefined,
      });
      expect(ready.status).toBe(200);
      const body = JSON.parse(ready.body) as PracticeReadinessReport;
      expect(body.generatedAtUtc).toBe("2026-12-16T10:52:30.000Z");
      expect(body.status).toBe("NO_CONFIRMED_SIGNAL");
      expect(body.account.balance).toBeNull();
      expect(body.market.bid).toBeNull();
      expect(codes(body)).toEqual(expect.arrayContaining(["missing_account_summary", "emergency_halt", "execution_disabled"]));
      expect(body.ordersEnabled).toBe(false);
      expect(body.tradeReady).toBe(false);
      expect(body.overallReadiness).toBe("BLOCKED");
      expect(body.dailyRealized.loss).toBeNull();
      expect(networkCalls).toBe(0);
      const posted = await handleDashboardRequest({
        method: "POST",
        path: "/api/oanda-readiness",
        search: new URLSearchParams(),
        peer: "127.0.0.1",
        authorization: null,
        nowMs: NOW,
        token: null,
        practiceHalt: "fail_closed",
      });
      expect(posted.status).toBe(405);
      expect(posted.body).toContain("read-only");
      expect(networkCalls).toBe(0);
    } finally {
      globalThis.fetch = original;
    }
  });
});
