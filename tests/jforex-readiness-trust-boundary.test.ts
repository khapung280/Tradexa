import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assessRequiredMargin } from "../src/jforex/margin.js";
import { fingerprintAccountId, type ManualPreviewCapture } from "../src/jforex/manualPreviewCapture.js";
import {
  evaluateSignalReadiness,
  type SignalDecision,
  type SignalReadinessInput,
  type SignalReadinessResult,
} from "../src/jforex/signalReadiness.js";
import { readinessEvidence, sealFixtureBars, strategyEvidence } from "./jforex-readiness-fixture.js";
import { handleDashboardRequest } from "../src/web/api.js";

const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);
const HOUR = 3_600_000;
const ACCOUNT = fingerprintAccountId("trust-boundary-fixture") ?? "";
const OTHER = fingerprintAccountId("trust-boundary-other") ?? "";

function decisions(direction: "buy" | "sell"): SignalDecision[] {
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

function closed(result: SignalReadinessResult): void {
  expect(result.state).not.toBe("READINESS_REVIEW_REQUIRED");
  expect(result.orderAuthorized).toBe(false);
  expect(result.executionAvailable).toBe(false);
  expect(result.manualDemoExecutionEnabled).toBe(false);
  expect(result.liveTradingEnabled).toBe(false);
  expect(result.emergencyHalt).toBe("fail_closed");
  expect(result.authorizationIssued).toBe(false);
  expect(result.brokerSessionStarted).toBe(false);
  expect(result.recordsWritten).toBe(0);
  expect(result.orderSubmission).toBe("NO ORDER SUBMISSION");
}

describe("signal readiness trust boundary", () => {
  it("rejects a caller-built usable flag with an empty blocker list", () => {
    const plan = readinessEvidence(ACCOUNT, NOW, 0.01).previewPlan;
    const result = evaluateSignalReadiness(input({
      previewCapture: { usableForCurrentPreflight: true, blockers: [] } as ManualPreviewCapture,
      previewPlan: plan,
    }));
    expect(result.reasonCodes).toContain("source_classification_missing");
    closed(result);
  });

  it("rejects fabricated validation results", () => {
    const result = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.previewIdentity = "fabricated-validation";
        capture.verificationStatus = "matched_to_quote";
      }),
    }));
    expect(result.reasonCodes).toContain("preview_identity_mismatch");
    closed(result);
  });

  it("rejects forged provenance", () => {
    const mockBars = strategyEvidence(NOW);
    const result = evaluateSignalReadiness(input({
      dataset: sealFixtureBars(mockBars.hourlyBars, mockBars.fourHourBars, NOW, "mock"),
    }));
    expect(result.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(result.reasonCodes).toContain("wrong_provenance");
    closed(result);
  });

  it("rejects fabricated broker confirmation", () => {
    const evidence = readinessEvidence(ACCOUNT, NOW, 0.01);
    const capture = {
      ...evidence.previewCapture,
      brokerApiConfirmed: true,
    } as ManualPreviewCapture;
    const result = evaluateSignalReadiness(input({
      previewCapture: capture,
      previewPlan: evidence.previewPlan,
    }));
    expect(result.reasonCodes).toContain("manual_preview_not_api_confirmed");
    closed(result);
  });

  it("rejects a forged validation timestamp", () => {
    const future = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.captureTimestampMs = NOW + 10_000;
      }),
    }));
    expect(future.reasonCodes).toContain("capture_timestamp_in_future");
    closed(future);
    const stale = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.captureTimestampMs = NOW - 60_000;
        capture.eurusdQuoteTimestampMs = NOW - 60_000;
        capture.usdchfQuoteTimestampMs = NOW - 60_000;
      }),
    }));
    expect(stale.reasonCodes).toContain("capture_timestamp_stale");
    closed(stale);
  });

  it("derives the signal identity and ignores a forged one", () => {
    const result = evaluateSignalReadiness(input({ preflightRequested: false }));
    expect(result.signal).toBeNull();
    expect(result.signalId).toBeNull();
    const forged = evaluateSignalReadiness(input({
      seenSignalIds: ["forged-signal-identity"],
      preflightRequested: true,
    }));
    expect(forged.signalId).not.toBe("forged-signal-identity");
    expect(forged.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(forged.reasonCodes).toContain("wrong_provenance");
    expect(forged.orderAuthorized).toBe(false);
    expect(forged.authorizationIssued).toBe(false);
  });

  it("rejects a forged account or session identity", () => {
    const account = evaluateSignalReadiness(input({
      accountFingerprint: OTHER,
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    }));
    expect(account.reasonCodes).toContain("account_identity_mismatch");
    closed(account);
    const session = evaluateSignalReadiness(input({ bookSessionId: "other-session" }));
    expect(session.reasonCodes).toContain("broker_book_session_mismatch");
    closed(session);
  });

  it("rejects a mismatched instrument", () => {
    const result = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.instrument = "GBPUSD";
      }),
    }));
    expect(result.reasonCodes).toContain("instrument_mismatch");
    closed(result);
  });

  it("rejects a mismatched position size", () => {
    const result = evaluateSignalReadiness(input({
      positionLots: 0.02,
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    }));
    expect(result.reasonCodes).toContain("position_size_mismatch");
    closed(result);
  });

  it("rejects a missing assessment", () => {
    const result = evaluateSignalReadiness(input({ previewCapture: null, previewPlan: null }));
    expect(result.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(result.reasonCodes).toContain("wrong_provenance");
    expect(result.reasonCodes).toContain("preview_required");
    closed(result);
  });

  it("rejects missing mandatory preview fields", () => {
    const result = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.displayedAmount = null;
        capture.normalRequiredMarginChf = null;
      }),
    }));
    expect(result.reasonCodes).toContain("displayed_amount_missing");
    expect(result.reasonCodes).toContain("normal_required_margin_missing");
    closed(result);
  });

  it("rejects an unknown validation status", () => {
    const result = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.verificationStatus = "broker_confirmed";
      }),
    }));
    expect(result.reasonCodes).toContain("verification_status_not_matched");
    closed(result);
  });

  it("rejects stale and future-dated evidence", () => {
    const stale = evaluateSignalReadiness(input({ bookObservedAtMs: NOW - 60_000 }));
    expect(stale.reasonCodes).toContain("broker_book_stale");
    closed(stale);
    const future = evaluateSignalReadiness(input({ bookObservedAtMs: NOW + 5_000 }));
    expect(future.reasonCodes).toContain("broker_book_stale");
    closed(future);
  });

  it("invalidates an assessment when the underlying evidence changes", () => {
    const original = readinessEvidence(ACCOUNT, NOW, 0.01);
    const result = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture, plan) => {
        capture.eurusdBid = 1.1111;
        capture.previewIdentity = original.previewCapture?.previewIdentity ?? null;
        plan.planPreviewIdentity = original.previewPlan?.planPreviewIdentity ?? null;
        plan.eurusdBid = 1.1111;
      }),
    }));
    expect(result.reasonCodes).toContain("preview_identity_mismatch");
    closed(result);
  });

  it("rejects contradictory usable and blocker claims", () => {
    const evidence = readinessEvidence(ACCOUNT, NOW, 0.01);
    const capture = {
      ...evidence.previewCapture,
      usableForCurrentPreflight: true,
      blockers: ["capture_timestamp_stale"],
    } as ManualPreviewCapture;
    const result = evaluateSignalReadiness(input({
      previewCapture: capture,
      previewPlan: evidence.previewPlan,
    }));
    expect(result.reasonCodes).toContain("contradictory_preview_claim");
    expect(result.reasonCodes).toContain("capture_timestamp_stale");
    closed(result);
  });

  it("rejects a usable claim that still carries unresolved blockers", () => {
    const evidence = readinessEvidence(ACCOUNT, NOW, 0.01);
    const capture = {
      ...evidence.previewCapture,
      usableForCurrentPreflight: true,
      blockers: ["account_identity_mismatch"],
    } as ManualPreviewCapture;
    const result = evaluateSignalReadiness(input({
      previewCapture: capture,
      previewPlan: evidence.previewPlan,
    }));
    expect(result.reasonCodes).toContain("account_identity_mismatch");
    closed(result);
  });

  it("does not let a failed preflight become a successful assessment", () => {
    const result = evaluateSignalReadiness(input({ quoteFresh: false }));
    expect(result.reasonCodes).toContain("expired_quote");
    expect(result.reasonCodes).not.toContain("readiness_review_required");
    closed(result);
  });

  it("does not let estimated margin satisfy broker-confirmed margin", () => {
    const estimated = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.sourceClassification = "ESTIMATED_MARGIN";
      }),
    }));
    expect(estimated.reasonCodes).toContain("estimated_margin_not_a_preview");
    closed(estimated);
    const claimed = evaluateSignalReadiness(input({ marginClaimedBrokerConfirmed: true }));
    expect(claimed.reasonCodes).toContain("estimated_margin_not_broker_confirmed");
    closed(claimed);
  });

  it("does not let account used margin replace proposed-order required margin", () => {
    const required = assessRequiredMargin({
      accountFresh: true,
      conversionKnown: true,
      instrumentLeverageUnitKnown: true,
    });
    expect(required.classification).toBe("unknown");
    expect(required.reason).toBe("no_required_margin_method");
    expect(required.normalMargin).toBeNull();
    const result = evaluateSignalReadiness(input());
    expect(result.orderAuthorized).toBe(false);
    expect(result.authorizationIssued).toBe(false);
  });

  it("keeps invalid assessments out of readiness review", () => {
    const cases = [
      input({ previewCapture: null, previewPlan: null }),
      input({
        dataset: sealFixtureBars(strategyEvidence(NOW).hourlyBars, strategyEvidence(NOW).fourHourBars, NOW, "historical_file"),
      }),
      input({ marginClaimedBrokerConfirmed: true }),
      input({ riskPercent: 3, positionLots: 3, projectedUtilizationPercent: 40 }),
    ];
    for (const item of cases) {
      closed(evaluateSignalReadiness(item));
    }
  });

  it("reaches review only from recomputed preview evidence", () => {
    const reviewed = evaluateSignalReadiness(input());
    expect(reviewed.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(reviewed.reasonCodes).not.toContain("readiness_review_required");
    expect(reviewed.reasonCodes).toContain("wrong_provenance");
    expect(reviewed.signalId).toBeNull();
    expect(reviewed.orderAuthorized).toBe(false);
    expect(reviewed.executionAvailable).toBe(false);
    expect(reviewed.manualDemoExecutionEnabled).toBe(false);
    expect(reviewed.liveTradingEnabled).toBe(false);
    expect(reviewed.emergencyHalt).toBe("fail_closed");
    expect(reviewed.authorizationIssued).toBe(false);
    expect(reviewed.recordsWritten).toBe(0);
  });

  it("does not enable execution, create an authorization, or submit an order", async () => {
    const source = readFileSync("src/jforex/signalReadiness.ts", "utf8");
    expect(source.includes("submitOrder")).toBe(false);
    expect(source.includes("JForexArmedSubmit")).toBe(false);
    expect(source.includes("grantPrepared")).toBe(false);
    expect(source.includes("beginIntent")).toBe(false);
    expect(source.includes("READY_TO_EXECUTE")).toBe(false);
    const result = evaluateSignalReadiness(input({
      previewCapture: { usableForCurrentPreflight: true, blockers: [] } as ManualPreviewCapture,
      previewPlan: readinessEvidence(ACCOUNT, NOW, 0.01).previewPlan,
    }));
    closed(result);
    const posted = await handleDashboardRequest({
      method: "POST",
      path: "/api/demo-planning",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(posted.status).toBe(405);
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
  });
});
