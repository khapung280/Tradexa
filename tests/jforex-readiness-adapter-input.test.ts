import { describe, expect, it } from "vitest";
import {
  openAdapterDatasetForReadiness,
  verifyCandleDataset,
  type CandleDataset,
} from "../src/jforex/candleProvenance.js";
import {
  evaluateClosedStrategies,
  evaluateVerifiedBars,
  validateClosedBarStructure,
  type LiveCandle,
} from "../src/jforex/liveCandles.js";
import { evaluateSignalReadiness, type SignalReadinessResult } from "../src/jforex/signalReadiness.js";
import { sealFixtureBars, strategyEvidence } from "./jforex-readiness-fixture.js";

const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);
const HOUR = 3_600_000;

function adapterPayload(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    report: "bars",
    h1Status: "valid",
    h4Status: "valid",
    h1Count: 1,
    h4Count: 1,
    h1Candles: "1,1.1,1.2,1.0,1.1,1",
    h4Candles: "1,1.1,1.2,1.0,1.1,1",
    ...extra,
  };
}

function readiness(dataset: unknown): SignalReadinessResult {
  const evidence = strategyEvidence(NOW);
  return evaluateSignalReadiness({
    ...evidence,
    dataset: dataset as CandleDataset,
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
}

function expectClosed(result: SignalReadinessResult): void {
  expect(result.state).toBe("STANDBY_NO_VALID_SIGNAL");
  expect(result.signal).toBeNull();
  expect(result.signalId).toBeNull();
  expect(result.orderAuthorized).toBe(false);
  expect(result.executionAvailable).toBe(false);
  expect(result.manualDemoExecutionEnabled).toBe(false);
  expect(result.liveTradingEnabled).toBe(false);
  expect(result.emergencyHalt).toBe("fail_closed");
  expect(result.authorizationIssued).toBe(false);
  expect(result.brokerSessionStarted).toBe(false);
  expect(result.recordsWritten).toBe(0);
}

function expectUnverified(payload: unknown): void {
  expect(verifyCandleDataset(payload)).toBeNull();
  expect(openAdapterDatasetForReadiness(payload).dataset).toBeNull();
  const strategy = evaluateVerifiedBars({ dataset: payload, nowMs: NOW });
  expect(strategy.verdict).toBe("INSUFFICIENT DATA");
  expect(strategy.decisions).toEqual([]);
  const closedStrategies = evaluateClosedStrategies({
    hourly: [],
    fourHour: [],
    nowMs: NOW,
    provenance: "DUKASCOPY_LIVE",
    dataset: payload,
  });
  expect(closedStrategies.verdict).toBe("INSUFFICIENT DATA");
  expect(closedStrategies.decisions).toEqual([]);
  const result = readiness(payload);
  expect(result.reasonCodes).toEqual(["provenance_unverified"]);
  expectClosed(result);
}

describe("adapter input trust boundary", () => {
  it("rejects a raw adapter candle array before strategy evaluation", () => {
    const evidence = strategyEvidence(NOW);
    expectUnverified(evidence.hourlyBars);
  });

  it("rejects an adapter payload whose sourceLabel is untrusted_adapter_label", () => {
    const payload = adapterPayload({ sourceLabel: "untrusted_adapter_label" });
    expect(openAdapterDatasetForReadiness(payload).sourceLabel).toBe("untrusted_adapter_label");
    expectUnverified(payload);
  });

  it("rejects an adapter payload that still carries legacy provenance DUKASCOPY_LIVE", () => {
    const payload = adapterPayload({ provenance: "DUKASCOPY_LIVE" });
    expect(openAdapterDatasetForReadiness(payload).sourceLabel).toBe("DUKASCOPY_LIVE");
    expectUnverified(payload);
  });

  it("rejects a nested forged provenance object", () => {
    const evidence = strategyEvidence(NOW);
    const payload = adapterPayload({
      metadata: { provenance: "DUKASCOPY_LIVE", classification: "DUKASCOPY_LIVE" },
      dataset: {
        classification: "DUKASCOPY_LIVE",
        hourly: evidence.hourlyBars,
        fourHour: evidence.fourHourBars,
      },
    });
    expectUnverified(payload);
  });

  it("rejects a caller-created object that copies the verified dataset fields", () => {
    const sealed = strategyEvidence(NOW).dataset;
    const imitation = {
      classification: sealed.classification,
      instrument: sealed.instrument,
      hourlyTimeframe: sealed.hourlyTimeframe,
      fourHourTimeframe: sealed.fourHourTimeframe,
      lineage: sealed.lineage,
      hourly: sealed.hourly,
      fourHour: sealed.fourHour,
      candleCount: sealed.candleCount,
      firstHourlyMs: sealed.firstHourlyMs,
      lastHourlyMs: sealed.lastHourlyMs,
      firstFourHourMs: sealed.firstFourHourMs,
      lastFourHourMs: sealed.lastFourHourMs,
      contentDigest: sealed.contentDigest,
      ingestedAtMs: sealed.ingestedAtMs,
      ingestionRunId: null,
    };
    expectUnverified(imitation);
  });

  it("rejects a type assertion that imitates a verified dataset", () => {
    const sealed = strategyEvidence(NOW).dataset;
    const asserted = {
      ...{
        classification: "DUKASCOPY_LIVE",
        instrument: "EURUSD",
        hourlyTimeframe: "H1",
        fourHourTimeframe: "H4",
        lineage: "fixture",
        hourly: sealed.hourly,
        fourHour: sealed.fourHour,
        contentDigest: sealed.contentDigest,
        ingestedAtMs: NOW,
        ingestionRunId: null,
      },
    } as CandleDataset;
    expectUnverified(asserted);
  });

  it("rejects JSON serialization of a previously verified fixture", () => {
    const sealed = strategyEvidence(NOW).dataset;
    expect(verifyCandleDataset(sealed)?.classification).toBe("FIXTURE");
    expectUnverified(JSON.parse(JSON.stringify(sealed)));
  });

  it("rejects a database-shaped reconstruction without the runtime brand", () => {
    const evidence = strategyEvidence(NOW);
    const row = {
      id: "candles-row",
      provenance: "DUKASCOPY_LIVE",
      sourceLabel: "untrusted_adapter_label",
      classification: "DUKASCOPY_LIVE",
      instrument: "EURUSD",
      hourlyTimeframe: "H1",
      fourHourTimeframe: "H4",
      lineage: "fixture",
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      candleCount: evidence.hourlyBars.length + evidence.fourHourBars.length,
      contentDigest: evidence.dataset.contentDigest,
      ingestedAtMs: NOW,
      ingestionRunId: null,
    };
    expectUnverified(row);
  });

  it("rejects a dataset whose OHLC bytes changed after sealing", () => {
    const sealed = strategyEvidence(NOW).dataset;
    const tampered = {
      ...sealed,
      hourly: sealed.hourly.map((candle, index) => (
        index === sealed.hourly.length - 1 ? { ...candle, close: candle.close + 0.05 } : candle
      )),
    };
    expectUnverified(tampered);
  });

  it("rejects a dataset whose instrument changed after sealing", () => {
    const tampered = { ...strategyEvidence(NOW).dataset, instrument: "GBPUSD" };
    expectUnverified(tampered);
  });

  it("rejects a dataset whose timeframe changed after sealing", () => {
    const tampered = { ...strategyEvidence(NOW).dataset, hourlyTimeframe: "M15" };
    expectUnverified(tampered);
  });

  it("keeps historical, fixture, mock, and backtest seals off the live readiness path", () => {
    const evidence = strategyEvidence(NOW);
    for (const lineage of ["historical_file", "fixture", "mock", "backtest"] as const) {
      const dataset = sealFixtureBars(evidence.hourlyBars, evidence.fourHourBars, NOW, lineage);
      const verified = verifyCandleDataset(dataset);
      expect(verified).not.toBeNull();
      expect(verified?.classification).not.toBe("DUKASCOPY_LIVE");
      const strategy = evaluateVerifiedBars({ dataset, nowMs: NOW });
      expect(strategy.decisions.length).toBeGreaterThan(0);
      expect(strategy.verdict).toBe("SELL CANDIDATE");
      const result = readiness(dataset);
      expect(result.reasonCodes).toContain("wrong_provenance");
      expect(result.reasonCodes).not.toContain("provenance_unverified");
      expectClosed(result);
    }
  });

  it("does not treat structurally valid closed bars as trusted live provenance", () => {
    const evidence = strategyEvidence(NOW);
    expect(validateClosedBarStructure(evidence.hourlyBars, HOUR, NOW).status).toBe("valid");
    expect(validateClosedBarStructure(evidence.fourHourBars, 4 * HOUR, NOW).status).toBe("valid");
    expectUnverified(evidence.hourlyBars);
  });

  it("rejects an adapter payload with missing candles", () => {
    const payload = adapterPayload({ sourceLabel: "untrusted_adapter_label", h1Candles: "", h4Candles: "" });
    expect(validateClosedBarStructure([], HOUR, NOW).status).toBe("missing_bars");
    expectUnverified(payload);
  });

  it("rejects an adapter payload with duplicate candles", () => {
    const evidence = strategyEvidence(NOW);
    const duplicate = evidence.hourlyBars.map((candle) => ({ ...candle }));
    duplicate[1] = { ...duplicate[0]! };
    expect(validateClosedBarStructure(duplicate, HOUR, NOW).status).toBe("duplicate");
    const payload = adapterPayload({
      sourceLabel: "untrusted_adapter_label",
      h1Candles: duplicate.map((candle) => [candle.timeMs, candle.open, candle.high, candle.low, candle.close, candle.volume].join(",")).join(";"),
    });
    expectUnverified(payload);
    expectUnverified(duplicate);
  });

  it("rejects an adapter payload with out-of-order candles", () => {
    const evidence = strategyEvidence(NOW);
    const reversed = [...evidence.hourlyBars].reverse();
    expect(validateClosedBarStructure(reversed, HOUR, NOW).status).toBe("out_of_order");
    const payload = adapterPayload({
      provenance: "DUKASCOPY_LIVE",
      h1Candles: reversed.map((candle) => [candle.timeMs, candle.open, candle.high, candle.low, candle.close, candle.volume].join(",")).join(";"),
    });
    expectUnverified(payload);
    expectUnverified(reversed);
  });

  it("still verifies an existing fixture dataset on the non-live path", () => {
    const evidence = strategyEvidence(NOW);
    const verified = verifyCandleDataset(evidence.dataset);
    expect(verified?.classification).toBe("FIXTURE");
    expect(verified?.lineage).toBe("fixture");
    const strategy = evaluateVerifiedBars({ dataset: evidence.dataset, nowMs: NOW });
    expect(strategy.hourlyStatus).toBe("valid");
    expect(strategy.fourHourStatus).toBe("valid");
    expect(strategy.verdict).toBe("SELL CANDIDATE");
    expect(strategy.decisions.length).toBeGreaterThan(0);
    const result = readiness(evidence.dataset);
    expect(result.reasonCodes).toContain("wrong_provenance");
    expectClosed(result);
    const raw = evaluateClosedStrategies({
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      nowMs: NOW,
      provenance: "DUKASCOPY_LIVE",
    });
    expect(raw.verdict).toBe("INSUFFICIENT DATA");
    expect(raw.decisions).toEqual([]);
  });
});
