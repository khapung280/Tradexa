import { describe, expect, it } from "vitest";
import { DEFAULT_TRADER_SCANNER_RULES } from "../src/trader-scanner/config.ts";
import { evaluateTraderScannerStrategies } from "../src/trader-scanner/evaluate.ts";
import { createFixtureTraderScannerProvider } from "../src/trader-scanner/provider/fixture.ts";
import { replayTraderScannerHistory } from "../src/trader-scanner/replay.ts";
import { runTraderScanner } from "../src/trader-scanner/scan.ts";
import { scoreTraderScannerConditions } from "../src/trader-scanner/scoring.ts";
import { detectBreakout } from "../src/trader-scanner/strategies/breakout.ts";
import { detectBearFlag, detectBullFlag } from "../src/trader-scanner/strategies/flag.ts";
import { detectOversoldBounce } from "../src/trader-scanner/strategies/oversoldBounce.ts";
import type { TraderScannerCandle } from "../src/trader-scanner/types.ts";
import { handleDashboardRequest } from "../src/web/api.ts";

const NOW = Date.parse("2026-12-18T22:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function candle(symbol: string, index: number, count: number, close: number, extras: Partial<TraderScannerCandle> = {}): TraderScannerCandle {
  const open = extras.open ?? close;
  return {
    symbol,
    timestampUtc: new Date(Date.parse("2026-12-18T21:00:00.000Z") - (count - 1 - index) * DAY).toISOString(),
    open,
    high: extras.high ?? Math.max(open, close) + 0.2,
    low: extras.low ?? Math.min(open, close) - 0.2,
    close,
    volume: extras.volume === undefined ? 1_000 : extras.volume,
    completion: extras.completion ?? "complete",
  };
}

function series(symbol: string, closes: readonly number[], mutate?: (index: number, close: number) => Partial<TraderScannerCandle>): TraderScannerCandle[] {
  return closes.map((close, index) => candle(symbol, index, closes.length, close, mutate?.(index, close) ?? {}));
}

function flat(count: number, close = 100): number[] {
  return Array.from({ length: count }, () => close);
}

function breakoutCloses(): number[] {
  return [...flat(30, 99), 103];
}

function bullFlagCloses(): number[] {
  const pole = Array.from({ length: 10 }, (_, index) => 100 + index * (12 / 9));
  return [...flat(15, 100), ...pole, 111.2, 111.4, 111.3, 111.5, 112.2];
}

function bearFlagCloses(): number[] {
  const pole = Array.from({ length: 10 }, (_, index) => 100 - index * (12 / 9));
  return [...flat(15, 100), ...pole, 88.8, 88.6, 88.7, 88.5, 87.8];
}

function oversoldCloses(bounce: boolean): number[] {
  const down = Array.from({ length: 29 }, (_, index) => 100 - index * 1.4);
  const lastDown = down[down.length - 1] ?? 60;
  return [...down, bounce ? lastDown + 1.2 : lastDown - 1.2];
}

function breakoutSeries(): TraderScannerCandle[] {
  return series("AAPL", breakoutCloses(), (index, _close) => index === breakoutCloses().length - 1 ? { high: 103.4, volume: 2_000 } : { high: 100 });
}

describe("trader scanner detection validation", () => {
  it("accepts a valid breakout and rejects a false breakout", () => {
    const confirmed = detectBreakout(breakoutSeries(), DEFAULT_TRADER_SCANNER_RULES);
    expect(confirmed.matched).toBe(true);
    if (confirmed.matched) {
      expect(confirmed.invalidationLevel).toBe(100);
      expect(confirmed.setupScore).toBe(100);
    }
    const fake = series("AAPL", [...flat(30, 99), 99.5], (index) => index === 30 ? { high: 103, volume: 2_000 } : { high: 100 });
    expect(detectBreakout(fake, DEFAULT_TRADER_SCANNER_RULES)).toEqual({ matched: false, reason: "false_breakout" });
    const explained = evaluateTraderScannerStrategies(fake).find((item) => item.setupType === "breakout");
    expect(explained?.matched).toBe(false);
    expect(explained?.rejectionReason).toBe("false_breakout");
    expect(explained?.invalidationLevel).toBe(100);
    expect(explained?.conditionsMissing.some((item) => item.includes("strictly above resistance"))).toBe(true);
  });

  it("accepts valid flags and rejects a false flag pattern", () => {
    const bull = detectBullFlag(series("AAPL", bullFlagCloses()), DEFAULT_TRADER_SCANNER_RULES);
    const bear = detectBearFlag(series("JPM", bearFlagCloses()), DEFAULT_TRADER_SCANNER_RULES);
    expect(bull.matched).toBe(true);
    expect(bear.matched).toBe(true);
    if (bull.matched) {
      expect(bull.invalidationLevel).toBe(111);
      expect(bull.conditionsMissing).toEqual([]);
    }
    if (bear.matched) {
      expect(bear.invalidationLevel).toBe(89);
      expect(bear.conditionsMissing).toEqual([]);
    }
    const weakImpulse = detectBullFlag(series("AAPL", [...flat(25, 100), 100.4, 100.5, 100.3, 100.6, 101]), DEFAULT_TRADER_SCANNER_RULES);
    expect(weakImpulse).toEqual({ matched: false, reason: "impulse_too_weak" });
    const wideRange = series("AAPL", bullFlagCloses(), (index) => index >= 25 ? { high: 120, low: 100 } : {});
    expect(detectBullFlag(wideRange, DEFAULT_TRADER_SCANNER_RULES)).toEqual({ matched: false, reason: "flag_range_invalid" });
    const bearWeak = detectBearFlag(series("JPM", flat(30, 100)), DEFAULT_TRADER_SCANNER_RULES);
    expect(bearWeak.matched).toBe(false);
  });

  it("accepts an oversold bounce and rejects an RSI-only signal", () => {
    const bounce = detectOversoldBounce(series("AAPL", oversoldCloses(true), (index, close) => ({ open: close - 0.3 })), DEFAULT_TRADER_SCANNER_RULES);
    expect(bounce.matched).toBe(true);
    if (bounce.matched) {
      expect(bounce.invalidationLevel).toBeGreaterThan(0);
      expect(bounce.conditionsSatisfied.some((item) => item.includes("RSI threshold cross alone"))).toBe(true);
    }
    const falling = series("AAPL", oversoldCloses(false));
    expect(detectOversoldBounce(falling, DEFAULT_TRADER_SCANNER_RULES)).toEqual({ matched: false, reason: "falling_without_reversal" });
    const explained = evaluateTraderScannerStrategies(falling).find((item) => item.setupType === "oversold_bounce");
    expect(explained?.rejectionReason).toBe("falling_without_reversal");
    expect(explained?.conditionsSatisfied.some((item) => item.includes("RSI(14)"))).toBe(true);
    expect(explained?.conditionsMissing.some((item) => item.includes("strictly above the previous"))).toBe(true);
  });

  it("keeps historical replay free of look-ahead bias", () => {
    const candles = breakoutSeries();
    const earlier = candles.slice(0, -1);
    const replayEarlier = replayTraderScannerHistory({
      symbol: "AAPL",
      exchange: "NASDAQ",
      candles: earlier,
      provider: "fixture",
      feed: "fixture",
    });
    expect(replayEarlier.lookAheadUsed).toBe(false);
    expect(replayEarlier.evaluatedCloses).toBeGreaterThan(0);
    expect(replayEarlier.detections.filter((item) => item.setupType === "breakout")).toEqual([]);
    const replayFull = replayTraderScannerHistory({
      symbol: "AAPL",
      exchange: "NASDAQ",
      candles,
      provider: "fixture",
      feed: "fixture",
    });
    const breakout = replayFull.detections.find((item) => item.setupType === "breakout");
    expect(breakout?.detectionTimestampUtc).toBe(candles[candles.length - 1]?.timestampUtc);
    expect(breakout?.outcome).toBe("insufficient_followthrough");
    const mutatedFuture = [...earlier, { ...candles[candles.length - 1]!, close: 90, high: 100, low: 89.8, open: 99 }];
    const replayMutated = replayTraderScannerHistory({
      symbol: "AAPL",
      exchange: "NASDAQ",
      candles: mutatedFuture,
      provider: "fixture",
      feed: "fixture",
    });
    expect(replayMutated.detections.filter((item) => item.detectionTimestampUtc === earlier[earlier.length - 1]?.timestampUtc && item.setupType === "breakout")).toEqual([]);
    const prefixEval = evaluateTraderScannerStrategies(earlier).find((item) => item.setupType === "breakout");
    expect(prefixEval?.matched).toBe(false);
  });

  it("rejects incomplete candles, stale data, missing volume, and short history", async () => {
    const incomplete = series("AAPL", breakoutCloses(), (index) => index === breakoutCloses().length - 1 ? { high: 103.4, volume: 2_000, completion: "incomplete" } : { high: 100 });
    const stale = breakoutSeries().map((item, index, all) => (
      index === all.length - 1 ? { ...item, timestampUtc: "2026-11-01T21:00:00.000Z" } : item
    ));
    const missingVolume = series("AAPL", breakoutCloses(), (index) => index === breakoutCloses().length - 1 ? { high: 103.4, volume: null } : { high: 100 });
    const short = series("AAPL", flat(10, 100));
    const provider = createFixtureTraderScannerProvider({
      candles: { AAPL: incomplete, MSFT: stale, NVDA: missingVolume, AMZN: short },
    });
    const scan = await runTraderScanner({ provider, nowMs: NOW });
    const codes = scan.issues.map((item) => `${item.symbol}:${item.code}`);
    expect(codes).toEqual(expect.arrayContaining(["AAPL:incomplete_candle", "MSFT:stale_data", "NVDA:missing_volume", "AMZN:insufficient_history"]));
    expect(scan.results).toEqual([]);
    expect(detectBreakout(missingVolume, DEFAULT_TRADER_SCANNER_RULES)).toEqual({ matched: false, reason: "missing_volume" });
    expect(detectBreakout(short, DEFAULT_TRADER_SCANNER_RULES)).toEqual({ matched: false, reason: "insufficient_history" });
    const bounceMissingVolume = detectOversoldBounce(
      series("AAPL", oversoldCloses(true), (index, close) => index === oversoldCloses(true).length - 1 ? { open: close - 0.3, volume: null } : { open: close - 0.3 }),
      DEFAULT_TRADER_SCANNER_RULES,
    );
    expect(bounceMissingVolume.matched).toBe(true);
    if (bounceMissingVolume.matched) {
      expect(bounceMissingVolume.limitations.some((item) => item.includes("Volume was missing"))).toBe(true);
    }
    const replayIncomplete = replayTraderScannerHistory({
      symbol: "AAPL",
      exchange: "NASDAQ",
      candles: incomplete,
      provider: "fixture",
      feed: "fixture",
    });
    expect(replayIncomplete.evaluatedCloses).toBe(incomplete.length - DEFAULT_TRADER_SCANNER_RULES.minDailyBars);
    expect(replayIncomplete.detections.every((item) => item.detectionTimestampUtc !== incomplete[incomplete.length - 1]?.timestampUtc)).toBe(true);
  });

  it("scores deterministically and records strategy counts on the scan", async () => {
    const candles = breakoutSeries();
    const first = evaluateTraderScannerStrategies(candles);
    const second = evaluateTraderScannerStrategies(candles);
    expect(first).toEqual(second);
    const scored = scoreTraderScannerConditions(
      [{ id: "a", label: "A", weight: 20 }, { id: "b", label: "B", weight: 30 }],
      new Set(["a"]),
    );
    expect(scored.setupScore).toBe(40);
    const provider = createFixtureTraderScannerProvider({ candles: { AAPL: candles } });
    const scan = await runTraderScanner({ provider, nowMs: NOW, symbol: "AAPL" });
    expect(scan.evaluations).toHaveLength(4);
    expect(scan.strategyCounts).toHaveLength(4);
    expect(scan.strategyCounts.find((item) => item.setupType === "breakout")?.matched).toBe(1);
    expect(scan.results[0]?.scoreNote).toContain("not a probability of profit");
    expect(scan.ordersEnabled).toBe(false);
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-scanner",
      search: new URLSearchParams("symbol=AAPL"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
      traderScannerProvider: provider,
      traderScannerAllowNetwork: false,
    });
    const body = JSON.parse(response.body) as {
      strategyCounts: Array<{ setupType: string; scanned: number }>;
      evaluations: Array<{ setupType: string; matched: boolean }>;
      latestCompletedCandleUtc: string | null;
      feed: string | null;
    };
    expect(body.strategyCounts).toHaveLength(4);
    expect(body.evaluations).toHaveLength(4);
    expect(body.latestCompletedCandleUtc).toBe(candles[candles.length - 1]?.timestampUtc);
    expect(body.feed).toBe("fixture");
  });
});
