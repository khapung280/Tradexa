import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fingerprintAccountId } from "../src/jforex/manualPreviewCapture.js";
import {
  evaluateSignalReadiness,
  type SignalDecision,
  type SignalReadinessInput,
} from "../src/jforex/signalReadiness.js";
import { readinessEvidence, sealFixtureBars, strategyEvidence } from "./jforex-readiness-fixture.js";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);
const ACCOUNT = fingerprintAccountId("fixture-demo-account") ?? "";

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
    preflightRequested: false,
    seenSignalIds: [],
    accountFingerprint: ACCOUNT,
    quoteTimestampMs: NOW - 1_000,
    quoteFresh: true,
    bookKnown: true,
    bookObservedAtMs: NOW - 1_000,
    previewCapture: null,
    previewPlan: null,
    userDecisionsComplete: false,
    riskPercent: 1,
    positionLots: 0.01,
    projectedUtilizationPercent: 10,
    marginClaimedBrokerConfirmed: false,
    quoteSessionId: "fixture-session",
    bookSessionId: "fixture-session",
    ...overrides,
  };
}

function candidate(overrides: Partial<SignalReadinessInput> = {}): SignalReadinessInput {
  return input(overrides);
}

describe("signal-driven readiness", () => {
  it("stays on standby when there is no valid signal and does not start a preflight", () => {
    const result = evaluateSignalReadiness(input({
      ...strategyEvidence(NOW, "standing_trend"),
      preflightRequested: true,
      geminiRecommended: "BUY",
    }));
    expect(result.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(result.reasonCodes).toContain("standing_ema_not_crossover");
    expect(result.reasonCodes).toContain("preflight_without_valid_signal");
    expect(result.reasonCodes).toContain("gemini_cannot_create_signal");
    expect(result.preflightAppropriate).toBe(false);
    expect(result.preflightPermitted).toBe(false);
    expect(result.brokerSessionStarted).toBe(false);
    expect(result.manualPreviewRequested).toBe(false);
    expect(result.tradePlanCreated).toBe(false);
    expect(result.recordsWritten).toBe(0);
    expect(result.orderAuthorized).toBe(false);
    expect(result.executionAvailable).toBe(false);
    expect(result.manualDemoExecutionEnabled).toBe(false);
    expect(result.liveTradingEnabled).toBe(false);
    expect(result.emergencyHalt).toBe("fail_closed");
    expect(result.authorizationIssued).toBe(false);
  });

  it("does not turn a standing EMA alignment into a crossover", () => {
    const standing = input(strategyEvidence(NOW, "standing_trend"));
    const result = evaluateSignalReadiness(standing);
    expect(result.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(result.reasonCodes).toContain("standing_ema_not_crossover");
    expect(result.freshCrossover).toBe(false);
    expect(result.signal).toBeNull();
  });

  it("rejects stale, forming, and future candles before they can become candidates", () => {
    const staleCandles = strategyEvidence(NOW - 5 * 24 * HOUR, "sell_candidate", NOW);
    expect(evaluateSignalReadiness(candidate({
      ...staleCandles,
      nowMs: NOW,
    })).reasonCodes).toContain("stale_signal");
    expect(evaluateSignalReadiness(candidate({ formingBarIncluded: true })).reasonCodes).toContain("forming_bar");
    expect(evaluateSignalReadiness(candidate({ hourlyStatus: "forming_bar" })).state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(evaluateSignalReadiness(candidate({ hourlyCloseMs: NOW + HOUR })).reasonCodes).toContain("forged_signal");
    const evidence = strategyEvidence(NOW);
    expect(evaluateSignalReadiness(candidate({
      dataset: sealFixtureBars(evidence.hourlyBars, evidence.fourHourBars, NOW, "historical_file"),
    })).reasonCodes).toContain("wrong_provenance");
    expect(evaluateSignalReadiness(candidate({
      dataset: sealFixtureBars(evidence.hourlyBars, evidence.fourHourBars, NOW, "mock"),
    })).state).toBe("STANDBY_NO_VALID_SIGNAL");
  });

  it("preserves closed-candle provenance and ignores a Gemini upgrade", () => {
    const result = evaluateSignalReadiness(candidate({ geminiRecommended: "BUY" }));
    expect(result.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(result.signal).toBeNull();
    expect(result.reasonCodes).toContain("wrong_provenance");
    expect(result.reasonCodes).toContain("gemini_cannot_create_signal");
    expect(result.preflightPermitted).toBe(false);
    expect(result.brokerSessionStarted).toBe(false);
    expect(result.executionAvailable).toBe(false);
    expect(result.orderSubmission).toBe("NO ORDER SUBMISSION");
  });

  it("blocks a duplicate signal without writing a second preflight record", () => {
    const first = evaluateSignalReadiness(candidate());
    const seen = ["replayed-fixture-id"];
    const repeated = evaluateSignalReadiness(candidate({
      preflightRequested: true,
      seenSignalIds: seen,
    }));
    const again = evaluateSignalReadiness(candidate());
    expect(repeated.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(repeated.reasonCodes).toContain("wrong_provenance");
    expect(repeated.signalId).toBeNull();
    expect(repeated.brokerSessionStarted).toBe(false);
    expect(repeated.recordsWritten).toBe(0);
    expect(again.signalId).toBeNull();
    expect(again.recordsWritten).toBe(0);
    expect(seen).toEqual(["replayed-fixture-id"]);
  });

  it("blocks expired quotes, a missing account fingerprint, and an unreconciled book", () => {
    expect(evaluateSignalReadiness(candidate({
      preflightRequested: true,
      quoteFresh: false,
    })).reasonCodes).toContain("expired_quote");
    expect(evaluateSignalReadiness(candidate({
      preflightRequested: true,
      accountFingerprint: null,
    })).reasonCodes).toContain("ACCOUNT_ID_UNAVAILABLE");
    expect(evaluateSignalReadiness(candidate({
      preflightRequested: true,
      accountFingerprint: "CHF",
    })).reasonCodes).toContain("ACCOUNT_ID_UNAVAILABLE");
    expect(evaluateSignalReadiness(candidate({
      preflightRequested: true,
      bookKnown: false,
    })).reasonCodes).toContain("broker_book_unreconciled");
  });

  it("rejects an unusable preview and never authorizes a matched one", () => {
    const fresh = candidate({ preflightRequested: true });
    expect(evaluateSignalReadiness(fresh).state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(evaluateSignalReadiness(fresh).reasonCodes).toContain("wrong_provenance");
    expect(evaluateSignalReadiness(fresh).reasonCodes).toContain("preview_required");
    expect(evaluateSignalReadiness({
      ...fresh,
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.sourceClassification = "BROKER_API_CONFIRMED";
      }),
    }).reasonCodes).toContain("manual_preview_not_api_confirmed");
    expect(evaluateSignalReadiness({
      ...fresh,
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.captureTimestampMs = null;
      }),
    }).reasonCodes).toContain("capture_timestamp_missing");
    expect(evaluateSignalReadiness({
      ...fresh,
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture, plan) => {
        capture.eurusdBid = 1.2;
        plan.eurusdBid = 1.0998;
      }),
    }).reasonCodes).toContain("eurusd_bid_mismatch");
    expect(evaluateSignalReadiness({
      ...fresh,
      accountFingerprint: fingerprintAccountId("other-fixture-account"),
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    }).reasonCodes).toContain("account_identity_mismatch");
    const matched = evaluateSignalReadiness({
      ...fresh,
      userDecisionsComplete: true,
      riskPercent: 1,
      positionLots: 0.01,
      projectedUtilizationPercent: 10,
      marginClaimedBrokerConfirmed: false,
      ...readinessEvidence(ACCOUNT, NOW, 0.01),
    });
    expect(matched.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(matched.reasonCodes).toContain("wrong_provenance");
    expect(matched.signalId).toBeNull();
    expect(matched.authorizationIssued).toBe(false);
    expect(matched.orderAuthorized).toBe(false);
    expect(matched.executionAvailable).toBe(false);
    expect(matched.emergencyHalt).toBe("fail_closed");
    expect(matched.liveTradingEnabled).toBe(false);
    const source = readFileSync("src/jforex/signalReadiness.ts", "utf8");
    expect(source.includes("submitOrder")).toBe(false);
    expect(source.includes("demoClient")).toBe(false);
    expect(source.includes("READY_TO_EXECUTE")).toBe(false);
  });
});
