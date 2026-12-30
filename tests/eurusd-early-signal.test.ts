import { describe, expect, it } from "vitest";
import { classifyStrategyDecisions } from "../src/jforex/liveCandles.js";
import {
  adxVote,
  earlyLabelFromVotes,
  emaVote,
  evaluateEarlySignal,
  macdVote,
  rsiVote,
  scanEarly,
} from "../src/oanda/earlySignal.js";

describe("early EUR/USD signal", () => {
  it("requires two agreeing conditions and rejects a disagreement", () => {
    expect(earlyLabelFromVotes(["buy", "buy", "none", "none", "none"])).toBe("EARLY_BUY");
    expect(earlyLabelFromVotes(["sell", "sell", "sell", "none", "none"])).toBe("EARLY_SELL");
    expect(earlyLabelFromVotes(["buy", "none", "none", "none", "none"])).toBe("NO_TRADE");
    expect(earlyLabelFromVotes(["buy", "buy", "sell", "none", "none"])).toBe("NO_TRADE");
    expect(emaVote(1.2, 1.1, 1.3)).toBe("buy");
    expect(emaVote(1.1, 1.2, 1.05)).toBe("sell");
    expect(emaVote(1.2, 1.1, 1.15)).toBe("none");
    expect(adxVote(25, 30, 10)).toBe("buy");
    expect(adxVote(24.9, 30, 10)).toBe("none");
    expect(rsiVote(55, 51)).toBe("buy");
    expect(rsiVote(45, 48)).toBe("sell");
    expect(rsiVote(55, 56)).toBe("none");
    expect(macdVote(0.001, 0)).toBe("buy");
    expect(macdVote(-0.001, 0)).toBe("sell");
    expect(macdVote(0, 0)).toBe("none");
  });

  it("keeps an early reading advisory and leaves the confirmed classifier unchanged", () => {
    const rising = Array.from({ length: 80 }, (_, index) => {
      const base = 1.1 + index * 0.001;
      return { timeMs: Date.parse("2026-12-01T00:00:00.000Z") + index * 3_600_000, open: base, high: base + 0.0008, low: base - 0.0002, close: base + 0.0006 };
    });
    const reading = scanEarly(rising).latest;
    expect(reading.label).toBe("EARLY_BUY");
    expect(reading.confirmedSignal).toBe(false);
    expect(reading.approvedTrade).toBe(false);
    expect(reading.advisory).toBe(true);
    expect(reading.entryReference).toBe(rising[79]?.close);
    expect(reading.atrStopReference).not.toBeNull();
    expect(reading.supporting.length).toBeGreaterThanOrEqual(2);
    const decisions = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"].flatMap((id) => ([
      { id, decision: id === "EMA_TREND" ? "sell" as const : "hold" as const },
      { id, decision: id === "EMA_TREND" ? "sell" as const : "hold" as const },
    ]));
    expect(classifyStrategyDecisions("valid", "valid", decisions)).toBe("NO VALID SIGNAL");
  });

  it("returns no trade when the timeframes disagree and reports a thin out-of-sample sample", () => {
    const rising = Array.from({ length: 80 }, (_, index) => {
      const base = 1.2 + index * 0.001;
      return { timeMs: index, open: base, high: base + 0.0005, low: base - 0.0002, close: base + 0.0004 };
    });
    let price = 1.3;
    const falling = Array.from({ length: 90 }, (_, index) => {
      const open = price;
      price -= 0.0003 + index * 0.00004;
      const close = price;
      return { timeMs: index, open, high: Math.max(open, close) + 0.00005, low: Math.min(open, close) - 0.00005, close };
    });
    const report = evaluateEarlySignal(rising, falling);
    expect(report.h1.label).toBe("EARLY_BUY");
    expect(report.h4.label).toBe("EARLY_SELL");
    expect(report.disagreement).toBe(true);
    expect(report.label).toBe("NO_TRADE");
    expect(report.ordersEnabled).toBe(false);
    expect(report.confirmedSignal).toBe(false);
    expect(report.history.h1.insufficientOutOfSample).toBe(true);
    expect(report.history.h4.insufficientOutOfSample).toBe(true);
    const flat = Array.from({ length: 40 }, (_, index) => ({ timeMs: index, open: 1.1, high: 1.1, low: 1.1, close: 1.1 }));
    expect(scanEarly(flat).latest.label).toBe("NO_TRADE");
  });
});
