import { describe, expect, it } from "vitest";
import { DEFAULT_TRADER_SCANNER_RULES } from "../src/trader-scanner/config.ts";
import {
  calibrateTraderScanner,
  chronologicalTraderScannerSplits,
  relativeVolumeAt,
} from "../src/trader-scanner/calibration.ts";
import { evaluateTraderScannerStrategies } from "../src/trader-scanner/evaluate.ts";
import {
  EXPERIMENTAL_TRADER_SCANNER_CONFIG,
  evaluateExperimentalTraderScannerStrategies,
} from "../src/trader-scanner/experimental.ts";
import { createFixtureTraderScannerProvider } from "../src/trader-scanner/provider/fixture.ts";
import { replayTraderScannerHistory } from "../src/trader-scanner/replay.ts";
import { detectBreakout } from "../src/trader-scanner/strategies/breakout.ts";
import { detectBullFlag } from "../src/trader-scanner/strategies/flag.ts";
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

function bullFlagCloses(continuation: boolean): number[] {
  const pole = Array.from({ length: 10 }, (_, index) => 100 + index * (12 / 9));
  return [...flat(15, 100), ...pole, 111.2, 111.4, 111.3, 111.5, continuation ? 112.2 : 111.4];
}

function oversoldCloses(): number[] {
  const down = Array.from({ length: 29 }, (_, index) => 100 - index * 1.4);
  const lastDown = down[down.length - 1] ?? 60;
  return [...down, lastDown + 1.2];
}

describe("trader scanner calibration", () => {
  it("preserves baseline production rules and isolates the experimental filter", () => {
    expect(DEFAULT_TRADER_SCANNER_RULES).toEqual({
      minDailyBars: 30,
      breakoutLookback: 20,
      breakoutRelativeVolume: 1.5,
      flagPoleBars: 10,
      flagBars: 5,
      flagMinImpulsePct: 8,
      flagMaxRangePct: 6,
      flagMaxRetracePct: 50,
      rsiPeriod: 14,
      rsiOversold: 30,
      staleDailyMaxAgeMs: 4 * 24 * 60 * 60 * 1000,
      staleQuoteMaxAgeMs: 15_000,
      includeEtfs: false,
    });
    expect(EXPERIMENTAL_TRADER_SCANNER_CONFIG.productionPromoted).toBe(false);
    expect(EXPERIMENTAL_TRADER_SCANNER_CONFIG.flagRequireContinuation).toBe(true);
    expect(EXPERIMENTAL_TRADER_SCANNER_CONFIG.bounceRequireVolumeConfirmation).toBe(false);

    const unconfirmed = series("AAPL", bullFlagCloses(false));
    const baseline = detectBullFlag(unconfirmed, DEFAULT_TRADER_SCANNER_RULES);
    expect(baseline.matched).toBe(true);
    const experimental = evaluateExperimentalTraderScannerStrategies(unconfirmed).find((item) => item.setupType === "bull_flag");
    expect(experimental?.baselineMatched).toBe(true);
    expect(experimental?.matched).toBe(false);
    expect(experimental?.rejectionReason).toBe("continuation_unconfirmed");
    expect(evaluateTraderScannerStrategies(unconfirmed).find((item) => item.setupType === "bull_flag")?.matched).toBe(true);

    const confirmed = series("AAPL", bullFlagCloses(true));
    expect(detectBullFlag(confirmed, DEFAULT_TRADER_SCANNER_RULES).matched).toBe(true);
    expect(evaluateExperimentalTraderScannerStrategies(confirmed).find((item) => item.setupType === "bull_flag")?.matched).toBe(true);
  });

  it("splits timestamps chronologically and keeps replay free of look-ahead", () => {
    const stamps = ["2026-01-02T05:00:00.000Z", "2026-01-03T05:00:00.000Z", "2026-01-04T05:00:00.000Z", "2026-01-05T05:00:00.000Z"];
    const splits = chronologicalTraderScannerSplits(stamps);
    expect(splits.trainEndUtc).toBe("2026-01-03T05:00:00.000Z");
    expect(splits.validationEndUtc).toBe("2026-01-04T05:00:00.000Z");
    expect(splits.splitFor("2026-01-02T05:00:00.000Z")).toBe("train");
    expect(splits.splitFor("2026-01-04T05:00:00.000Z")).toBe("validation");
    expect(splits.splitFor("2026-01-05T05:00:00.000Z")).toBe("test");

    const candles = series("AAPL", [...flat(30, 99), 103], (index) => index === 30 ? { high: 103.4, volume: 2_000 } : { high: 100 });
    const earlier = candles.slice(0, -1);
    const replayEarlier = replayTraderScannerHistory({
      symbol: "AAPL",
      exchange: "NASDAQ",
      candles: earlier,
      provider: "fixture",
      feed: "fixture",
    });
    expect(replayEarlier.lookAheadUsed).toBe(false);
    expect(replayEarlier.detections.filter((item) => item.setupType === "breakout")).toEqual([]);
    const first = evaluateExperimentalTraderScannerStrategies(earlier);
    const second = evaluateExperimentalTraderScannerStrategies(earlier);
    expect(first).toEqual(second);
  });

  it("calculates relative volume, flag impulse, RSI reversal, and invalidation", () => {
    const breakout = series("AAPL", [...flat(30, 99), 103], (index) => index === 30 ? { high: 103.4, volume: 2_000 } : { high: 100, volume: 1_000 });
    expect(relativeVolumeAt(breakout, breakout.length - 1)).toBe(2);
    const detected = detectBreakout(breakout, DEFAULT_TRADER_SCANNER_RULES);
    expect(detected.matched).toBe(true);
    if (detected.matched) expect(detected.invalidationLevel).toBe(100);

    const weak = detectBullFlag(series("AAPL", [...flat(25, 100), 100.4, 100.5, 100.3, 100.6, 101]), DEFAULT_TRADER_SCANNER_RULES);
    expect(weak).toEqual({ matched: false, reason: "impulse_too_weak" });
    const wide = series("AAPL", bullFlagCloses(true), (index) => index >= 25 ? { high: 120, low: 100 } : {});
    expect(detectBullFlag(wide, DEFAULT_TRADER_SCANNER_RULES)).toEqual({ matched: false, reason: "flag_range_invalid" });

    const bounce = detectOversoldBounce(series("AAPL", oversoldCloses(), (index, close) => ({ open: close - 0.3 })), DEFAULT_TRADER_SCANNER_RULES);
    expect(bounce.matched).toBe(true);
    const falling = series("AAPL", [...oversoldCloses().slice(0, -1), (oversoldCloses().at(-2) ?? 60) - 1.2]);
    expect(detectOversoldBounce(falling, DEFAULT_TRADER_SCANNER_RULES)).toEqual({ matched: false, reason: "falling_without_reversal" });
  });

  it("records invalidated outcomes and rejects short, stale, and incomplete history", async () => {
    const confirmed = series("AAPL", bullFlagCloses(true));
    const lastStamp = Date.parse(confirmed[confirmed.length - 1]?.timestampUtc ?? "2026-12-18T21:00:00.000Z");
    const invalidated = [
      ...confirmed,
      ...Array.from({ length: 6 }, (_, offset) => ({
        symbol: "AAPL",
        timestampUtc: new Date(lastStamp + (offset + 1) * DAY).toISOString(),
        open: 100,
        high: 100.2,
        low: 99.8,
        close: 100,
        volume: 1_000,
        completion: "complete" as const,
      })),
    ];
    const replay = replayTraderScannerHistory({
      symbol: "AAPL",
      exchange: "NASDAQ",
      candles: invalidated,
      provider: "fixture",
      feed: "fixture",
    });
    expect(replay.detections.some((item) => item.setupType === "bull_flag" && item.outcome === "invalidated")).toBe(true);

    const short = series("AAPL", flat(10, 100));
    const stale = confirmed.map((item, index, all) => (
      index === all.length - 1 ? { ...item, timestampUtc: "2026-11-01T21:00:00.000Z" } : item
    ));
    const incomplete = confirmed.map((item, index, all) => (
      index === all.length - 1 ? { ...item, completion: "incomplete" as const } : item
    ));
    const provider = createFixtureTraderScannerProvider({
      candles: { AAPL: short, MSFT: stale, NVDA: incomplete, AMZN: confirmed },
    });
    const calibration = await calibrateTraderScanner({ provider, nowMs: NOW });
    expect(calibration.sample.symbols).toBe(1);
    expect(calibration.experimental.productionPromoted).toBe(false);
    expect(calibration.lookAheadUsed).toBe(false);
    expect(calibration.strategies.find((item) => item.setupType === "bull_flag")?.baselineCurrentMatches).toBe(1);

    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-scanner",
      search: new URLSearchParams("symbol=AMZN"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
      traderScannerProvider: createFixtureTraderScannerProvider({ candles: { AMZN: confirmed } }),
      traderScannerAllowNetwork: false,
    });
    const body = JSON.parse(response.body) as {
      results: unknown[];
      calibration: { experimental: { productionPromoted: boolean; status: string }; status: string };
      ordersEnabled: boolean;
    };
    expect(body.calibration.experimental.productionPromoted).toBe(false);
    expect(body.calibration.experimental.status).toBe("isolated_not_promoted");
    expect(body.calibration.status).toBe("available");
    expect(body.ordersEnabled).toBe(false);
  });
});
