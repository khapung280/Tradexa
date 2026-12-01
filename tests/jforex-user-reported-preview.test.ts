import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assessFirstDemoOrderReadiness, type BrokerPreview } from "../src/jforex/firstOrderReadiness.js";
import { RECORDED_USER_MARGIN_OBSERVATION, userReportedPreviewBlockers } from "../src/jforex/userReportedPreview.js";

const NOW = 1_700_000_000_000;

function quote(symbol: string, bid: number, ask: number) {
  return {
    symbol,
    bid,
    ask,
    brokerTimestamp: NOW - 1_000,
    receivedAt: NOW - 1_000,
    source: "dukascopy_jforex_demo" as const,
  };
}

function reportedPreview(overrides: Partial<BrokerPreview> = {}): BrokerPreview {
  return {
    accountType: "DEMO",
    accountCurrency: RECORDED_USER_MARGIN_OBSERVATION.accountCurrency,
    instrument: RECORDED_USER_MARGIN_OBSERVATION.instrument,
    marginScenario: "normal",
    eurusdUnits: RECORDED_USER_MARGIN_OBSERVATION.displayedAmount,
    displayedRequiredMarginChf: RECORDED_USER_MARGIN_OBSERVATION.normalRequiredMarginChf,
    displayedWeekendRequiredMarginChf: RECORDED_USER_MARGIN_OBSERVATION.weekendRequiredMarginChf,
    previewTimestamp: RECORDED_USER_MARGIN_OBSERVATION.captureTimestamp,
    eurusdBid: RECORDED_USER_MARGIN_OBSERVATION.exactBid,
    eurusdAsk: RECORDED_USER_MARGIN_OBSERVATION.exactAsk,
    eurusdTimestamp: null,
    usdchfBid: null,
    usdchfAsk: null,
    usdchfTimestamp: null,
    policyVersion: "2026-11-20",
    sourceClassification: RECORDED_USER_MARGIN_OBSERVATION.classification,
    ...overrides,
  };
}

describe("user-reported manual margin preview", () => {
  it("records the observation without making it a current authorization input", () => {
    expect(RECORDED_USER_MARGIN_OBSERVATION.classification).toBe("USER_REPORTED_MANUAL_PREVIEW");
    expect(RECORDED_USER_MARGIN_OBSERVATION.brokerConfirmed).toBe(false);
    expect(RECORDED_USER_MARGIN_OBSERVATION.usableForCurrentPreflight).toBe(false);
    expect(RECORDED_USER_MARGIN_OBSERVATION.captureTimestamp).toBeNull();
    expect(RECORDED_USER_MARGIN_OBSERVATION.exactBid).toBeNull();
    expect(userReportedPreviewBlockers()).toContain("capture_timestamp_unavailable");
    expect(userReportedPreviewBlockers()).toContain("exact_bid_ask_unavailable");
    const result = assessFirstDemoOrderReadiness({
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
      preview: reportedPreview(),
      filledOrderCount: 0,
      pendingOrderCount: 0,
      emergencyHaltEnabled: false,
      manualAuthorization: { granted: true, oneTime: true, amountUnits: "1000", grantedAt: NOW - 1_000 },
    });
    expect(result.orderAuthorized).toBe(false);
    expect(result.executionAvailable).toBe(false);
    expect(result.readiness).toBe("NOT_READY");
    expect(result.brokerVerifiedMargin).toBe(false);
    expect(result.failedGates).toContain("user_reported_preview_not_authorization_input");
    expect(assessFirstDemoOrderReadiness({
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
      requestedUnits: "10000",
      nowMs: NOW,
      preview: reportedPreview({ eurusdUnits: "10000", sourceClassification: "TIMESTAMPED_BROKER_UI" }),
      filledOrderCount: 0,
      pendingOrderCount: 0,
      emergencyHaltEnabled: false,
      manualAuthorization: null,
    }).failedGates).toContain("broker_preview_mismatch");
    const estimate = readFileSync("src/jforex/marginEstimate.ts", "utf8");
    expect(estimate.includes("USER_REPORTED_MANUAL_PREVIEW")).toBe(false);
    expect(estimate.includes("1.0983")).toBe(false);
  });
});
