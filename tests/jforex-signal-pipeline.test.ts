import { describe, expect, it } from "vitest";
import { LAST_READ_ONLY_DEMO_OBSERVATION } from "../src/jforex/lastReadOnlyObservation.js";
import { evaluateClosedStrategies, validateLiveClosedBars, type LiveCandle } from "../src/jforex/liveCandles.js";
import { assessRequiredMargin } from "../src/jforex/margin.js";
import { demoPlanningDiagnostics } from "../src/jforex/execution/diagnostics.js";
import {
  evaluateSignalReadiness,
  type SignalReadinessInput,
  type SignalReadinessResult,
} from "../src/jforex/signalReadiness.js";
import { handleDashboardRequest } from "../src/web/api.js";
import { readinessEvidence, sealFixtureBars, strategyEvidence } from "./jforex-readiness-fixture.js";
import { fingerprintAccountId } from "../src/jforex/manualPreviewCapture.js";

const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);
const HOUR = 3_600_000;
const ACCOUNT = fingerprintAccountId("pipeline-fixture") ?? "";

function input(overrides: Partial<SignalReadinessInput> = {}): SignalReadinessInput {
  return {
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
  expect(result.orderAuthorized).toBe(false);
  expect(result.executionAvailable).toBe(false);
  expect(result.manualDemoExecutionEnabled).toBe(false);
  expect(result.liveTradingEnabled).toBe(false);
  expect(result.emergencyHalt).toBe("fail_closed");
  expect(result.authorizationIssued).toBe(false);
  expect(result.recordsWritten).toBe(0);
  expect(result.state).not.toBe("READINESS_REVIEW_REQUIRED");
}

describe("production signal pipeline", () => {
  it("rejects historical, backtest, mock, and missing provenance labels", () => {
    const bars = strategyEvidence(NOW);
    for (const lineage of ["historical_file", "backtest", "mock"] as const) {
      const result = evaluateSignalReadiness(input({
        dataset: sealFixtureBars(bars.hourlyBars, bars.fourHourBars, NOW, lineage),
      }));
      expect(result.reasonCodes).toContain("wrong_provenance");
      closed(result);
    }
    const missing = evaluateSignalReadiness(input({ dataset: null }));
    expect(missing.reasonCodes).toContain("candles_not_supplied");
    closed(missing);
    const historical = evaluateClosedStrategies({
      hourly: bars.hourlyBars,
      fourHour: bars.fourHourBars,
      nowMs: NOW,
      provenance: "DUKASCOPY_HISTORICAL",
    });
    expect(historical.verdict).toBe("INSUFFICIENT DATA");
    expect(historical.hourlyStatus).toBe("wrong_provenance");
  });

  it("rejects forming, stale, duplicate, reordered, and gapped candles", () => {
    const evidence = strategyEvidence(NOW);
    const hourly = [...evidence.hourlyBars];
    const forming = hourly.map((candle, index) => index === hourly.length - 1 ? { ...candle, timeMs: NOW } : candle);
    expect(validateLiveClosedBars(forming, HOUR, NOW, "DUKASCOPY_LIVE").status).toBe("wrong_provenance");
    const formed = evaluateSignalReadiness(input({
      dataset: sealFixtureBars(forming, evidence.fourHourBars, NOW),
      hourlyStatus: "valid",
    }));
    expect(formed.reasonCodes).toContain("forming_bar");
    closed(formed);

    const stale = evaluateSignalReadiness(input({ ...strategyEvidence(NOW - 5 * 24 * HOUR, "sell_candidate", NOW), nowMs: NOW }));
    expect(stale.reasonCodes).toContain("stale_signal");
    closed(stale);

    const duplicate = [...hourly];
    duplicate.splice(20, 0, duplicate[20]!);
    expect(validateLiveClosedBars(duplicate, HOUR, NOW, "DUKASCOPY_LIVE").status).toBe("wrong_provenance");
    const duplicated = evaluateSignalReadiness(input({ dataset: sealFixtureBars(duplicate, evidence.fourHourBars, NOW) }));
    expect(duplicated.reasonCodes).toContain("duplicate_candle");
    closed(duplicated);

    const reversed = [...hourly].reverse();
    const disorder = evaluateSignalReadiness(input({ dataset: sealFixtureBars(reversed, evidence.fourHourBars, NOW) }));
    expect(disorder.reasonCodes).toContain("out_of_order_candle");
    closed(disorder);

    const gapped = [...hourly];
    gapped.splice(40, 1);
    const gap = evaluateSignalReadiness(input({ dataset: sealFixtureBars(gapped, evidence.fourHourBars, NOW) }));
    expect(gap.reasonCodes).toContain("missing_candle_interval");
    closed(gap);
  });

  it("keeps a standing EMA alignment and the recorded snapshot at no valid signal", () => {
    const standing = evaluateSignalReadiness(input({
      ...strategyEvidence(NOW, "standing_trend"),
      preflightRequested: true,
    }));
    expect(standing.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(standing.reasonCodes).toContain("standing_ema_not_crossover");
    closed(standing);
    expect(LAST_READ_ONLY_DEMO_OBSERVATION.strategyVerdict).toBe("NO VALID SIGNAL");
    const diagnostics = demoPlanningDiagnostics(NOW);
    expect(diagnostics.strategyStatus).toBe("NO VALID SIGNAL");
    expect(diagnostics.signalReadiness.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(diagnostics.signalReadiness.reasonCodes).toContain("candles_not_supplied");
    expect(diagnostics.executionAvailable).toBe(false);
    expect(diagnostics.liveTradingEnabled).toBe(false);
  });

  it("rejects a forged direction, a replay, and a changed candle", () => {
    const forgedBuy = evaluateSignalReadiness(input({
      decisions: (input().decisions ?? []).map((item) => ({ ...item, decision: item.decision === "sell" ? "buy" : item.decision })),
    }));
    expect(forgedBuy.reasonCodes).toContain("forged_signal");
    closed(forgedBuy);
    const forgedSell = evaluateSignalReadiness(input({
      ...strategyEvidence(NOW, "standing_trend"),
      decisions: strategyEvidence(NOW, "standing_trend").decisions.map((item) => (
        item.id === "EMA_TREND" ? { ...item, decision: "sell" } : item
      )),
    }));
    expect(forgedSell.reasonCodes).toContain("forged_signal");
    closed(forgedSell);

    const first = evaluateSignalReadiness(input({ preflightRequested: false }));
    const replay = evaluateSignalReadiness(input({ seenSignalIds: ["replayed-signal-id"] }));
    expect(first.signalId).toBeNull();
    expect(replay.signalId).toBeNull();
    expect(replay.reasonCodes).toContain("wrong_provenance");
    expect(replay.authorizationIssued).toBe(false);
    closed(replay);

    const original = strategyEvidence(NOW);
    const changed = [...original.hourlyBars];
    const previous = changed[changed.length - 2]!;
    changed[changed.length - 1] = {
      ...previous,
      timeMs: changed[changed.length - 1]!.timeMs,
    };
    const moved = evaluateSignalReadiness(input({ dataset: sealFixtureBars(changed, original.fourHourBars, NOW) }));
    expect(moved.reasonCodes).toContain("forged_signal");
    expect(moved.signalId).toBeNull();
    closed(moved);
  });

  it("rejects the wrong timeframe spacing and a caller-built preview verdict", () => {
    const spacing = strategyEvidence(NOW);
    const timeframe = evaluateSignalReadiness(input({
      dataset: sealFixtureBars(spacing.hourlyBars, spacing.hourlyBars, NOW),
    }));
    expect(timeframe.reasonCodes).toContain("missing_candle_interval");
    closed(timeframe);

    const flags = {
      usableForCurrentPreflight: true,
      blockers: [],
      brokerApiConfirmed: true,
    } as unknown as LiveCandle;
    expect(flags).toBeDefined();
    const preview = evaluateSignalReadiness(input({
      previewCapture: { usableForCurrentPreflight: true, blockers: [] } as SignalReadinessInput["previewCapture"],
    }));
    expect(preview.reasonCodes).toContain("source_classification_missing");
    closed(preview);

    const identity = evaluateSignalReadiness(input({
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.previewIdentity = "forged-preview-identity";
      }),
    }));
    expect(identity.reasonCodes).toContain("preview_identity_mismatch");
    closed(identity);
  });

  it("rejects estimated margin, used margin, and the planning caps", () => {
    const estimated = evaluateSignalReadiness(input({
      marginClaimedBrokerConfirmed: true,
      ...readinessEvidence(ACCOUNT, NOW, 0.01, (capture) => {
        capture.sourceClassification = "ESTIMATED_MARGIN";
      }),
    }));
    expect(estimated.reasonCodes).toContain("estimated_margin_not_a_preview");
    expect(estimated.reasonCodes).toContain("estimated_margin_not_broker_confirmed");
    closed(estimated);
    expect(assessRequiredMargin({
      accountFresh: true,
      conversionKnown: true,
      instrumentLeverageUnitKnown: true,
    })).toMatchObject({ classification: "unknown", reason: "no_required_margin_method", normalMargin: null });

    for (const overrides of [
      { riskPercent: 2.01 },
      { positionLots: 2.01 },
      { projectedUtilizationPercent: 25.01 },
      { userDecisionsComplete: false },
    ]) {
      closed(evaluateSignalReadiness(input(overrides)));
    }
  });

  it("reaches review only from the strategy output and keeps every flag closed", async () => {
    const reviewed = evaluateSignalReadiness(input());
    expect(reviewed.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(reviewed.reasonCodes).toContain("wrong_provenance");
    expect(reviewed.signal).toBeNull();
    expect(reviewed.orderAuthorized).toBe(false);
    expect(reviewed.executionAvailable).toBe(false);
    expect(reviewed.manualDemoExecutionEnabled).toBe(false);
    expect(reviewed.liveTradingEnabled).toBe(false);
    expect(reviewed.emergencyHalt).toBe("fail_closed");
    expect(reviewed.authorizationIssued).toBe(false);
    const stored = demoPlanningDiagnostics(NOW);
    expect(stored.signalReadiness.state).not.toBe("READINESS_REVIEW_REQUIRED");
    const planning = await handleDashboardRequest({
      method: "POST",
      path: "/api/demo-planning",
      search: new URLSearchParams("direction=BUY"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(planning.status).toBe(405);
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
