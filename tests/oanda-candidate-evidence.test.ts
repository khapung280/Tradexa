import { describe, expect, it } from "vitest";
import { classifyStrategyDecisions } from "../src/jforex/liveCandles.js";
import {
  emaCrossoverDirection,
  validateOandaCandidateEvidence,
  type EvidencedStrategyDecision,
  type OandaIndicatorEvidence,
} from "../src/oanda/candidateEvidence.js";
import { oandaGenuineSignalStatus, resolveCollectionProvider } from "../src/oanda/marketData.js";

const PROVENANCE = {
  provider: "oanda" as const,
  environment: "practice" as const,
  instrument: "EUR_USD" as const,
  priceComponent: "bid" as const,
  source: "oanda_rest_candle" as const,
};

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;

function indicators(overrides: Partial<OandaIndicatorEvidence> = {}): OandaIndicatorEvidence {
  return {
    open: 1.1,
    high: 1.2,
    low: 1,
    close: 1.1,
    volume: 1,
    ema20: 1.2,
    ema50: 1,
    ema200: null,
    previousEma20: 1.2,
    previousEma50: 1,
    previousEma200: null,
    previousClose: 1.1,
    rsi14: 50,
    previousRsi14: 50,
    macd: 0.2,
    macdSignal: 0.1,
    previousMacd: 0.2,
    previousMacdSignal: 0.1,
    ...overrides,
  };
}

function pack(timeframe: "H1" | "H4", values: OandaIndicatorEvidence, decisions: Partial<Record<(typeof IDS)[number], EvidencedStrategyDecision["decision"]>> = {}): EvidencedStrategyDecision[] {
  return IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: decisions[strategyId] ?? "hold",
    candleTimeUtc: timeframe === "H1" ? "2026-12-15T11:00:00.000Z" : "2026-12-15T08:00:00.000Z",
    evidence: "unit",
    indicators: values,
  }));
}

describe("OANDA candidate evidence", () => {
  it("confirms a sell only when two non-trend rules match their evidence", () => {
    const h1 = indicators({ previousRsi14: 71, rsi14: 69, previousMacd: 1, previousMacdSignal: 1, macd: 0, macdSignal: 1 });
    const h4 = indicators();
    const decisions = [
      ...pack("H1", h1, { RSI: "sell", MACD: "sell" }),
      ...pack("H4", h4),
    ];
    const before = JSON.stringify(decisions);
    const report = validateOandaCandidateEvidence({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions,
    });
    expect(JSON.stringify(decisions)).toBe(before);
    expect(report.classifier.verdict).toBe("SELL CANDIDATE");
    expect(report.status).toBe("CONFIRMED_SELL");
    expect(report.evidenceStatus).toBe("EVIDENCE_VALID");
    expect(report.uniqueStrategies).toEqual(["RSI", "MACD"]);
    expect(report.ordersEnabled).toBe(false);
    expect(report.signalEligible).toBe(false);
    expect(report.activeProvider).toBe("jforex");
    expect(classifyStrategyDecisions("valid", "valid", decisions.map((item) => ({ id: item.strategyId, decision: item.decision })))).toBe(report.classifier.verdict);
  });

  it("confirms a buy from the same existing rule", () => {
    const h1 = indicators({
      ema20: 1,
      ema50: 2,
      previousEma20: 1,
      previousEma50: 2,
      previousRsi14: 29,
      rsi14: 31,
      previousMacd: -1,
      previousMacdSignal: 0,
      macd: 1,
      macdSignal: 0,
    });
    const report = validateOandaCandidateEvidence({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: [...pack("H1", h1, { RSI: "buy", MACD: "buy" }), ...pack("H4", indicators())],
    });
    expect(report.status).toBe("CONFIRMED_BUY");
    expect(report.evidenceStatus).toBe("EVIDENCE_VALID");
    expect(report.uniqueStrategies).toEqual(["RSI", "MACD"]);
  });

  it("classifies a continuous EMA trend sell without calling it a crossover", () => {
    const bearish = indicators({
      close: 1,
      ema20: 1.1,
      ema50: 1.2,
      ema200: 1.3,
      previousEma20: 1.11,
      previousEma50: 1.21,
      previousClose: 1.01,
      macd: -0.2,
      macdSignal: -0.1,
      previousMacd: -0.2,
      previousMacdSignal: -0.1,
    });
    const decisions = [...pack("H1", bearish, { EMA_TREND: "sell" }), ...pack("H4", bearish, { EMA_TREND: "sell" })];
    const report = validateOandaCandidateEvidence({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions,
    });
    expect(report.classifier.verdict).toBe("NO VALID SIGNAL");
    expect(report.classifier.reason).toBe("ema_trend_only");
    expect(report.status).toBe("NO_CONFIRMED_SIGNAL");
    expect(report.evidenceStatus).toBe("EVIDENCE_VALID");
    expect(report.trend).toEqual({ H1: "CONTINUOUS_TREND_SELL", H4: "CONTINUOUS_TREND_SELL" });
    expect(emaCrossoverDirection(bearish)).toBe("none");
    expect(report.uniqueStrategies).toEqual(["EMA_TREND"]);
    expect(oandaGenuineSignalStatus(200, 200, 200).eligible).toBe(false);
  });

  it("rejects mismatched, non-finite, incomplete, and non-OANDA evidence", () => {
    const crossed = indicators({ previousEma20: 1, previousEma50: 2, ema20: 2, ema50: 1 });
    expect(emaCrossoverDirection(crossed)).toBe("bullish");
    const mismatch = validateOandaCandidateEvidence({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: [...pack("H1", indicators(), { EMA_CROSSOVER: "buy" }), ...pack("H4", indicators())],
    });
    expect(mismatch.evidenceStatus).toBe("EVIDENCE_INVALID");
    expect(mismatch.status).toBe("NOT_EVALUATED");

    const broken = indicators({ ema20: Number.NaN });
    expect(validateOandaCandidateEvidence({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: [...pack("H1", broken), ...pack("H4", indicators())],
    }).evidenceStatus).toBe("EVIDENCE_INVALID");

    const undated = pack("H1", indicators()).map((item, index) => index === 0 ? { ...item, candleTimeUtc: "not-a-time" } : item);
    expect(validateOandaCandidateEvidence({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: [...undated, ...pack("H4", indicators())],
    })).toMatchObject({ evidenceStatus: "EVIDENCE_INCOMPLETE", status: "NOT_EVALUATED" });

    expect(validateOandaCandidateEvidence({
      provenance: { ...PROVENANCE, source: "on_bar" },
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: [...pack("H1", indicators(), { RSI: "sell", MACD: "sell" }), ...pack("H4", indicators())],
    })).toMatchObject({ status: "NOT_EVALUATED", evidenceStatus: "EVIDENCE_INVALID", reason: "invalid_provenance" });
  });
});
