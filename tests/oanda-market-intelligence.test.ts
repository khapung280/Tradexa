import { describe, expect, it } from "vitest";
import { assessOandaMarketIntelligence, assessSignalQuality, describeTimeframe, type IntelligenceCandle } from "../src/oanda/marketIntelligence.ts";
import { buildOandaSignalReport } from "../src/oanda/signalReport.ts";
import { validateOandaCandidateEvidence } from "../src/oanda/candidateEvidence.ts";

const HOUR = 3_600_000;
const FOUR = 14_400_000;

function series(count: number, start: number, duration: number, closeAt: (index: number) => number, range = 0.0002): IntelligenceCandle[] {
  return Array.from({ length: count }, (_, index) => {
    const close = closeAt(index);
    return { timeMs: start + index * duration, open: close, high: close + range, low: close - range, close };
  });
}

function freshNow(candles: readonly IntelligenceCandle[], duration: number): number {
  return candles[candles.length - 1]!.timeMs + duration + 1_000;
}

describe("OANDA market intelligence", () => {
  it("detects a rising trend and a flat range", () => {
    const rising = series(220, Date.UTC(2026, 0, 5), HOUR, (index) => 1 + index * 0.001);
    const flat = series(220, Date.UTC(2026, 0, 5), HOUR, () => 1.1);
    const up = describeTimeframe(rising, HOUR, freshNow(rising, HOUR));
    const range = describeTimeframe(flat, HOUR, freshNow(flat, HOUR));
    expect(up.direction).toBe("up");
    expect(up.regime).toBe("trending");
    expect(up.emaAligned).toBe(true);
    expect(range.direction).toBe("flat");
    expect(range.regime).toBe("ranging");
  });

  it("classifies high and low volatility and momentum", () => {
    const quietBase = series(220, Date.UTC(2026, 0, 5), HOUR, (index) => 1.1, 0.01);
    const quiet = quietBase.map((bar, index) => index < 205 ? bar : { ...bar, high: bar.close + 0.00001, low: bar.close - 0.00001 });
    const loud = series(210, Date.UTC(2026, 0, 5), HOUR, (index) => 1.1, 0.0001);
    for (let index = 200; index < loud.length; index += 1) {
      const bar = loud[index]!;
      loud[index] = { ...bar, high: bar.close + 0.02, low: bar.close - 0.02 };
    }
    expect(describeTimeframe(loud, HOUR, freshNow(loud, HOUR)).volatility).toBe("high");
    expect(describeTimeframe(quiet, HOUR, freshNow(quiet, HOUR)).volatility).toBe("low");
    const rising = series(220, Date.UTC(2026, 0, 5), HOUR, (index) => 1 + index * 0.001);
    expect(["positive", "neutral"]).toContain(describeTimeframe(rising, HOUR, freshNow(rising, HOUR)).momentum);
  });

  it("compares H1 and H4 trend agreement and disagreement", () => {
    const end = Date.UTC(2026, 2, 1);
    const up = series(220, end - 219 * HOUR, HOUR, (index) => 1 + index * 0.001);
    const upFour = series(220, end - 219 * FOUR, FOUR, (index) => 1 + index * 0.002);
    const down = series(220, end - 219 * FOUR, FOUR, (index) => 2 - index * 0.001);
    const nowMs = end + FOUR + 1_000;
    const agreed = assessOandaMarketIntelligence({
      h1: up,
      h4: upFour,
      nowMs,
      evidenceStatus: "EVIDENCE_VALID",
      classifierVerdict: "NO VALID SIGNAL",
      classifierReason: "no_entries",
      decisions: [],
    });
    const split = assessOandaMarketIntelligence({
      h1: up,
      h4: down,
      nowMs,
      evidenceStatus: "EVIDENCE_VALID",
      classifierVerdict: "STRATEGY DISAGREEMENT",
      classifierReason: "strategy_disagreement",
      decisions: [{ strategyId: "RSI", timeframe: "H4", decision: "buy" }, { strategyId: "EMA_TREND", timeframe: "H4", decision: "sell" }],
    });
    expect(agreed.timeframeTrend).toBe("agreement");
    expect(split.timeframeTrend).toBe("disagreement");
    expect(split.quality.status).toBe("reduced");
    expect(split.quality.score).not.toBeNull();
    expect(split.quality.score!).toBeLessThanOrEqual(40);
    expect(split.quality.notAProbability).toBe(true);
    expect(split.strategyDecisions).toEqual([
      { strategyId: "RSI", timeframe: "H4", decision: "buy" },
      { strategyId: "EMA_TREND", timeframe: "H4", decision: "sell" },
    ]);
    expect(split.canAuthorizeOrder).toBe(false);
    expect(split.summary).toContain("does not create a BUY or SELL");
  });

  it("blocks quality for insufficient, incomplete, stale, and invalid evidence", () => {
    const short = series(20, Date.UTC(2026, 0, 5), HOUR, (index) => 1 + index * 0.001);
    const full = series(220, Date.UTC(2026, 0, 5), HOUR, (index) => 1 + index * 0.001);
    expect(describeTimeframe(short, HOUR, freshNow(short, HOUR)).freshness).toBe("insufficient");
    const forming = full.map((candle, index) => index === full.length - 1 ? { ...candle, timeMs: freshNow(full, HOUR) } : candle);
    expect(describeTimeframe(forming, HOUR, freshNow(full, HOUR)).freshness).toBe("incomplete");
    const stale = describeTimeframe(full, HOUR, full[full.length - 1]!.timeMs + HOUR + 4 * 24 * HOUR);
    expect(stale.freshness).toBe("stale");
    const invalid = assessSignalQuality({
      h1: stale,
      h4: stale,
      timeframeTrend: "agreement",
      evidenceStatus: "EVIDENCE_INVALID",
      classifierVerdict: "BUY CANDIDATE",
      classifierReason: "confirmed",
    });
    expect(invalid.score).toBeNull();
    expect(invalid.status).toBe("blocked");
    expect(invalid.confirmationBlockedBecause).toContain("invalid_evidence");
  });

  it("keeps the classifier result when intelligence is unavailable", () => {
    const decisions = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"].flatMap((strategyId) => (
      ["H1", "H4"] as const
    ).map((timeframe) => ({
      strategyId,
      timeframe,
      decision: strategyId === "EMA_TREND" ? "sell" as const : "hold" as const,
      candleTimeUtc: "2026-12-15T11:00:00.000Z",
      evidence: "unit",
      indicators: {
        open: 1, high: 1.1, low: 0.9, close: 1, volume: 1,
        ema20: 1.1, ema50: 1.2, ema200: 1.3,
        previousEma20: 1.1, previousEma50: 1.2, previousEma200: 1.3, previousClose: 1,
        rsi14: 40, previousRsi14: 41,
        macd: -0.1, macdSignal: -0.05, previousMacd: -0.1, previousMacdSignal: -0.05,
      },
    })));
    const evidence = validateOandaCandidateEvidence({
      provenance: { provider: "oanda", environment: "practice", instrument: "EUR_USD", priceComponent: "bid", source: "oanda_rest_candle" },
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions,
    });
    const report = buildOandaSignalReport({
      generatedAtUtc: "2026-12-15T16:00:00.000Z",
      provenance: { provider: "oanda", environment: "practice", instrument: "EUR_USD", priceComponent: "bid", source: "oanda_rest_candle", acquisition: "forward_rest" },
      ledgerStatus: "ok",
      accountFingerprint: "ab".repeat(32),
      decisions,
      evidence,
    });
    expect(report.combined.finalStatus).toBe(evidence.status);
    expect(report.combined.classifierVerdict).toBe(evidence.classifier.verdict);
    expect(report.intelligence.available).toBe(false);
    expect(report.intelligence.canAuthorizeOrder).toBe(false);
    expect(report.ordersEnabled).toBe(false);
    expect(report.signalEligible).toBe(false);
  });
});
