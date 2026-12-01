import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { describeEurusdUnits } from "../src/jforex/amountUnits.js";
import { applyDemoRiskPolicy, DEMO_RISK_POLICY } from "../src/jforex/demoRiskPolicy.js";
import type { BrokerQuote } from "../src/jforex/brokerQuote.js";
import { validateDemoPreflight, type PreflightInput } from "../src/jforex/preflight.js";

const NOW = 1_700_000_000_000;

function quote(symbol: string, bid: number, ask: number, ageMs = 1_000): BrokerQuote {
  return {
    symbol,
    bid,
    ask,
    brokerTimestamp: NOW - ageMs,
    receivedAt: NOW - ageMs,
    source: "dukascopy_jforex_demo",
  };
}

function input(overrides: Partial<PreflightInput> = {}): PreflightInput {
  return {
    direction: "BUY",
    verifiedDemo: true,
    accountType: "DEMO",
    accountCurrency: "CHF",
    connected: true,
    global: false,
    accountState: "OK",
    exposureKnown: true,
    leverageInputsVerified: true,
    equity: 10_000,
    equityObservedAt: NOW - 1_000,
    usedMargin: 0,
    normalLeverage: 100,
    weekendLeverage: 50,
    riskPercent: 1,
    stopLossPips: 50,
    takeProfitPips: 100,
    entryPrice: null,
    stopLossPrice: null,
    takeProfitPrice: null,
    eurusd: quote("EURUSD", 1.0999, 1.1),
    usdchf: quote("USDCHF", 0.8999, 0.9),
    spreadTreatment: "included_in_stop",
    spreadPips: null,
    slippagePips: 0,
    commissionChfPerLotRoundTrip: 0,
    holdingHorizon: "weekend",
    weekendPermission: true,
    entryType: "MARKET",
    marginSafetyFactor: 2,
    maxUtilizationPercent: 25,
    incrementUnitVerified: false,
    amountSpec: null,
    requestedUnits: null,
    nowMs: NOW,
    ...overrides,
  };
}

describe("documented EURUSD amount grid", () => {
  it.each([
    ["1000", "0.001"],
    ["1001", "0.001001"],
    ["1002", "0.001002"],
    ["10000", "0.01"],
    ["100000", "0.1"],
  ])("accepts %s whole units as API amount %s", (units, apiAmount) => {
    const described = describeEurusdUnits(units);
    expect(described.onDocumentedUnitGrid).toBe(true);
    expect(described.apiAmount).toBe(apiAmount);
    expect(described.getterIncrementUnit).toBe("UNKNOWN");
    expect(described.brokerAccepted).toBe(false);
  });

  it("rejects fractional, below-minimum, and invalid amounts", () => {
    expect(describeEurusdUnits("1000.5").error).toBe("fractional_unit");
    expect(describeEurusdUnits("999").error).toBe("below_documented_minimum");
    expect(describeEurusdUnits("abc").error).toBe("invalid_amount");
    expect(describeEurusdUnits("-1").error).toBe("invalid_amount");
  });
});

describe("demo preflight", () => {
  it("keeps a fully checked plan non-actionable", () => {
    const result = validateDemoPreflight(input());
    expect(result.accountEligible).toBe(true);
    expect(result.quoteEligible).toBe(true);
    expect(result.conversionEligible).toBe(true);
    expect(result.riskEligible).toBe(true);
    expect(result.pipValueChfPerStandardLot).toBeCloseTo(9, 8);
    expect(result.theoreticalLots).toBeCloseTo(100 / (50 * 9), 8);
    expect(result.amountGrid).toBe("documented_one_eur_unit");
    expect(result.getterIncrementUnit).toBe("UNKNOWN");
    expect(result.marginConfidence).toBe("estimated");
    expect(result.brokerVerifiedMargin).toBe(false);
    expect(result.estimatedWeekendMarginChf).toBeGreaterThan(result.estimatedNormalMarginChf ?? 0);
    expect(result.policyStatus).toBe("MARGIN_POLICY_PASS");
    expect(result.policyApproved).toBe(true);
    expect(result.liveTrading).toBe(false);
    expect(result.stopLossValid).toBe(true);
    expect(result.takeProfitValid).toBe(true);
    expect(result.failedReasons).toEqual([]);
    expect(result.orderAuthorized).toBe(false);
    expect(result.executionAvailable).toBe(false);
    expect(result.status).toBe("NOT_AUTHORIZED");
  });

  it("names each missing user decision and does not invent one", () => {
    const missing = validateDemoPreflight(input({
      direction: null,
      entryType: null,
      holdingHorizon: null,
      weekendPermission: null,
      riskPercent: null,
      spreadTreatment: null,
      slippagePips: null,
      commissionChfPerLotRoundTrip: null,
      stopLossPips: null,
      takeProfitPips: null,
    }));
    expect(missing.failedReasons).toEqual(expect.arrayContaining([
      "direction_missing",
      "entry_type_missing",
      "holding_horizon_missing",
      "weekend_permission_missing",
      "risk_percent_missing",
      "spread_treatment_missing",
      "slippage_missing",
      "commission_missing",
      "stop_missing",
      "take_profit_missing",
    ]));
    expect(missing.orderAuthorized).toBe(false);
    expect(missing.status).toBe("NOT_AUTHORIZED");
    const inconsistent = validateDemoPreflight(input({ weekendPermission: false }));
    expect(inconsistent.failedReasons).toContain("horizon_margin_inconsistent");
    expect(inconsistent.orderAuthorized).toBe(false);
  });

  it("rejects a stop or target on the wrong side or off the tenth-pip grid", () => {
    const wrongSide = validateDemoPreflight(input({
      entryPrice: 1.1,
      stopLossPrice: 1.101,
      takeProfitPrice: 1.09,
    }));
    expect(wrongSide.stopLossValid).toBe(false);
    expect(wrongSide.takeProfitValid).toBe(false);
    const offGrid = validateDemoPreflight(input({
      entryPrice: 1.1,
      stopLossPrice: 1.0950004,
      takeProfitPrice: 1.11,
    }));
    expect(offGrid.failedReasons).toContain("invalid_stop");
    expect(validateDemoPreflight(input({ takeProfitPips: 0 })).failedReasons).toContain("invalid_take_profit");
  });

  it("loads the approved demo policy when the two values are omitted", () => {
    const missing = validateDemoPreflight(input({
      marginSafetyFactor: null,
      maxUtilizationPercent: null,
      holdingHorizon: null,
    }));
    expect(DEMO_RISK_POLICY.marginSafetyFactor).toBe(2);
    expect(DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent).toBe(25);
    expect(DEMO_RISK_POLICY.approvedOn).toBe("2026-11-20");
    expect(missing.appliedSafetyFactor).toBe(2);
    expect(missing.appliedUtilizationLimitPercent).toBe(25);
    expect(missing.policyApproved).toBe(true);
    expect(missing.policyScope).toBe("DEMO_PLANNING_AND_TESTING_ONLY");
    expect(missing.marginSource).toBe("ESTIMATED_WEEKEND_MARGIN");
    expect(missing.brokerVerifiedMargin).toBe(false);
    expect(missing.policyStatus).toBe("MARGIN_POLICY_PASS");
    expect(missing.orderAuthorized).toBe(false);
    expect(missing.executionAvailable).toBe(false);
    expect(missing.status).toBe("NOT_AUTHORIZED");
  });

  it("checks the illustrative weekend preview against the 25 percent limit", () => {
    const rows = [
      { margin: 18, status: "MARGIN_POLICY_PASS", buffered: 36, utilization: 0.36 },
      { margin: 185, status: "MARGIN_POLICY_PASS", buffered: 370, utilization: 3.7 },
      { margin: 1_846, status: "MARGIN_POLICY_FAIL", buffered: 3_692, utilization: 36.92 },
    ] as const;
    for (const row of rows) {
      const result = applyDemoRiskPolicy({ estimatedMarginChf: row.margin, equityChf: 10_000, usedMarginChf: 0 });
      expect(result.bufferedMarginChf).toBe(row.buffered);
      expect(result.utilizationPercent).toBeCloseTo(row.utilization, 8);
      expect(result.status).toBe(row.status);
      expect(result.brokerVerified).toBe(false);
    }
    const crowded = applyDemoRiskPolicy({ estimatedMarginChf: 18, equityChf: 10_000, usedMarginChf: 2_500 });
    expect(crowded.utilizationPercent).toBeCloseTo(25.36, 8);
    expect(crowded.status).toBe("MARGIN_POLICY_FAIL");
    expect(applyDemoRiskPolicy({ estimatedMarginChf: 18, equityChf: null, usedMarginChf: 0 }).reason).toBe("missing_equity");
  });

  it("fails the supplied policy when existing margin consumes the allowance", () => {
    const crowded = validateDemoPreflight(input({ usedMargin: 2_000 }));
    expect(crowded.policyStatus).toBe("MARGIN_POLICY_FAIL");
    expect(crowded.projectedUtilizationPercent ?? 0).toBeGreaterThan(25);
    expect(crowded.orderAuthorized).toBe(false);
  });

  it("rejects missing equity, stale quotes, and an unverified leverage input", () => {
    expect(validateDemoPreflight(input({ equity: null })).failedReasons).toContain("missing_equity");
    expect(validateDemoPreflight(input({
      eurusd: quote("EURUSD", 1.0999, 1.1, 16_000),
    })).failedReasons).toContain("stale_quote");
    expect(validateDemoPreflight(input({
      usdchf: quote("USDCHF", 0.8999, 0.9, 16_000),
    })).failedReasons).toContain("stale_quote");
    const unverified = validateDemoPreflight(input({ leverageInputsVerified: false }));
    expect(unverified.marginConfidence).toBe("unknown");
    expect(unverified.estimatedNormalMarginChf).toBeNull();
    expect(unverified.failedReasons).toContain("leverage_not_verified");
  });

  it("does not embed the desktop margin observations in the estimate", () => {
    const source = readFileSync("src/jforex/preflight.ts", "utf8") + readFileSync("src/jforex/marginEstimate.ts", "utf8");
    expect(source.includes("1846")).toBe(false);
    expect(source.includes("923")).toBe(false);
  });
});
