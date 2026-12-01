import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EURUSD_SDK_DEFAULT_SPEC } from "../src/jforex/amount.js";
import type { BrokerQuote } from "../src/jforex/brokerQuote.js";
import { estimateEurusdMargin, evaluateMarginPolicy } from "../src/jforex/marginEstimate.js";
import { calculateDemoPositionPlan, type PositionPlanInput } from "../src/jforex/positionPlan.js";

const NOW = 1_700_000_000_000;

function quote(symbol: string, bid: number, ask: number, ageMs = 1_000, source = "dukascopy_jforex_demo"): BrokerQuote {
  return {
    symbol,
    bid,
    ask,
    brokerTimestamp: NOW - ageMs,
    receivedAt: NOW - ageMs,
    source,
  };
}

function planInput(overrides: Partial<PositionPlanInput> = {}): PositionPlanInput {
  return {
    direction: "BUY",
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
    eurusd: quote("EURUSD", 1.0999, 1.1),
    usdchf: quote("USDCHF", 0.8999, 0.9),
    spreadTreatment: "included_in_stop",
    spreadPips: null,
    slippagePips: 0,
    commissionChfPerLotRoundTrip: 0,
    holdingHorizon: "intraday",
    marginSafetyFactor: 1,
    maxUtilizationPercent: 50,
    incrementUnitVerified: false,
    amountSpec: null,
    nowMs: NOW,
    ...overrides,
  };
}

describe("estimated EURUSD margin", () => {
  it("does not embed the rounded JForex display figures", () => {
    const source = ["src/jforex/marginEstimate.ts", "src/jforex/positionPlan.ts", "src/jforex/brokerQuote.ts"]
      .map((path) => readFileSync(path, "utf8"))
      .join("\n");
    expect(source.includes("0.9225")).toBe(false);
    expect(source.includes("1845")).toBe(false);
    expect(source.includes("BROKER_VERIFIED_MARGIN")).toBe(false);
  });

  it("scales with amount and is higher on the weekend leverage", () => {
    const estimates = [1_000, 10_000, 100_000].map((baseUnits) => estimateEurusdMargin({
      baseUnits,
      eurusd: quote("EURUSD", 1.0996, 1.1),
      usdchf: quote("USDCHF", 0.8399, 0.84),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    }));
    for (const estimate of estimates) {
      expect(estimate.ok).toBe(true);
    }
    if (!estimates[0].ok || !estimates[1].ok || !estimates[2].ok) {
      return;
    }
    expect(estimates[1].estimatedNormalMarginChf).toBeCloseTo(estimates[0].estimatedNormalMarginChf * 10, 8);
    expect(estimates[2].estimatedNormalMarginChf).toBeCloseTo(estimates[0].estimatedNormalMarginChf * 100, 8);
    expect(estimates[2].estimatedWeekendMarginChf).toBeCloseTo(estimates[0].estimatedWeekendMarginChf * 100, 8);
    expect(estimates[2].estimatedWeekendMarginChf).toBeGreaterThan(estimates[2].estimatedNormalMarginChf);
    expect(estimates[0].normalLabel).toBe("ESTIMATED_NORMAL_MARGIN");
    expect(estimates[0].weekendLabel).toBe("ESTIMATED_WEEKEND_MARGIN");
    expect(estimates[0].brokerVerified).toBe(false);
  });

  it("uses the ask and changes when the price or conversion changes", () => {
    const first = estimateEurusdMargin({
      baseUnits: 100_000,
      eurusd: quote("EURUSD", 1.09, 1.1),
      usdchf: quote("USDCHF", 0.8, 0.84),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    });
    const second = estimateEurusdMargin({
      baseUnits: 100_000,
      eurusd: quote("EURUSD", 1.19, 1.2),
      usdchf: quote("USDCHF", 0.89, 0.9),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) {
      return;
    }
    expect(first.priceUsed).toBe(1.1);
    expect(first.rateUsed).toBe(0.84);
    expect(first.estimatedNormalMarginChf).toBeCloseTo((100_000 * 1.1 * 0.84) / 100, 8);
    expect(second.estimatedNormalMarginChf).not.toBeCloseTo(first.estimatedNormalMarginChf, 4);
  });

  it("shows how a 0.9225 notional product rounds to the supplied display, without storing that product", () => {
    const estimate = estimateEurusdMargin({
      baseUnits: 100_000,
      eurusd: quote("EURUSD", 0.9999, 1),
      usdchf: quote("USDCHF", 0.9224, 0.9225),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    });
    expect(estimate.ok).toBe(true);
    if (!estimate.ok) {
      return;
    }
    const rows = [
      { units: 1_000, normal: 9, weekend: 18 },
      { units: 10_000, normal: 92, weekend: 185 },
      { units: 100_000, normal: 923, weekend: 1_845 },
    ];
    for (const row of rows) {
      const normal = (row.units * estimate.priceUsed * estimate.rateUsed) / estimate.normalLeverage;
      const weekend = (row.units * estimate.priceUsed * estimate.rateUsed) / estimate.weekendLeverage;
      expect(Math.round(normal)).toBe(row.normal);
      expect(Math.round(weekend)).toBe(row.weekend);
    }
    expect(estimate.estimatedNormalMarginChf).toBeCloseTo(922.5, 8);
    expect(estimate.estimatedNormalMarginChf).not.toBe(923);
  });

  it("fails closed when leverage, conversion, price, or freshness is unusable", () => {
    const valid = {
      baseUnits: 1_000,
      eurusd: quote("EURUSD", 1.0999, 1.1),
      usdchf: quote("USDCHF", 0.8999, 0.9),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    };
    expect(estimateEurusdMargin({ ...valid, normalLeverage: null }).ok).toBe(false);
    expect(estimateEurusdMargin({ ...valid, weekendLeverage: 0 }).ok).toBe(false);
    expect(estimateEurusdMargin({ ...valid, weekendLeverage: Number.NaN }).ok).toBe(false);
    expect(estimateEurusdMargin({ ...valid, usdchf: quote("EURCHF", 0.8999, 0.9) }).ok).toBe(false);
    expect(estimateEurusdMargin({ ...valid, usdchf: quote("USDCHF", 0.8999, 0.9, 16_000) }).ok).toBe(false);
    expect(estimateEurusdMargin({ ...valid, eurusd: quote("EURUSD", 1.2, 1.1) }).ok).toBe(false);
    expect(estimateEurusdMargin({ ...valid, eurusd: quote("EURUSD", 0, 1.1) }).ok).toBe(false);
    expect(estimateEurusdMargin({ ...valid, baseUnits: null }).ok).toBe(false);
    expect(estimateEurusdMargin({ ...valid, eurusd: quote("EURUSD", 1.0999, 1.1, 1_000, "historical") }).ok).toBe(false);
  });
});

describe("margin policy", () => {
  it("keeps the gate closed without equity, a safety factor, or a utilization limit", () => {
    expect(evaluateMarginPolicy({
      equity: null,
      usedMargin: 0,
      estimatedNormalMargin: 10,
      estimatedWeekendMargin: 20,
      scenario: "normal",
      marginSafetyFactor: 1.2,
      maxUtilizationPercent: 20,
    }).reason).toBe("missing_equity");
    expect(evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: 10,
      estimatedWeekendMargin: 20,
      scenario: "normal",
      marginSafetyFactor: null,
      maxUtilizationPercent: 20,
    }).status).toBe("MARGIN_POLICY_FAIL");
    expect(evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: 10,
      estimatedWeekendMargin: 20,
      scenario: "weekend",
      marginSafetyFactor: 1,
      maxUtilizationPercent: null,
    }).reason).toBe("missing_utilization_policy");
  });

  it("adds buffered estimated margin to existing used margin", () => {
    const policy = evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 9_500,
      estimatedNormalMargin: 100,
      estimatedWeekendMargin: 200,
      scenario: "normal",
      marginSafetyFactor: 2,
      maxUtilizationPercent: 97,
    });
    expect(policy.projectedUsedMarginChf).toBe(9_700);
    expect(policy.projectedNormalUtilizationPercent).toBeCloseTo(97, 8);
    expect(policy.status).toBe("MARGIN_POLICY_PASS");
    const crowded = evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 9_500,
      estimatedNormalMargin: 100,
      estimatedWeekendMargin: 200,
      scenario: "normal",
      marginSafetyFactor: 2,
      maxUtilizationPercent: 96,
    });
    expect(crowded.status).toBe("MARGIN_POLICY_FAIL");
  });
});

describe("CHF position plan", () => {
  it("matches the Phase 4 size when no extra cost is added", () => {
    const plan = calculateDemoPositionPlan(planInput());
    expect(plan.pipValueChfPerStandardLot).toBeCloseTo(9, 8);
    expect(plan.riskBudgetChf).toBe(100);
    expect(plan.theoreticalLots).toBeCloseTo(100 / (20 * 9), 8);
    expect(plan.phase4LotsExcludingExtraCosts).toBeCloseTo(plan.theoreticalLots ?? 0, 8);
    expect(plan.statuses).toContain("RISK_VALID");
    expect(plan.statuses).toContain("SIZE_INCREMENT_UNKNOWN");
    expect(plan.statuses).toContain("NOT_AUTHORIZED");
    expect(plan.orderAuthorized).toBe(false);
    expect(plan.finalLots).toBeNull();
  });

  it.each([0.5, 1, 1.5, 2])("sizes %s percent risk inside the existing cap", (riskPercent) => {
    const plan = calculateDemoPositionPlan(planInput({ riskPercent }));
    expect(plan.theoreticalLots).toBeCloseTo((10_000 * (riskPercent / 100)) / (20 * 9), 8);
    expect(plan.statuses).toContain("RISK_VALID");
    expect(plan.statuses).not.toContain("RISK_EXCEEDS_LIMIT");
  });

  it("adds spread, slippage, and commission only when those assumptions are supplied", () => {
    const spread = calculateDemoPositionPlan(planInput({
      spreadTreatment: "add_adverse_spread",
      spreadPips: 0.4,
      slippagePips: 0.2,
      commissionChfPerLotRoundTrip: 1,
    }));
    expect(spread.theoreticalLots).toBeCloseTo(100 / ((20.6 * 9) + 1), 8);
    expect(spread.theoreticalLots ?? 0).toBeLessThan(spread.phase4LotsExcludingExtraCosts ?? 0);
    const included = calculateDemoPositionPlan(planInput({ spreadTreatment: "included_in_stop", spreadPips: 0.4 }));
    expect(included.theoreticalLots).toBeCloseTo(included.phase4LotsExcludingExtraCosts ?? 0, 8);
    const missing = calculateDemoPositionPlan(planInput({ slippagePips: null }));
    expect(missing.executionCosts.complete).toBe(false);
    expect(missing.statuses).not.toContain("RISK_VALID");
    expect(missing.warnings).toContain("execution_costs_incomplete");
  });

  it("rejects an invalid stop, the risk cap, the lot cap, and a size below 0.01", () => {
    expect(calculateDemoPositionPlan(planInput({ stopLossPips: 0 })).warnings).toContain("invalid_stop");
    const overRisk = calculateDemoPositionPlan(planInput({ riskPercent: 3, stopLossPips: 100 }));
    expect(overRisk.statuses).toContain("RISK_EXCEEDS_LIMIT");
    expect(overRisk.statuses).not.toContain("RISK_VALID");
    expect(overRisk.theoreticalLots).toBeCloseTo(300 / (100 * 9), 8);
    const overLots = calculateDemoPositionPlan(planInput({ stopLossPips: 1 }));
    expect(overLots.statuses).toContain("RISK_EXCEEDS_LIMIT");
    expect(overLots.finalLots).toBeNull();
    const tiny = calculateDemoPositionPlan(planInput({ stopLossPips: 10_000, riskPercent: 0.5 }));
    expect(tiny.statuses).toContain("SIZE_BELOW_MINIMUM");
    expect(tiny.finalLots).toBeNull();
  });

  it("rounds down only after the increment unit is explicitly verified", () => {
    const unknown = calculateDemoPositionPlan(planInput({
      equity: 270,
      stopLossPips: 20,
      incrementUnitVerified: false,
      amountSpec: EURUSD_SDK_DEFAULT_SPEC,
    }));
    expect(unknown.theoreticalLots).toBeCloseTo(0.015, 8);
    expect(unknown.statuses).toContain("SIZE_INCREMENT_UNKNOWN");
    expect(unknown.finalLots).toBeNull();
    const rounded = calculateDemoPositionPlan(planInput({
      equity: 270,
      stopLossPips: 20,
      incrementUnitVerified: true,
      amountSpec: { minContracts: 1_000n, incrementContracts: 1_000n, amountPerContract: 1n },
    }));
    expect(rounded.finalLots).toBe("0.01");
    expect(rounded.apiAmount).toBe("0.001");
    expect(rounded.statuses).not.toContain("SIZE_INCREMENT_UNKNOWN");
  });

  it("can pass risk and still fail the margin policy", () => {
    const plan = calculateDemoPositionPlan(planInput({
      holdingHorizon: "unknown",
      stopLossPips: 50,
      maxUtilizationPercent: 3,
      eurusd: quote("EURUSD", 0.9999, 1),
    }));
    expect(plan.statuses).toContain("RISK_VALID");
    expect(plan.statuses).toContain("MARGIN_ESTIMATED");
    expect(plan.statuses).toContain("MARGIN_POLICY_FAIL");
    expect(plan.marginScenario).toBe("weekend");
    expect(plan.projectedWeekendUtilizationPercent ?? 0).toBeGreaterThan(3);
    expect(plan.projectedNormalUtilizationPercent ?? 100).toBeLessThan(3);
  });

  it("can pass margin while the risk cap still fails", () => {
    const plan = calculateDemoPositionPlan(planInput({
      riskPercent: 3,
      stopLossPips: 100,
      marginSafetyFactor: 2,
      maxUtilizationPercent: 25,
      holdingHorizon: "intraday",
    }));
    expect(plan.statuses).toContain("RISK_EXCEEDS_LIMIT");
    expect(plan.statuses).toContain("MARGIN_POLICY_PASS");
    expect(plan.statuses).not.toContain("RISK_VALID");
    expect(plan.orderAuthorized).toBe(false);
  });

  it("keeps an unverified account unauthorized even when both calculations pass", () => {
    const plan = calculateDemoPositionPlan(planInput({
      verifiedDemo: false,
      incrementUnitVerified: true,
      amountSpec: EURUSD_SDK_DEFAULT_SPEC,
      marginSafetyFactor: 2,
      maxUtilizationPercent: 25,
    }));
    expect(plan.statuses).toEqual(expect.arrayContaining([
      "RISK_VALID",
      "MARGIN_ESTIMATED",
      "MARGIN_POLICY_PASS",
      "ACCOUNT_UNVERIFIED",
      "NOT_AUTHORIZED",
    ]));
    expect(plan.orderAuthorized).toBe(false);
    expect(plan.finalLots).not.toBeNull();
  });

  it("rejects stale quotes, the wrong conversion, a missing policy, and crowded exposure", () => {
    expect(calculateDemoPositionPlan(planInput({
      eurusd: quote("EURUSD", 1.0999, 1.1, 16_000),
    })).statuses).toContain("DATA_STALE");
    expect(calculateDemoPositionPlan(planInput({
      usdchf: quote("USDCHF", 0.8999, 0.9, 16_000),
    })).statuses).toContain("DATA_STALE");
    const wrong = calculateDemoPositionPlan(planInput({ usdchf: quote("CHFUSD", 1.1, 1.11) }));
    expect(wrong.statuses).toContain("CONVERSION_INVALID");
    expect(wrong.pipValueChfPerStandardLot).toBeNull();
    expect(calculateDemoPositionPlan(planInput({ marginSafetyFactor: null })).statuses).toContain("MARGIN_POLICY_FAIL");
    expect(calculateDemoPositionPlan(planInput({ maxUtilizationPercent: null })).warnings).toContain("missing_utilization_policy");
    const crowded = calculateDemoPositionPlan(planInput({ usedMargin: 9_800, maxUtilizationPercent: 99 }));
    expect(crowded.statuses).toContain("MARGIN_POLICY_FAIL");
    expect(calculateDemoPositionPlan(planInput({ equity: null })).warnings).toContain("missing_equity");
    expect(calculateDemoPositionPlan(planInput({ equity: null })).riskBudgetChf).toBeNull();
  });

  it("does not treat an unapproved factor as the demo policy", () => {
    const plan = calculateDemoPositionPlan(planInput());
    expect(plan.statuses).toContain("MARGIN_POLICY_FAIL");
    expect(plan.statuses).not.toContain("MARGIN_POLICY_PASS");
    expect(plan.warnings).toContain("policy_not_the_approved_demo_pair");
    expect(plan.approvedPolicyApplied).toBe(false);
    expect(plan.executionReady).toBe(false);
    expect(plan.orderAuthorized).toBe(false);
  });

  it("never authorizes an order", () => {
    const plan = calculateDemoPositionPlan(planInput({
      incrementUnitVerified: true,
      amountSpec: EURUSD_SDK_DEFAULT_SPEC,
      holdingHorizon: "weekend",
    }));
    expect(plan.orderAuthorized).toBe(false);
    expect(plan.statuses).toContain("NOT_AUTHORIZED");
    expect(plan.brokerVerifiedMargin).toBe(false);
  });
});
