import { describe, expect, it } from "vitest";
import { aggregateOandaStrategyDecisions, type OandaAggregateDecision, type OandaStrategyDecision } from "../src/oanda/decisionAggregate.ts";
import { assessPracticeSnapshotRisk } from "../src/oanda/practiceSnapshotRisk.ts";
import { buildPracticeReadinessSnapshot, type PracticeReadinessSnapshotInput } from "../src/oanda/practiceReadinessSnapshot.ts";
import type { EurUsdInstrumentMetadata, PracticeAccountSummary } from "../src/oanda/practiceRead.ts";

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;
const NOW = Date.UTC(2026, 11, 16, 10, 52, 30);
const PROVENANCE = { provider: "oanda" as const, environment: "practice" as const, instrument: "EUR_USD" as const, priceComponent: "bid" as const, source: "oanda_rest_candle" as const };

function decisions(sides: Partial<Record<(typeof IDS)[number], "buy" | "sell">>): OandaStrategyDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: sides[strategyId] ?? "hold" as const,
    candleTimeUtc: "2026-12-16T09:00:00.000Z",
    evidence: "unit",
  })));
}

function aggregate(sides: Partial<Record<(typeof IDS)[number], "buy" | "sell">>): OandaAggregateDecision {
  return aggregateOandaStrategyDecisions({ provenance: PROVENANCE, hourlyStatus: "valid", fourHourStatus: "valid", decisions: decisions(sides) });
}

function summary(overrides: Partial<PracticeAccountSummary> = {}): PracticeAccountSummary {
  return { currency: "USD", balance: 10_000, nav: 100_000, unrealizedPL: 0, marginUsed: 0, marginAvailable: 50_000, openTradeCount: { available: true, value: 0 }, ...overrides };
}

function instrument(): EurUsdInstrumentMetadata {
  return { name: "EUR_USD", displayPrecision: 5, pipLocation: -4, minimumTradeSize: 1, tradeUnitsPrecision: 0, maximumOrderUnits: { available: true, value: 200_000 }, marginRate: { available: true, value: 0.02 } };
}

function readiness(overrides: Partial<PracticeReadinessSnapshotInput> = {}): PracticeReadinessSnapshotInput {
  return {
    nowMs: NOW,
    summary: summary(),
    instrument: instrument(),
    quote: { bid: 1.09990, ask: 1.10000, tradeable: true, quoteObservedAtMs: NOW },
    dailyLoss: { currency: "USD", loss: 0 },
    quoteToAccountRate: null,
    accountObservedAtMs: NOW,
    instrumentObservedAtMs: NOW,
    halt: "separately_cleared",
    ...overrides,
  };
}

function assess(overrides: Partial<Parameters<typeof assessPracticeSnapshotRisk>[0]> = {}, readinessOverrides: Partial<PracticeReadinessSnapshotInput> = {}) {
  const source = readiness(readinessOverrides);
  return assessPracticeSnapshotRisk({
    snapshot: buildPracticeReadinessSnapshot(source),
    readiness: source,
    aggregate: aggregate({ RSI: "buy", MACD: "buy" }),
    evidenceStatus: "EVIDENCE_VALID",
    h1Freshness: "fresh",
    h4Freshness: "fresh",
    intelligenceDirection: "up",
    stopLossPrice: 1.09500,
    takeProfitPrice: 1.10500,
    riskPercent: 2,
    idempotencyKey: "practice-snapshot-001",
    existingIntentKeys: [],
    ...overrides,
  });
}

function closed(result: ReturnType<typeof assessPracticeSnapshotRisk>) {
  expect(result.orderAuthorized).toBe(false);
  expect(result.executionAvailable).toBe(false);
  expect(result.ordersEnabled).toBe(false);
  expect(result.liveTrading).toBe(false);
  expect(result.executableOrder).toBe(false);
  expect(result.signalEligible).toBe(false);
  expect(result.risk === null || result.risk.orderAuthorized === false).toBe(true);
}

describe("OANDA practice snapshot risk", () => {
  it("passes a confirmed buy through the existing risk controls without authorizing it", () => {
    const result = assess();
    expect(result.status).toBe("RISK_PASSED_REQUIRES_MANUAL_REVIEW");
    expect(result.direction).toBe("BUY");
    expect(result.riskStatus).toBe("checks_passed");
    expect(result.risk?.tradeUnits).toBe(40_000);
    expect(result.risk?.riskAmount).toBe(200);
    expect(result.reasons).toEqual([]);
    closed(result);
  });

  it("passes a confirmed sell through the existing risk controls", () => {
    const result = assess({
      aggregate: aggregate({ RSI: "sell", MACD: "sell" }),
      stopLossPrice: 1.10500,
      takeProfitPrice: 1.09500,
    }, {
      quote: { bid: 1.10000, ask: 1.10010, tradeable: true, quoteObservedAtMs: NOW },
    });
    expect(result.reasons).toEqual([]);
    expect(result.status).toBe("RISK_PASSED_REQUIRES_MANUAL_REVIEW");
    expect(result.direction).toBe("SELL");
    expect(result.riskStatus).toBe("checks_passed");
    closed(result);
  });

  it("rejects a snapshot that is not ready", () => {
    const result = assess({}, { summary: null });
    expect(result.status).toBe("SNAPSHOT_NOT_READY");
    expect(result.reasons).toContain("missing_account_summary");
    expect(result.risk).toBeNull();
  });

  it("rejects invalid snapshot data", () => {
    const result = assess({}, { halt: "fail_closed" });
    expect(result.status).toBe("SNAPSHOT_INVALID");
    expect(result.reasons).toContain("emergency_halt");
    expect(result.risk).toBeNull();
  });

  it("rejects a missing candidate", () => {
    const result = assess({ aggregate: null });
    expect(result.status).toBe("NO_CONFIRMED_SIGNAL");
    expect(result.reasons).toEqual(["missing_candidate"]);
    expect(result.riskStatus).toBe("not_run");
  });

  it("rejects a report with no confirmed signal", () => {
    const result = assess({ aggregate: aggregate({}) });
    expect(result.status).toBe("NO_CONFIRMED_SIGNAL");
    expect(result.reasons).toContain("no_entries");
    expect(result.risk).toBeNull();
  });

  it("does not turn a strategy disagreement or an intelligence direction into a candidate", () => {
    const result = assess({
      aggregate: aggregate({ RSI: "buy", EMA_TREND: "sell" }),
      intelligenceDirection: "up",
    });
    expect(result.status).toBe("NO_CONFIRMED_SIGNAL");
    expect(result.reasons).toEqual(["strategy_disagreement"]);
    expect(result.direction).toBeNull();
    expect(result.risk).toBeNull();
  });

  it("rejects invalid evidence", () => {
    const result = assess({ evidenceStatus: "EVIDENCE_INVALID" });
    expect(result.status).toBe("EVIDENCE_INVALID");
    expect(result.reasons).toEqual(["invalid_evidence"]);
  });

  it("rejects stale H1 data", () => {
    const result = assess({ h1Freshness: "stale" });
    expect(result.status).toBe("STALE_MARKET_DATA");
    expect(result.reasons).toEqual(["stale_h1"]);
  });

  it("rejects stale H4 data", () => {
    const result = assess({ h4Freshness: "stale" });
    expect(result.status).toBe("STALE_MARKET_DATA");
    expect(result.reasons).toEqual(["stale_h4"]);
  });

  it("rejects a missing stop loss", () => {
    const result = assess({ stopLossPrice: null });
    expect(result.status).toBe("RISK_REJECTED");
    expect(result.reasons).toEqual(["missing_stop_loss"]);
    expect(result.risk).toBeNull();
  });

  it("rejects a missing take profit", () => {
    const result = assess({ takeProfitPrice: null });
    expect(result.status).toBe("RISK_REJECTED");
    expect(result.reasons).toEqual(["missing_take_profit"]);
    expect(result.risk).toBeNull();
  });

  it("rejects risk above 2 percent", () => {
    const result = assess({ riskPercent: 2.01 });
    expect(result.status).toBe("RISK_REJECTED");
    expect(result.reasons).toContain("risk_percent_limit");
    expect(result.risk?.orderAuthorized).toBe(false);
  });

  it("rejects a size above 2 lots", () => {
    const result = assess({ stopLossPrice: 1.09800 }, {
      summary: summary({ balance: 1_000_000, nav: 2_000_000, marginAvailable: 2_000_000 }),
    });
    expect(result.status).toBe("RISK_REJECTED");
    expect(result.reasons).toContain("lot_size_limit");
  });

  it("rejects a daily loss at or above 100 before risk sizing", () => {
    const result = assess({}, { dailyLoss: { currency: "USD", loss: 100 } });
    expect(result.status).toBe("SNAPSHOT_INVALID");
    expect(result.reasons).toContain("daily_loss_limit");
    expect(result.risk).toBeNull();
  });

  it("rejects projected margin above 25 percent of NAV", () => {
    const result = assess({}, {
      summary: summary({ nav: 10_000, marginUsed: 2_000, marginAvailable: 8_000 }),
    });
    expect(result.status).toBe("RISK_REJECTED");
    expect(result.reasons).toContain("margin_utilization");
  });

  it("rejects a non-USD account without a conversion rate", () => {
    const result = assess({}, {
      summary: summary({ currency: "CHF" }),
      dailyLoss: { currency: "CHF", loss: 0 },
      quoteToAccountRate: null,
    });
    expect(result.status).toBe("SNAPSHOT_NOT_READY");
    expect(result.reasons).toContain("conversion_required");
    expect(result.risk).toBeNull();
  });

  it("rejects an emergency halt that is not cleared", () => {
    const result = assess({}, { halt: null });
    expect(result.status).toBe("SNAPSHOT_NOT_READY");
    expect(result.reasons).toContain("missing_emergency_halt");
    const closedHalt = assess({}, { halt: "fail_closed" });
    expect(closedHalt.status).toBe("SNAPSHOT_INVALID");
    expect(closedHalt.reasons).toContain("emergency_halt");
  });

  it("rejects a duplicate idempotency key", () => {
    const result = assess({ existingIntentKeys: ["practice-snapshot-001"] });
    expect(result.status).toBe("RISK_REJECTED");
    expect(result.reasons).toContain("duplicate_intent");
  });

  it("keeps execution flags false after a passing risk result", () => {
    const buy = assess();
    const sell = assess({
      aggregate: aggregate({ RSI: "sell", MACD: "sell" }),
      stopLossPrice: 1.10500,
      takeProfitPrice: 1.09500,
    }, {
      quote: { bid: 1.10000, ask: 1.10010, tradeable: true, quoteObservedAtMs: NOW },
    });
    closed(buy);
    closed(sell);
    expect(buy.status).toBe("RISK_PASSED_REQUIRES_MANUAL_REVIEW");
    expect(sell.executionAvailable).toBe(false);
  });
});
