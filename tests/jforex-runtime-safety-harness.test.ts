import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.js";
import { EURUSD_SDK_DEFAULT_SPEC, convertBaseUnits, convertLots } from "../src/jforex/amount.js";
import { assessBrokerQuote, type BrokerQuote } from "../src/jforex/brokerQuote.js";
import { QUOTE_MAX_AGE_MS } from "../src/jforex/conversion.js";
import { evaluateQuote } from "../src/jforex/demoProtocol.js";
import { DEMO_RISK_POLICY, applyDemoRiskPolicy } from "../src/jforex/demoRiskPolicy.js";
import { DemoExecutionStore } from "../src/jforex/execution/store.js";
import { assessManualPreview, computePreviewIdentity, fingerprintAccountId, type ManualPreviewCapture } from "../src/jforex/manualPreviewCapture.js";
import { assessRequiredMargin, documentedUseOfLeveragePercent } from "../src/jforex/margin.js";
import { estimateEurusdMargin, evaluateMarginPolicy } from "../src/jforex/marginEstimate.js";
import {
  evaluateSignalReadiness,
  type SignalDecision,
  type SignalReadinessInput,
  type SignalReadinessResult,
} from "../src/jforex/signalReadiness.js";
import { readinessEvidence, sealFixtureBars, strategyEvidence } from "./jforex-readiness-fixture.js";
import { calculateRisk } from "../src/risk/calculate.js";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);
const ACCOUNT = fingerprintAccountId("runtime-harness-fixture") ?? "";
const OTHER = fingerprintAccountId("runtime-harness-other") ?? "";
const directories: string[] = [];

function decisions(direction: "buy" | "sell" | "hold"): SignalDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => [
    { timeframe, id: "EMA_CROSSOVER", decision: direction },
    { timeframe, id: "EMA_TREND", decision: "hold" },
    { timeframe, id: "RSI", decision: direction },
    { timeframe, id: "MACD", decision: "hold" },
    { timeframe, id: "EMA_RSI", decision: "hold" },
  ]);
}

/** Controlled fixture. The seal is FIXTURE and cannot satisfy live provenance. */
function input(overrides: Partial<SignalReadinessInput> = {}): SignalReadinessInput {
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
    ...readinessEvidence(ACCOUNT, NOW, 2),
    userDecisionsComplete: true,
    riskPercent: 2,
    positionLots: 2,
    projectedUtilizationPercent: 25,
    marginClaimedBrokerConfirmed: false,
    quoteSessionId: "fixture-session",
    bookSessionId: "fixture-session",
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
  expect(result.brokerSessionStarted).toBe(false);
  expect(result.recordsWritten).toBe(0);
}

function quote(symbol: "EURUSD" | "USDCHF", bid: number, ask: number, timestamp = NOW - 1_000): BrokerQuote {
  return { symbol, bid, ask, brokerTimestamp: timestamp, receivedAt: timestamp, source: "dukascopy_jforex_demo" };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("runtime safety harness", () => {
  it("accepts only a labelled live provenance and rejects every other source", async () => {
    const live = evaluateSignalReadiness(input({ preflightRequested: false }));
    expect(live.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(live.reasonCodes).toContain("wrong_provenance");
    expect(live.signal).toBeNull();
    closed(live);
    const bars = strategyEvidence(NOW);
    for (const lineage of ["historical_file", "mock", "backtest"] as const) {
      const rejected = evaluateSignalReadiness(input({
        dataset: sealFixtureBars(bars.hourlyBars, bars.fourHourBars, NOW, lineage),
      }));
      expect(rejected.state).toBe("STANDBY_NO_VALID_SIGNAL");
      expect(rejected.reasonCodes).toContain("wrong_provenance");
      closed(rejected);
    }
    const forged = await handleDashboardRequest({
      method: "POST",
      path: "/api/demo-planning",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(forged.status).toBe(405);
    expect(forged.body).toContain("No order was sent.");
  });

  it("enforces the 15-second book window and the same session identity", () => {
    const fresh = evaluateSignalReadiness(input({ previewCapture: null, previewPlan: null, bookObservedAtMs: NOW - (QUOTE_MAX_AGE_MS - 1) }));
    expect(fresh.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(fresh.reasonCodes).toContain("wrong_provenance");
    closed(fresh);
    const boundary = evaluateSignalReadiness(input({ previewCapture: null, previewPlan: null, bookObservedAtMs: NOW - QUOTE_MAX_AGE_MS }));
    expect(boundary.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(boundary.reasonCodes).toContain("preview_required");
    closed(boundary);
    const outside = evaluateSignalReadiness(input({ bookObservedAtMs: NOW - QUOTE_MAX_AGE_MS - 1 }));
    expect(outside.reasonCodes).toContain("broker_book_stale");
    closed(outside);
    const future = evaluateSignalReadiness(input({ bookObservedAtMs: NOW + 1 }));
    expect(future.reasonCodes).toContain("broker_book_stale");
    closed(future);
    const missing = evaluateSignalReadiness(input({ bookKnown: null, bookSessionId: null }));
    expect(missing.reasonCodes).toContain("broker_book_unreconciled");
    expect(missing.reasonCodes).toContain("broker_book_session_mismatch");
    closed(missing);
    const other = evaluateSignalReadiness(input({ bookSessionId: "other-fixture-session" }));
    expect(other.reasonCodes).toContain("broker_book_session_mismatch");
    closed(other);
  });

  it("keeps risk at 2 percent and size at 2 lots on the production calculators", () => {
    const atCap = calculateRisk({ accountBalance: 10_000, riskPercent: 2, pair: "EURUSD", stopLossPips: 20, accountCurrency: "USD" });
    expect(atCap.ok).toBe(true);
    if (atCap.ok) {
      expect(atCap.positionSizeLots).toBeLessThanOrEqual(2);
    }
    expect(calculateRisk({ accountBalance: 10_000, riskPercent: 2.01, pair: "EURUSD", stopLossPips: 20, accountCurrency: "USD" }).ok).toBe(false);
    expect(calculateRisk({ accountBalance: 10_000, riskPercent: Number.NaN, pair: "EURUSD", stopLossPips: 20, accountCurrency: "USD" }).ok).toBe(false);
    expect(calculateRisk({ accountBalance: 10_000, riskPercent: Number.POSITIVE_INFINITY, pair: "EURUSD", stopLossPips: 20, accountCurrency: "USD" }).ok).toBe(false);
    expect(calculateRisk({ accountBalance: 10_000, riskPercent: 0, pair: "EURUSD", stopLossPips: 20, accountCurrency: "USD" }).ok).toBe(false);
    const overLots = calculateRisk({ accountBalance: 1_000_000, riskPercent: 2, pair: "EURUSD", stopLossPips: 1, accountCurrency: "USD" });
    expect(overLots.ok).toBe(false);
    const twoLots = convertLots(2, EURUSD_SDK_DEFAULT_SPEC);
    expect(twoLots.ok && twoLots.baseUnits).toBe("200000");
    const above = convertBaseUnits(200_001n, EURUSD_SDK_DEFAULT_SPEC);
    expect(above.ok).toBe(true);
    if (above.ok) {
      expect(Number(above.lots)).toBeGreaterThan(2);
    }
    const accepted = evaluateSignalReadiness(input());
    expect(accepted.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(accepted.reasonCodes).toContain("wrong_provenance");
    closed(accepted);
    const highRisk = evaluateSignalReadiness(input({ riskPercent: 2.0000001 }));
    expect(highRisk.reasonCodes).toContain("risk_above_limit");
    closed(highRisk);
    const highSize = evaluateSignalReadiness(input({ positionLots: Number(above.ok ? above.lots : "3") }));
    expect(highSize.reasonCodes).toContain("size_above_limit");
    closed(highSize);
    for (const positionLots of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const rejected = evaluateSignalReadiness(input({ positionLots }));
      expect(rejected.reasonCodes).toContain("size_above_limit");
      closed(rejected);
    }
  });

  it("applies the 2.0 safety factor once and keeps weekend margin separate", () => {
    const atCap = evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: 1_250,
      estimatedWeekendMargin: 1_250,
      scenario: "normal",
      marginSafetyFactor: DEMO_RISK_POLICY.marginSafetyFactor,
      maxUtilizationPercent: 25,
    });
    expect(atCap.status).toBe("MARGIN_POLICY_PASS");
    expect(atCap.projectedUsedMarginChf).toBe(2_500);
    const weekend = evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: 1_000,
      estimatedWeekendMargin: 2_000,
      scenario: "weekend",
      marginSafetyFactor: 2,
      maxUtilizationPercent: 25,
    });
    expect(weekend.status).toBe("MARGIN_POLICY_FAIL");
    expect(weekend.projectedUsedMarginChf).toBe(4_000);
    expect(weekend.projectedNormalUtilizationPercent).toBe(20);
    expect(weekend.projectedWeekendUtilizationPercent).toBe(40);
    expect(evaluateMarginPolicy({
      equity: 0,
      usedMargin: 0,
      estimatedNormalMargin: 1,
      estimatedWeekendMargin: 1,
      scenario: "normal",
      marginSafetyFactor: 2,
      maxUtilizationPercent: 25,
    }).reason).toBe("missing_equity");
    expect(evaluateMarginPolicy({
      equity: 10_000,
      usedMargin: 0,
      estimatedNormalMargin: -1,
      estimatedWeekendMargin: 1,
      scenario: "normal",
      marginSafetyFactor: 2,
      maxUtilizationPercent: 25,
    }).reason).toBe("missing_estimated_margin");
    const estimate = estimateEurusdMargin({
      baseUnits: 1_000,
      eurusd: quote("EURUSD", 1.1, 1.1002),
      usdchf: quote("USDCHF", 0.9, 0.9002),
      normalLeverage: 100,
      weekendLeverage: 50,
      nowMs: NOW,
    });
    expect(estimate.ok).toBe(true);
    if (estimate.ok) {
      expect(estimate.brokerVerified).toBe(false);
      expect(estimate.classification).toBe("estimated");
      expect(estimate.estimatedWeekendMarginChf).toBeGreaterThan(estimate.estimatedNormalMarginChf);
    }
    const policy = applyDemoRiskPolicy({ estimatedMarginChf: 1_250, equityChf: 10_000, usedMarginChf: 0 });
    expect(policy.bufferedMarginChf).toBe(2_500);
    expect(policy.brokerVerified).toBe(false);
    const crowded = evaluateSignalReadiness(input({ projectedUtilizationPercent: 25.0000001 }));
    expect(crowded.reasonCodes).toContain("utilization_above_policy");
    closed(crowded);
  });

  it("rejects estimated margin as broker-confirmed and rejects an invalid quote", () => {
    expect(assessRequiredMargin({ accountFresh: true, conversionKnown: true, instrumentLeverageUnitKnown: true })).toEqual({
      classification: "unknown",
      reason: "no_required_margin_method",
      normalMargin: null,
      weekendMargin: null,
      marginCurrency: null,
    });
    const leverage = documentedUseOfLeveragePercent(0, 10_000);
    expect(leverage.classification).toBe("documented_calculation");
    const claimed = evaluateSignalReadiness(input({ marginClaimedBrokerConfirmed: true }));
    expect(claimed.reasonCodes).toContain("estimated_margin_not_broker_confirmed");
    closed(claimed);
    const capture: ManualPreviewCapture = {
      instrument: "EURUSD",
      accountIdentity: OTHER,
      accountType: "DEMO",
      accountCurrency: "CHF",
      displayedAmount: "1000",
      amountUnit: "base_units",
      normalRequiredMarginChf: 9,
      weekendRequiredMarginChf: 18,
      captureTimestampMs: NOW - 1_000,
      eurusdBid: 1.1,
      eurusdAsk: 1.1002,
      eurusdQuoteTimestampMs: NOW - 1_000,
      usdchfBid: 0.9,
      usdchfAsk: 0.9002,
      usdchfQuoteTimestampMs: NOW - 1_000,
      marginScenario: "normal",
      sourceClassification: "TIMESTAMPED_BROKER_UI",
      previewIdentity: null,
      verificationStatus: "matched_to_quote",
    };
    capture.previewIdentity = computePreviewIdentity(capture);
    const mismatch = assessManualPreview(capture, {
      instrument: "EURUSD",
      accountIdentity: ACCOUNT,
      accountType: "DEMO",
      accountCurrency: "CHF",
      displayedAmount: "1000",
      amountUnit: "base_units",
      marginScenario: "normal",
      eurusdBid: 1.1,
      eurusdAsk: 1.1002,
      usdchfBid: 0.9,
      usdchfAsk: 0.9002,
      nowMs: NOW,
      planPreviewIdentity: capture.previewIdentity,
    });
    expect(mismatch.usableForCurrentPreflight).toBe(false);
    expect(mismatch.blockers).toContain("account_identity_mismatch");
    expect(mismatch.orderAuthorized).toBe(false);
    expect(assessBrokerQuote(quote("EURUSD", 1.1, 1.1), "EURUSD", NOW).ok).toBe(false);
    expect(assessBrokerQuote(quote("EURUSD", 1.2, 1.1), "EURUSD", NOW).ok).toBe(false);
    expect(assessBrokerQuote(quote("EURUSD", 1.1, 1.1002, NOW - QUOTE_MAX_AGE_MS - 1), "EURUSD", NOW).ok).toBe(false);
    expect(assessBrokerQuote({ ...quote("EURUSD", 1.1, 1.1002), symbol: "GBPUSD" }, "EURUSD", NOW).ok).toBe(false);
    expect(evaluateQuote({ symbol: "EURUSD", bid: Number.NaN, ask: 1.1, timestamp: NOW, nowMs: NOW, maxAgeMs: QUOTE_MAX_AGE_MS }).reason).toBe("invalid_price");
    expect(evaluateQuote({ symbol: "EURUSD", bid: 1.1, ask: 1.1002, timestamp: NOW + 3_000, nowMs: NOW, maxAgeMs: QUOTE_MAX_AGE_MS }).reason).toBe("future_timestamp");
    const stale = evaluateSignalReadiness(input({ quoteFresh: false }));
    expect(stale.reasonCodes).toContain("expired_quote");
    closed(stale);
  });

  it("composes the gates without an authorization, an order, or a halt clear", () => {
    const passed = evaluateSignalReadiness(input());
    expect(passed.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(passed.reasonCodes).toContain("wrong_provenance");
    closed(passed);
    const several = evaluateSignalReadiness(input({
      quoteFresh: false,
      bookSessionId: "other-fixture-session",
      riskPercent: 3,
      positionLots: 3,
      projectedUtilizationPercent: 40,
      marginClaimedBrokerConfirmed: true,
    }));
    expect(several.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(several.reasonCodes).toEqual(expect.arrayContaining([
      "expired_quote",
      "broker_book_session_mismatch",
    ]));
    closed(several);
    const planning = evaluateSignalReadiness(input({
      riskPercent: 3,
      positionLots: 3,
      projectedUtilizationPercent: 40,
      marginClaimedBrokerConfirmed: true,
    }));
    expect(planning.reasonCodes).toEqual(expect.arrayContaining([
      "risk_above_limit",
      "size_above_limit",
      "utilization_above_policy",
      "estimated_margin_not_broker_confirmed",
    ]));
    closed(planning);
    const previewCannotSkipRisk = evaluateSignalReadiness(input({ riskPercent: 9 }));
    expect(previewCannotSkipRisk.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(previewCannotSkipRisk.reasonCodes).toContain("risk_above_limit");
    closed(previewCannotSkipRisk);
    const directory = mkdtempSync(join(tmpdir(), "tradexa-harness-"));
    directories.push(directory);
    const store = new DemoExecutionStore(join(directory, "demo.db"));
    store.recordReadOnlyNote("emergency_halt", "fail_closed", NOW);
    expect(() => store.recordReadOnlyNote("emergency_halt", "cleared", NOW)).toThrow("halt_clear_not_authorized");
    expect(store.emergencyHaltState()).toBe("fail_closed");
    expect(store.readOnlyCounts()).toMatchObject({ intents: 0, authorizations: 0, brokerOrders: 0, positions: 0 });
    store.close();
    expect(passed.state).not.toBe("READY_TO_EXECUTE");
  });
});
