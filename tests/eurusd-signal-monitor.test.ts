import { describe, expect, it } from "vitest";
import { adxTrendDirection, isPriorBandSqueeze, scanAdvisory, type AdvisoryLatest } from "../src/oanda/advisoryScan.js";
import { validateOandaCandidateEvidence, type EvidencedStrategyDecision, type OandaIndicatorEvidence } from "../src/oanda/candidateEvidence.js";
import type { OandaClosePoint } from "../src/oanda/closeSeries.js";
import { OANDA_CANDLE_ORIGIN } from "../src/oanda/marketData.js";
import { decideAlert, evaluateSignalSeries, presentMonitor, signalIdentity } from "../src/oanda/signalMonitor.js";

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;

function indicators(overrides: Partial<OandaIndicatorEvidence> = {}): OandaIndicatorEvidence {
  return {
    open: 1.02, high: 1.03, low: 1.01, close: 1.02, volume: 1,
    ema20: 1.03, ema50: 1.04, ema200: 1,
    previousEma20: 1.05, previousEma50: 1.04, previousEma200: 1, previousClose: 1.02,
    rsi14: 50, previousRsi14: 50,
    macd: -0.001, macdSignal: 0, previousMacd: 0.001, previousMacdSignal: 0,
    ...overrides,
  };
}

function decisions(values: OandaIndicatorEvidence, choices: Partial<Record<(typeof IDS)[number], "buy" | "sell" | "hold" | "flat">> = {}): EvidencedStrategyDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: choices[strategyId] ?? "hold" as const,
    candleTimeUtc: timeframe === "H1" ? "2026-12-18T11:00:00.000Z" : "2026-12-18T08:00:00.000Z",
    evidence: "unit",
    indicators: values,
  })));
}

function quiet(timeMs: number, close: number): AdvisoryLatest {
  return {
    timeMs,
    close,
    regime: "uncertain",
    directionalMovement: null,
    atrExpanded: false,
    atrPips: 10,
    swingHigh: close + 0.002,
    swingLow: close - 0.002,
    readings: {
      adxTrend: "NO_TRADE",
      bollingerSqueezeBreakout: "NO_TRADE",
      swingBreakout: "NO_TRADE",
      structurePullback: "NO_TRADE",
      candlestickConfirmation: "NO_TRADE",
      supportResistanceRejection: "NO_TRADE",
    },
    invalidationBuy: close - 0.002,
    invalidationSell: close + 0.002,
    atrStopBuy: close - 0.0015,
    atrStopSell: close + 0.0015,
  };
}

function flatSeries(startMs: number, count: number, stepMs: number): OandaClosePoint[] {
  return Array.from({ length: count }, (_, index) => ({
    timeMs: startMs + index * stepMs,
    open: 1.1,
    high: 1.1,
    low: 1.1,
    close: 1.1,
    volume: 1,
    source: OANDA_CANDLE_ORIGIN,
    epochId: "epoch-test",
  }));
}

describe("EUR/USD signal monitor", () => {
  it("keeps the pre-defined ADX and squeeze conditions", () => {
    expect(adxTrendDirection(25, 30, 10, 1.2, 1.1)).toBe("buy");
    expect(adxTrendDirection(24.999, 30, 10, 1.2, 1.1)).toBeNull();
    expect(adxTrendDirection(25, 30, 10, 1.1, 1.2)).toBeNull();
    expect(adxTrendDirection(25, 10, 30, 1.0, 1.1)).toBe("sell");
    expect(adxTrendDirection(40, 20, 20, 1.2, 1.1)).toBeNull();
    const widths = Array.from({ length: 30 }, () => 0.02);
    widths[28] = 0.01;
    expect(isPriorBandSqueeze(widths, 29)).toBe(true);
    widths[10] = 0.009;
    expect(isPriorBandSqueeze(widths, 29)).toBe(false);
    expect(isPriorBandSqueeze(widths, 10)).toBe(false);
  });

  it("reads an uptrend and a bullish engulfing bar with the Phase 11A rules", () => {
    const rising = Array.from({ length: 80 }, (_, index) => {
      const base = 1.1 + index * 0.001;
      return { timeMs: index, open: base, high: base + 0.0008, low: base - 0.0002, close: base + 0.0006 };
    });
    expect(scanAdvisory(rising)?.readings.adxTrend).toBe("buy");

    const bars = Array.from({ length: 55 }, (_, index) => ({
      timeMs: index,
      open: 1.1,
      high: 1.1002,
      low: 1.0998,
      close: 1.1,
    }));
    bars[53] = { timeMs: 53, open: 1.101, high: 1.1012, low: 1.0998, close: 1.1 };
    bars[54] = { timeMs: 54, open: 1.0998, high: 1.1014, low: 1.0996, close: 1.1012 };
    expect(scanAdvisory(bars)?.readings.candlestickConfirmation).toBe("buy");
  });

  it("confirms only through the existing classifier and keeps the order flags off", () => {
    const values = indicators();
    const rows = decisions(values, { EMA_CROSSOVER: "sell", EMA_TREND: "flat", MACD: "sell" });
    const evidence = validateOandaCandidateEvidence({
      provenance: { provider: "oanda", environment: "practice", instrument: "EUR_USD", priceComponent: "bid", source: "oanda_rest_candle" },
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: rows,
    });
    const snapshot = presentMonitor({
      decisions: rows,
      officialStatus: evidence.status,
      officialReason: evidence.reason,
      officialVerdict: evidence.classifier.verdict,
      h1: quiet(Date.parse("2026-12-18T11:00:00.000Z"), 1.02),
      h4: quiet(Date.parse("2026-12-18T08:00:00.000Z"), 1.02),
    });
    expect(evidence.status).toBe("CONFIRMED_SELL");
    expect(snapshot.classification).toBe("CONFIRMED_SIGNAL");
    expect(snapshot.direction).toBe("SELL");
    expect(snapshot.candidates.map((candidate) => candidate.source).sort()).toEqual(["EMA_CROSSOVER", "EMA_CROSSOVER", "MACD", "MACD"]);
    expect(snapshot.candidates.every((candidate) => candidate.approvedTrade === false && candidate.entryReference === 1.02)).toBe(true);
    expect(snapshot.orderAuthorized).toBe(false);
    expect(snapshot.signalEligible).toBe(false);
    expect(snapshot.executionAvailable).toBe(false);
  });

  it("labels an agreeing Phase 11A reading as advisory and a disagreement as no trade", () => {
    const rows = decisions(indicators({
      ema20: 1.02, ema50: 1.02, previousEma20: 1.02, previousEma50: 1.02,
      macd: 0, macdSignal: 0, previousMacd: 0, previousMacdSignal: 0,
    }), {});
    const h1 = quiet(Date.parse("2026-12-18T11:00:00.000Z"), 1.07118);
    const h4 = quiet(Date.parse("2026-12-18T08:00:00.000Z"), 1.07118);
    const advisory = presentMonitor({
      decisions: rows,
      officialStatus: "NO_CONFIRMED_SIGNAL",
      officialReason: "no_entries",
      officialVerdict: "NO VALID SIGNAL",
      h1: { ...h1, readings: { ...h1.readings, candlestickConfirmation: "buy" } },
      h4,
    });
    expect(advisory.classification).toBe("ADVISORY_CANDIDATE");
    expect(advisory.direction).toBe("BUY");
    expect(advisory.candidates[0]).toMatchObject({
      approvedTrade: false,
      timeframe: "H1",
      timestamp: "2026-12-18T11:00:00.000Z",
      source: "candlestickConfirmation",
      entryReference: 1.07118,
      invalidation: 1.06918,
      atrStopReference: 1.06968,
    });
    const mixed = presentMonitor({
      decisions: rows,
      officialStatus: "NO_CONFIRMED_SIGNAL",
      officialReason: "no_entries",
      officialVerdict: "NO VALID SIGNAL",
      h1: { ...h1, readings: { ...h1.readings, adxTrend: "buy" } },
      h4: { ...h4, readings: { ...h4.readings, adxTrend: "sell" } },
    });
    expect(mixed.classification).toBe("NO_TRADE");
    expect(mixed.candidates).toEqual([]);
  });

  it("alerts once when the signal state changes and suppresses the same candle", () => {
    const current = presentMonitor({
      decisions: [],
      officialStatus: "NO_CONFIRMED_SIGNAL",
      officialReason: "no_entries",
      officialVerdict: "NO VALID SIGNAL",
      h1: null,
      h4: null,
    });
    const advisory = { ...current, classification: "ADVISORY_CANDIDATE" as const, direction: "BUY" as const };
    expect(decideAlert({
      comparable: true,
      changed: signalIdentity(advisory) !== signalIdentity(current),
      current: "ADVISORY_CANDIDATE",
      previous: "NO_TRADE",
      alertKey: "h1|h4|advisory",
      seen: null,
    })).toEqual({ alert: true, reason: "state_changed" });
    expect(decideAlert({
      comparable: true,
      changed: true,
      current: "ADVISORY_CANDIDATE",
      previous: "NO_TRADE",
      alertKey: "h1|h4|advisory",
      seen: { alertKey: "h1|h4|advisory", alerted: true },
    })).toEqual({ alert: false, reason: "duplicate" });
    expect(decideAlert({
      comparable: true,
      changed: true,
      current: "NO_TRADE",
      previous: "ADVISORY_CANDIDATE",
      alertKey: "next",
      seen: null,
    })).toEqual({ alert: true, reason: "candidate_cleared" });
    expect(decideAlert({
      comparable: true,
      changed: false,
      current: "NO_TRADE",
      previous: "NO_TRADE",
      alertKey: "same",
      seen: null,
    })).toEqual({ alert: false, reason: "unchanged" });
  });

  it("does not alert on a flat stored series or on a series with a newer completed bar missing", () => {
    const close = Date.parse("2026-12-18T12:00:00.000Z");
    const h1 = flatSeries(close - 210 * 3_600_000, 210, 3_600_000);
    const h4 = flatSeries(close - 4 * 3_600_000 - 209 * 14_400_000, 210, 14_400_000);
    const fresh = evaluateSignalSeries({ h1, h4, nowMs: close + 60_000, seen: null });
    expect(fresh.ok).toBe(true);
    if (!fresh.ok) return;
    expect(fresh.classification).toBe("NO_TRADE");
    expect(fresh.alert).toBe(false);
    expect(fresh.tail.unstoredH1).toBe(false);
    expect(fresh.tail.unstoredH4).toBe(false);
    expect(fresh.approvedTrade).toBe(false);
    expect(fresh.ordersEnabled).toBe(false);
    expect(fresh.signalEligible).toBe(false);
    const repeat = evaluateSignalSeries({ h1, h4, nowMs: close + 60_000, seen: fresh.checkpoint });
    expect(repeat.ok && repeat.alertReason).toBe("unchanged");
    const stale = evaluateSignalSeries({ h1, h4, nowMs: close + 2 * 3_600_000, seen: null });
    expect(stale.ok).toBe(true);
    if (!stale.ok) return;
    expect(stale.tail.unstoredH1).toBe(true);
    expect(stale.alert).toBe(false);
    expect(stale.alertReason).toBe("newer_completed_candle_not_stored");
    expect(stale.checkpoint).toBeNull();
  });
});
