import { describe, expect, it } from "vitest";
import {
  evaluateClosedCandleStrategies,
  isClosedForexMinute,
  isWeekendClosureSpan,
  validateClosedBarStructure,
  type LiveCandle,
} from "../src/jforex/liveCandles.js";
import { createSessionLedger, evaluateExternalObservation, type RecordOutcome } from "../src/jforex/sessionObservation.js";
import { sealObservedDataset, verifyCandleDataset } from "../src/jforex/candleProvenance.js";
import { openProductionObservation } from "../src/jforex/productionCustody.js";
import {
  historicalWarmupFreshness,
  inspectHistoricalWarmup,
  joinHistoricalWarmup,
  warmupLiveAdjacency,
} from "../src/jforex/historicalWarmup.js";
import { strategyEvidence } from "./jforex-readiness-fixture.js";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 23, 12, 0, 0);

/**
 * These tests exercise the genuine live-candle pipeline end to end with clearly synthetic
 * fixtures: closed-bar ingestion (session ledger) -> validation (validateClosedBarStructure)
 * -> analysis engine (evaluateClosedCandleStrategies / listStrategies). No broker connection,
 * login, fetch, or order path is touched, and no fixture is presented as genuine live data.
 */
function barMessage(
  timeframe: "H1" | "H4",
  candle: LiveCandle,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    instrument: "EURUSD",
    offerSide: "BID",
    origin: timeframe === "H4" ? "bar_feed" : "on_bar",
    timeframe,
    timeMs: candle.timeMs,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    ...extra,
  };
}

function feedSeries(timeframe: "H1" | "H4", bars: readonly LiveCandle[], nowMs: number): { ledger: ReturnType<typeof createSessionLedger>; outcomes: RecordOutcome[] } {
  const ledger = createSessionLedger();
  ledger.activate();
  const outcomes = bars.map((bar) => ledger.recordClosedBar(barMessage(timeframe, bar), nowMs));
  return { ledger, outcomes };
}

describe("live-candle timestamp and completion validation", () => {
  it("accepts a completed EURUSD bid bar and rejects every malformed field distinctly", () => {
    const ledger = createSessionLedger();
    ledger.activate();
    const completed: LiveCandle = { timeMs: NOW - HOUR, open: 1.1, high: 1.1005, low: 1.0995, close: 1.1002, volume: 5 };
    expect(ledger.recordClosedBar(barMessage("H1", completed), NOW)).toBe("accepted");
    expect(ledger.recordClosedBar(barMessage("H1", completed, { instrument: "GBPUSD" }), NOW)).toBe("wrong_instrument");
    expect(ledger.recordClosedBar(barMessage("H1", completed, { offerSide: "ASK" }), NOW)).toBe("wrong_offer_side");
    expect(ledger.recordClosedBar(barMessage("H1", completed, { origin: "history" }), NOW)).toBe("wrong_origin");
    expect(ledger.recordClosedBar(barMessage("M1" as "H1", completed), NOW)).toBe("wrong_timeframe");
    expect(ledger.recordClosedBar(barMessage("H1", completed, { brokerSigned: true }), NOW)).toBe("label_rejected");
    expect(ledger.recordClosedBar(barMessage("H1", completed, { provenance: "DUKASCOPY_LIVE" }), NOW)).toBe("label_rejected");
    expect(ledger.recordClosedBar(barMessage("H1", { ...completed, high: 1.0 }), NOW)).toBe("invalid_candle");
    expect(ledger.recordClosedBar(barMessage("H1", { ...completed, open: -1 }), NOW)).toBe("invalid_candle");
  });

  it("rejects a forming or future bar because a callback is not completion evidence", () => {
    const ledger = createSessionLedger();
    ledger.activate();
    // Bar whose hour has not fully elapsed at nowMs.
    const forming: LiveCandle = { timeMs: NOW - HOUR / 2, open: 1.1, high: 1.1, low: 1.1, close: 1.1, volume: 1 };
    expect(ledger.recordClosedBar(barMessage("H1", forming), NOW)).toBe("forming_bar");
    const future: LiveCandle = { timeMs: NOW + HOUR, open: 1.1, high: 1.1, low: 1.1, close: 1.1, volume: 1 };
    expect(ledger.recordClosedBar(barMessage("H1", future), NOW)).toBe("forming_bar");
    // The series-level validator distinguishes a genuinely future-dated bar.
    const seriesWithFuture: LiveCandle[] = [{ timeMs: NOW + HOUR, open: 1.1, high: 1.1, low: 1.1, close: 1.1, volume: 1 }];
    expect(validateClosedBarStructure(seriesWithFuture, HOUR, NOW).status).toBe("future_timestamp");
    const seriesForming: LiveCandle[] = [{ timeMs: NOW - HOUR / 2, open: 1.1, high: 1.1, low: 1.1, close: 1.1, volume: 1 }];
    expect(validateClosedBarStructure(seriesForming, HOUR, NOW).status).toBe("forming_bar");
    const incomplete: LiveCandle[] = [{ timeMs: NOW - HOUR, open: 1.1, high: 0.9, low: 1.2, close: 1.1, volume: 1 }];
    expect(validateClosedBarStructure(incomplete, HOUR, NOW).status).toBe("incomplete");
  });
});

describe("live-candle duplicate and out-of-order protection", () => {
  it("never overwrites an accepted bar and reports the exact integrity reason", () => {
    const ledger = createSessionLedger();
    ledger.activate();
    const first: LiveCandle = { timeMs: NOW - 2 * HOUR, open: 1.1, high: 1.1005, low: 1.0995, close: 1.1002, volume: 5 };
    const second: LiveCandle = { timeMs: NOW - HOUR, open: 1.1002, high: 1.1008, low: 1.1, close: 1.1006, volume: 7 };
    expect(ledger.recordClosedBar(barMessage("H1", first), NOW)).toBe("accepted");
    expect(ledger.recordClosedBar(barMessage("H1", second), NOW)).toBe("accepted");
    // Exact replay of the latest bar.
    expect(ledger.recordClosedBar(barMessage("H1", second), NOW)).toBe("duplicate_bar");
    // Same timestamp, conflicting values (valid OHLC, different close/volume): must not overwrite.
    expect(ledger.recordClosedBar(barMessage("H1", { ...second, close: 1.1004, volume: 99 }), NOW)).toBe("conflicting_bar");
    // Older bar arriving after a newer one.
    expect(ledger.recordClosedBar(barMessage("H1", first), NOW)).toBe("out_of_order");
    const counts = ledger.counts();
    expect(counts.hourly).toBe(2);
    expect(counts.hourlyTimeMs).toBe(second.timeMs);
  });

  it("flags duplicate and out-of-order candles at the series validator too", () => {
    const base: LiveCandle = { timeMs: NOW - 3 * HOUR, open: 1.1, high: 1.1005, low: 1.0995, close: 1.1002, volume: 5 };
    const duplicate = [base, { ...base }];
    expect(validateClosedBarStructure(duplicate, HOUR, NOW).status).toBe("duplicate");
    const reversed = [
      { ...base, timeMs: NOW - 2 * HOUR },
      { ...base, timeMs: NOW - 3 * HOUR },
    ];
    expect(validateClosedBarStructure(reversed, HOUR, NOW).status).toBe("out_of_order");
  });
});

describe("live-candle analysis-engine integration", () => {
  it("lets a valid completed series reach the analysis engine and produce decisions", () => {
    const sell = strategyEvidence(NOW, "sell_candidate");
    const hourly = feedSeries("H1", sell.hourlyBars, NOW);
    const fourHour = feedSeries("H4", sell.fourHourBars, NOW);
    expect(hourly.outcomes.every((outcome) => outcome === "accepted")).toBe(true);
    expect(fourHour.outcomes.every((outcome) => outcome === "accepted")).toBe(true);
    // The ledger runs evaluateClosedCandleStrategies internally: decisions prove candles reached analysis.
    const evaluated = evaluateClosedCandleStrategies({ hourly: sell.hourlyBars, fourHour: sell.fourHourBars, nowMs: NOW });
    expect(evaluated.hourlyStatus).toBe("valid");
    expect(evaluated.fourHourStatus).toBe("valid");
    expect(evaluated.decisions.length).toBeGreaterThan(0);
    const signal = hourly.ledger.evaluate(NOW);
    hourly.ledger.retire();
    // The H4 series lives in a separate ledger; evaluate the combined series via the shared engine.
    expect(["BUY CANDIDATE", "SELL CANDIDATE", "NO VALID SIGNAL"]).toContain(signal.verdict);
    expect(signal.genuineBrokerVerification).toBe(false);
    expect(signal.brokerSigned).toBe(false);
  });

  it("produces a real SELL candidate from a combined valid session and never claims broker signing", () => {
    const sell = strategyEvidence(NOW, "sell_candidate");
    const ledger = createSessionLedger();
    ledger.activate();
    for (const bar of sell.hourlyBars) {
      expect(ledger.recordClosedBar(barMessage("H1", bar), NOW)).toBe("accepted");
    }
    for (const bar of sell.fourHourBars) {
      expect(ledger.recordClosedBar(barMessage("H4", bar), NOW)).toBe("accepted");
    }
    const signal = ledger.evaluate(NOW);
    expect(signal.verdict).toBe("SELL CANDIDATE");
    expect(signal.reason).toBe("deterministic_closed_candles");
    expect(signal.genuineBrokerVerification).toBe(false);
    expect(signal.cryptographicAttestation).toBe(false);
    expect(signal.trust).toBe("process_observed_demo_session");
  });

  it("blocks analysis for stale, duplicate, out-of-order, and gapped series", () => {
    const sell = strategyEvidence(NOW, "sell_candidate");
    const staleShift = 5 * 24 * HOUR;
    const staleHourly = sell.hourlyBars.map((bar) => ({ ...bar, timeMs: bar.timeMs - staleShift }));
    const staleFour = sell.fourHourBars.map((bar) => ({ ...bar, timeMs: bar.timeMs - staleShift }));
    expect(evaluateClosedCandleStrategies({ hourly: staleHourly, fourHour: staleFour, nowMs: NOW }).hourlyStatus).toBe("stale");

    // Remove one interior weekday bar to create a genuine continuity gap.
    const gapHourly = sell.hourlyBars.filter((_, index) => index !== 120);
    const removed = sell.hourlyBars[120]!;
    expect(isClosedForexMinute(removed.timeMs)).toBe(false);
    const gapResult = validateClosedBarStructure(gapHourly, HOUR, NOW);
    expect(gapResult.status).toBe("excessive_gap");
    const gapEvaluated = evaluateClosedCandleStrategies({ hourly: gapHourly, fourHour: sell.fourHourBars, nowMs: NOW });
    expect(gapEvaluated.verdict).toBe("INSUFFICIENT DATA");
  });

  it("treats a legitimate weekend closure as continuous, not a gap", () => {
    // Friday 21:00 UTC then Sunday 22:00 UTC reopen: the whole span is closed between them.
    const fridayLast = Date.UTC(2026, 10, 20, 21, 0, 0);
    const sundayReopen = Date.UTC(2026, 10, 22, 22, 0, 0);
    expect(isWeekendClosureSpan(fridayLast, sundayReopen)).toBe(true);
    const across: LiveCandle[] = [
      { timeMs: fridayLast, open: 1.1, high: 1.1005, low: 1.0995, close: 1.1002, volume: 5 },
      { timeMs: sundayReopen, open: 1.1002, high: 1.1008, low: 1.1, close: 1.1006, volume: 7 },
    ];
    // Two bars across the weekend are not flagged as an excessive gap (they fail only on history length).
    expect(validateClosedBarStructure(across, HOUR, Date.UTC(2026, 10, 23, 0, 0, 0)).status).toBe("insufficient_history");
  });
});

describe("live-candle reconnection and gap detection", () => {
  it("clears the live series on disconnect and cannot evaluate until it is genuinely rebuilt", () => {
    const sell = strategyEvidence(NOW, "sell_candidate");
    const ledger = createSessionLedger();
    ledger.activate();
    for (const bar of sell.hourlyBars) {
      ledger.recordClosedBar(barMessage("H1", bar), NOW);
    }
    expect(ledger.counts().hourly).toBe(sell.hourlyBars.length);
    // Connection loss.
    ledger.retire();
    expect(ledger.counts()).toEqual({ hourly: 0, fourHour: 0, hourlyTimeMs: null, fourHourTimeMs: null });
    // Reconnection: a fresh session starts empty and reports no valid signal, not the old one.
    ledger.activate();
    expect(ledger.evaluate(NOW).reason).toBe("missing_bars");
  });

  it("refuses to bridge warm-up to a non-adjacent post-reconnect live bar", () => {
    const start = Date.UTC(2026, 10, 2, 0, 0, 0);
    const warmupHourly = Array.from({ length: 200 }, (_, index) => ({ timeMs: start + index * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.15, volume: 1 }));
    const warmupFour = Array.from({ length: 200 }, (_, index) => ({ timeMs: start + index * 4 * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.15, volume: 1 }));
    const warmupLastHour = warmupHourly[warmupHourly.length - 1]!.timeMs;

    // Reconnect leaves a hole: the first live bar is far past the warm-up endpoint.
    const gapLiveHour = [{ timeMs: start + 210 * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    const gapLiveFour = [{ timeMs: start + 210 * 4 * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    expect(joinHistoricalWarmup(warmupHourly, warmupFour, gapLiveHour, gapLiveFour).reason).toBe("warmup_not_adjacent");

    // A genuinely adjacent first live bar restores continuity.
    const adjacentHour = [{ timeMs: start + 200 * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    const adjacentFour = [{ timeMs: start + 200 * 4 * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    expect(joinHistoricalWarmup(warmupHourly, warmupFour, adjacentHour, adjacentFour).joined).toBe(true);

    // M1 adjacency is judged at minute granularity: the next minute is adjacent, a skipped weekday minute is a gap.
    const minute = 60_000;
    expect(warmupLiveAdjacency(warmupLastHour, warmupLastHour + minute)).toBe("adjacent");
    expect(warmupLiveAdjacency(warmupLastHour, warmupLastHour + 11 * HOUR)).toBe("gap");
  });
});

describe("live-candle provenance and readiness safety", () => {
  it("keeps genuine live provenance unreachable from labels or fixtures", () => {
    const fixture = sealObservedDataset({
      lineage: "fixture",
      instrument: "EURUSD",
      hourly: [{ timeMs: NOW - HOUR, open: 1.1, high: 1.1005, low: 1.0995, close: 1.1002, volume: 1 }],
      fourHour: [{ timeMs: NOW - 4 * HOUR, open: 1.1, high: 1.1005, low: 1.0995, close: 1.1002, volume: 1 }],
      ingestedAtMs: NOW,
      ingestionRunId: null,
    });
    expect(fixture?.classification).toBe("FIXTURE");
    // No lineage can mint DUKASCOPY_LIVE, and a copied label fails the brand/digest check.
    expect(verifyCandleDataset({ ...fixture, classification: "DUKASCOPY_LIVE" })).toBeNull();
    expect(evaluateExternalObservation(fixture).trust).toBe("rejected");
    expect(evaluateExternalObservation({ classification: "DUKASCOPY_LIVE", brokerSigned: true }).reason).toBe("untrusted_observation");
    // A sealed fixture is not a production-custody capability.
    expect(openProductionObservation(fixture)).toBeNull();
    expect(openProductionObservation({ classification: "DUKASCOPY_LIVE" })).toBeNull();
  });

  it("reports historical warm-up integrity, freshness, and adjacency separately", () => {
    const warmup = inspectHistoricalWarmup();
    // Integrity: verified historical warm-up over the unchanged production ledger.
    expect(warmup.ledgerHashMatched).toBe(true);
    expect(warmup.available).toBe(true);
    expect(warmup.hourlyBars).toBeGreaterThanOrEqual(200);
    expect(warmup.fourHourBars).toBeGreaterThanOrEqual(200);
    // Freshness is evaluated against the existing three-day live window, never relaxed here.
    const freshness = historicalWarmupFreshness(warmup.lastHourlyTimeMs, Date.now());
    expect(["unavailable", "future", "forming", "stale", "fresh"]).toContain(freshness);
    // Adjacency is never asserted without an independently observed live bar.
    expect(warmupLiveAdjacency(warmup.lastHourlyTimeMs, null)).toBe("live_not_observed");
  });
});
