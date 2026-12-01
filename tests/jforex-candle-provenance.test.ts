import { describe, expect, it } from "vitest";
import {
  datasetsAreDistinct,
  sealObservedDataset,
  verifyCandleDataset,
  type CandleDataset,
} from "../src/jforex/candleProvenance.js";
import { LAST_READ_ONLY_DEMO_OBSERVATION } from "../src/jforex/lastReadOnlyObservation.js";
import { evaluateVerifiedBars } from "../src/jforex/liveCandles.js";
import { demoPlanningDiagnostics } from "../src/jforex/execution/diagnostics.js";
import { evaluateSignalReadiness, type SignalReadinessResult } from "../src/jforex/signalReadiness.js";
import { handleDashboardRequest } from "../src/web/api.js";
import { readinessEvidence, sealFixtureBars, strategyEvidence } from "./jforex-readiness-fixture.js";
import { fingerprintAccountId } from "../src/jforex/manualPreviewCapture.js";

const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);
const HOUR = 3_600_000;
const ACCOUNT = fingerprintAccountId("provenance-fixture") ?? "";

function closed(result: SignalReadinessResult): void {
  expect(result.state).not.toBe("READINESS_REVIEW_REQUIRED");
  expect(result.signalId).toBeNull();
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

function ready(dataset: CandleDataset | null): SignalReadinessResult {
  const evidence = strategyEvidence(NOW);
  return evaluateSignalReadiness({
    ...evidence,
    dataset,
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
  });
}

describe("trusted candle provenance", () => {
  it("seals an observed fixture and refuses to mint live provenance", () => {
    const evidence = strategyEvidence(NOW);
    const sealed = evidence.dataset;
    expect(sealed).not.toBeNull();
    expect(verifyCandleDataset(sealed)?.classification).toBe("FIXTURE");
    expect(verifyCandleDataset(sealed)?.ingestionRunId).toBeNull();
    const refused = sealObservedDataset({
      lineage: "DUKASCOPY_LIVE" as "fixture",
      instrument: "EURUSD",
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      ingestedAtMs: NOW,
      ingestionRunId: null,
    });
    expect(refused).toBeNull();
    const labeled = { ...sealed!, classification: "DUKASCOPY_LIVE" };
    expect(verifyCandleDataset(labeled)).toBeNull();
    closed(ready(sealed));
    expect(ready(sealed).reasonCodes).toContain("wrong_provenance");
  });

  it("rejects historical, backtest, mock, missing, and unknown datasets as live evidence", () => {
    const evidence = strategyEvidence(NOW);
    for (const lineage of ["historical_file", "backtest", "mock"] as const) {
      const dataset = sealFixtureBars(evidence.hourlyBars, evidence.fourHourBars, NOW, lineage);
      expect(dataset.classification).not.toBe("DUKASCOPY_LIVE");
      const result = ready(dataset);
      expect(result.reasonCodes).toContain("wrong_provenance");
      closed(result);
    }
    const missing = ready(null);
    expect(missing.reasonCodes).toContain("candles_not_supplied");
    closed(missing);
    const unknown = ready({ classification: "UNKNOWN" } as unknown as CandleDataset);
    expect(unknown.reasonCodes).toContain("provenance_unverified");
    closed(unknown);
    const plain = {
      classification: "FIXTURE",
      instrument: "EURUSD",
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      contentDigest: evidence.dataset?.contentDigest,
    };
    expect(verifyCandleDataset(plain)).toBeNull();
    closed(ready(plain as unknown as CandleDataset));
  });

  it("rejects a copied label, a changed candle, a changed timestamp, and a changed instrument or timeframe", () => {
    const evidence = strategyEvidence(NOW);
    const sealed = evidence.dataset!;
    const other = sealFixtureBars(
      evidence.hourlyBars.map((candle, index) => index === 0 ? { ...candle, close: candle.close + 0.01 } : candle),
      evidence.fourHourBars,
      NOW,
    );
    expect(other.contentDigest).not.toBe(sealed.contentDigest);
    expect(verifyCandleDataset({ ...sealed, hourly: other.hourly, contentDigest: sealed.contentDigest })).toBeNull();
    const shifted = sealFixtureBars(
      evidence.hourlyBars.map((candle, index) => index === evidence.hourlyBars.length - 1 ? { ...candle, timeMs: candle.timeMs - HOUR } : candle),
      evidence.fourHourBars,
      NOW,
    );
    expect(shifted.contentDigest).not.toBe(sealed.contentDigest);
    expect(verifyCandleDataset({ ...sealed, hourlyTimeframe: "M15" })).toBeNull();
    expect(verifyCandleDataset({ ...sealed, fourHourTimeframe: "M1" })).toBeNull();
    expect(sealObservedDataset({
      lineage: "fixture",
      instrument: "USDJPY" as "EURUSD",
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      ingestedAtMs: NOW,
      ingestionRunId: null,
    })).toBeNull();
    expect(verifyCandleDataset({ ...sealed, instrument: "GBPUSD" })).toBeNull();
  });

  it("rejects mixed lineages, stale ingestion, an old session id, and an invalid resampling lineage", () => {
    const evidence = strategyEvidence(NOW);
    const historical = sealFixtureBars(
      evidence.hourlyBars,
      evidence.fourHourBars.map((candle, index) => index === 0 ? { ...candle, close: candle.close + 0.02 } : candle),
      NOW,
      "historical_file",
    );
    const fixture = evidence.dataset!;
    expect(datasetsAreDistinct(fixture, historical)).toBe(true);
    expect(verifyCandleDataset({ ...fixture, fourHour: historical.fourHour })).toBeNull();
    expect(verifyCandleDataset({ ...fixture, lineage: historical.lineage })).toBeNull();
    expect(sealObservedDataset({
      lineage: "resampled_from_m1" as "fixture",
      instrument: "EURUSD",
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      ingestedAtMs: NOW,
      ingestionRunId: null,
    })).toBeNull();
    expect(sealObservedDataset({
      lineage: "fixture",
      instrument: "EURUSD",
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      ingestedAtMs: NOW,
      ingestionRunId: "old-session" as unknown as null,
    })).toBeNull();
    const stale = ready(sealFixtureBars(evidence.hourlyBars, evidence.fourHourBars, NOW - 5 * 24 * HOUR));
    expect(stale.reasonCodes).toContain("stale_ingestion");
    closed(stale);
  });

  it("rejects duplicate, reordered, gapped, and forming candles before they can become a candidate", () => {
    const evidence = strategyEvidence(NOW);
    const duplicate = [...evidence.hourlyBars];
    duplicate.splice(20, 0, duplicate[20]!);
    expect(ready(sealFixtureBars(duplicate, evidence.fourHourBars, NOW)).reasonCodes).toContain("duplicate_candle");
    const reversed = [...evidence.hourlyBars].reverse();
    expect(ready(sealFixtureBars(reversed, evidence.fourHourBars, NOW)).reasonCodes).toContain("out_of_order_candle");
    const gapped = [...evidence.hourlyBars];
    gapped.splice(40, 1);
    expect(ready(sealFixtureBars(gapped, evidence.fourHourBars, NOW)).reasonCodes).toContain("missing_candle_interval");
    const forming = evidence.hourlyBars.map((candle, index) => (
      index === evidence.hourlyBars.length - 1 ? { ...candle, timeMs: NOW } : candle
    ));
    const formed = ready(sealFixtureBars(forming, evidence.fourHourBars, NOW));
    expect(formed.reasonCodes).toContain("forming_bar");
    closed(formed);
  });

  it("keeps strategy decisions, standing EMA, replays, and the dashboard from creating a live candidate", async () => {
    const standing = strategyEvidence(NOW, "standing_trend");
    const stood = evaluateSignalReadiness({
      ...standing,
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
      userDecisionsComplete: false,
      riskPercent: null,
      positionLots: null,
      projectedUtilizationPercent: null,
      marginClaimedBrokerConfirmed: false,
      quoteSessionId: null,
      bookSessionId: null,
    });
    expect(stood.reasonCodes).toContain("standing_ema_not_crossover");
    expect(stood.freshCrossover).toBe(false);
    closed(stood);

    const evidence = strategyEvidence(NOW);
    const forged = evaluateSignalReadiness({
      ...evidence,
      decisions: evidence.decisions.map((item) => ({ ...item, decision: item.decision === "sell" ? "buy" : item.decision })),
      nowMs: NOW,
      formingBarIncluded: false,
      geminiRecommended: null,
      preflightRequested: false,
      seenSignalIds: [],
      accountFingerprint: null,
      quoteTimestampMs: null,
      quoteFresh: null,
      bookKnown: null,
      bookObservedAtMs: null,
      previewCapture: null,
      previewPlan: null,
      userDecisionsComplete: false,
      riskPercent: null,
      positionLots: null,
      projectedUtilizationPercent: null,
      marginClaimedBrokerConfirmed: false,
      quoteSessionId: null,
      bookSessionId: null,
    });
    expect(forged.reasonCodes).toContain("forged_signal");
    closed(forged);

    const changed = evidence.hourlyBars.map((candle, index) => (
      index === evidence.hourlyBars.length - 1 ? { ...evidence.hourlyBars[index - 1]!, timeMs: candle.timeMs } : candle
    ));
    const moved = ready(sealFixtureBars(changed, evidence.fourHourBars, NOW));
    expect(moved.reasonCodes).toContain("forged_signal");
    expect(moved.signalId).toBeNull();
    const originalDecisions = evaluateVerifiedBars({
      dataset: sealFixtureBars(evidence.hourlyBars, evidence.fourHourBars, NOW),
      nowMs: NOW,
    }).decisions.map((item) => item.decision).join(",");
    const changedDecisions = evaluateVerifiedBars({
      dataset: sealFixtureBars(changed, evidence.fourHourBars, NOW),
      nowMs: NOW,
    }).decisions.map((item) => item.decision).join(",");
    expect(changedDecisions).not.toBe(originalDecisions);

    const replay = evaluateSignalReadiness({
      ...evidence,
      nowMs: NOW,
      formingBarIncluded: false,
      geminiRecommended: null,
      preflightRequested: true,
      seenSignalIds: [evidence.dataset?.contentDigest ?? "replayed"],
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
      quoteSessionId: "fixture-session",
      bookSessionId: "fixture-session",
    });
    expect(replay.signalId).toBeNull();
    expect(replay.reasonCodes).toContain("wrong_provenance");
    closed(replay);

    expect(LAST_READ_ONLY_DEMO_OBSERVATION.strategyVerdict).toBe("NO VALID SIGNAL");
    const diagnostics = demoPlanningDiagnostics(NOW);
    expect(diagnostics.signalReadiness.reasonCodes).toContain("candles_not_supplied");
    expect(diagnostics.signalReadiness.state).not.toBe("READINESS_REVIEW_REQUIRED");
    const planning = await handleDashboardRequest({
      method: "POST",
      path: "/api/demo-planning",
      search: new URLSearchParams("direction=BUY"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    const order = await handleDashboardRequest({
      method: "POST",
      path: "/api/order",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(planning.status).toBe(405);
    expect(order.status).toBe(403);
    expect(order.body).toContain("No order was sent.");
    closed(diagnostics.signalReadiness);
  });
});
