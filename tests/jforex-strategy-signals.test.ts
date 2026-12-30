import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findStrategy } from "../src/backtest/strategies.js";
import type { StrategyBar } from "../src/backtest/types.js";
import { classifyStrategyDecisions, validateClosedBarStructure, type LiveCandle } from "../src/jforex/liveCandles.js";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);

function bar(overrides: Partial<StrategyBar>): StrategyBar {
  return {
    index: 2,
    timeMs: NOW - HOUR,
    open: 1.1,
    high: 1.1002,
    low: 1.0998,
    close: 1.1,
    ema20: null,
    ema50: null,
    ema200: null,
    previousEma20: null,
    previousEma50: null,
    previousEma200: null,
    rsi14: null,
    previousRsi14: null,
    macd: null,
    macdSignal: null,
    previousMacd: null,
    previousMacdSignal: null,
    previousClose: null,
    ...overrides,
  };
}

function series(count: number): LiveCandle[] {
  return Array.from({ length: count }, (_, index) => {
    const price = 1.1 + index * 0.00001;
    return {
      timeMs: NOW - (count - index) * HOUR,
      open: price,
      high: price + 0.0002,
      low: price - 0.0002,
      close: price,
      volume: 1,
    };
  });
}

describe("deterministic strategy transitions", () => {
  it("accepts a genuine EMA cross and leaves a standing stack as hold", () => {
    const crossover = findStrategy("EMA_CROSSOVER");
    const trend = findStrategy("EMA_TREND");
    const transition = findStrategy("EMA_TREND", 30, 70, "transition");
    const bullishCross = bar({
      previousEma20: 1.0,
      previousEma50: 1.1,
      ema20: 1.2,
      ema50: 1.1,
    });
    const bearishCross = bar({
      previousEma20: 1.2,
      previousEma50: 1.1,
      ema20: 1.0,
      ema50: 1.1,
    });
    expect(crossover.onBar(bullishCross, "flat")).toBe("buy");
    expect(crossover.onBar(bearishCross, "flat")).toBe("sell");

    const standingBear = bar({
      ema20: 1.0,
      ema50: 1.1,
      ema200: 1.2,
      previousEma20: 1.0,
      previousEma50: 1.1,
      previousEma200: 1.2,
      previousClose: 0.9,
      close: 0.9,
    });
    const standingBull = bar({
      ema20: 1.2,
      ema50: 1.1,
      ema200: 1.0,
      previousEma20: 1.2,
      previousEma50: 1.1,
      previousEma200: 1.0,
      previousClose: 1.3,
      close: 1.3,
    });
    expect(crossover.onBar(standingBear, "flat")).toBe("hold");
    expect(crossover.onBar(standingBull, "flat")).toBe("hold");
    expect(trend.onBar(standingBear, "flat")).toBe("sell");
    expect(trend.onBar(standingBull, "flat")).toBe("buy");
    expect(transition.onBar(standingBear, "flat")).toBe("hold");
    expect(transition.onBar(standingBull, "flat")).toBe("hold");
  });

  it("keeps disagreement, a lone trend state, and bad candles non-actionable", () => {
    expect(classifyStrategyDecisions("valid", "valid", [
      { id: "EMA_CROSSOVER", decision: "buy" },
      { id: "EMA_CROSSOVER", decision: "sell" },
    ])).toBe("STRATEGY DISAGREEMENT");
    expect(classifyStrategyDecisions("valid", "valid", [
      { id: "EMA_TREND", decision: "sell" },
      { id: "EMA_CROSSOVER", decision: "hold" },
      { id: "RSI", decision: "hold" },
    ])).toBe("NO VALID SIGNAL");
    expect(classifyStrategyDecisions("valid", "valid", [
      { id: "EMA_TREND", decision: "sell" },
      { id: "EMA_TREND", decision: "sell" },
    ])).toBe("NO VALID SIGNAL");
    expect(classifyStrategyDecisions("stale", "valid", [])).toBe("INSUFFICIENT DATA");
    expect(classifyStrategyDecisions("valid", "missing_bars", [])).toBe("INSUFFICIENT DATA");

    const candles = series(210);
    const broken = candles.map((candle, index) => index === 20 ? { ...candle, high: candle.low - 0.01 } : candle);
    expect(validateClosedBarStructure(broken, HOUR, NOW).status).toBe("incomplete");
    const forming = [...candles, { ...candles[0]!, timeMs: NOW }];
    expect(validateClosedBarStructure(forming, HOUR, NOW).status).toBe("forming_bar");
  });
});

describe("execution isolation", () => {
  it("keeps TypeScript sources away from the armed broker submit path", () => {
    const offenders: string[] = [];
    walk("src", offenders);
    expect(offenders).toEqual([]);
  });
});

function walk(directory: string, offenders: string[]): void {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) {
      walk(path, offenders);
      continue;
    }
    if (!path.endsWith(".ts")) {
      continue;
    }
    if (path.replace(/\\/g, "/").includes("/trader-paperbroker/")) {
      continue;
    }
    const text = readFileSync(path, "utf8");
    if (text.includes(".submitOrder(") || text.includes("JForexArmedSubmit") || text.includes("executionReachable(")) {
      offenders.push(path);
    }
  }
}
