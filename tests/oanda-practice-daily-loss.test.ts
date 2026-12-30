import { describe, expect, it } from "vitest";
import { readEmergencyHalt } from "../src/jforex/emergencyHalt.ts";
import { PRACTICE_REST_ORIGIN } from "../src/oanda/marketData.ts";
import { interpretEmergencyHalt } from "../src/oanda/practiceAuthorization.ts";
import { assessPracticeDailyRealizedLoss, practiceUtcDayWindow, type PracticeLedgerTransaction } from "../src/oanda/practiceDailyLoss.ts";
import { validatePracticeDailyLoss } from "../src/oanda/practicePricing.ts";
import { oandaPracticeReadEndpointAllowed } from "../src/oanda/practiceRead.ts";
import { assessPracticeTradeRisk, type PracticeRiskInput } from "../src/oanda/practiceRisk.ts";
import { buildPracticeReadinessSnapshot } from "../src/oanda/practiceReadinessSnapshot.ts";

const NOW = Date.UTC(2026, 11, 16, 11, 57, 4);
const DAY = practiceUtcDayWindow(NOW);

function range(transactions: PracticeLedgerTransaction[], lastTransactionId = Number(transactions[transactions.length - 1]?.id ?? 1)) {
  return { fromId: 1, toId: lastTransactionId, lastTransactionId, transactions };
}

function tx(id: string, type: string, fields: Partial<PracticeLedgerTransaction> = {}, timeMs = DAY.dayStartMs + 60_000): PracticeLedgerTransaction {
  return { id, type, time: new Date(timeMs).toISOString(), ...fields };
}

function riskInput(overrides: Partial<PracticeRiskInput> = {}): PracticeRiskInput {
  return {
    summary: { currency: "USD", balance: 10_000, nav: 100_000, unrealizedPL: 0, marginUsed: 0, marginAvailable: 50_000, openTradeCount: { available: true, value: 0 } },
    instrument: { name: "EUR_USD", displayPrecision: 5, pipLocation: -4, minimumTradeSize: 1, tradeUnitsPrecision: 0, maximumOrderUnits: { available: true, value: 200_000 }, marginRate: { available: true, value: 0.02 } },
    direction: "BUY",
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
    idempotencyKey: "practice-loss-001",
    existingIntentKeys: [],
    ...overrides,
  };
}

describe("OANDA practice daily realized loss and halt recovery", () => {
  it("sums a complete UTC-day window and keeps a valid loss from authorizing a trade", () => {
    const result = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: range([
        tx("1", "ORDER_FILL", { pl: "-40.00000", commission: "-1.50000", financing: "-0.25000", guaranteedExecutionFee: "-0.25000" }),
        tx("2", "DAILY_FINANCING", { financing: "-2.00000" }),
      ]),
    });
    expect(DAY.dayStartMs).toBe(Date.UTC(2026, 11, 16));
    expect(DAY.dayEndMs - DAY.dayStartMs).toBe(86_400_000);
    expect(result).toMatchObject({ ok: true, currency: "USD", loss: 44, netRealized: -44, executableOrder: false, orderAuthorized: false });
    const passed = assessPracticeTradeRisk(riskInput({ dailyLoss: { currency: "USD", loss: result.loss ?? 0 } }));
    expect(passed.status).toBe("checks_passed");
    expect(passed.orderAuthorized).toBe(false);
    expect(passed.executableOrder).toBe(false);
  });

  it("includes the UTC midnight open and excludes the next midnight", () => {
    const result = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: range([
        tx("1", "ORDER_FILL", { pl: "-5.00000" }, DAY.dayStartMs),
        tx("2", "ORDER_FILL", { pl: "-9.00000" }, DAY.dayEndMs - 1),
        tx("3", "ORDER_FILL", { pl: "-100.00000" }, DAY.dayEndMs),
        tx("4", "ORDER_FILL", { pl: "-7.00000" }, DAY.dayStartMs - 1),
      ]),
    });
    expect(result.loss).toBe(14);
    expect(result.includedIds).toEqual(["1", "2"]);
  });

  it("rejects a repeated transaction id with different economics and ignores an identical copy", () => {
    const conflict = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: range([tx("1", "ORDER_FILL", { pl: "-5.00000" }), tx("1", "ORDER_FILL", { pl: "-8.00000" })]),
    });
    expect(conflict).toMatchObject({ ok: false, reason: "duplicate_transaction_conflict", loss: null });
    const copy = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: range([tx("1", "ORDER_FILL", { pl: "-5.00000" }), tx("1", "ORDER_FILL", { pl: "-5.00000" })]),
    });
    expect(copy).toMatchObject({ ok: true, loss: 5, includedIds: ["1"] });
  });

  it("excludes unrealized profit and deposits from realized loss", () => {
    const result = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: range([
        tx("1", "ORDER_FILL", { pl: "0.00000", commission: "-1.00000" }),
        tx("2", "TRANSFER_FUNDS", { amount: "100000.00000" }),
        tx("3", "TRANSFER_FUNDS", { amount: "-250.00000" }),
      ]),
    });
    expect(result).toMatchObject({ ok: true, loss: 1, netRealized: -1 });
    const missing = assessPracticeDailyRealizedLoss({ accountCurrency: "USD", nowMs: NOW, range: null });
    expect(missing).toMatchObject({ ok: false, reason: "transaction_range_not_executed", loss: null, executableOrder: false });
    expect(missing.requiredRead.notCalled).toBe(true);
    expect(oandaPracticeReadEndpointAllowed("GET", new URL("/v3/accounts/practice-test/transactions/idrange?from=1&to=2", PRACTICE_REST_ORIGIN))).toBe(false);
  });

  it("rejects a loss at or above 100, a bad number, and the wrong currency", () => {
    expect(validatePracticeDailyLoss("USD", { currency: "USD", loss: 100 })).toMatchObject({ ok: false, reason: "daily_loss_limit", executableOrder: false });
    expect(validatePracticeDailyLoss("USD", { currency: "USD", loss: 100.01 })).toMatchObject({ ok: false, reason: "daily_loss_limit" });
    expect(validatePracticeDailyLoss("USD", { currency: "USD", loss: -1 })).toMatchObject({ ok: false, reason: "invalid_daily_loss" });
    expect(validatePracticeDailyLoss("USD", { currency: "USD", loss: Number.NaN })).toMatchObject({ ok: false, reason: "invalid_daily_loss" });
    expect(validatePracticeDailyLoss("USD", { currency: "CHF", loss: 1 })).toMatchObject({ ok: false, reason: "daily_loss_currency_mismatch" });
    expect(validatePracticeDailyLoss("USD", null)).toMatchObject({ ok: false, reason: "daily_loss_unvalidated" });
    expect(assessPracticeTradeRisk(riskInput({ dailyLoss: { currency: "USD", loss: 99.99 } })).orderAuthorized).toBe(false);
  });

  it("keeps a missing, corrupt, or fail-closed halt blocked and passes only an explicit clear into risk", () => {
    expect(readEmergencyHalt("data/tradexa-demo-missing-for-test.db")).toBe("fail_closed");
    expect(interpretEmergencyHalt(null)).toBe("fail_closed");
    expect(interpretEmergencyHalt({ broken: true })).toBe("fail_closed");
    expect(interpretEmergencyHalt("fail_closed")).toBe("fail_closed");
    expect(interpretEmergencyHalt("separately_cleared")).toBe("separately_cleared");
    expect(interpretEmergencyHalt("separately_authorized_clear")).toBe("separately_cleared");
    expect(assessPracticeTradeRisk(riskInput({ emergencyHalt: "fail_closed" })).reasons).toContain("emergency_halt");
    const cleared = assessPracticeTradeRisk(riskInput({ emergencyHalt: "separately_cleared" }));
    expect(cleared.reasons).not.toContain("emergency_halt");
    expect(cleared.orderAuthorized).toBe(false);
    const base = {
      nowMs: NOW,
      summary: riskInput().summary,
      instrument: riskInput().instrument,
      quote: { bid: 1.09990, ask: 1.10000, tradeable: true, quoteObservedAtMs: NOW },
      dailyLoss: { currency: "USD" as const, loss: 0 },
      quoteToAccountRate: null,
      accountObservedAtMs: NOW,
      instrumentObservedAtMs: NOW,
    };
    expect(buildPracticeReadinessSnapshot({ ...base, halt: null }).emergencyHalt.status).toBe("missing");
    const corrupt = buildPracticeReadinessSnapshot({ ...base, halt: { broken: true } });
    expect(corrupt.emergencyHalt.status).toBe("fail_closed");
    expect(corrupt.executableOrder).toBe(false);
  });
});
