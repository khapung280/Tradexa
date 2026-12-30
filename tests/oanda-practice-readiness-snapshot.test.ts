import { describe, expect, it } from "vitest";
import { DEMO_RISK_POLICY } from "../src/jforex/demoRiskPolicy.ts";
import { QUOTE_MAX_AGE_MS } from "../src/jforex/conversion.ts";
import { DEFAULT_MAX_DAILY_LOSS, DEFAULT_MAX_LOTS, DEFAULT_MAX_RISK_PERCENT } from "../src/risk/limits.ts";
import { buildPracticeReadinessSnapshot, type PracticeReadinessSnapshotInput } from "../src/oanda/practiceReadinessSnapshot.ts";
import type { EurUsdInstrumentMetadata, PracticeAccountSummary } from "../src/oanda/practiceRead.ts";

const NOW = Date.UTC(2026, 11, 16, 10, 52, 30);

function summary(overrides: Partial<PracticeAccountSummary> = {}): PracticeAccountSummary {
  return {
    currency: "USD",
    balance: 10_000,
    nav: 100_000,
    unrealizedPL: 0,
    marginUsed: 0,
    marginAvailable: 50_000,
    openTradeCount: { available: true, value: 0 },
    ...overrides,
  };
}

function instrument(overrides: Partial<EurUsdInstrumentMetadata> = {}): EurUsdInstrumentMetadata {
  return {
    name: "EUR_USD",
    displayPrecision: 5,
    pipLocation: -4,
    minimumTradeSize: 1,
    tradeUnitsPrecision: 0,
    maximumOrderUnits: { available: true, value: 200_000 },
    marginRate: { available: true, value: 0.02 },
    ...overrides,
  };
}

function input(overrides: Partial<PracticeReadinessSnapshotInput> = {}): PracticeReadinessSnapshotInput {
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

function closed(result: ReturnType<typeof buildPracticeReadinessSnapshot>) {
  expect(result.ordersEnabled).toBe(false);
  expect(result.orderAuthorized).toBe(false);
  expect(result.executionAvailable).toBe(false);
  expect(result.liveTrading).toBe(false);
  expect(result.signalEligible).toBe(false);
  expect(result.signalAuthorized).toBe(false);
  expect(result.executableOrder).toBe(false);
  expect(result.activeProvider).toBe("jforex");
  expect(result.cutover).toBe("not_approved");
  expect(JSON.stringify(result).includes("READY_FOR_MANUAL_REVIEW")).toBe(false);
}

describe("OANDA practice readiness snapshot", () => {
  it("accepts a complete practice snapshot without authorizing an order", () => {
    const result = buildPracticeReadinessSnapshot(input());
    expect(result.status).toBe("READY_FOR_RISK_ASSESSMENT");
    expect(result.reasons).toEqual([]);
    expect(result.account.status).toBe("valid");
    expect(result.instrument.status).toBe("valid");
    expect(result.quote).toMatchObject({ status: "valid", bid: 1.09990, ask: 1.10000 });
    expect(result.dailyLoss.status).toBe("valid");
    expect(result.conversion).toEqual({ status: "valid", reasons: [], quoteToAccountRate: 1 });
    expect(result.emergencyHalt.status).toBe("cleared");
    expect(result.observations).toEqual({ account: "fresh", instrument: "fresh", quote: "fresh" });
    expect(result.limits).toEqual({
      maxRiskPercent: DEFAULT_MAX_RISK_PERCENT,
      maxLots: DEFAULT_MAX_LOTS,
      maxDailyLoss: DEFAULT_MAX_DAILY_LOSS,
      maxProjectedMarginUtilizationPercent: DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent,
      marginSafetyFactor: DEMO_RISK_POLICY.marginSafetyFactor,
      quoteMaxAgeMs: QUOTE_MAX_AGE_MS,
    });
    closed(result);
  });

  it("reports a missing account summary", () => {
    const result = buildPracticeReadinessSnapshot(input({ summary: null }));
    expect(result.status).toBe("NOT_READY");
    expect(result.account).toEqual({ status: "missing", reasons: ["missing_account_summary"] });
    expect(result.reasons).toContain("missing_account_summary");
    closed(result);
  });

  it("rejects an invalid account currency", () => {
    const result = buildPracticeReadinessSnapshot(input({
      summary: summary({ currency: "US" }),
      dailyLoss: { currency: "US", loss: 0 },
    }));
    expect(result.status).toBe("INVALID_DATA");
    expect(result.account.reasons).toContain("invalid_currency");
    closed(result);
  });

  it("reports missing instrument metadata", () => {
    const result = buildPracticeReadinessSnapshot(input({ instrument: null }));
    expect(result.status).toBe("NOT_READY");
    expect(result.instrument).toEqual({ status: "missing", reasons: ["missing_instrument"] });
  });

  it("reports a missing bid", () => {
    const result = buildPracticeReadinessSnapshot(input({
      quote: { bid: null, ask: 1.10000, tradeable: true, quoteObservedAtMs: NOW },
    }));
    expect(result.status).toBe("NOT_READY");
    expect(result.quote.reasons).toContain("missing_bid");
    expect(result.quote.bid).toBeNull();
  });

  it("reports a missing ask", () => {
    const result = buildPracticeReadinessSnapshot(input({
      quote: { bid: 1.09990, ask: null, tradeable: true, quoteObservedAtMs: NOW },
    }));
    expect(result.status).toBe("NOT_READY");
    expect(result.quote.reasons).toEqual(["missing_ask"]);
  });

  it("rejects a quote older than 15 seconds", () => {
    const result = buildPracticeReadinessSnapshot(input({
      quote: { bid: 1.09990, ask: 1.10000, tradeable: true, quoteObservedAtMs: NOW - QUOTE_MAX_AGE_MS - 1 },
    }));
    expect(result.status).toBe("INVALID_DATA");
    expect(result.quote.reasons).toContain("stale_quote");
    expect(result.observations.quote).toBe("invalid");
  });

  it("rejects a quote timestamp in the future", () => {
    const result = buildPracticeReadinessSnapshot(input({
      quote: { bid: 1.09990, ask: 1.10000, tradeable: true, quoteObservedAtMs: NOW + 1 },
    }));
    expect(result.status).toBe("INVALID_DATA");
    expect(result.quote.reasons).toContain("future_quote");
  });

  it("rejects a quote that is not tradeable", () => {
    const result = buildPracticeReadinessSnapshot(input({
      quote: { bid: 1.09990, ask: 1.10000, tradeable: false, quoteObservedAtMs: NOW },
    }));
    expect(result.status).toBe("INVALID_DATA");
    expect(result.quote.reasons).toContain("not_tradeable");
  });

  it("reports a missing daily loss", () => {
    const result = buildPracticeReadinessSnapshot(input({ dailyLoss: null }));
    expect(result.status).toBe("NOT_READY");
    expect(result.dailyLoss).toEqual({ status: "missing", reasons: ["daily_loss_unvalidated"] });
  });

  it("rejects a daily loss at or above 100", () => {
    const atLimit = buildPracticeReadinessSnapshot(input({ dailyLoss: { currency: "USD", loss: 100 } }));
    const above = buildPracticeReadinessSnapshot(input({ dailyLoss: { currency: "USD", loss: 100.01 } }));
    expect(atLimit.status).toBe("INVALID_DATA");
    expect(atLimit.dailyLoss.reasons).toEqual(["daily_loss_limit"]);
    expect(above.dailyLoss.reasons).toEqual(["daily_loss_limit"]);
  });

  it("rejects a daily loss in another currency", () => {
    const result = buildPracticeReadinessSnapshot(input({ dailyLoss: { currency: "CHF", loss: 0 } }));
    expect(result.status).toBe("INVALID_DATA");
    expect(result.dailyLoss.reasons).toEqual(["daily_loss_currency_mismatch"]);
  });

  it("uses a conversion rate of 1 for a USD account", () => {
    const omitted = buildPracticeReadinessSnapshot(input({ quoteToAccountRate: null }));
    const supplied = buildPracticeReadinessSnapshot(input({ quoteToAccountRate: 5 }));
    expect(omitted.conversion).toEqual({ status: "valid", reasons: [], quoteToAccountRate: 1 });
    expect(supplied.conversion.quoteToAccountRate).toBe(1);
    expect(supplied.status).toBe("READY_FOR_RISK_ASSESSMENT");
  });

  it("reports a missing conversion rate for a non-USD account", () => {
    const result = buildPracticeReadinessSnapshot(input({
      summary: summary({ currency: "CHF" }),
      dailyLoss: { currency: "CHF", loss: 0 },
      quoteToAccountRate: null,
    }));
    expect(result.status).toBe("NOT_READY");
    expect(result.conversion).toEqual({ status: "missing", reasons: ["conversion_required"], quoteToAccountRate: null });
  });

  it("rejects an invalid non-USD conversion rate", () => {
    const zero = buildPracticeReadinessSnapshot(input({
      summary: summary({ currency: "CHF" }),
      dailyLoss: { currency: "CHF", loss: 0 },
      quoteToAccountRate: 0,
    }));
    const negative = buildPracticeReadinessSnapshot(input({
      summary: summary({ currency: "CHF" }),
      dailyLoss: { currency: "CHF", loss: 0 },
      quoteToAccountRate: -1,
    }));
    expect(zero.status).toBe("INVALID_DATA");
    expect(zero.conversion.reasons).toEqual(["invalid_conversion_rate"]);
    expect(negative.conversion.reasons).toEqual(["invalid_conversion_rate"]);
  });

  it("rejects a fail-closed emergency halt", () => {
    const result = buildPracticeReadinessSnapshot(input({ halt: "fail_closed" }));
    expect(result.status).toBe("INVALID_DATA");
    expect(result.emergencyHalt).toEqual({ status: "fail_closed", reasons: ["emergency_halt"] });
    closed(result);
  });

  it("reports a missing emergency halt", () => {
    const result = buildPracticeReadinessSnapshot(input({ halt: null }));
    expect(result.status).toBe("NOT_READY");
    expect(result.emergencyHalt).toEqual({ status: "missing", reasons: ["missing_emergency_halt"] });
  });

  it("accepts an explicitly cleared halt", () => {
    const cleared = buildPracticeReadinessSnapshot(input({ halt: "separately_cleared" }));
    const authorized = buildPracticeReadinessSnapshot(input({ halt: "separately_authorized_clear" }));
    expect(cleared.status).toBe("READY_FOR_RISK_ASSESSMENT");
    expect(cleared.emergencyHalt.status).toBe("cleared");
    expect(authorized.status).toBe("READY_FOR_RISK_ASSESSMENT");
    expect(authorized.emergencyHalt.status).toBe("cleared");
    expect(authorized.orderAuthorized).toBe(false);
  });

  it("reports a missing observation timestamp", () => {
    const result = buildPracticeReadinessSnapshot(input({ accountObservedAtMs: null }));
    expect(result.status).toBe("NOT_READY");
    expect(result.reasons).toContain("missing_account_observation");
    expect(result.observations.account).toBe("missing");
  });

  it("does not authorize or execute an order from any snapshot state", () => {
    const states = [
      input(),
      input({ summary: null }),
      input({ halt: "fail_closed" }),
      input({ quote: { bid: null, ask: null, tradeable: null, quoteObservedAtMs: null } }),
    ];
    for (const state of states) closed(buildPracticeReadinessSnapshot(state));
  });

  it("treats an incomplete instrument and a stale account observation as not assessable", () => {
    const incomplete = buildPracticeReadinessSnapshot(input({
      instrument: instrument({ marginRate: { available: false, reason: "unavailable" } }),
    }));
    expect(incomplete.status).toBe("NOT_READY");
    expect(incomplete.instrument.reasons).toContain("missing_margin_rate");
    const staleAccount = buildPracticeReadinessSnapshot(input({ accountObservedAtMs: NOW - QUOTE_MAX_AGE_MS - 1 }));
    expect(staleAccount.status).toBe("INVALID_DATA");
    expect(staleAccount.reasons).toContain("stale_account");
  });
});
