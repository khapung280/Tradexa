import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EURUSD_SDK_DEFAULT_SPEC } from "../src/jforex/amount.js";
import type { BrokerQuote } from "../src/jforex/brokerQuote.js";
import { QUOTE_MAX_AGE_MS } from "../src/jforex/conversion.js";
import { DEMO_RISK_POLICY, applyDemoRiskPolicy } from "../src/jforex/demoRiskPolicy.js";
import { assessBoundAuthorization, requiredMarginScenario, type BoundOrderParameters } from "../src/jforex/execution/authorization.js";
import { assessFirstDemoOrderReadiness, type BrokerPreview, type FirstOrderInput } from "../src/jforex/firstOrderReadiness.js";
import {
  assessManualPreview,
  computePreviewIdentity,
  fingerprintAccountId,
  type ManualPreviewCapture,
  type ManualPreviewPlan,
} from "../src/jforex/manualPreviewCapture.js";
import { assessRequiredMargin, documentedUseOfLeveragePercent } from "../src/jforex/margin.js";
import { compareEstimateToPreview } from "../src/jforex/marginReconcile.js";
import { estimateEurusdMargin, evaluateMarginPolicy } from "../src/jforex/marginEstimate.js";
import { validateDemoPreflight, type PreflightInput } from "../src/jforex/preflight.js";
import { evaluateDemoRiskGate, type GateInput } from "../src/jforex/riskGate.js";
import { evaluateSignalReadiness, type SignalDecision, type SignalReadinessInput, type SignalReadinessResult } from "../src/jforex/signalReadiness.js";
import { readinessEvidence, strategyEvidence } from "./jforex-readiness-fixture.js";
import { handleDashboardRequest } from "../src/web/api.js";
import { calculateRisk } from "../src/risk/calculate.js";

const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);
const ACCOUNT = fingerprintAccountId("margin-safety-fixture") ?? "";
const OTHER = fingerprintAccountId("margin-safety-other") ?? "";

function quote(symbol: string, bid: number, ask: number): BrokerQuote {
  return { symbol, bid, ask, brokerTimestamp: NOW - 1_000, receivedAt: NOW - 1_000, source: "dukascopy_jforex_demo" };
}

function estimate() {
  return estimateEurusdMargin({
    baseUnits: 1_000,
    eurusd: quote("EURUSD", 1.0998, 1.1),
    usdchf: quote("USDCHF", 0.8998, 0.9),
    normalLeverage: 100,
    weekendLeverage: 50,
    nowMs: NOW,
  });
}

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
  return {
    ...base,
    previewIdentity: overrides.previewIdentity === undefined ? computePreviewIdentity(base) : overrides.previewIdentity,
  };
}

function planFor(current: ManualPreviewCapture, overrides: Partial<ManualPreviewPlan> = {}): ManualPreviewPlan {
  return {
    instrument: "EURUSD",
    accountIdentity: ACCOUNT,
    accountType: "DEMO",
    accountCurrency: "CHF",
    displayedAmount: "1000",
    amountUnit: "base_units",
    marginScenario: "normal",
    eurusdBid: current.eurusdBid,
    eurusdAsk: current.eurusdAsk,
    usdchfBid: current.usdchfBid,
    usdchfAsk: current.usdchfAsk,
    nowMs: NOW,
    planPreviewIdentity: current.previewIdentity,
    ...overrides,
  };
}

function brokerPreview(overrides: Partial<BrokerPreview> = {}): BrokerPreview {
  const base: BrokerPreview = {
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
    policyVersion: DEMO_RISK_POLICY.approvedOn,
    accountIdentity: ACCOUNT,
    amountUnit: "base_units",
    sourceClassification: "TIMESTAMPED_BROKER_UI",
    verificationStatus: "matched_to_quote",
    ...overrides,
  };
  return { ...base, previewIdentity: computePreviewIdentity(base) };
}

function firstOrder(overrides: Partial<FirstOrderInput> = {}): FirstOrderInput {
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
    eurusd: quote("EURUSD", 1.0998, 1.1),
    usdchf: quote("USDCHF", 0.8998, 0.9),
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
    preview: brokerPreview(),
    filledOrderCount: 0,
    pendingOrderCount: 0,
    emergencyHaltEnabled: false,
    manualAuthorization: null,
    ...overrides,
  };
}

function bound(overrides: Partial<BoundOrderParameters> = {}): BoundOrderParameters {
  return {
    accountType: "DEMO",
    accountCurrency: "CHF",
    accountIdentity: ACCOUNT,
    symbol: "EURUSD",
    direction: "BUY",
    entryType: "MARKET",
    baseUnits: "1000",
    standardLots: "0.01",
    apiAmount: "0.001",
    entryBid: 1.0998,
    entryAsk: 1.1,
    entryTimestamp: NOW - 1_000,
    stopLossPrice: 1.095,
    takeProfitPrice: 1.11,
    riskPercent: 1,
    usdchfBid: 0.8998,
    usdchfAsk: 0.9,
    usdchfTimestamp: NOW - 1_000,
    preview: brokerPreview(),
    policyVersion: DEMO_RISK_POLICY.approvedOn,
    slippagePips: 1,
    commissionChfPerLotRoundTrip: 0,
    spreadTreatment: "included_in_stop",
    spreadPips: null,
    holdingHorizon: "intraday",
    weekendPermission: false,
    marginScenario: "normal",
    expiresAt: NOW + 10_000,
    ...overrides,
  };
}

function decisions(direction: "buy" | "sell"): SignalDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => [
    { timeframe, id: "EMA_CROSSOVER", decision: direction },
    { timeframe, id: "EMA_TREND", decision: "hold" },
    { timeframe, id: "RSI", decision: direction },
    { timeframe, id: "MACD", decision: "hold" },
    { timeframe, id: "EMA_RSI", decision: "hold" },
  ]);
}

function signal(overrides: Partial<SignalReadinessInput> = {}): SignalReadinessInput {
  return {
    hourlyStatus: "valid",
    fourHourStatus: "valid",
    ...strategyEvidence(NOW),
    nowMs: NOW,
    formingBarIncluded: false,
    geminiRecommended: null,
    preflightRequested: true,
    seenSignalIds: [],
    accountFingerprint: ACCOUNT,
    quoteTimestampMs: NOW - 1_000,
    quoteFresh: true,
    bookKnown: true,
    bookObservedAtMs: NOW - 1_000,
    ...readinessEvidence(ACCOUNT, NOW, 0.01),
    userDecisionsComplete: true,
    riskPercent: 1,
    positionLots: 0.01,
    projectedUtilizationPercent: 10,
    marginClaimedBrokerConfirmed: false,
    quoteSessionId: "fixture-session",
    bookSessionId: "fixture-session",
    ...overrides,
  };
}

function gate(overrides: Partial<GateInput> = {}): GateInput {
  return {
    accountType: "DEMO",
    global: false,
    connected: true,
    accountState: "OK",
    currency: "CHF",
    equity: 10_000,
    equityObservedAt: NOW,
    equityMaxAgeMs: 10_000,
    usedMargin: 0,
    nowMs: NOW,
    conversion: {
      rate: 0.9,
      from: "USD",
      to: "CHF",
      side: "ask",
      timestamp: NOW,
      nowMs: NOW,
      maxAgeMs: QUOTE_MAX_AGE_MS,
      pipPrice: 0.0001,
    },
    eurusdBid: 1.1,
    eurusdAsk: 1.1002,
    eurusdTimestamp: NOW,
    quoteMaxAgeMs: QUOTE_MAX_AGE_MS,
    stopLossPips: 1_000,
    riskPercent: 1,
    lots: 0.01,
    amountSpec: EURUSD_SDK_DEFAULT_SPEC,
    exposureKnown: true,
    instrumentLeverageUnitKnown: true,
    ...overrides,
  };
}

function closed(result: SignalReadinessResult): void {
  expect(result.orderAuthorized).toBe(false);
  expect(result.executionAvailable).toBe(false);
  expect(result.manualDemoExecutionEnabled).toBe(false);
  expect(result.liveTradingEnabled).toBe(false);
  expect(result.emergencyHalt).toBe("fail_closed");
  expect(result.authorizationIssued).toBe(false);
  expect(result.state).not.toBe("READINESS_REVIEW_REQUIRED");
}

describe("margin safety integration", () => {
  it("rejects a normal estimate as broker-confirmed required margin", () => {
    const priced = estimate();
    expect(priced.ok).toBe(true);
    if (!priced.ok) {
      return;
    }
    expect(priced.classification).toBe("estimated");
    expect(priced.normalLabel).toBe("ESTIMATED_NORMAL_MARGIN");
    expect(priced.brokerVerified).toBe(false);
    const required = assessRequiredMargin({ accountFresh: true, conversionKnown: true, instrumentLeverageUnitKnown: true });
    expect(required.classification).toBe("unknown");
    expect(required.reason).toBe("no_required_margin_method");
    expect(required.normalMargin).toBeNull();
    const preflight = validateDemoPreflight(firstOrder());
    expect(preflight.marginSource).toBe("ESTIMATED_NORMAL_MARGIN");
    expect(preflight.marginConfidence).toBe("estimated");
    expect(preflight.brokerVerifiedMargin).toBe(false);
    expect(preflight.orderAuthorized).toBe(false);
  });

  it("rejects a weekend estimate as broker-confirmed required margin", () => {
    const priced = estimate();
    expect(priced.ok).toBe(true);
    if (!priced.ok) {
      return;
    }
    expect(priced.weekendLabel).toBe("ESTIMATED_WEEKEND_MARGIN");
    expect(priced.estimatedWeekendMarginChf).toBeGreaterThan(priced.estimatedNormalMarginChf);
    expect(priced.brokerVerified).toBe(false);
    const weekend = validateDemoPreflight(firstOrder({ holdingHorizon: "weekend", weekendPermission: true }));
    expect(weekend.marginSource).toBe("ESTIMATED_WEEKEND_MARGIN");
    expect(weekend.brokerVerifiedMargin).toBe(false);
    expect(weekend.orderAuthorized).toBe(false);
    expect(weekend.liveTrading).toBe(false);
  });

  it("rejects an estimate that claims brokerVerified true", () => {
    const current = capture({ sourceClassification: "ESTIMATED_MARGIN" });
    const forged = { ...current, brokerVerified: true, brokerApiConfirmed: true };
    const assessed = assessManualPreview(forged, planFor(current));
    expect(assessed.usableForCurrentPreflight).toBe(false);
    expect(assessed.brokerApiConfirmed).toBe(false);
    expect(assessed.orderAuthorized).toBe(false);
    expect(assessed.blockers).toContain("estimated_margin_not_a_preview");
    const readiness = assessFirstDemoOrderReadiness(firstOrder({
      preview: brokerPreview({ sourceClassification: "ESTIMATED_MARGIN" }),
    }));
    expect(readiness.brokerVerifiedMargin).toBe(false);
    expect(readiness.displayedMargin).toBe("absent");
    expect(readiness.failedGates).toContain("estimated_margin_not_a_preview");
    expect(readiness.orderAuthorized).toBe(false);
    expect(readiness.executionAvailable).toBe(false);
    const claimed = evaluateSignalReadiness(signal({ marginClaimedBrokerConfirmed: true }));
    expect(claimed.reasonCodes).toContain("estimated_margin_not_broker_confirmed");
    closed(claimed);
  });

  it("does not let copied metadata upgrade an estimate", () => {
    const priced = estimate();
    expect(priced.brokerVerified).toBe(false);
    const copied = { ...priced, brokerVerified: true, classification: "broker_verified" };
    expect(copied.brokerVerified).toBe(true);
    const required = assessRequiredMargin({ accountFresh: true, conversionKnown: true, instrumentLeverageUnitKnown: true });
    expect(required.classification).toBe("unknown");
    const matched = compareEstimateToPreview({
      estimatedNormalMarginChf: 9,
      estimatedWeekendMarginChf: 18,
      displayedNormalMarginChf: 9,
      displayedWeekendMarginChf: 18,
      previewTimestamp: NOW,
    });
    expect(matched.comparison).toBe("numeric_only");
    expect(matched.brokerVerified).toBe(false);
  });

  it("does not accept account used margin as proposed-order required margin", () => {
    const leverage = documentedUseOfLeveragePercent(250, 10_000);
    expect(leverage.classification).toBe("documented_calculation");
    const gateDecision = evaluateDemoRiskGate(gate({ usedMargin: 250 }));
    expect(gateDecision.requiredMargin).toBe("unknown");
    expect(gateDecision.reasons).toContain("no_required_margin_method");
    expect(gateDecision.ok).toBe(false);
    expect(gateDecision.orderAuthorized).toBe(false);
    expect(gateDecision.reasons).not.toContain("250");
  });

  it("does not accept a credit line as free margin", () => {
    const source = readFileSync("src/jforex/demoClient.ts", "utf8");
    expect(source).toContain('creditLineMeaning: "available_credit"');
    expect(source).toContain('requiredMargin: "unavailable"');
    expect(source).not.toContain("usedMargin: finiteNumber(message.creditLine)");
    expect(source).not.toContain("freeMargin");
    const policy = applyDemoRiskPolicy({ estimatedMarginChf: 10, equityChf: 10_000, usedMarginChf: 0 });
    expect(policy.brokerVerified).toBe(false);
    expect(policy.projectedUsedMarginChf).toBe(20);
  });

  it("does not accept a leverage ratio as a margin amount", () => {
    const priced = estimate();
    expect(priced.ok).toBe(true);
    if (!priced.ok) {
      return;
    }
    expect(priced.estimatedNormalMarginChf).not.toBe(priced.normalLeverage);
    expect(priced.estimatedWeekendMarginChf).not.toBe(priced.weekendLeverage);
    expect(priced.estimatedNormalMarginChf).toBeCloseTo(990 / 100, 8);
    const required = assessRequiredMargin({ accountFresh: true, conversionKnown: true, instrumentLeverageUnitKnown: true });
    expect(required.normalMargin).toBeNull();
    expect(required.classification).toBe("unknown");
  });

  it("rejects missing margin provenance", () => {
    const current = capture({ sourceClassification: null });
    const assessed = assessManualPreview(current, planFor(current));
    expect(assessed.usableForCurrentPreflight).toBe(false);
    expect(assessed.brokerApiConfirmed).toBe(false);
    expect(assessed.blockers).toContain("source_classification_missing");
    const readiness = assessFirstDemoOrderReadiness(firstOrder({ preview: brokerPreview({ sourceClassification: null }) }));
    expect(readiness.displayedMargin).toBe("absent");
    expect(readiness.failedGates).toContain("source_classification_missing");
    expect(readiness.brokerVerifiedMargin).toBe(false);
  });

  it("rejects unknown margin provenance", () => {
    const current = capture({ sourceClassification: "UNKNOWN_SOURCE" as ManualPreviewCapture["sourceClassification"] });
    const assessed = assessManualPreview(current, planFor(current));
    expect(assessed.blockers).toContain("source_classification_missing");
    expect(assessed.brokerApiConfirmed).toBe(false);
    expect(assessed.usableForCurrentPreflight).toBe(false);
    const readiness = assessFirstDemoOrderReadiness(firstOrder({
      preview: brokerPreview({ sourceClassification: "UNKNOWN_SOURCE" as BrokerPreview["sourceClassification"] }),
    }));
    expect(readiness.displayedMargin).toBe("absent");
    expect(readiness.failedGates).toContain("source_classification_missing");
    expect(readiness.orderAuthorized).toBe(false);
  });

  it("rejects a stale account snapshot as fresh margin", () => {
    expect(assessRequiredMargin({
      accountFresh: false,
      conversionKnown: true,
      instrumentLeverageUnitKnown: true,
    })).toMatchObject({ classification: "unknown", reason: "stale_account", normalMargin: null, weekendMargin: null });
    const stale = evaluateDemoRiskGate(gate({ equityObservedAt: NOW - 60_000 }));
    expect(stale.reasons).toContain("stale_equity");
    expect(stale.requiredMargin).toBe("unknown");
    expect(stale.orderAuthorized).toBe(false);
    const old = capture({ captureTimestampMs: NOW - 60_000 });
    expect(assessManualPreview(old, planFor(old)).blockers).toContain("capture_timestamp_stale");
  });

  it("rejects the wrong account or session identity", () => {
    const other = capture({ accountIdentity: OTHER });
    expect(assessManualPreview(other, planFor(other)).blockers).toContain("account_identity_mismatch");
    const boundOther = assessBoundAuthorization(bound({
      preview: brokerPreview({ accountIdentity: OTHER }),
    }), NOW);
    expect(boundOther.ok).toBe(false);
    if (!boundOther.ok) {
      expect(boundOther.reasons).toContain("account_identity_mismatch");
    }
    const session = evaluateSignalReadiness(signal({ bookSessionId: "other-session" }));
    expect(session.reasonCodes).toContain("broker_book_session_mismatch");
    closed(session);
  });

  it("rejects the wrong instrument or position size", () => {
    const instrument = capture({ instrument: "GBPUSD" });
    expect(assessManualPreview(instrument, planFor(instrument)).blockers).toContain("instrument_mismatch");
    const size = capture({ displayedAmount: "10000" });
    expect(assessManualPreview(size, planFor(size)).blockers).toContain("displayed_amount_mismatch");
    const authorized = assessBoundAuthorization(bound({
      preview: brokerPreview({ instrument: "USDJPY", eurusdUnits: "10000" }),
      baseUnits: "1000",
    }), NOW);
    expect(authorized.ok).toBe(false);
    if (!authorized.ok) {
      expect(authorized.reasons).toContain("broker_preview_instrument_mismatch");
      expect(authorized.reasons).toContain("broker_preview_mismatch");
    }
  });

  it("rejects a currency mismatch", () => {
    const usd = capture({ accountCurrency: "USD" });
    const assessed = assessManualPreview(usd, planFor(usd));
    expect(assessed.blockers).toContain("account_currency_mismatch");
    expect(assessed.brokerApiConfirmed).toBe(false);
    const preflight = validateDemoPreflight(firstOrder({ accountCurrency: "USD" }));
    expect(preflight.brokerVerifiedMargin).toBe(false);
    expect(preflight.failedReasons).toContain("account_unverified");
    expect(preflight.orderAuthorized).toBe(false);
    const boundUsd = assessBoundAuthorization(bound({ accountCurrency: "USD", preview: brokerPreview({ accountCurrency: "USD" }) }), NOW);
    expect(boundUsd.ok).toBe(false);
    if (!boundUsd.ok) {
      expect(boundUsd.reasons).toContain("account_currency_mismatch");
    }
  });

  it("rejects zero, negative, NaN, and infinite margin amounts", () => {
    for (const amount of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const policy = evaluateMarginPolicy({
        equity: 10_000,
        usedMargin: 0,
        estimatedNormalMargin: amount,
        estimatedWeekendMargin: 10,
        scenario: "normal",
        marginSafetyFactor: 2,
        maxUtilizationPercent: 25,
      });
      expect(policy.status).toBe("MARGIN_POLICY_FAIL");
      expect(policy.reason).toBe("missing_estimated_margin");
      const applied = applyDemoRiskPolicy({ estimatedMarginChf: amount, equityChf: 10_000, usedMarginChf: 0 });
      expect(applied.status).toBe("MARGIN_POLICY_FAIL");
      expect(applied.brokerVerified).toBe(false);
      const current = capture({ normalRequiredMarginChf: amount });
      expect(assessManualPreview(current, planFor(current)).blockers).toContain("normal_required_margin_missing");
      const preview = brokerPreview({ displayedRequiredMarginChf: amount });
      expect(assessFirstDemoOrderReadiness(firstOrder({ preview })).failedGates).toContain("broker_preview_margin_missing");
      const authorized = assessBoundAuthorization(bound({ preview }), NOW);
      expect(authorized.ok).toBe(false);
      if (!authorized.ok) {
        expect(authorized.reasons).toContain("missing_margin_preview");
      }
    }
  });

  it("applies the 2.0 safety factor once", () => {
    const once = evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: 100,
      estimatedWeekendMargin: 100,
      scenario: "normal",
      marginSafetyFactor: DEMO_RISK_POLICY.marginSafetyFactor,
      maxUtilizationPercent: 25,
    });
    expect(once.projectedUsedMarginChf).toBe(200);
    const preflight = validateDemoPreflight(firstOrder());
    expect(preflight.appliedSafetyFactor).toBe(2);
    expect(preflight.estimatedNormalMarginChf).toBeCloseTo(9.9, 8);
    expect(preflight.projectedUtilizationPercent).toBeCloseTo(0.198, 8);
    expect(preflight.brokerVerifiedMargin).toBe(false);
    const buffered = applyDemoRiskPolicy({ estimatedMarginChf: 100, equityChf: 10_000, usedMarginChf: 0 });
    expect(buffered.bufferedMarginChf).toBe(200);
    expect(buffered.brokerVerified).toBe(false);
  });

  it("does not mix weekend and normal margin scenarios", () => {
    const mixed = evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: 1_000,
      estimatedWeekendMargin: 2_000,
      scenario: "normal",
      marginSafetyFactor: 2,
      maxUtilizationPercent: 25,
    });
    expect(mixed.status).toBe("MARGIN_POLICY_PASS");
    expect(mixed.projectedUsedMarginChf).toBe(2_000);
    const weekend = evaluateMarginPolicy({ ...{
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: 1_000,
      estimatedWeekendMargin: 2_000,
      scenario: "weekend" as const,
      marginSafetyFactor: 2,
      maxUtilizationPercent: 25,
    } });
    expect(weekend.status).toBe("MARGIN_POLICY_FAIL");
    expect(weekend.projectedUsedMarginChf).toBe(4_000);
    expect(requiredMarginScenario("intraday", false)).toBe("normal");
    expect(requiredMarginScenario("weekend", true)).toBe("weekend");
    expect(requiredMarginScenario("intraday", true)).toBeNull();
    expect(requiredMarginScenario("unknown", false)).toBeNull();
  });

  it("rejects utilization above 25 percent", () => {
    const over = evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: 1_250.01,
      estimatedWeekendMargin: 1_250.01,
      scenario: "normal",
      marginSafetyFactor: 2,
      maxUtilizationPercent: DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent,
    });
    expect(over.status).toBe("MARGIN_POLICY_FAIL");
    expect(over.reason).toBe("utilization_above_policy");
    const signalOver = evaluateSignalReadiness(signal({ projectedUtilizationPercent: 25.01 }));
    expect(signalOver.reasonCodes).toContain("utilization_above_policy");
    closed(signalOver);
  });

  it("rejects risk above 2 percent", () => {
    expect(calculateRisk({
      accountBalance: 10_000,
      riskPercent: 2.01,
      pair: "EURUSD",
      stopLossPips: 50,
      accountCurrency: "CHF",
      quoteToAccountRate: 0.9,
    }).ok).toBe(false);
    const signalOver = evaluateSignalReadiness(signal({ riskPercent: 2.01 }));
    expect(signalOver.reasonCodes).toContain("risk_above_limit");
    closed(signalOver);
  });

  it("rejects a position above 2 lots", () => {
    const signalOver = evaluateSignalReadiness(signal({ positionLots: 2.01 }));
    expect(signalOver.reasonCodes).toContain("size_above_limit");
    closed(signalOver);
    expect(calculateRisk({
      accountBalance: 1_000_000,
      riskPercent: 2,
      pair: "EURUSD",
      stopLossPips: 1,
      accountCurrency: "USD",
    }).ok).toBe(false);
  });

  it("does not reach readiness review without a mandatory margin value", () => {
    for (const projectedUtilizationPercent of [null, Number.NaN, Number.POSITIVE_INFINITY]) {
      const missing = evaluateSignalReadiness(signal({ projectedUtilizationPercent }));
      expect(missing.reasonCodes).toContain("utilization_above_policy");
      closed(missing);
    }
    const claimed = evaluateSignalReadiness(signal({ marginClaimedBrokerConfirmed: true, projectedUtilizationPercent: 10 }));
    expect(claimed.state).not.toBe("READINESS_REVIEW_REQUIRED");
    closed(claimed);
  });

  it("does not let a dashboard request forge broker-confirmed provenance", async () => {
    const forged = await handleDashboardRequest({
      method: "POST",
      path: "/api/demo-planning",
      search: new URLSearchParams("brokerVerified=true"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(forged.status).toBe(405);
    expect(forged.body).toContain("No order was sent.");
    const order = await handleDashboardRequest({
      method: "POST",
      path: "/api/order",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(order.status).toBe(403);
    expect(order.body).toContain("No order was sent.");
    const planning = await handleDashboardRequest({
      method: "GET",
      path: "/api/demo-planning",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    const body = JSON.parse(planning.body) as {
      estimatedMargin: string;
      ordersEnabled: boolean;
      executionAvailable: boolean;
      liveTradingEnabled: boolean;
      manualDemoExecutionEnabled: boolean;
      accountIdentityDisplayed: boolean;
      userReportedPreview: { brokerConfirmed: boolean; classification: string };
      signalReadiness: SignalReadinessResult;
    };
    expect(body.estimatedMargin).toBe("unavailable");
    expect(body.userReportedPreview.brokerConfirmed).toBe(false);
    expect(body.userReportedPreview.classification).toBe("USER_REPORTED_MANUAL_PREVIEW");
    expect(body.ordersEnabled).toBe(false);
    expect(body.executionAvailable).toBe(false);
    expect(body.liveTradingEnabled).toBe(false);
    expect(body.manualDemoExecutionEnabled).toBe(false);
    expect(body.accountIdentityDisplayed).toBe(false);
    expect(planning.body).not.toContain("accountIdFingerprint");
    expect(body.signalReadiness.orderAuthorized).toBe(false);
    const page = readFileSync("src/web/public/app.js", "utf8");
    expect(page).toContain("DEMO PLANNING ONLY. NO ORDER SUBMISSION. LIVE TRADING UNAVAILABLE.");
    expect(page).toContain("Not broker-confirmed.");
    expect(page).not.toContain("submitOrder");
    expect(page).not.toContain("/api/order");
  });

  it("does not let a forged or stale preview bypass margin validation", () => {
    const stale = evaluateSignalReadiness(signal({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.captureTimestampMs = NOW - 60_000;
      }),
    }));
    expect(stale.reasonCodes).toContain("capture_timestamp_stale");
    closed(stale);
    const apiLabeled = evaluateSignalReadiness(signal({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.sourceClassification = "BROKER_API_CONFIRMED";
      }),
    }));
    expect(apiLabeled.reasonCodes).toContain("manual_preview_not_api_confirmed");
    closed(apiLabeled);
    const oldPreview = brokerPreview({ previewTimestamp: NOW - 60_000 });
    const readiness = assessFirstDemoOrderReadiness(firstOrder({ preview: oldPreview }));
    expect(readiness.failedGates).toContain("stale_broker_preview");
    expect(readiness.brokerVerifiedMargin).toBe(false);
    expect(readiness.orderAuthorized).toBe(false);
  });

  it("keeps every rejected path from enabling an execution flag", () => {
    const results = [
      evaluateSignalReadiness(signal({ marginClaimedBrokerConfirmed: true })),
      evaluateSignalReadiness(signal({ riskPercent: 3, positionLots: 3, projectedUtilizationPercent: 40 })),
      evaluateSignalReadiness(signal({ previewCapture: null, previewPlan: null })),
      evaluateSignalReadiness(signal({ dataset: null, preflightRequested: false })),
    ];
    for (const result of results) {
      closed(result);
      expect(result.planningMode).toBe("DEMO PLANNING ONLY");
      expect(result.orderSubmission).toBe("NO ORDER SUBMISSION");
      expect(result.liveTradingLabel).toBe("LIVE TRADING UNAVAILABLE");
    }
    expect(DEMO_RISK_POLICY.marginSafetyFactor).toBe(2);
    expect(DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent).toBe(25);
    expect(DEMO_RISK_POLICY.liveTrading).toBe(false);
  });
});
