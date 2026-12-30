import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assessShadowPracticeRisk, proposeShadowStopTarget, SHADOW_STOP_TARGET_POLICY, type ShadowCandle } from "../src/oanda/shadowStopTarget.ts";
import type { PracticeRiskInput } from "../src/oanda/practiceRisk.ts";

const NOW = Date.UTC(2026, 11, 21, 15, 0, 0);
const HOUR = 3_600_000;

function candles(range: number, count = 20, lastOpen = NOW - HOUR): ShadowCandle[] {
  const bars: ShadowCandle[] = [];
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

function proposal(overrides: Partial<Parameters<typeof proposeShadowStopTarget>[0]> = {}) {
  return proposeShadowStopTarget({
    direction: "BUY",
    bid: 1.07000,
    ask: 1.07014,
    displayPrecision: 5,
    candles: candles(0.001),
    nowMs: NOW,
    quoteObservedAtMs: NOW,
    ...overrides,
  });
}

function riskInput(overrides: Partial<Parameters<typeof assessShadowPracticeRisk>[0]> = {}): Parameters<typeof assessShadowPracticeRisk>[0] {
  const base: PracticeRiskInput = {
    summary: {
      currency: "USD",
      balance: 15_000,
      nav: 100_000,
      unrealizedPL: 0,
      marginUsed: 0,
      marginAvailable: 50_000,
      openTradeCount: { available: true, value: 0 },
    },
    instrument: {
      name: "EUR_USD",
      displayPrecision: 5,
      pipLocation: -4,
      minimumTradeSize: 1,
      tradeUnitsPrecision: 0,
      maximumOrderUnits: { available: true, value: 200_000 },
      marginRate: { available: true, value: 0.02 },
    },
    direction: "BUY",
    riskPercent: 1,
    bid: 1.07000,
    ask: 1.07014,
    stopLossPrice: 1.06864,
    takeProfitPrice: 1.07314,
    quoteToAccountRate: 1,
    accountObservedAtMs: NOW,
    quoteObservedAtMs: NOW,
    nowMs: NOW,
    dailyLoss: { currency: "USD", loss: 0 },
    emergencyHalt: "separately_cleared",
    idempotencyKey: "shadow-risk-001",
    existingIntentKeys: [],
  };
  return {
    ...base,
    displayPrecision: 5,
    candles: candles(0.001),
    ...overrides,
  };
}

describe("shadow ATR stop and target proposal", () => {
  it("stays unapproved and unused by production readiness", () => {
    expect(SHADOW_STOP_TARGET_POLICY.approved).toBe(false);
    expect(SHADOW_STOP_TARGET_POLICY.status).toBe("shadow_only");
    expect(SHADOW_STOP_TARGET_POLICY.atrPeriod).toBe(14);
    expect(SHADOW_STOP_TARGET_POLICY.stopAtrMultiple).toBe(1.5);
    expect(SHADOW_STOP_TARGET_POLICY.targetRMultiple).toBe(2);
    const api = readFileSync("src/web/api.ts", "utf8");
    const report = readFileSync("src/oanda/practiceReadinessReport.ts", "utf8");
    const execution = readFileSync("src/oanda/practiceExecution.ts", "utf8");
    expect(api).not.toContain("shadowStopTarget");
    expect(report).not.toContain("shadowStopTarget");
    expect(execution).not.toContain("shadowStopTarget");
    expect(report).toContain("evaluatePracticeReadinessCalculation");
    expect(api).toContain("h1Candles: loaded.h1Candles");
  });

  it("uses the executable ask for BUY and the executable bid for SELL", () => {
    const buy = proposal({ direction: "BUY" });
    const sell = proposal({ direction: "SELL" });
    expect(buy.status).toBe("SHADOW_PROPOSED");
    expect(sell.status).toBe("SHADOW_PROPOSED");
    expect(buy.entryPrice).toBe(1.07014);
    expect(sell.entryPrice).toBe(1.07000);
    expect(buy.stopLossPrice).toBeLessThan(buy.entryPrice!);
    expect(buy.takeProfitPrice).toBeGreaterThan(buy.entryPrice!);
    expect(sell.stopLossPrice).toBeGreaterThan(sell.entryPrice!);
    expect(sell.takeProfitPrice).toBeLessThan(sell.entryPrice!);
    expect(buy.executableOrder).toBe(false);
    expect(buy.approvedTrade).toBe(false);
  });

  it("widens stop and target when ATR range increases", () => {
    const quiet = proposal({ candles: candles(0.0004) });
    const elevated = proposal({ candles: candles(0.002) });
    expect(quiet.status).toBe("SHADOW_PROPOSED");
    expect(elevated.status).toBe("SHADOW_PROPOSED");
    expect(elevated.atr!).toBeGreaterThan(quiet.atr!);
    expect(elevated.stopDistance!).toBeGreaterThan(quiet.stopDistance!);
    expect(quiet.stopLossPrice).toBe(Number(quiet.stopLossPrice!.toFixed(5)));
    expect(elevated.takeProfitPrice).toBe(Number(elevated.takeProfitPrice!.toFixed(5)));
  });

  it("rejects missing candles, short history, invalid ATR, and incomplete bars", () => {
    expect(proposal({ candles: null }).reasons).toContain("missing_candles");
    expect(proposal({ candles: candles(0.001, 10) }).reasons).toContain("insufficient_candles");
    expect(proposal({ candles: candles(0) }).reasons).toContain("invalid_atr");
    expect(proposal({ candles: candles(0.001, 20, NOW) }).reasons).toContain("incomplete_candle");
    expect(proposal({ direction: null }).reasons).toContain("missing_direction");
  });

  it("rejects a stale quote, an off-grid quote, and a missing risk percent", () => {
    expect(proposal({ quoteObservedAtMs: NOW - 15_001 }).reasons).toContain("stale_quote");
    expect(proposal({ bid: 1.070001 }).reasons).toContain("price_grid");
    const missingRisk = assessShadowPracticeRisk(riskInput({ riskPercent: null }));
    expect(missingRisk.status).toBe("SHADOW_REJECTED");
    expect(missingRisk.reasons).toContain("missing_risk_percent");
    expect(missingRisk.risk).toBeNull();
    expect(missingRisk.executableOrder).toBe(false);
  });

  it("sizes a passing shadow proposal and still cannot authorize an order", () => {
    const buy = assessShadowPracticeRisk(riskInput({ direction: "BUY", riskPercent: 1 }));
    const sell = assessShadowPracticeRisk(riskInput({ direction: "SELL", riskPercent: 1 }));
    expect(buy.status).toBe("SHADOW_RISK_PASSED");
    expect(sell.status).toBe("SHADOW_RISK_PASSED");
    expect(buy.proposal.entryPrice).toBe(1.07014);
    expect(sell.proposal.entryPrice).toBe(1.07000);
    expect(buy.risk?.tradeUnits).toBeGreaterThan(0);
    expect(buy.risk?.tradeUnits).toBeLessThanOrEqual(200_000);
    expect(buy.risk?.projectedMarginUtilizationPercent).toBeLessThanOrEqual(25);
    expect(buy.orderAuthorized).toBe(false);
    expect(buy.executableOrder).toBe(false);
  });

  it("rejects risk above 2 percent, size above 2 lots, daily loss 100, and margin above 25 percent", () => {
    expect(assessShadowPracticeRisk(riskInput({ riskPercent: 2.01 })).reasons).toContain("risk_percent_limit");
    const tooLarge = assessShadowPracticeRisk(riskInput({
      riskPercent: 2,
      candles: candles(0.0002),
      summary: { ...riskInput().summary, balance: 1_000_000, nav: 2_000_000, marginAvailable: 2_000_000 },
    }));
    expect(tooLarge.reasons).toContain("lot_size_limit");
    expect(assessShadowPracticeRisk(riskInput({ dailyLoss: { currency: "USD", loss: 100 } })).reasons).toContain("daily_loss_limit");
    const margin = assessShadowPracticeRisk(riskInput({
      summary: { ...riskInput().summary, balance: 15_000, nav: 10_000, marginUsed: 2_000, marginAvailable: 8_000 },
    }));
    expect(margin.reasons).toContain("margin_utilization");
    expect(margin.risk?.projectedMarginUtilizationPercent).toBeGreaterThan(25);
  });

  it("fails closed when the halt is not separately cleared", () => {
    const halted = assessShadowPracticeRisk(riskInput({ emergencyHalt: "fail_closed" }));
    expect(halted.status).toBe("SHADOW_REJECTED");
    expect(halted.reasons).toContain("emergency_halt");
    expect(halted.orderAuthorized).toBe(false);
  });
});
