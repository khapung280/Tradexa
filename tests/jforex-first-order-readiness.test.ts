import { describe, expect, it } from "vitest";
import { describeEurusdUnits } from "../src/jforex/amountUnits.js";
import type { BrokerQuote } from "../src/jforex/brokerQuote.js";
import { DEMO_RISK_POLICY } from "../src/jforex/demoRiskPolicy.js";
import { assessFirstDemoOrderReadiness, type BrokerPreview, type FirstOrderInput } from "../src/jforex/firstOrderReadiness.js";
import { computePreviewIdentity, fingerprintAccountId } from "../src/jforex/manualPreviewCapture.js";

const NOW = 1_700_000_000_000;
const ACCOUNT = fingerprintAccountId("fixture-demo-account") ?? "";

function quote(symbol: string, bid: number, ask: number): BrokerQuote {
  return { symbol, bid, ask, brokerTimestamp: NOW - 1_000, receivedAt: NOW - 1_000, source: "dukascopy_jforex_demo" };
}

function preview(overrides: Partial<BrokerPreview> = {}): BrokerPreview {
  const base: BrokerPreview = {
    accountType: "DEMO",
    accountCurrency: "CHF",
    instrument: "EURUSD",
    marginScenario: "normal",
    eurusdUnits: "1000",
    displayedRequiredMarginChf: 9,
    displayedWeekendRequiredMarginChf: 18,
    previewTimestamp: NOW - 1_000,
    eurusdBid: 1.0999,
    eurusdAsk: 1.1,
    eurusdTimestamp: NOW - 1_000,
    usdchfBid: 0.8999,
    usdchfAsk: 0.9,
    usdchfTimestamp: NOW - 1_000,
    policyVersion: DEMO_RISK_POLICY.approvedOn,
    accountIdentity: ACCOUNT,
    amountUnit: "base_units",
    sourceClassification: "TIMESTAMPED_BROKER_UI",
    verificationStatus: "matched_to_quote",
    ...overrides,
  };
  return { ...base, previewIdentity: computePreviewIdentity(base) };
}

function readyInput(overrides: Partial<FirstOrderInput> = {}): FirstOrderInput {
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
    holdingHorizon: "intraday",
    weekendPermission: false,
    entryType: "MARKET",
    marginSafetyFactor: null,
    maxUtilizationPercent: null,
    incrementUnitVerified: false,
    amountSpec: null,
    requestedUnits: "1000",
    nowMs: NOW,
    accountIdentity: ACCOUNT,
    preview: preview(),
    filledOrderCount: 0,
    pendingOrderCount: 0,
    emergencyHaltEnabled: false,
    manualAuthorization: { granted: true, oneTime: true, amountUnits: "1000", grantedAt: NOW - 1_000 },
    ...overrides,
  };
}

describe("first DEMO order readiness", () => {
  it("keeps the documented amount grid and an unknown increment getter", () => {
    expect(describeEurusdUnits("1000").apiAmount).toBe("0.001");
    expect(describeEurusdUnits("10000").apiAmount).toBe("0.01");
    expect(describeEurusdUnits("100000").apiAmount).toBe("0.1");
    expect(describeEurusdUnits("1000.5").error).toBe("fractional_unit");
    expect(describeEurusdUnits("999").error).toBe("below_documented_minimum");
    expect(describeEurusdUnits("nope").error).toBe("invalid_amount");
    expect(DEMO_RISK_POLICY.marginSafetyFactor).toBe(2);
    expect(DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent).toBe(25);
    expect(DEMO_RISK_POLICY.policyScope).toBe("DEMO_PLANNING_AND_TESTING_ONLY");
    expect(DEMO_RISK_POLICY.approvedOn).toBe("2026-11-20");
  });

  it("stays not ready when every calculation gate and a fresh preview are present", () => {
    const result = assessFirstDemoOrderReadiness(readyInput());
    expect(result.readiness).toBe("NOT_READY");
    expect(result.orderAuthorized).toBe(false);
    expect(result.executionAvailable).toBe(false);
    expect(result.apiAmount).toBe("0.001");
    expect(result.getterIncrementUnit).toBe("UNKNOWN");
    expect(result.displayedMargin).toBe("broker_ui");
    expect(result.estimatedMargin).toBe("tradexa_estimate");
    expect(result.brokerVerifiedMargin).toBe(false);
    expect(result.failedGates).toContain("real_broker_submit_disabled");
    expect(result.failedGates).toContain("broker_side_stop_unverified");
    expect(result.failedGates).toContain("actual_dukascopy_fill_unverified");
    expect(result.failedGates).toContain("manual_authorization_not_parameter_bound");
    expect(result.dukascopySubmission).toBe("disabled");
    expect(result.mockInfrastructure).toContain("durable_order_intent");
    expect(result.failedGates).not.toContain("fresh_broker_preview_missing");
    expect(result.failedGates).not.toContain("durable_order_intent_missing");
  });

  it("rejects a missing, stale, or mismatched broker preview", () => {
    expect(assessFirstDemoOrderReadiness(readyInput({ preview: null })).failedGates).toContain("fresh_broker_preview_missing");
    expect(assessFirstDemoOrderReadiness(readyInput({
      preview: preview({ previewTimestamp: NOW - 60_000 }),
    })).failedGates).toContain("stale_broker_preview");
    expect(assessFirstDemoOrderReadiness(readyInput({
      preview: preview({ eurusdUnits: "10000" }),
    })).failedGates).toContain("broker_preview_mismatch");
    expect(assessFirstDemoOrderReadiness(readyInput({
      preview: preview({ marginScenario: "weekend" }),
    })).failedGates).toContain("broker_preview_scenario_mismatch");
    expect(assessFirstDemoOrderReadiness(readyInput({
      preview: preview({ eurusdAsk: 1.1002 }),
    })).failedGates).toContain("broker_preview_quote_mismatch");
    expect(assessFirstDemoOrderReadiness(readyInput({
      emergencyHaltEnabled: true,
      manualAuthorization: null,
      pendingOrderCount: 1,
    })).failedGates).toEqual(expect.arrayContaining(["emergency_halt", "manual_authorization_missing", "existing_orders_or_positions"]));
  });
});
