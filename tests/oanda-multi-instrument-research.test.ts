import { describe, expect, it } from "vitest";
import { classifyStrategyDecisions } from "../src/jforex/liveCandles.js";
import { durationMs } from "../src/oanda/candles.js";
import { h1CloseMs, h4CloseMs } from "../src/oanda/h4Alignment.js";
import {
  booksAreIsolated,
  candlesInWindow,
  decisionsBelongToInstrument,
  pairH4ForH1Close,
  pairingUsesFutureH4,
  sharedClockSplit,
} from "../src/oanda/multiInstrumentResearch.js";
import { classifyShadowPolicy } from "../src/oanda/shadowClassifiers.js";

const HOUR = durationMs("H1");
const FOUR = durationMs("H4");

function candle(timeMs: number, close: number) {
  return { timeMs, open: close, high: close, low: close, close };
}

describe("multi-instrument research isolation", () => {
  it("never pairs a future H4 candle with an earlier H1 close", () => {
    const h1Open = Date.UTC(2026, 11, 18, 21, 0, 0);
    const kept = Date.UTC(2026, 11, 18, 16, 0, 0);
    const later = Date.UTC(2026, 11, 18, 20, 0, 0);
    const h4 = [candle(kept, 1.1), candle(later, 1.2)];
    const paired = pairH4ForH1Close(h4, h1Open);
    expect(paired?.timeMs).toBe(kept);
    expect(h4CloseMs(later)).toBeGreaterThan(h1CloseMs(h1Open));
    expect(pairingUsesFutureH4([candle(h1Open, 1.1)], h4)).toBe(false);
  });

  it("keeps an H4 candle whose close equals the H1 close", () => {
    const h1Open = Date.UTC(2026, 11, 18, 11, 0, 0);
    const h4Open = Date.UTC(2026, 11, 18, 8, 0, 0);
    expect(h4CloseMs(h4Open)).toBe(h1CloseMs(h1Open));
    expect(pairH4ForH1Close([candle(h4Open, 1.1)], h1Open)?.timeMs).toBe(h4Open);
  });

  it("keeps each instrument book isolated", () => {
    const eur = {
      instrument: "EUR_USD",
      h1: [candle(Date.UTC(2026, 11, 18, 11, 0, 0), 1.1)],
      h4: [candle(Date.UTC(2026, 11, 18, 8, 0, 0), 1.1)],
    };
    const gbp = {
      instrument: "GBP_USD",
      h1: [candle(Date.UTC(2026, 11, 18, 11, 0, 0), 1.3)],
      h4: [candle(Date.UTC(2026, 11, 18, 8, 0, 0), 1.3)],
    };
    expect(booksAreIsolated([eur, gbp])).toBe(true);
    expect(booksAreIsolated([eur, { ...gbp, instrument: "EUR_USD" }])).toBe(false);
    expect(decisionsBelongToInstrument("EUR_USD", [{ instrument: "EUR_USD" }, { instrument: "EUR_USD" }])).toBe(true);
    expect(decisionsBelongToInstrument("EUR_USD", [{ instrument: "EUR_USD" }, { instrument: "GBP_USD" }])).toBe(false);
  });

  it("uses one chronological split and does not carry bars across the cut", () => {
    const start = Date.UTC(2026, 10, 19, 17, 0, 0);
    const end = Date.UTC(2026, 11, 18, 13, 0, 0);
    const split = sharedClockSplit(start, end, 0.7);
    expect(split.splitMs).toBeGreaterThan(start);
    expect(split.splitMs).toBeLessThan(end);
    const candles = [
      candle(split.splitMs - 2 * HOUR, 1.1),
      candle(split.splitMs - HOUR, 1.1),
      candle(split.splitMs, 1.1),
      candle(split.splitMs + HOUR, 1.1),
    ];
    const inSample = candlesInWindow(candles, split.startMs, split.splitMs, HOUR);
    const outOfSample = candlesInWindow(candles, split.splitMs, split.endMs, HOUR);
    expect(inSample.every((item) => item.timeMs + HOUR <= split.splitMs)).toBe(true);
    expect(outOfSample.every((item) => item.timeMs >= split.splitMs)).toBe(true);
    expect(inSample.some((item) => outOfSample.some((other) => other.timeMs === item.timeMs))).toBe(false);
  });

  it("does not let one instrument's prices change another instrument's policy result", () => {
    const eurDecisions = [
      { strategyId: "EMA_TREND", timeframe: "H1" as const, decision: "sell" as const },
      { strategyId: "EMA_TREND", timeframe: "H4" as const, decision: "sell" as const },
      { strategyId: "MACD", timeframe: "H1" as const, decision: "hold" as const },
    ];
    const gbpDecisions = [
      { strategyId: "EMA_TREND", timeframe: "H1" as const, decision: "buy" as const },
      { strategyId: "MACD", timeframe: "H1" as const, decision: "buy" as const },
    ];
    expect(classifyShadowPolicy("A", eurDecisions)).toBe("hold");
    expect(classifyShadowPolicy("B", gbpDecisions)).toBe("buy");
    expect(classifyShadowPolicy("A", eurDecisions)).toBe("hold");
    expect(classifyStrategyDecisions("valid", "valid", [
      { id: "EMA_TREND", decision: "sell" },
      { id: "EMA_TREND", decision: "sell" },
    ])).toBe("NO VALID SIGNAL");
  });
});
