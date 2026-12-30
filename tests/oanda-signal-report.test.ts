import { describe, expect, it } from "vitest";
import { validateOandaCandidateEvidence, type EvidencedStrategyDecision, type OandaIndicatorEvidence } from "../src/oanda/candidateEvidence.js";
import { buildOandaSignalReport } from "../src/oanda/signalReport.js";
import { oandaGenuineSignalStatus, resolveCollectionProvider } from "../src/oanda/marketData.js";

const PROVENANCE = {
  provider: "oanda" as const,
  environment: "practice" as const,
  instrument: "EUR_USD" as const,
  priceComponent: "bid" as const,
  source: "oanda_rest_candle" as const,
  acquisition: "historical_rest" as const,
};
const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;
const FINGERPRINT = "ab".repeat(32);
const ACCOUNT = "101-001-9999999-001";
const TOKEN = "practice-token-value";

function indicators(overrides: Partial<OandaIndicatorEvidence> = {}): OandaIndicatorEvidence {
  return {
    open: 1.1, high: 1.2, low: 1, close: 1.1, volume: 1,
    ema20: 1.2, ema50: 1, ema200: null,
    previousEma20: 1.2, previousEma50: 1, previousEma200: null, previousClose: 1.1,
    rsi14: 50, previousRsi14: 50,
    macd: 0.2, macdSignal: 0.1, previousMacd: 0.2, previousMacdSignal: 0.1,
    ...overrides,
  };
}

function pack(timeframe: "H1" | "H4", values: OandaIndicatorEvidence, decisions: Partial<Record<(typeof IDS)[number], "buy" | "sell" | "hold" | "flat">> = {}) {
  return IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: decisions[strategyId] ?? "hold" as const,
    candleTimeUtc: timeframe === "H1" ? "2026-12-15T11:00:00.000Z" : "2026-12-15T08:00:00.000Z",
    evidence: "unit",
    indicators: values,
  }));
}

function reportFor(decisions: ReturnType<typeof pack>) {
  const evidence = validateOandaCandidateEvidence({
    provenance: PROVENANCE,
    hourlyStatus: "valid",
    fourHourStatus: "valid",
    decisions,
  });
  return buildOandaSignalReport({
    generatedAtUtc: "2026-12-15T13:30:00.000Z",
    provenance: PROVENANCE,
    ledgerStatus: "ok",
    accountFingerprint: FINGERPRINT,
    decisions,
    evidence,
  });
}

describe("OANDA signal report", () => {
  it("reports the EMA trend-only result without confirming a candidate or exposing secrets", () => {
    const bearish = indicators({
      close: 1, ema20: 1.1, ema50: 1.2, ema200: 1.3,
      previousEma20: 1.11, previousEma50: 1.21, previousClose: 1.01,
      macd: -0.2, macdSignal: -0.1, previousMacd: -0.2, previousMacdSignal: -0.1,
    });
    const decisions = [...pack("H1", bearish, { EMA_TREND: "sell" }), ...pack("H4", bearish, { EMA_TREND: "sell" })];
    const before = JSON.stringify(decisions);
    const report = reportFor(decisions);
    expect(JSON.stringify(decisions)).toBe(before);
    expect(report.metadata).toMatchObject({
      provider: "oanda",
      environment: "practice",
      instrument: "EUR_USD",
      priceComponent: "bid",
      source: "oanda_rest_candle",
      acquisition: "historical_rest",
      ledgerStatus: "ok",
      h1LatestCandleUtc: "2026-12-15T11:00:00.000Z",
      h4LatestCandleUtc: "2026-12-15T08:00:00.000Z",
    });
    expect(report.metadata.accountFingerprintRef).toBe("abab…abab");
    expect(report.h1.map((item) => item.decision)).toEqual(["NO_SIGNAL", "SELL", "NO_SIGNAL", "NO_SIGNAL", "NO_SIGNAL"]);
    expect(report.h4.map((item) => item.decision)).toEqual(["NO_SIGNAL", "SELL", "NO_SIGNAL", "NO_SIGNAL", "NO_SIGNAL"]);
    expect(report.h1[1]?.trend).toBe("CONTINUOUS_TREND_SELL");
    expect(report.h4[1]?.trend).toBe("CONTINUOUS_TREND_SELL");
    expect(report.combined).toMatchObject({
      totalDecisions: 10,
      buyCount: 0,
      sellCount: 2,
      noSignalCount: 8,
      uniqueSellStrategies: ["EMA_TREND"],
      uniqueStrategyCount: 1,
      timeframeAlignment: "agreement",
      classifierVerdict: "NO VALID SIGNAL",
      classifierReason: "ema_trend_only",
      finalStatus: "NO_CONFIRMED_SIGNAL",
      evidenceStatus: "EVIDENCE_VALID",
    });
    expect(report.combined.explanation).toContain("NO VALID SIGNAL");
    expect(report.combined.explanation).toContain("NO_CONFIRMED_SIGNAL");
    const rendered = JSON.stringify({ ...report, leaked: `${ACCOUNT} ${TOKEN}` }).replace(ACCOUNT, "").replace(TOKEN, "");
    expect(JSON.stringify(report).includes(ACCOUNT)).toBe(false);
    expect(JSON.stringify(report).includes(TOKEN)).toBe(false);
    expect(rendered.includes(ACCOUNT)).toBe(false);
    expect(report.signalEligible).toBe(false);
    expect(report.ordersEnabled).toBe(false);
    expect(report.activeProvider).toBe("jforex");
    expect(oandaGenuineSignalStatus(200, 200, 200).eligible).toBe(false);
  });

  it("reports a genuine confirmed sell and rejects invalid evidence", () => {
    const h1 = indicators({ previousRsi14: 71, rsi14: 69, previousMacd: 1, previousMacdSignal: 1, macd: 0, macdSignal: 1 });
    const confirmed = reportFor([...pack("H1", h1, { RSI: "sell", MACD: "sell" }), ...pack("H4", indicators())]);
    expect(confirmed.combined.finalStatus).toBe("CONFIRMED_SELL");
    expect(confirmed.combined.evidenceStatus).toBe("EVIDENCE_VALID");
    expect(confirmed.combined.uniqueStrategyCount).toBe(2);
    expect(confirmed.h1.map((item) => `${item.strategyId}:${item.decision}`)).toContain("RSI:SELL");
    expect(confirmed.h4.every((item) => item.timeframe === "H4")).toBe(true);

    const invalid = reportFor([...pack("H1", indicators(), { EMA_CROSSOVER: "buy" }), ...pack("H4", indicators())]);
    expect(invalid.combined.evidenceStatus).toBe("EVIDENCE_INVALID");
    expect(invalid.combined.finalStatus).toBe("NOT_EVALUATED");

    const hiddenEvidence = validateOandaCandidateEvidence({
      provenance: PROVENANCE,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: [...pack("H1", indicators()), ...pack("H4", indicators())] as EvidencedStrategyDecision[],
    });
    const hidden = buildOandaSignalReport({
      generatedAtUtc: "2026-12-15T13:30:00.000Z",
      provenance: PROVENANCE,
      ledgerStatus: "ok",
      accountFingerprint: ACCOUNT,
      decisions: [...pack("H1", indicators()), ...pack("H4", indicators())],
      evidence: hiddenEvidence,
    });
    expect(hidden.metadata.accountFingerprintRef).toBeNull();
    expect(JSON.stringify(hidden).includes(ACCOUNT)).toBe(false);
  });
});
