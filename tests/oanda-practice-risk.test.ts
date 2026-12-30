import { describe, expect, it } from "vitest";
import { oandaEndpointAllowed } from "../src/oanda/marketData.ts";
import { oandaPracticeReadEndpointAllowed } from "../src/oanda/practiceRead.ts";
import { assessPracticeTradeRisk, OANDA_UNITS_PER_STANDARD_LOT, type PracticeRiskInput } from "../src/oanda/practiceRisk.ts";

const NOW = Date.UTC(2026, 11, 15, 16, 0, 0);

function input(overrides: Partial<PracticeRiskInput> = {}): PracticeRiskInput {
  return {
    summary: {
      currency: "USD",
      balance: 10_000,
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
    idempotencyKey: "practice-risk-001",
    existingIntentKeys: [],
    ...overrides,
  };
}

describe("OANDA practice risk validation", () => {
  it("sizes 2 percent of balance as lots and converts one lot to 100000 units", () => {
    const result = assessPracticeTradeRisk(input());
    expect(result.status).toBe("checks_passed");
    expect(result.reasons).toEqual([]);
    expect(result.riskAmount).toBe(200);
    expect(result.positionSizeLots).toBeCloseTo(0.4, 8);
    expect(result.tradeUnits).toBe(40_000);
    expect(result.standardLotUnits).toBe(100_000);
    expect(OANDA_UNITS_PER_STANDARD_LOT).toBe(100_000);
    expect(result.tradeUnits).toBe(result.positionSizeLots! * OANDA_UNITS_PER_STANDARD_LOT);
    expect(result.orderAuthorized).toBe(false);
    expect(result.ordersEnabled).toBe(false);
    expect(result.executionAvailable).toBe(false);
    expect(result.liveTrading).toBe(false);
    expect(result.signalEligible).toBe(false);
    expect(result.signalAuthorized).toBe(false);
    expect(result.executableOrder).toBe(false);
  });

  it("blocks a calculated size above 2 lots and a size below the instrument minimum", () => {
    const tooLarge = assessPracticeTradeRisk(input({
      summary: { ...input().summary, balance: 1_000_000, nav: 2_000_000, marginAvailable: 2_000_000 },
      stopLossPrice: 1.09800,
    }));
    expect(tooLarge.status).toBe("blocked");
    expect(tooLarge.reasons).toContain("lot_size_limit");
    const tooSmall = assessPracticeTradeRisk(input({
      summary: { ...input().summary, balance: 100 },
      instrument: { ...input().instrument, minimumTradeSize: 1_000 },
    }));
    expect(tooSmall.reasons).toContain("below_minimum_trade_size");
    expect(tooSmall.orderAuthorized).toBe(false);
    const coarse = assessPracticeTradeRisk(input({
      summary: { ...input().summary, balance: 1_000 },
      stopLossPrice: 1.09700,
      instrument: { ...input().instrument, tradeUnitsPrecision: 0 },
    }));
    expect(coarse.reasons).toContain("unit_precision");
    const aboveMaximum = assessPracticeTradeRisk(input({
      instrument: { ...input().instrument, maximumOrderUnits: { available: true, value: 1_000 } },
    }));
    expect(aboveMaximum.reasons).toContain("above_maximum_order_units");
    expect(aboveMaximum.orderAuthorized).toBe(false);
    expect(aboveMaximum.executableOrder).toBe(false);
  });

  it("rejects an off-grid stop and a target on the wrong side", () => {
    const grid = assessPracticeTradeRisk(input({ stopLossPrice: 1.095001 }));
    expect(grid.reasons).toContain("price_grid");
    const side = assessPracticeTradeRisk(input({ takeProfitPrice: 1.09900 }));
    expect(side.reasons).toContain("stop_or_target_direction");
    expect(side.status).toBe("blocked");
  });

  it("blocks at the daily-loss and margin-utilization boundaries", () => {
    const loss = assessPracticeTradeRisk(input({ dailyLoss: { currency: "USD", loss: 100 } }));
    expect(loss.reasons).toContain("daily_loss_limit");
    const inside = assessPracticeTradeRisk(input({ dailyLoss: { currency: "USD", loss: 99.99 } }));
    expect(inside.reasons).not.toContain("daily_loss_limit");
    const margin = assessPracticeTradeRisk(input({
      summary: { ...input().summary, nav: 10_000, marginUsed: 2_000, marginAvailable: 8_000 },
    }));
    expect(margin.reasons).toContain("margin_utilization");
    expect(margin.projectedMarginUtilizationPercent).toBeGreaterThan(25);
  });

  it("blocks when margin metadata or currency conversion is missing", () => {
    const missing = assessPracticeTradeRisk(input({
      instrument: { ...input().instrument, marginRate: { available: false, reason: "unavailable" } },
    }));
    expect(missing.reasons).toContain("missing_margin_rate");
    expect(missing.estimatedMargin).toBeNull();
    const currency = assessPracticeTradeRisk(input({
      summary: { ...input().summary, currency: "US" },
      dailyLoss: { currency: "US", loss: 0 },
    }));
    expect(currency.reasons).toContain("invalid_currency");
    const conversion = assessPracticeTradeRisk(input({
      summary: { ...input().summary, currency: "CHF" },
      dailyLoss: { currency: "CHF", loss: 0 },
      quoteToAccountRate: null,
    }));
    expect(conversion.reasons).toContain("conversion_required");
    expect(conversion.status).toBe("blocked");
  });

  it("blocks an emergency halt, a duplicate intent, and an unavailable trade count", () => {
    expect(assessPracticeTradeRisk(input({ emergencyHalt: "fail_closed" })).reasons).toContain("emergency_halt");
    expect(assessPracticeTradeRisk(input({
      existingIntentKeys: ["practice-risk-001"],
    })).reasons).toContain("duplicate_intent");
    const unavailable = assessPracticeTradeRisk(input({
      summary: { ...input().summary, openTradeCount: { available: false, reason: "unavailable" } },
    }));
    expect(unavailable.reasons).toContain("open_trade_count_unavailable");
    const open = assessPracticeTradeRisk(input({
      summary: { ...input().summary, openTradeCount: { available: true, value: 1 } },
    }));
    expect(open.reasons).toContain("existing_open_trades");
    for (const result of [unavailable, open]) {
      expect(result.status).toBe("blocked");
      expect(result.orderAuthorized).toBe(false);
      expect(result.executionAvailable).toBe(false);
    }
  });

  it("does not add an order endpoint to either allowlist", () => {
    expect(oandaEndpointAllowed("POST", "/v3/accounts/x/orders")).toBe(false);
    expect(oandaEndpointAllowed("GET", "/v3/accounts/x/summary")).toBe(false);
    expect(oandaPracticeReadEndpointAllowed("POST", new URL("https://api-fxpractice.oanda.com/v3/accounts/x/orders"))).toBe(false);
    expect(oandaPracticeReadEndpointAllowed("GET", new URL("https://api-fxpractice.oanda.com/v3/accounts/x/summary"))).toBe(true);
  });
});
