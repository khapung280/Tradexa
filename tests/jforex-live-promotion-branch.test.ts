import { describe, expect, it } from "vitest";
import {
  openAdapterDatasetForReadiness,
  sealObservedDataset,
  verifyCandleDataset,
  type CandleDataset,
  type DatasetLineage,
} from "../src/jforex/candleProvenance.js";
import { evaluateVerifiedBars, type LiveCandle } from "../src/jforex/liveCandles.js";
import { evaluateSignalReadiness, type SignalReadinessResult } from "../src/jforex/signalReadiness.js";
import { sealFixtureBars, strategyEvidence } from "./jforex-readiness-fixture.js";

const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);
const PROMOTION_STATES = [
  "SIGNAL_CANDIDATE",
  "PREFLIGHT_BLOCKED",
  "PREVIEW_REQUIRED",
  "READINESS_REVIEW_REQUIRED",
] as const;

function readiness(dataset: unknown, evidence = strategyEvidence(NOW)): SignalReadinessResult {
  return evaluateSignalReadiness({
    ...evidence,
    dataset: dataset as CandleDataset,
    nowMs: NOW,
    formingBarIncluded: false,
    geminiRecommended: null,
    preflightRequested: true,
    seenSignalIds: ["forged-live-id"],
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
}

function expectNoPromotion(result: SignalReadinessResult): void {
  expect(PROMOTION_STATES).not.toContain(result.state);
  expect(result.state).toBe("STANDBY_NO_VALID_SIGNAL");
  expect(result.signal).toBeNull();
  expect(result.signalId).toBeNull();
  expect(result.freshCrossover).toBe(false);
  expect(result.preflightAppropriate).toBe(false);
  expect(result.preflightPermitted).toBe(false);
  expect(result.orderAuthorized).toBe(false);
  expect(result.executionAvailable).toBe(false);
  expect(result.manualDemoExecutionEnabled).toBe(false);
  expect(result.liveTradingEnabled).toBe(false);
  expect(result.emergencyHalt).toBe("fail_closed");
  expect(result.authorizationIssued).toBe(false);
  expect(result.brokerSessionStarted).toBe(false);
  expect(result.recordsWritten).toBe(0);
}

describe("unreachable live promotion branch", () => {
  it("rejects a caller-provided DUKASCOPY_LIVE string and a forged branded object", () => {
    const evidence = strategyEvidence(NOW);
    const brand = Object.getOwnPropertySymbols(evidence.dataset)[0];
    const forged = {
      ...evidence.dataset,
      classification: "DUKASCOPY_LIVE",
      lineage: "fixture",
      contentDigest: evidence.dataset.contentDigest,
      ...(brand === undefined ? {} : { [brand]: true }),
    };
    expect(verifyCandleDataset("DUKASCOPY_LIVE")).toBeNull();
    expect(verifyCandleDataset(forged)).toBeNull();
    expect(openAdapterDatasetForReadiness(forged).dataset).toBeNull();
    const result = readiness(forged, evidence);
    expect(result.reasonCodes).toEqual(["provenance_unverified"]);
    expectNoPromotion(result);
  });

  it("rejects adapter metadata, a raw array, a type assertion, and a JSON round trip", () => {
    const evidence = strategyEvidence(NOW);
    const payload = {
      report: "bars",
      sourceLabel: "untrusted_adapter_label",
      provenance: "DUKASCOPY_LIVE",
      h1Candles: "1,1.1,1.2,1.0,1.1,1",
      h4Candles: "1,1.1,1.2,1.0,1.1,1",
      metadata: { classification: "DUKASCOPY_LIVE", provenance: "DUKASCOPY_LIVE" },
    };
    expect(openAdapterDatasetForReadiness(payload).sourceLabel).toBe("untrusted_adapter_label");
    expect(openAdapterDatasetForReadiness(payload).dataset).toBeNull();
    expectNoPromotion(readiness(payload, evidence));
    expectNoPromotion(readiness(evidence.hourlyBars, evidence));
    const asserted = { ...payload, classification: "DUKASCOPY_LIVE" } as unknown as CandleDataset;
    expect(verifyCandleDataset(asserted)).toBeNull();
    expectNoPromotion(readiness(asserted, evidence));
    expect(verifyCandleDataset(evidence.dataset)?.classification).toBe("FIXTURE");
    expect(verifyCandleDataset(JSON.parse(JSON.stringify(evidence.dataset)))).toBeNull();
    expectNoPromotion(readiness(JSON.parse(JSON.stringify(evidence.dataset)), evidence));
  });

  it("keeps historical, mock, fixture, and backtest datasets off live promotion", () => {
    const evidence = strategyEvidence(NOW);
    for (const lineage of ["historical_file", "mock", "fixture", "backtest"] as const) {
      const dataset = sealFixtureBars(evidence.hourlyBars, evidence.fourHourBars, NOW, lineage);
      expect(verifyCandleDataset(dataset)?.classification).not.toBe("DUKASCOPY_LIVE");
      const strategy = evaluateVerifiedBars({ dataset, nowMs: NOW });
      expect(strategy.verdict).toBe("SELL CANDIDATE");
      expect(strategy.decisions.length).toBeGreaterThan(0);
      const result = readiness(dataset, evidence);
      expect(result.reasonCodes).toContain("wrong_provenance");
      expect(result.reasonCodes).not.toContain("readiness_review_required");
      expectNoPromotion(result);
    }
  });

  it("does not promote a standing EMA trend or a missing dataset", () => {
    const standing = strategyEvidence(NOW, "standing_trend");
    const strategy = evaluateVerifiedBars({ dataset: standing.dataset, nowMs: NOW });
    expect(strategy.verdict).toBe("NO VALID SIGNAL");
    const result = readiness(standing.dataset, standing);
    expect(result.reasonCodes).toContain("standing_ema_not_crossover");
    expect(result.reasonCodes).not.toContain("wrong_provenance");
    expectNoPromotion(result);

    const missing = evaluateSignalReadiness({
      ...standing,
      dataset: null,
      nowMs: NOW,
      formingBarIncluded: false,
      geminiRecommended: "BUY",
      preflightRequested: true,
      seenSignalIds: [],
      accountFingerprint: null,
      quoteTimestampMs: null,
      quoteFresh: null,
      bookKnown: null,
      bookObservedAtMs: null,
      previewCapture: null,
      previewPlan: null,
      userDecisionsComplete: true,
      riskPercent: 1,
      positionLots: 0.01,
      projectedUtilizationPercent: 1,
      marginClaimedBrokerConfirmed: false,
      quoteSessionId: null,
      bookSessionId: null,
    });
    expect(missing.reasonCodes).toContain("candles_not_supplied");
    expect(missing.reasonCodes).toContain("gemini_cannot_create_signal");
    expectNoPromotion(missing);
  });

  it("rejects a live lineage and a malformed dataset without minting provenance", () => {
    const evidence = strategyEvidence(NOW);
    const sealed = sealObservedDataset({
      lineage: "DUKASCOPY_LIVE" as unknown as DatasetLineage,
      instrument: "EURUSD",
      hourly: evidence.hourlyBars as readonly LiveCandle[],
      fourHour: evidence.fourHourBars,
      ingestedAtMs: NOW,
      ingestionRunId: null,
    });
    expect(sealed).toBeNull();
    expect(verifyCandleDataset({ classification: "DUKASCOPY_LIVE" })).toBeNull();
    expect(verifyCandleDataset([])).toBeNull();
    expect(verifyCandleDataset(null)).toBeNull();
    const malformed = readiness({ classification: "DUKASCOPY_LIVE", hourly: evidence.hourlyBars }, evidence);
    expect(malformed.reasonCodes).toEqual(["provenance_unverified"]);
    expectNoPromotion(malformed);
  });
});
