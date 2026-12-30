import { describe, expect, it } from "vitest";
import { atr } from "../src/analysis/indicators.ts";
import {
  APPROVED_PRACTICE_STOP_POLICY,
  assessPracticeStopRisk,
  computeEffectivePracticeRiskBudget,
  evaluatePracticeReadinessCalculation,
  proposePracticeStopTarget,
  readPracticeAtr,
  type PracticeStopCandle,
} from "../src/oanda/practiceStopTarget.ts";
import { buildPracticeReadinessReport } from "../src/oanda/practiceReadinessReport.ts";
import type { PracticeReadinessSnapshotInput } from "../src/oanda/practiceReadinessSnapshot.ts";
import { unavailableOandaSignalReport, type OandaSignalReport } from "../src/oanda/signalReport.ts";
import type { TimeframeIntelligence } from "../src/oanda/marketIntelligence.ts";
import { DEFAULT_MAX_DAILY_LOSS, DEFAULT_MAX_RISK_PERCENT } from "../src/risk/limits.ts";

const NOW = Date.UTC(2026, 11, 21, 15, 0, 0);
const HOUR = 3_600_000;

function candles(range: number, count = 20, lastOpen = NOW - HOUR): PracticeStopCandle[] {
  const bars: PracticeStopCandle[] = [];
  for (let index = 0; index < count; index += 1) {
    const close = 1.07;
    bars.push({
      timeMs: lastOpen - (count - 1 - index) * HOUR,
      open: close,
      high: close + range / 2,
      low: close - range / 2,
      close,
    });
  }
  return bars;
}

function proposal(overrides: Partial<Parameters<typeof proposePracticeStopTarget>[0]> = {}) {
  return proposePracticeStopTarget({
    direction: "BUY",
    bid: 1.07000,
    ask: 1.07014,
    displayPrecision: 5,
    candles: candles(0.002 / 1.5),
    nowMs: NOW,
    quoteObservedAtMs: NOW,
    ...overrides,
  });
}

function summary(overrides: Record<string, unknown> = {}) {
  return {
    currency: "USD",
    balance: 100_000,
    nav: 100_000,
    unrealizedPL: 0,
    marginUsed: 0,
    marginAvailable: 100_000,
    openTradeCount: { available: true as const, value: 0 },
    ...overrides,
  };
}

function instrument() {
  return {
    name: "EUR_USD" as const,
    displayPrecision: 5,
    pipLocation: -4,
    minimumTradeSize: 1,
    tradeUnitsPrecision: 0,
    maximumOrderUnits: { available: true as const, value: 200_000 },
    marginRate: { available: true as const, value: 0.02 },
  };
}

function riskInput(overrides: Partial<Parameters<typeof assessPracticeStopRisk>[0]> = {}): Parameters<typeof assessPracticeStopRisk>[0] {
  return {
    summary: summary(),
    instrument: instrument(),
    direction: "BUY",
    bid: 1.07000,
    ask: 1.07014,
    quoteToAccountRate: 1,
    accountObservedAtMs: NOW,
    quoteObservedAtMs: NOW,
    nowMs: NOW,
    dailyLoss: { currency: "USD", loss: 0 },
    emergencyHalt: "separately_cleared",
    idempotencyKey: "practice-stop-001",
    existingIntentKeys: [],
    displayPrecision: 5,
    candles: candles(0.002 / 1.5),
    ...overrides,
  };
}

const freshFrame: TimeframeIntelligence = {
  direction: "flat",
  regime: "ranging",
  volatility: "normal",
  momentum: "neutral",
  emaAligned: false,
  freshness: "fresh",
};

function signal(finalStatus: OandaSignalReport["combined"]["finalStatus"] = "CONFIRMED_BUY"): OandaSignalReport {
  const base = unavailableOandaSignalReport({ generatedAtUtc: new Date(NOW).toISOString(), ledgerStatus: "ok", reason: "unit" });
  return {
    ...base,
    combined: {
      ...base.combined,
      buyCount: finalStatus === "CONFIRMED_BUY" ? 2 : 0,
      sellCount: finalStatus === "CONFIRMED_SELL" ? 2 : 0,
      classifierVerdict: finalStatus === "CONFIRMED_BUY" ? "BUY CANDIDATE" : finalStatus === "CONFIRMED_SELL" ? "SELL CANDIDATE" : "NO VALID SIGNAL",
      classifierReason: finalStatus === "NO_CONFIRMED_SIGNAL" ? "no_entries" : "confirmed",
      finalStatus,
      evidenceStatus: "EVIDENCE_VALID",
    },
    intelligence: {
      ...base.intelligence,
      available: true,
      reason: null,
      h1: freshFrame,
      h4: freshFrame,
      summary: "Market context only. This does not authorize an order.",
      canAuthorizeOrder: false,
    },
  };
}

function readiness(overrides: Partial<PracticeReadinessSnapshotInput> = {}): PracticeReadinessSnapshotInput {
  return {
    nowMs: NOW,
    summary: summary(),
    instrument: instrument(),
    quote: { bid: 1.07000, ask: 1.07014, tradeable: true, quoteObservedAtMs: NOW },
    dailyLoss: { currency: "USD", loss: 0 },
    quoteToAccountRate: 1,
    accountObservedAtMs: NOW,
    instrumentObservedAtMs: NOW,
    halt: "separately_cleared",
    ...overrides,
  };
}

describe("approved Practice ATR stop, target, and risk budget", () => {
  it("approves the 14 / 1.5 ATR / 2R / 1 percent policy without changing the existing caps", () => {
    expect(APPROVED_PRACTICE_STOP_POLICY.approved).toBe(true);
    expect(APPROVED_PRACTICE_STOP_POLICY.atrPeriod).toBe(14);
    expect(APPROVED_PRACTICE_STOP_POLICY.stopAtrMultiple).toBe(1.5);
    expect(APPROVED_PRACTICE_STOP_POLICY.targetRMultiple).toBe(2);
    expect(APPROVED_PRACTICE_STOP_POLICY.nominalRiskPercentOfNav).toBe(1);
    expect(APPROVED_PRACTICE_STOP_POLICY.maxRiskPercentOfNav).toBe(2);
    expect(APPROVED_PRACTICE_STOP_POLICY.dailyLossCapUsd).toBe(100);
    expect(DEFAULT_MAX_RISK_PERCENT).toBe(2);
    expect(DEFAULT_MAX_DAILY_LOSS).toBe(100);
  });

  it("computes ATR from completed H1 BID candles and records the source timestamp", () => {
    const bars = candles(0.001);
    const reading = readPracticeAtr(bars, NOW);
    const expected = atr(bars, 14).at(-1);
    expect(reading.atr).toBe(expected);
    expect(reading.atrSourceCandleUtc).toBe(new Date(NOW - HOUR).toISOString());
    expect(reading.reasons).toEqual([]);
  });

  it("uses the executable ask for BUY and the executable bid for SELL", () => {
    const buy = proposal({ direction: "BUY" });
    const sell = proposal({ direction: "SELL" });
    expect(buy.status).toBe("CALCULATED");
    expect(sell.status).toBe("CALCULATED");
    expect(buy.entryPrice).toBe(1.07014);
    expect(sell.entryPrice).toBe(1.07000);
    expect(buy.stopLossPrice).toBeLessThan(buy.entryPrice!);
    expect(buy.takeProfitPrice).toBeGreaterThan(buy.entryPrice!);
    expect(sell.stopLossPrice).toBeGreaterThan(sell.entryPrice!);
    expect(sell.takeProfitPrice).toBeLessThan(sell.entryPrice!);
    expect(buy.stopLossPrice).toBe(Number(buy.stopLossPrice!.toFixed(5)));
    expect(sell.takeProfitPrice).toBe(Number(sell.takeProfitPrice!.toFixed(5)));
    const buyReward = buy.takeProfitPrice! - buy.entryPrice!;
    const buyRisk = buy.entryPrice! - buy.stopLossPrice!;
    expect(buyReward / buyRisk).toBeGreaterThanOrEqual(2 - 1e-8);
    expect(buy.orderAuthorized).toBe(false);
    expect(buy.executableOrder).toBe(false);
  });

  it("rejects incomplete candles, short history, invalid ATR, and a stale quote", () => {
    expect(proposal({ candles: candles(0.001, 20, NOW) }).reasons).toContain("incomplete_candle");
    expect(proposal({ candles: candles(0.001, 10) }).reasons).toContain("insufficient_candles");
    expect(proposal({ candles: candles(0) }).reasons).toContain("invalid_atr");
    expect(proposal({ candles: null }).reasons).toContain("missing_candles");
    expect(proposal({ quoteObservedAtMs: NOW - 15_001 }).reasons).toContain("stale_quote");
    expect(proposal({ direction: null }).reasons).toContain("missing_direction");
  });

  it("keeps a USD 100,000 NAV with zero daily loss at a USD 100 effective budget", () => {
    const budget = computeEffectivePracticeRiskBudget({ nav: 100_000, balance: 100_000, dailyLoss: 0 });
    expect(budget.status).toBe("CALCULATED");
    expect(budget.nominalRiskUsd).toBe(1_000);
    expect(budget.remainingDailyLossUsd).toBe(100);
    expect(budget.effectiveRiskUsd).toBe(100);
    expect(budget.effectiveRiskUsd).toBeLessThanOrEqual(100);
    expect(budget.effectiveRiskPercent).toBe(0.1);
    expect(budget.nominalRiskUsd).toBeGreaterThan(budget.effectiveRiskUsd!);
  });

  it("reduces the effective budget after a partial daily loss and rejects a full daily cap", () => {
    const partial = computeEffectivePracticeRiskBudget({ nav: 100_000, balance: 100_000, dailyLoss: 40 });
    expect(partial.status).toBe("CALCULATED");
    expect(partial.remainingDailyLossUsd).toBe(60);
    expect(partial.effectiveRiskUsd).toBe(60);
    const capped = computeEffectivePracticeRiskBudget({ nav: 100_000, balance: 100_000, dailyLoss: 100 });
    expect(capped.status).toBe("REJECTED");
    expect(capped.reasons).toContain("daily_loss_limit");
    expect(capped.effectiveRiskUsd).toBeNull();
  });

  it("applies the existing 2 percent ceiling when it is stricter than the daily remainder", () => {
    const budget = computeEffectivePracticeRiskBudget({ nav: 100_000, balance: 4_000, dailyLoss: 0 });
    expect(budget.status).toBe("CALCULATED");
    expect(budget.maxRiskUsd).toBe(80);
    expect(budget.effectiveRiskUsd).toBe(80);
    expect(budget.effectiveRiskPercent).toBe(2);
    expect(budget.nominalRiskUsd).toBe(1_000);
  });

  it("fails closed when account data or daily loss is missing", () => {
    expect(computeEffectivePracticeRiskBudget({ nav: null, balance: 100_000, dailyLoss: 0 }).reasons).toContain("missing_account_data");
    expect(computeEffectivePracticeRiskBudget({ nav: 100_000, balance: null, dailyLoss: 0 }).reasons).toContain("missing_account_data");
    expect(computeEffectivePracticeRiskBudget({ nav: 100_000, balance: 100_000, dailyLoss: null }).reasons).toContain("daily_loss_unvalidated");
  });

  it("sizes BUY and SELL from the effective budget and never exceeds USD 100", () => {
    const buy = assessPracticeStopRisk(riskInput({ direction: "BUY" }));
    const sell = assessPracticeStopRisk(riskInput({ direction: "SELL" }));
    expect(buy.budget.effectiveRiskUsd).toBe(100);
    expect(sell.budget.effectiveRiskUsd).toBe(100);
    expect(buy.proposal.entryPrice).toBe(1.07014);
    expect(sell.proposal.entryPrice).toBe(1.07000);
    if (buy.status === "CALCULATED") {
      expect(buy.risk?.riskAmount).toBe(100);
      expect(buy.risk?.riskAmount).toBeLessThanOrEqual(100);
      expect(buy.risk?.tradeUnits).toBeGreaterThan(0);
      expect(buy.risk?.tradeUnits).toBeLessThanOrEqual(200_000);
    } else {
      expect(buy.reasons).toContain("unit_precision");
      expect(buy.risk?.riskAmount).toBe(100);
    }
    expect(buy.orderAuthorized).toBe(false);
    expect(sell.executableOrder).toBe(false);
  });

  it("rejects size above 2 lots, margin above 25 percent, a stale quote, and a closed halt", () => {
    const tooLarge = assessPracticeStopRisk(riskInput({
      candles: candles(0.00005),
      summary: summary({ balance: 100_000, nav: 100_000, marginAvailable: 100_000 }),
    }));
    expect(tooLarge.reasons.some((reason) => reason === "lot_size_limit" || reason === "unit_precision" || reason === "above_maximum_order_units")).toBe(true);
    const margin = assessPracticeStopRisk(riskInput({
      summary: summary({ nav: 1_000, marginUsed: 200, marginAvailable: 800 }),
    }));
    expect(margin.reasons).toContain("margin_utilization");
    expect(assessPracticeStopRisk(riskInput({ quoteObservedAtMs: NOW - 15_001 })).reasons).toContain("stale_quote");
    const halted = assessPracticeStopRisk(riskInput({ emergencyHalt: "fail_closed" }));
    expect(halted.status).toBe("REJECTED");
    expect(halted.reasons).toContain("emergency_halt");
    expect(halted.orderAuthorized).toBe(false);
  });

  it("exposes production calculation fields on readiness and does not invent a direction", () => {
    const unconfirmed = buildPracticeReadinessReport({
      generatedAtUtc: new Date(NOW).toISOString(),
      signal: signal("NO_CONFIRMED_SIGNAL"),
      readiness: readiness(),
      stopLossPrice: null,
      takeProfitPrice: null,
      riskPercent: null,
      idempotencyKey: null,
      existingIntentKeys: [],
      h1Candles: candles(0.002 / 1.5),
    });
    expect(unconfirmed.calculation.atr).toBeGreaterThan(0);
    expect(unconfirmed.calculation.atrSourceCandleUtc).toBe(new Date(NOW - HOUR).toISOString());
    expect(unconfirmed.calculation.nominalRiskUsd).toBe(1_000);
    expect(unconfirmed.calculation.effectiveRiskUsd).toBe(100);
    expect(unconfirmed.calculation.remainingDailyLossUsd).toBe(100);
    expect(unconfirmed.calculation.stopLossPrice).toBeNull();
    expect(unconfirmed.calculation.takeProfitPrice).toBeNull();
    expect(unconfirmed.calculation.reasons).toContain("missing_direction");
    expect(unconfirmed.tradeReady).toBe(false);
    expect(unconfirmed.orderAuthorized).toBe(false);

    const confirmed = buildPracticeReadinessReport({
      generatedAtUtc: new Date(NOW).toISOString(),
      signal: signal("CONFIRMED_BUY"),
      readiness: readiness(),
      stopLossPrice: null,
      takeProfitPrice: null,
      riskPercent: null,
      idempotencyKey: "practice-stop-001",
      existingIntentKeys: [],
      h1Candles: candles(0.002 / 1.5),
    });
    expect(confirmed.calculation.stopLossPrice).not.toBeNull();
    expect(confirmed.calculation.takeProfitPrice).not.toBeNull();
    expect(confirmed.calculation.effectiveRiskUsd).toBe(100);
    expect(confirmed.calculation.effectiveRiskPercent).toBe(0.1);
    expect(confirmed.risk.status).not.toBe("not_run");
    expect(confirmed.executableOrder).toBe(false);
  });

  it("rejects readiness calculation when the quote is stale or the account is missing", () => {
    const stale = evaluatePracticeReadinessCalculation({
      direction: "BUY",
      bid: 1.07000,
      ask: 1.07014,
      displayPrecision: 5,
      candles: candles(0.001),
      nowMs: NOW,
      quoteObservedAtMs: NOW - 15_001,
      nav: 100_000,
      balance: 100_000,
      dailyLoss: 0,
      summary: summary(),
      instrument: instrument(),
      quoteToAccountRate: 1,
      accountObservedAtMs: NOW,
      dailyLossRecord: { currency: "USD", loss: 0 },
      emergencyHalt: "separately_cleared",
      idempotencyKey: "practice-stop-001",
      existingIntentKeys: [],
    });
    expect(stale.status).toBe("REJECTED");
    expect(stale.reasons).toContain("stale_quote");
    expect(stale.stopLossPrice).toBeNull();
    const missing = evaluatePracticeReadinessCalculation({
      direction: "BUY",
      bid: 1.07000,
      ask: 1.07014,
      displayPrecision: 5,
      candles: candles(0.001),
      nowMs: NOW,
      quoteObservedAtMs: NOW,
      nav: null,
      balance: null,
      dailyLoss: 0,
      summary: null,
      instrument: instrument(),
      quoteToAccountRate: 1,
      accountObservedAtMs: null,
      dailyLossRecord: { currency: "USD", loss: 0 },
      emergencyHalt: "separately_cleared",
      idempotencyKey: "practice-stop-001",
      existingIntentKeys: [],
    });
    expect(missing.status).toBe("REJECTED");
    expect(missing.reasons).toContain("missing_account_data");
    expect(missing.effectiveRiskUsd).toBeNull();
  });
});
