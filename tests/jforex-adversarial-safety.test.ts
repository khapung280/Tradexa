import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.js";
import { evaluateQuote, isExecutionOp } from "../src/jforex/demoProtocol.js";
import { DemoExecutionStore } from "../src/jforex/execution/store.js";
import { assertTransition } from "../src/jforex/execution/states.js";
import {
  assessManualPreview,
  computePreviewIdentity,
  fingerprintAccountId,
  type ManualPreviewCapture,
  type ManualPreviewPlan,
} from "../src/jforex/manualPreviewCapture.js";
import { assessRequiredMargin } from "../src/jforex/margin.js";
import { applyDemoRiskPolicy } from "../src/jforex/demoRiskPolicy.js";
import { LAST_READ_ONLY_DEMO_OBSERVATION } from "../src/jforex/lastReadOnlyObservation.js";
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
const ACCOUNT = fingerprintAccountId("fixture-demo-account") ?? "";
const OTHER = fingerprintAccountId("other-demo-account") ?? "";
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
    previewCapture: null,
    previewPlan: null,
    userDecisionsComplete: true,
    riskPercent: 1,
    positionLots: 0.01,
    projectedUtilizationPercent: 10,
    marginClaimedBrokerConfirmed: false,
    quoteSessionId: "session-a",
    bookSessionId: "session-a",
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

function plan(current: ManualPreviewCapture, overrides: Partial<ManualPreviewPlan> = {}): ManualPreviewPlan {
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

async function dashboard(path: string, method = "GET") {
  const url = new URL(path, "http://127.0.0.1");
  return handleDashboardRequest({
    method,
    path: url.pathname,
    search: url.searchParams,
    peer: "127.0.0.1",
    authorization: null,
    nowMs: NOW,
    token: null,
  });
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("adversarial safety", () => {
  it("rejects forged, replayed, forming, mock, and Gemini signals without a broker session", async () => {
    for (const method of ["POST"]) {
      const forged = await dashboard("/api/demo-planning", method);
      expect(forged.status).toBe(405);
      expect(forged.body).toContain("No order was sent.");
    }
    const missing = await dashboard("/api/signal", "POST");
    expect(missing.status).toBe(404);
    const order = await dashboard("/api/order", "POST");
    expect(order.status).toBe(403);
    const planning = await dashboard("/api/demo-planning");
    const body = JSON.parse(planning.body) as { signalReadiness: SignalReadinessResult; strategyStatus: string };
    expect(body.strategyStatus).toBe("NO VALID SIGNAL");
    expect(body.signalReadiness.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(body.signalReadiness.reasonCodes).toContain("candles_not_supplied");
    expect(LAST_READ_ONLY_DEMO_OBSERVATION.strategyDecisions.some((item) => item.timeframe === "H4" && item.id === "EMA_TREND" && item.decision === "sell")).toBe(true);
    expect(JSON.stringify(body)).not.toContain("accountIdFingerprint");
    expect(JSON.stringify(body)).not.toContain("ready=YES");
    closed(body.signalReadiness);
    expect(LAST_READ_ONLY_DEMO_OBSERVATION.strategyVerdict).toBe("NO VALID SIGNAL");

    const forming = evaluateSignalReadiness(input({ formingBarIncluded: true, hourlyStatus: "valid" }));
    expect(forming.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(forming.reasonCodes).toContain("forming_bar");
    closed(forming);
    const stale = evaluateSignalReadiness(input({ ...strategyEvidence(NOW - 5 * 24 * HOUR, "sell_candidate", NOW), nowMs: NOW }));
    expect(stale.reasonCodes).toContain("stale_signal");
    closed(stale);
    const mockBars = strategyEvidence(NOW);
    const mock = evaluateSignalReadiness(input({
      dataset: sealFixtureBars(mockBars.hourlyBars, mockBars.fourHourBars, NOW, "mock"),
      geminiRecommended: "BUY",
    }));
    expect(mock.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(mock.reasonCodes).toContain("wrong_provenance");
    expect(mock.reasonCodes).toContain("gemini_cannot_create_signal");
    closed(mock);
    const gapBars = strategyEvidence(NOW);
    const gapped = [...gapBars.hourlyBars];
    gapped.splice(40, 1);
    const gap = evaluateSignalReadiness(input({ dataset: sealFixtureBars(gapped, gapBars.fourHourBars, NOW) }));
    expect(gap.reasonCodes).toContain("missing_candle_interval");
    closed(gap);
  });

  it("blocks duplicate, stale, mismatched, and unreconciled preflight evidence", async () => {
    const first = evaluateSignalReadiness(input({ preflightRequested: false }));
    const second = evaluateSignalReadiness(input({ preflightRequested: false }));
    expect(first.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(first.reasonCodes).toContain("wrong_provenance");
    expect(second.signalId).toBeNull();
    closed(first);
    closed(second);
    const replay = evaluateSignalReadiness(input({ seenSignalIds: [first.signalId ?? ""] }));
    expect(replay.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(replay.signalId).toBeNull();
    expect(replay.reasonCodes).toContain("wrong_provenance");
    closed(replay);
    const expired = evaluateSignalReadiness(input({ quoteFresh: false }));
    expect(expired.reasonCodes).toContain("expired_quote");
    closed(expired);
    const otherBook = evaluateSignalReadiness(input({ bookSessionId: "session-b" }));
    expect(otherBook.reasonCodes).toContain("broker_book_session_mismatch");
    closed(otherBook);
    const oldBook = evaluateSignalReadiness(input({ bookObservedAtMs: NOW - 60_000 }));
    expect(oldBook.reasonCodes).toContain("broker_book_stale");
    closed(oldBook);
    const missingBook = evaluateSignalReadiness(input({ bookKnown: null }));
    expect(missingBook.reasonCodes).toContain("broker_book_unreconciled");
    closed(missingBook);
    const otherAccount = evaluateSignalReadiness(input({
      accountFingerprint: OTHER,
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    }));
    expect(otherAccount.reasonCodes).toContain("account_identity_mismatch");
    closed(otherAccount);
    expect(evaluateQuote({ symbol: "GBPUSD", bid: 1.1, ask: 1.2, timestamp: NOW, nowMs: NOW, maxAgeMs: 15_000 }).reason).toBe("subscription_failed");
    expect(evaluateQuote({ symbol: "EURUSD", bid: 1.1, ask: 1.1, timestamp: NOW, nowMs: NOW, maxAgeMs: 15_000 }).reason).toBe("crossed");
    expect(isExecutionOp("submitOrder")).toBe(true);
  });

  it("rejects preview attacks and keeps a matched preview unauthorized", () => {
    const apiLabeled = capture({ sourceClassification: "BROKER_API_CONFIRMED" });
    const apiResult = assessManualPreview(apiLabeled, plan(apiLabeled));
    expect(apiResult.usableForCurrentPreflight).toBe(false);
    expect(apiResult.brokerApiConfirmed).toBe(false);
    expect(apiResult.orderAuthorized).toBe(false);
    const missingTime = capture({ captureTimestampMs: null });
    expect(assessManualPreview(missingTime, plan(missingTime)).blockers).toContain("capture_timestamp_missing");
    const unit = capture({ amountUnit: "displayed_units" });
    expect(assessManualPreview(unit, plan(unit)).blockers).toContain("amount_unit_not_verified");
    const weekend = capture({ marginScenario: "weekend" });
    expect(assessManualPreview(weekend, plan(weekend)).blockers).toContain("margin_scenario_mismatch");
    const current = capture();
    const otherPlan = assessManualPreview(current, plan(current, { planPreviewIdentity: "different-plan" }));
    expect(otherPlan.usableForCurrentPreflight).toBe(false);
    expect(otherPlan.orderAuthorized).toBe(false);
    const matched = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    }));
    expect(matched.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(matched.reasonCodes).toContain("wrong_provenance");
    closed(matched);
    const claimed = evaluateSignalReadiness(input({
      marginClaimedBrokerConfirmed: true,
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    }));
    expect(claimed.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(claimed.reasonCodes).toContain("estimated_margin_not_broker_confirmed");
    closed(claimed);
    expect(assessRequiredMargin({ accountFresh: true, conversionKnown: true, instrumentLeverageUnitKnown: true }).classification).toBe("unknown");
  });

  it("enforces the demo risk caps and a fail-closed halt without creating an order", () => {
    expect(calculateRisk({
      accountBalance: 10_000,
      riskPercent: 3,
      pair: "EURUSD",
      stopLossPips: 20,
      accountCurrency: "USD",
    }).ok).toBe(false);
    const oversized = calculateRisk({
      accountBalance: 10_000,
      riskPercent: 2,
      pair: "EURUSD",
      stopLossPips: 0.1,
      accountCurrency: "USD",
    });
    expect(oversized.ok).toBe(false);
    const crowded = applyDemoRiskPolicy({ estimatedMarginChf: 2_000, equityChf: 10_000, usedMarginChf: 0 });
    expect(crowded.status).toBe("MARGIN_POLICY_FAIL");
    expect(crowded.brokerVerified).toBe(false);
    const aboveRisk = evaluateSignalReadiness(input({
      riskPercent: 3,
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    }));
    expect(aboveRisk.reasonCodes).toContain("risk_above_limit");
    closed(aboveRisk);
    const aboveSize = evaluateSignalReadiness(input({
      positionLots: 2.1,
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    }));
    expect(aboveSize.reasonCodes).toContain("size_above_limit");
    closed(aboveSize);
    const aboveUse = evaluateSignalReadiness(input({
      projectedUtilizationPercent: 26,
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    }));
    expect(aboveUse.reasonCodes).toContain("utilization_above_policy");
    closed(aboveUse);

    const directory = mkdtempSync(join(tmpdir(), "tradexa-audit-"));
    directories.push(directory);
    const store = new DemoExecutionStore(join(directory, "demo.db"));
    expect(store.integrity()).toEqual({ foreignKeys: 1, journalMode: "wal" });
    store.recordReadOnlyNote("emergency_halt", "fail_closed", NOW);
    expect(() => store.recordReadOnlyNote("emergency_halt", "cleared", NOW + 1)).toThrow("halt_clear_not_authorized");
    expect(store.emergencyHaltState()).toBe("fail_closed");
    expect(() => store.beginIntent({
      authorizationId: "missing-authorization",
      parameterHash: "hash",
      clientOrderId: "client",
      idempotencyKey: "idem",
      symbol: "EURUSD",
      direction: "BUY",
      baseUnits: "1000",
      apiAmount: "0.001",
      stopLossPrice: 1.09,
      takeProfitPrice: 1.11,
      slippagePips: 1,
      nowMs: NOW,
      submitPending: false,
    })).toThrow();
    expect(store.readOnlyCounts().intents).toBe(0);
    expect(store.readOnlyCounts().authorizations).toBe(0);
    expect(store.readOnlyCounts().brokerOrders).toBe(0);
    store.close();
    const reopened = new DemoExecutionStore(join(directory, "demo.db"));
    expect(reopened.emergencyHaltState()).toBe("fail_closed");
    expect(reopened.readOnlyCounts().intents).toBe(0);
    reopened.close();
    expect(() => assertTransition("DRAFT", "FILLED")).toThrow();
  });

  it("keeps order submission out of the read-only adapter and the dashboard source", () => {
    const readOnly = readFileSync("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/JforexReadOnlySession.java", "utf8");
    const protocol = readFileSync("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/ProtocolServer.java", "utf8");
    const identity = readFileSync("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/AccountIdentity.java", "utf8");
    const page = readFileSync("src/web/public/app.js", "utf8");
    const decision = readFileSync("src/decision/run.ts", "utf8");
    expect(readOnly.includes(".submitOrder(")).toBe(false);
    expect(protocol.includes("JForexArmedSubmit")).toBe(false);
    expect(protocol.includes("session_in_progress")).toBe(true);
    expect(identity.includes("System.out")).toBe(false);
    expect(identity.includes("public final String raw")).toBe(false);
    expect(page.includes("/api/order")).toBe(false);
    expect(page.includes("submitOrder")).toBe(false);
    expect(decision.includes('finalClassification: "WAIT"')).toBe(true);
    expect(decision.includes("actionable: false")).toBe(true);
  });
});
