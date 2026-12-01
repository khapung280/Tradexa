import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assessFirstDemoOrderReadiness, type BrokerPreview } from "../src/jforex/firstOrderReadiness.js";
import { LAST_READ_ONLY_DEMO_OBSERVATION, lastObservationFreshness } from "../src/jforex/lastReadOnlyObservation.js";
import {
  assessManualPreview,
  computePreviewIdentity,
  fingerprintAccountId,
  readAccountIdentity,
  recordedUserMarginCapture,
  type ManualPreviewCapture,
  type ManualPreviewPlan,
} from "../src/jforex/manualPreviewCapture.js";
import { ABSENT_USER_DECISION_REASONS, missingUserDecisions } from "../src/jforex/preflight.js";
import type { PreflightInput } from "../src/jforex/preflight.js";
import { RECORDED_USER_MARGIN_OBSERVATION } from "../src/jforex/userReportedPreview.js";

const NOW = 1_700_000_000_000;
const ACCOUNT = fingerprintAccountId("fixture-demo-account") ?? "";

function capture(overrides: Partial<ManualPreviewCapture> = {}): ManualPreviewCapture {
  const base: ManualPreviewCapture = {
    instrument: "EURUSD",
    accountIdentity: ACCOUNT,
    accountType: "DEMO",
    accountCurrency: "CHF",
    displayedAmount: "1000",
    amountUnit: "base_units",
    normalRequiredMarginChf: 9,
    weekendRequiredMarginChf: 18,
    captureTimestampMs: NOW - 1_000,
    eurusdBid: 1.0998,
    eurusdAsk: 1.1,
    eurusdQuoteTimestampMs: NOW - 1_000,
    usdchfBid: 0.8998,
    usdchfAsk: 0.9,
    usdchfQuoteTimestampMs: NOW - 1_000,
    marginScenario: "normal",
    sourceClassification: "TIMESTAMPED_BROKER_UI",
    previewIdentity: null,
    verificationStatus: "matched_to_quote",
    ...overrides,
  };
  return { ...base, previewIdentity: overrides.previewIdentity === undefined ? computePreviewIdentity(base) : overrides.previewIdentity };
}

function plan(overrides: Partial<ManualPreviewPlan> = {}): ManualPreviewPlan {
  const current = capture();
  return {
    instrument: "EURUSD",
    accountIdentity: ACCOUNT,
    accountType: "DEMO",
    accountCurrency: "CHF",
    displayedAmount: "1000",
    amountUnit: "base_units",
    marginScenario: "normal",
    eurusdBid: 1.0998,
    eurusdAsk: 1.1,
    usdchfBid: 0.8998,
    usdchfAsk: 0.9,
    nowMs: NOW,
    planPreviewIdentity: current.previewIdentity,
    ...overrides,
  };
}

describe("manual preview capture", () => {
  it("keeps the user-reported panel unusable and unmatched", () => {
    const recorded = recordedUserMarginCapture();
    expect(recorded.sourceClassification).toBe("USER_REPORTED_MANUAL_PREVIEW");
    expect(recorded.captureTimestampMs).toBeNull();
    expect(recorded.eurusdBid).toBeNull();
    expect(recorded.amountUnit).toBe("displayed_units");
    expect(RECORDED_USER_MARGIN_OBSERVATION.brokerConfirmed).toBe(false);
    expect(RECORDED_USER_MARGIN_OBSERVATION.usableForCurrentPreflight).toBe(false);
    const result = assessManualPreview(recorded, plan());
    expect(result.usableForCurrentPreflight).toBe(false);
    expect(result.brokerApiConfirmed).toBe(false);
    expect(result.orderAuthorized).toBe(false);
    expect(result.executionAvailable).toBe(false);
    expect(result.blockers).toEqual(expect.arrayContaining([
      "user_reported_preview_not_authorization_input",
      "account_identity_missing",
      "amount_unit_not_verified",
      "capture_timestamp_missing",
      "eurusd_bid_missing",
      "eurusd_ask_missing",
      "usdchf_bid_missing",
      "usdchf_ask_missing",
      "eurusd_quote_timestamp_missing",
      "usdchf_quote_timestamp_missing",
      "margin_scenario_missing",
      "verification_status_not_matched",
      "preview_identity_missing",
    ]));
    const filled = capture({
      sourceClassification: "USER_REPORTED_MANUAL_PREVIEW",
      amountUnit: "displayed_units",
      verificationStatus: "not_matched_to_a_live_quote",
    });
    const stillReported = assessManualPreview(filled, plan({ planPreviewIdentity: filled.previewIdentity }));
    expect(stillReported.usableForCurrentPreflight).toBe(false);
    expect(stillReported.blockers).toContain("user_reported_preview_not_authorization_input");
  });

  it("accepts one matching timestamped preview and rejects a different amount or a stale quote", () => {
    const current = capture();
    const matched = assessManualPreview(current, plan({ planPreviewIdentity: current.previewIdentity }));
    expect(matched.blockers).toEqual([]);
    expect(matched.usableForCurrentPreflight).toBe(true);
    expect(matched.brokerApiConfirmed).toBe(false);
    expect(matched.orderAuthorized).toBe(false);
    const otherAmount = capture({ displayedAmount: "10000" });
    expect(assessManualPreview(otherAmount, plan()).blockers).toContain("displayed_amount_mismatch");
    expect(assessManualPreview(otherAmount, plan()).usableForCurrentPreflight).toBe(false);
    expect(assessManualPreview(capture({ captureTimestampMs: NOW - 60_000 }), plan()).blockers).toContain("capture_timestamp_stale");
    expect(assessManualPreview(capture({ eurusdBid: 1.0997 }), plan()).blockers).toContain("eurusd_bid_mismatch");
    expect(assessManualPreview(capture({ marginScenario: "weekend" }), plan()).blockers).toContain("margin_scenario_mismatch");
    expect(assessManualPreview(capture({ accountIdentity: fingerprintAccountId("other-demo-account") }), plan()).blockers).toContain("account_identity_mismatch");
    expect(assessManualPreview(capture({ accountIdentity: "CHF" }), plan()).blockers).toContain("ACCOUNT_ID_UNAVAILABLE");
    expect(assessManualPreview(capture({ accountIdentity: "DEMO" }), plan()).blockers).toContain("ACCOUNT_ID_UNAVAILABLE");
    expect(assessManualPreview(capture(), plan({ planPreviewIdentity: "not-this-plan" })).blockers).toContain("preview_identity_not_current_plan");
    expect(assessManualPreview(capture({ sourceClassification: "BROKER_API_CONFIRMED" }), plan()).blockers).toContain("manual_ui_cannot_be_labeled_broker_api_confirmed");
    expect(assessManualPreview(capture({ sourceClassification: "ESTIMATED_MARGIN" }), plan()).blockers).toContain("estimated_margin_not_a_preview");
    expect(assessManualPreview(capture({ previewIdentity: "hand-written" }), plan()).blockers).toContain("preview_identity_mismatch");
  });

  it("does not turn the stored read-only snapshot or the panel into estimator constants", () => {
    expect(Date.parse(LAST_READ_ONLY_DEMO_OBSERVATION.accountObservedAt)).toBe(LAST_READ_ONLY_DEMO_OBSERVATION.accountObservedAtMs);
    expect(Date.parse(LAST_READ_ONLY_DEMO_OBSERVATION.eurusdBrokerTimestamp)).toBe(LAST_READ_ONLY_DEMO_OBSERVATION.eurusdBrokerTimestampMs);
    expect(LAST_READ_ONLY_DEMO_OBSERVATION.matchesUserReportedPreview).toBe(false);
    expect(LAST_READ_ONLY_DEMO_OBSERVATION.orderAuthorized).toBe(false);
    expect(lastObservationFreshness(LAST_READ_ONLY_DEMO_OBSERVATION.eurusdBrokerTimestampMs + 60_000).eurusd).toBe("expired");
    expect(lastObservationFreshness(LAST_READ_ONLY_DEMO_OBSERVATION.eurusdBrokerTimestampMs + 60_000).usableForAuthorization).toBe(false);
    const estimate = readFileSync("src/jforex/marginEstimate.ts", "utf8");
    expect(estimate.includes("USER_REPORTED_MANUAL_PREVIEW")).toBe(false);
    expect(estimate.includes("1.0983")).toBe(false);
    expect(estimate.includes("TIMESTAMPED_BROKER_UI")).toBe(false);
    expect(readAccountIdentity("available", "fixture-demo-account").accountIdStatus).toBe("ACCOUNT_ID_UNAVAILABLE");
    expect(readAccountIdentity("available", "CHF").accountIdFingerprint).toBeNull();
    expect(readAccountIdentity("available", ACCOUNT)).toEqual({ accountIdStatus: "available", accountIdFingerprint: ACCOUNT });
    expect(readAccountIdentity("ACCOUNT_ID_UNAVAILABLE", ACCOUNT).accountIdFingerprint).toBeNull();
    expect(fingerprintAccountId("fixture-demo-account")).toBe("ce461ab5771a92926c130becaced14762986b31bf1ed55b2912e70df9816e971");
  });

  it("keeps a matched preview from authorizing the first order", () => {
    const current = capture();
    const preview: BrokerPreview = {
      accountType: "DEMO",
      accountCurrency: "CHF",
      instrument: "EURUSD",
      marginScenario: "normal",
      eurusdUnits: "1000",
      displayedRequiredMarginChf: 9,
      displayedWeekendRequiredMarginChf: 18,
      previewTimestamp: NOW - 1_000,
      eurusdBid: 1.0998,
      eurusdAsk: 1.1,
      eurusdTimestamp: NOW - 1_000,
      usdchfBid: 0.8998,
      usdchfAsk: 0.9,
      usdchfTimestamp: NOW - 1_000,
      policyVersion: "2026-11-20",
      sourceClassification: "TIMESTAMPED_BROKER_UI",
      accountIdentity: ACCOUNT,
      amountUnit: "base_units",
      verificationStatus: "matched_to_quote",
    };
    preview.previewIdentity = computePreviewIdentity(preview);
    const result = assessFirstDemoOrderReadiness({
      direction: null,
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
      riskPercent: null,
      stopLossPips: null,
      takeProfitPips: null,
      entryPrice: null,
      stopLossPrice: null,
      takeProfitPrice: null,
      eurusd: { symbol: "EURUSD", bid: 1.0998, ask: 1.1, brokerTimestamp: NOW - 1_000, receivedAt: NOW - 1_000, source: "dukascopy_jforex_demo" },
      usdchf: { symbol: "USDCHF", bid: 0.8998, ask: 0.9, brokerTimestamp: NOW - 1_000, receivedAt: NOW - 1_000, source: "dukascopy_jforex_demo" },
      spreadTreatment: null,
      spreadPips: null,
      slippagePips: null,
      commissionChfPerLotRoundTrip: null,
      holdingHorizon: null,
      weekendPermission: null,
      entryType: null,
      marginSafetyFactor: null,
      maxUtilizationPercent: null,
      incrementUnitVerified: false,
      amountSpec: null,
      requestedUnits: "1000",
      nowMs: NOW,
      preview,
      filledOrderCount: 0,
      pendingOrderCount: 0,
      emergencyHaltEnabled: true,
      manualAuthorization: null,
      accountIdentity: ACCOUNT,
    });
    expect(result.orderAuthorized).toBe(false);
    expect(result.executionAvailable).toBe(false);
    expect(result.readiness).toBe("NOT_READY");
    expect(result.failedGates).toEqual(expect.arrayContaining(["direction_missing", "emergency_halt", "manual_authorization_missing"]));
    expect(result.failedGates).not.toContain("fresh_broker_preview_missing");
    const absent = missingUserDecisions({
      direction: null,
      verifiedDemo: false,
      accountType: null,
      accountCurrency: null,
      connected: null,
      global: null,
      equity: null,
      equityObservedAt: null,
      usedMargin: null,
      normalLeverage: null,
      weekendLeverage: null,
      riskPercent: null,
      stopLossPips: null,
      eurusd: { symbol: "EURUSD", bid: null, ask: null, brokerTimestamp: null, receivedAt: null, source: "missing" },
      usdchf: { symbol: "USDCHF", bid: null, ask: null, brokerTimestamp: null, receivedAt: null, source: "missing" },
      spreadTreatment: null,
      spreadPips: null,
      slippagePips: null,
      commissionChfPerLotRoundTrip: null,
      holdingHorizon: null,
      weekendPermission: null,
      entryType: null,
      marginSafetyFactor: null,
      maxUtilizationPercent: null,
      incrementUnitVerified: false,
      amountSpec: null,
      nowMs: NOW,
    } as PreflightInput);
    expect(absent).toEqual([...ABSENT_USER_DECISION_REASONS]);
  });
});
