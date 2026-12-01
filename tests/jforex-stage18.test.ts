import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EURUSD_SDK_DEFAULT_SPEC } from "../src/jforex/amount.js";
import { AMOUNT_UNIT_FINDINGS, describeEurusdUnits } from "../src/jforex/amountUnits.js";
import { estimateEurusdMargin } from "../src/jforex/marginEstimate.js";
import { DEMO_RISK_POLICY } from "../src/jforex/demoRiskPolicy.js";
import { compareEstimateToPreview } from "../src/jforex/marginReconcile.js";
import { calculateDemoPositionPlan, type PositionPlanInput } from "../src/jforex/positionPlan.js";
import type { BrokerQuote } from "../src/jforex/brokerQuote.js";
import { evaluateMarginPolicy } from "../src/jforex/marginEstimate.js";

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

describe("JForex amount units", () => {
  it("keeps the increment getter unknown and the one-unit order step documented", () => {
    expect(AMOUNT_UNIT_FINDINGS.apiAmountUnit).toBe("millions");
    expect(AMOUNT_UNIT_FINDINGS.documentedOrderIncrementUnits).toBe(1);
    expect(AMOUNT_UNIT_FINDINGS.minTradeAmountJavadocUnit).toBe("contracts");
    expect(AMOUNT_UNIT_FINDINGS.tradeAmountIncrementJavadocUnit).toBe("UNKNOWN");
    expect(AMOUNT_UNIT_FINDINGS.amountPerContractJavadocUnit).toBe("UNKNOWN");
    expect(AMOUNT_UNIT_FINDINGS.maxTradeAmountJavadocUnit).toBe("UNKNOWN");
    expect(AMOUNT_UNIT_FINDINGS.sizeIncrementUnknownRemains).toBe(true);
  });

  it.each([
    ["1000", "0.001"],
    ["1001", "0.001001"],
    ["1002", "0.001002"],
    ["1010", "0.00101"],
    ["1100", "0.0011"],
    ["10000", "0.01"],
    ["1234", "0.001234"],
  ])("maps %s EUR units to API amount %s without calling it accepted", (units, apiAmount) => {
    const described = describeEurusdUnits(units);
    expect(described.apiAmount).toBe(apiAmount);
    expect(described.onDocumentedUnitGrid).toBe(true);
    expect(described.brokerAccepted).toBe(false);
    expect(described.getterIncrementUnit).toBe("UNKNOWN");
  });

  it("rejects a fractional unit instead of rounding it the way the wiki example does", () => {
    const fractional = describeEurusdUnits("1234.56789");
    expect(fractional.error).toBe("fractional_unit");
    expect(fractional.apiAmount).toBeNull();
    expect(describeEurusdUnits("999").error).toBe("below_documented_minimum");
  });

  it("does not clear the sizing gate when the observed increment is 1", () => {
    const input: PositionPlanInput = {
      direction: null,
      verifiedDemo: true,
      accountType: "DEMO",
      accountCurrency: "CHF",
      connected: true,
      global: false,
      equity: 10_000,
      equityObservedAt: NOW - 1_000,
      usedMargin: 0,
      normalLeverage: 100,
      weekendLeverage: 50,
      riskPercent: 1,
      stopLossPips: 20,
      eurusd: quote("EURUSD", 1.09, 1.1),
      usdchf: quote("USDCHF", 0.8, 0.84),
      spreadTreatment: "included_in_stop",
      spreadPips: null,
      slippagePips: 0,
      commissionChfPerLotRoundTrip: 0,
      holdingHorizon: "intraday",
      marginSafetyFactor: null,
      maxUtilizationPercent: null,
      incrementUnitVerified: false,
      amountSpec: EURUSD_SDK_DEFAULT_SPEC,
      nowMs: NOW,
    };
    const plan = calculateDemoPositionPlan(input);
    expect(plan.statuses).toContain("SIZE_INCREMENT_UNKNOWN");
    expect(plan.orderAuthorized).toBe(false);
    expect(EURUSD_SDK_DEFAULT_SPEC.incrementContracts).toBe(1n);
  });
});

describe("margin reconciliation", () => {
  it("changes with the price and stays unverified when the preview has no timestamp", () => {
    const low = estimateEurusdMargin({
      baseUnits: 100_000,
      eurusd: quote("EURUSD", 1.09, 1.1),
      usdchf: quote("USDCHF", 0.8, 0.84),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    });
    const high = estimateEurusdMargin({
      baseUnits: 100_000,
      eurusd: quote("EURUSD", 1.19, 1.2),
      usdchf: quote("USDCHF", 0.89, 0.9),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    });
    expect(low.ok && high.ok).toBe(true);
    if (!low.ok || !high.ok) {
      return;
    }
    expect(high.estimatedNormalMarginChf).toBeGreaterThan(low.estimatedNormalMarginChf);
    expect(low.estimatedWeekendMarginChf).toBeCloseTo(low.estimatedNormalMarginChf * 2, 8);
    const comparison = compareEstimateToPreview({
      estimatedNormalMarginChf: low.estimatedNormalMarginChf,
      estimatedWeekendMarginChf: low.estimatedWeekendMarginChf,
      displayedNormalMarginChf: 923,
      displayedWeekendMarginChf: 1_845,
      previewTimestamp: null,
    });
    expect(comparison.comparison).toBe("preview_timestamp_missing");
    expect(comparison.brokerVerified).toBe(false);
    expect(comparison.estimatedNormalRoundedChf).not.toBe(923);
  });

  it("reports a numeric difference for a recorded quote without turning it into a broker confirmation", () => {
    const recorded = estimateEurusdMargin({
      baseUnits: 100_000,
      eurusd: quote("EURUSD", 1.09633, 1.09636),
      usdchf: quote("USDCHF", 0.8417, 0.84179),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    });
    expect(recorded.ok).toBe(true);
    if (!recorded.ok) {
      return;
    }
    expect(recorded.estimatedNormalMarginChf).toBeCloseTo(922.9048844, 6);
    expect(recorded.estimatedWeekendMarginChf).toBeCloseTo(1_845.8097688, 6);
    const comparison = compareEstimateToPreview({
      estimatedNormalMarginChf: recorded.estimatedNormalMarginChf,
      estimatedWeekendMarginChf: recorded.estimatedWeekendMarginChf,
      displayedNormalMarginChf: 923,
      displayedWeekendMarginChf: 1_845,
      previewTimestamp: null,
    });
    expect(comparison.estimatedNormalRoundedChf).toBe(923);
    expect(comparison.estimatedWeekendRoundedChf).toBe(1_846);
    expect(comparison.brokerVerified).toBe(false);
    const source = readFileSync("src/jforex/marginEstimate.ts", "utf8");
    expect(source.includes("1.09636")).toBe(false);
    expect(source.includes("1845")).toBe(false);
  });

  it("fails closed without a quote, leverage, or equity", () => {
    expect(estimateEurusdMargin({
      baseUnits: 1_000,
      eurusd: quote("EURUSD", 1.09, 1.1, 16_000),
      usdchf: quote("USDCHF", 0.8, 0.84),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    }).ok).toBe(false);
    expect(estimateEurusdMargin({
      baseUnits: 1_000,
      eurusd: quote("EURUSD", 1.09, 1.1),
      usdchf: quote("USDCHF", 0.8, 0.84),
      normalLeverage: null,
      weekendLeverage: 50,
      nowMs: NOW,
    }).ok).toBe(false);
    expect(evaluateMarginPolicy({
      equity: null,
      usedMargin: 0,
      estimatedNormalMargin: 10,
      estimatedWeekendMargin: 20,
      scenario: "weekend",
      marginSafetyFactor: 2,
      maxUtilizationPercent: 25,
    }).status).toBe("MARGIN_POLICY_FAIL");
  });
});

describe("demo risk policy", () => {
  it("records the demo-only approval and still does not authorize a position plan", () => {
    expect(DEMO_RISK_POLICY.policyApproved).toBe(true);
    expect(DEMO_RISK_POLICY.liveTrading).toBe(false);
    expect(DEMO_RISK_POLICY.policyScope).toBe("DEMO_PLANNING_AND_TESTING_ONLY");
    const candidate = {
      marginSafetyFactor: DEMO_RISK_POLICY.marginSafetyFactor,
      maxUtilizationPercent: DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent,
    };
    const rows = [
      { margin: 9.229048844, weekend: 18.458097688 },
      { margin: 92.29048844, weekend: 184.58097688 },
      { margin: 922.9048844, weekend: 1_845.8097688 },
    ];
    const decisions = rows.map((row) => evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: row.margin,
      estimatedWeekendMargin: row.weekend,
      scenario: "weekend",
      marginSafetyFactor: candidate.marginSafetyFactor,
      maxUtilizationPercent: candidate.maxUtilizationPercent,
    }).status);
    expect(decisions).toEqual(["MARGIN_POLICY_PASS", "MARGIN_POLICY_PASS", "MARGIN_POLICY_FAIL"]);
    const plan = calculateDemoPositionPlan({
      direction: null,
      verifiedDemo: true,
      accountType: "DEMO",
      accountCurrency: "CHF",
      connected: true,
      global: false,
      equity: 10_000,
      equityObservedAt: NOW - 1_000,
      usedMargin: 0,
      normalLeverage: 100,
      weekendLeverage: 50,
      riskPercent: 1,
      stopLossPips: 50,
      eurusd: quote("EURUSD", 1.09633, 1.09636),
      usdchf: quote("USDCHF", 0.8417, 0.84179),
      spreadTreatment: "included_in_stop",
      spreadPips: null,
      slippagePips: 0,
      commissionChfPerLotRoundTrip: 0,
      holdingHorizon: "unknown",
      marginSafetyFactor: null,
      maxUtilizationPercent: null,
      incrementUnitVerified: false,
      amountSpec: null,
      nowMs: NOW,
    });
    expect(plan.statuses).toContain("MARGIN_POLICY_FAIL");
    expect(plan.orderAuthorized).toBe(false);
  });
});
