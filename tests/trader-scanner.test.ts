import { describe, expect, it } from "vitest";
import { quoteFreshness } from "../src/trader-scanner/candles.ts";
import { DEFAULT_TRADER_SCANNER_RULES } from "../src/trader-scanner/config.ts";
import { createFixtureTraderScannerProvider } from "../src/trader-scanner/provider/fixture.ts";
import { selectTraderScannerProvider } from "../src/trader-scanner/provider/select.ts";
import { traderScannerAlpacaUrlAllowed } from "../src/trader-scanner/provider/alpaca.ts";
import { runTraderScanner } from "../src/trader-scanner/scan.ts";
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
  return [...flat(29, 99), 103];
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

describe("trader scanner strategies", () => {
  it("detects a confirmed breakout and rejects a false breakout", () => {
    const confirmed = series("AAPL", breakoutCloses(), (index) => index === 29 ? { high: 103.4, volume: 2_000 } : { high: 100 });
    const detected = detectBreakout(confirmed, DEFAULT_TRADER_SCANNER_RULES);
    expect(detected.matched).toBe(true);
    if (detected.matched) {
      expect(detected.detectionPrice).toBe(103);
      expect(detected.invalidationLevel).toBe(100);
      expect(detected.setupScore).toBe(100);
    }
    const fake = series("AAPL", [...flat(29, 99), 99.5], (index) => index === 29 ? { high: 103, volume: 2_000 } : { high: 100 });
    expect(detectBreakout(fake, DEFAULT_TRADER_SCANNER_RULES)).toEqual({ matched: false, reason: "false_breakout" });
  });

  it("detects bull flag and bear flag setups", () => {
    const bull = detectBullFlag(series("AAPL", bullFlagCloses()), DEFAULT_TRADER_SCANNER_RULES);
    const bear = detectBearFlag(series("JPM", bearFlagCloses()), DEFAULT_TRADER_SCANNER_RULES);
    expect(bull.matched).toBe(true);
    expect(bear.matched).toBe(true);
    if (bull.matched) expect(bull.direction).toBe("bullish");
    if (bear.matched) expect(bear.direction).toBe("bearish");
    expect(detectBullFlag(series("AAPL", flat(30, 100)), DEFAULT_TRADER_SCANNER_RULES).matched).toBe(false);
  });

  it("detects an oversold bounce and rejects RSI without reversal", () => {
    const bounce = detectOversoldBounce(series("AAPL", oversoldCloses(true), (index, close) => ({ open: close - 0.3 })), DEFAULT_TRADER_SCANNER_RULES);
    expect(bounce.matched).toBe(true);
    const falling = detectOversoldBounce(series("AAPL", oversoldCloses(false)), DEFAULT_TRADER_SCANNER_RULES);
    expect(falling).toEqual({ matched: false, reason: "falling_without_reversal" });
  });

  it("rejects incomplete candles, stale data, missing volume, and short history", async () => {
    const incomplete = series("AAPL", breakoutCloses(), (index) => index === 29 ? { high: 103.4, volume: 2_000, completion: "incomplete" } : { high: 100 });
    const stale = series("AAPL", breakoutCloses(), (index) => index === 29 ? { high: 103.4, volume: 2_000 } : { high: 100 }).map((item, index, all) => (
      index === all.length - 1 ? { ...item, timestampUtc: "2026-11-01T21:00:00.000Z" } : item
    ));
    const missingVolume = series("AAPL", breakoutCloses(), (index) => index === 29 ? { high: 103.4, volume: null } : { high: 100 });
    const short = series("AAPL", flat(10, 100));
    const provider = createFixtureTraderScannerProvider({
      candles: { AAPL: incomplete, MSFT: stale, NVDA: missingVolume, AMZN: short },
    });
    const scan = await runTraderScanner({ provider, nowMs: NOW, symbol: null });
    const codes = scan.issues.map((item) => `${item.symbol}:${item.code}`);
    expect(codes).toEqual(expect.arrayContaining(["AAPL:incomplete_candle", "MSFT:stale_data", "NVDA:missing_volume", "AMZN:insufficient_history"]));
    expect(scan.results).toEqual([]);
    expect(scan.ordersEnabled).toBe(false);
  });

  it("rejects a stale quote, invalid symbols, and keeps scores consistent", async () => {
    const candles = series("AAPL", breakoutCloses(), (index) => index === 29 ? { high: 103.4, volume: 2_000 } : { high: 100 });
    const staleQuote = createFixtureTraderScannerProvider({
      candles: { AAPL: candles },
      quotes: { AAPL: { symbol: "AAPL", lastPrice: 103, timestampUtc: "2026-12-18T21:00:00.000Z", freshness: "stale" } },
    });
    const stale = await runTraderScanner({ provider: staleQuote, nowMs: NOW, quoteClockMs: () => NOW, symbol: "AAPL" });
    expect(stale.issues.map((item) => item.code)).toContain("stale_quote");
    expect(stale.results).toHaveLength(1);
    expect(stale.results[0]?.freshness).toBe("stale");

    const receiptMs = NOW + 5_000;
    const laterThanScan = createFixtureTraderScannerProvider({
      candles: { AAPL: candles },
      quotes: { AAPL: { symbol: "AAPL", lastPrice: 103, timestampUtc: new Date(NOW + 2_000).toISOString(), freshness: "fresh" } },
    });
    const laterScan = await runTraderScanner({
      provider: laterThanScan,
      nowMs: NOW,
      quoteClockMs: () => receiptMs,
      symbol: "AAPL",
    });
    expect(laterScan.issues.map((item) => item.code)).not.toContain("stale_quote");
    expect(laterScan.results[0]?.freshness).toBe("fresh");
    expect(laterScan.evaluations.find((item) => item.setupType === "breakout")?.matched).toBe(true);
    expect(quoteFreshness({ symbol: "AAPL", lastPrice: 103, timestampUtc: new Date(NOW + 2_000).toISOString(), freshness: "fresh" }, receiptMs, 15_000)).toBe("fresh");

    const withinFifteen = { symbol: "AAPL", lastPrice: 103, timestampUtc: new Date(receiptMs - 14_000).toISOString(), freshness: "fresh" as const };
    const withinScan = await runTraderScanner({
      provider: createFixtureTraderScannerProvider({ candles: { AAPL: candles }, quotes: { AAPL: withinFifteen } }),
      nowMs: NOW,
      quoteClockMs: () => receiptMs,
      symbol: "AAPL",
    });
    expect(withinScan.issues.map((item) => item.code)).not.toContain("stale_quote");
    expect(withinScan.results[0]?.freshness).toBe("fresh");
    expect(quoteFreshness(withinFifteen, receiptMs, DEFAULT_TRADER_SCANNER_RULES.staleQuoteMaxAgeMs)).toBe("fresh");

    const olderThanFifteen = { symbol: "AAPL", lastPrice: 103, timestampUtc: new Date(receiptMs - 15_001).toISOString(), freshness: "stale" as const };
    const olderScan = await runTraderScanner({
      provider: createFixtureTraderScannerProvider({ candles: { AAPL: candles }, quotes: { AAPL: olderThanFifteen } }),
      nowMs: NOW,
      quoteClockMs: () => receiptMs,
      symbol: "AAPL",
    });
    expect(olderScan.issues.map((item) => item.code)).toContain("stale_quote");
    expect(olderScan.results[0]?.freshness).toBe("stale");
    expect(olderScan.evaluations.every((item) => item.rejectionReason !== null || item.matched)).toBe(true);
    expect(quoteFreshness(olderThanFifteen, receiptMs, DEFAULT_TRADER_SCANNER_RULES.staleQuoteMaxAgeMs)).toBe("stale");

    const invalidQuote = { symbol: "AAPL", lastPrice: 103, timestampUtc: "not-a-timestamp", freshness: "unknown" as const };
    const invalidScan = await runTraderScanner({
      provider: createFixtureTraderScannerProvider({ candles: { AAPL: candles }, quotes: { AAPL: invalidQuote } }),
      nowMs: NOW,
      quoteClockMs: () => receiptMs,
      symbol: "AAPL",
    });
    expect(invalidScan.issues.map((item) => item.code)).toContain("stale_quote");
    expect(invalidScan.results[0]?.freshness).not.toBe("fresh");
    expect(quoteFreshness(invalidQuote, receiptMs, DEFAULT_TRADER_SCANNER_RULES.staleQuoteMaxAgeMs)).toBe("unknown");

    const futureQuote = { symbol: "AAPL", lastPrice: 103, timestampUtc: new Date(receiptMs + 1_000).toISOString(), freshness: "stale" as const };
    const futureScan = await runTraderScanner({
      provider: createFixtureTraderScannerProvider({ candles: { AAPL: candles }, quotes: { AAPL: futureQuote } }),
      nowMs: NOW,
      quoteClockMs: () => receiptMs,
      symbol: "AAPL",
    });
    expect(futureScan.issues.map((item) => item.code)).toContain("stale_quote");
    expect(futureScan.results[0]?.freshness).toBe("stale");
    expect(quoteFreshness(futureQuote, receiptMs, DEFAULT_TRADER_SCANNER_RULES.staleQuoteMaxAgeMs)).toBe("stale");
    expect(laterScan.evaluations.map((item) => item.rejectionReason)).toEqual(futureScan.evaluations.map((item) => item.rejectionReason));

    const provider = createFixtureTraderScannerProvider({ candles: { AAPL: candles } });
    const invalid = await runTraderScanner({ provider, nowMs: NOW, symbol: "???" });
    expect(invalid.issues.map((item) => item.code)).toContain("invalid_symbol");
    const first = await runTraderScanner({ provider, nowMs: NOW, symbol: "AAPL", setupType: "breakout" });
    const second = await runTraderScanner({ provider, nowMs: NOW, symbol: "AAPL", setupType: "breakout" });
    expect(first.results).toHaveLength(1);
    expect(first.results[0]?.setupScore).toBe(second.results[0]?.setupScore);
    expect(first.results[0]?.scoreNote).toContain("not a probability of profit");
    expect(first.results[0]?.recommendation).toBe("none");
    const keys = first.results.map((item) => `${item.symbol}|${item.setupType}|${item.latestCompletedCandleUtc}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("does not treat an unconfigured provider as live market data", async () => {
    const provider = selectTraderScannerProvider({ env: {}, allowNetwork: true });
    expect(provider.describe().available).toBe(false);
    expect(provider.describe().fullMarketCoverage).toBe(false);
    const scan = await runTraderScanner({ provider, nowMs: NOW });
    expect(scan.results).toEqual([]);
    expect(scan.issues.map((item) => item.code)).toContain("provider_unavailable");
    expect(traderScannerAlpacaUrlAllowed("https://data.alpaca.markets/v2/stocks/AAPL/bars?timeframe=1Day&feed=iex")).toBe(true);
    expect(traderScannerAlpacaUrlAllowed("https://data.alpaca.markets/v2/stocks/bars?symbols=AAPL,JPM&timeframe=1Day&feed=iex")).toBe(true);
    expect(traderScannerAlpacaUrlAllowed("https://api.alpaca.markets/v2/stocks/AAPL/bars?timeframe=1Day&feed=iex")).toBe(false);
    expect(traderScannerAlpacaUrlAllowed("https://data.alpaca.markets/v2/stocks/SPY/bars?timeframe=1Day&feed=iex")).toBe(false);
    expect(scan.providerReason).toBe("stock_data_disabled");
    expect(scan.feed).toBeNull();
    expect(scan.freshness).toBe("unavailable");
  });

  it("exposes a read-only dashboard route and keeps execution closed", async () => {
    const candles = series("AAPL", breakoutCloses(), (index) => index === 29 ? { high: 103.4, volume: 2_000 } : { high: 100 });
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-scanner",
      search: new URLSearchParams("exchange=NASDAQ&setup=breakout&symbol=AAPL"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
      traderScannerProvider: createFixtureTraderScannerProvider({ candles: { AAPL: candles } }),
      traderScannerAllowNetwork: false,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as {
      results: Array<{ symbol: string; setupType: string }>;
      ordersEnabled: boolean;
      executionAvailable: boolean;
      feed: string | null;
      symbolsScanned: number;
      validSetups: number;
      credentialSource: string;
    };
    expect(body.results[0]?.symbol).toBe("AAPL");
    expect(body.results[0]?.setupType).toBe("breakout");
    expect(body.ordersEnabled).toBe(false);
    expect(body.executionAvailable).toBe(false);
    expect(body.feed).toBe("fixture");
    expect(body.credentialSource).toBe("paper");
    expect(body.symbolsScanned).toBe(1);
    expect(body.validSetups).toBe(1);
    expect(DEFAULT_TRADER_SCANNER_RULES.staleQuoteMaxAgeMs).toBe(15_000);
    const posted = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-scanner",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(posted.status).toBe(405);
  });
});
