import { describe, expect, it } from "vitest";
import { DEFAULT_TRADER_SCANNER_RULES } from "../src/trader-scanner/config.ts";
import { evaluateExperimentalTraderScannerStrategies } from "../src/trader-scanner/experimental.ts";
import { createAlpacaTraderScannerProvider } from "../src/trader-scanner/provider/alpaca.ts";
import { selectTraderScannerProvider } from "../src/trader-scanner/provider/select.ts";
import { runTraderScanner } from "../src/trader-scanner/scan.ts";
import { detectBullFlag } from "../src/trader-scanner/strategies/flag.ts";
import type { TraderScannerCandle } from "../src/trader-scanner/types.ts";
import { handleDashboardRequest } from "../src/web/api.ts";

const NOW = Date.parse("2026-12-18T22:00:00.000Z");
const ENV = {
  ALPACA_MARKET_DATA_ENABLED: "true",
  ALPACA_API_KEY_ID: "testkeyid1",
  ALPACA_API_SECRET_KEY: "testsecret1",
  ALPACA_DATA_FEED: "iex",
};

function weekdayKeys(endDate: string, count: number): string[] {
  const keys: string[] = [];
  const cursor = new Date(`${endDate}T12:00:00.000Z`);
  while (keys.length < count) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) keys.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return keys.reverse();
}

function bar(dateKey: string, close: number) {
  return { t: `${dateKey}T05:00:00.000Z`, o: close, h: close + 0.2, l: close - 0.2, c: close, v: 1_000 };
}

function flatBars(count: number) {
  return weekdayKeys("2026-12-18", count).map((dateKey) => bar(dateKey, 100));
}

function provider(transport: (request: { url: string }) => Promise<{ status: number; body: string }>, env: NodeJS.ProcessEnv = ENV) {
  return createAlpacaTraderScannerProvider({
    env,
    transport: async (request) => transport(request),
    sleep: async () => {},
  });
}

describe("trader scanner final acceptance", () => {
  it("fails safely for missing credentials, disabled provider, and invalid credentials", async () => {
    const missing = selectTraderScannerProvider({ env: { ALPACA_MARKET_DATA_ENABLED: "true" }, allowNetwork: true });
    expect(missing.describe().reason).toBe("missing_credentials");
    const missingScan = await runTraderScanner({ provider: missing, nowMs: NOW });
    expect(missingScan.scanStatus).toBe("DATA_UNAVAILABLE");
    expect(missingScan.results).toEqual([]);

    const disabled = selectTraderScannerProvider({ env: { ...ENV, ALPACA_MARKET_DATA_ENABLED: "false" }, allowNetwork: true });
    expect(disabled.describe().reason).toBe("stock_data_disabled");

    const invalid = selectTraderScannerProvider({
      env: { ...ENV, ALPACA_API_KEY_ID: "bad key", ALPACA_API_SECRET_KEY: "also bad" },
      allowNetwork: true,
    });
    expect(invalid.describe().available).toBe(false);
    expect(invalid.describe().reason).toBe("invalid_credentials");
    const invalidScan = await runTraderScanner({ provider: invalid, nowMs: NOW });
    expect(invalidScan.results).toEqual([]);
    expect(invalidScan.scanStatus).toBe("DATA_UNAVAILABLE");
  });

  it("fails safely on timeout, exhausted rate limits, and API errors without inventing candles", async () => {
    const timed = provider(async () => {
      throw new Error("timeout");
    });
    expect(await timed.getDailyCandles("AAPL", NOW)).toEqual({ error: "timeout" });
    const timeoutScan = await runTraderScanner({ provider: timed, nowMs: NOW, symbol: "AAPL" });
    expect(timeoutScan.results).toEqual([]);
    expect(timeoutScan.issues.map((item) => item.code)).toContain("timeout");

    let limitedCalls = 0;
    const limited = provider(async () => {
      limitedCalls += 1;
      return { status: 429, body: "{}" };
    });
    expect(await limited.getDailyCandles("AAPL", NOW)).toEqual({ error: "rate_limited" });
    expect(limitedCalls).toBe(3);

    const broken = provider(async () => ({ status: 500, body: "{}" }));
    expect(await broken.getDailyCandles("AAPL", NOW)).toEqual({ error: "provider_error" });
  });

  it("handles partial multi-symbol responses, cache reuse, invalid symbols, and short history", async () => {
    let barCalls = 0;
    const partial = provider(async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      barCalls += 1;
      return { status: 200, body: JSON.stringify({ bars: { AAPL: flatBars(30) }, next_page_token: null }) };
    }, { ...ENV, TRADER_SCANNER_UNIVERSE: "AAPL,JPM" });
    await partial.prefetchDailyCandles?.(["AAPL", "JPM"], NOW);
    const aapl = await partial.getDailyCandles("AAPL", NOW);
    const again = await partial.getDailyCandles("AAPL", NOW);
    const jpm = await partial.getDailyCandles("JPM", NOW);
    expect("error" in aapl).toBe(false);
    expect(again).toEqual(aapl);
    expect(jpm).toEqual({ error: "missing_history" });
    expect(barCalls).toBe(1);

    const scan = await runTraderScanner({ provider: partial, nowMs: NOW });
    expect(scan.symbolsFetched).toBe(1);
    expect(scan.issues.map((item) => `${item.symbol}:${item.code}`)).toContain("JPM:missing_history");
    expect(scan.results).toEqual([]);

    const invalid = await runTraderScanner({ provider: partial, nowMs: NOW, symbol: "???" });
    expect(invalid.issues.map((item) => item.code)).toContain("invalid_symbol");
    expect(invalid.results).toEqual([]);

    const short = provider(async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      return { status: 200, body: JSON.stringify({ bars: { AAPL: flatBars(10) }, next_page_token: null }) };
    });
    const shortScan = await runTraderScanner({ provider: short, nowMs: NOW, symbol: "AAPL" });
    expect(shortScan.issues.map((item) => item.code)).toContain("insufficient_history");
    expect(shortScan.results).toEqual([]);
  });

  it("keeps experimental flag matches out of production results", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const pole = Array.from({ length: 10 }, (_, index) => 100 + index * (12 / 9));
    const closes = [...Array.from({ length: 15 }, () => 100), ...pole, 111.2, 111.4, 111.3, 111.5, 111.4];
    const candles: TraderScannerCandle[] = closes.map((close, index) => ({
      symbol: "AAPL",
      timestampUtc: new Date(Date.parse("2026-12-18T21:00:00.000Z") - (closes.length - 1 - index) * DAY).toISOString(),
      open: close,
      high: close + 0.2,
      low: close - 0.2,
      close,
      volume: 1_000,
      completion: "complete",
    }));
    expect(candles.length).toBeGreaterThanOrEqual(30);
    expect(detectBullFlag(candles, DEFAULT_TRADER_SCANNER_RULES).matched).toBe(true);
    expect(evaluateExperimentalTraderScannerStrategies(candles).find((item) => item.setupType === "bull_flag")?.matched).toBe(false);

    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-scanner",
      search: new URLSearchParams("symbol=AAPL"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
      traderScannerProvider: {
        describe: () => ({
          providerId: "fixture",
          available: true,
          reason: null,
          feed: "fixture",
          historicalOhlcv: true,
          fullMarketCoverage: false,
          licensingNote: "Fixture candles are test data. They are not live market prices.",
        }),
        listUniverse: () => [{
          symbol: "AAPL",
          name: "Apple Inc.",
          exchange: "NASDAQ",
          market: "US",
          assetClass: "us_equity",
          etf: false,
          listed: true,
        }],
        getDailyCandles: async () => ({ candles, source: "fixture" }),
        getLatestQuote: async () => null,
      },
      traderScannerAllowNetwork: false,
    });
    const body = JSON.parse(response.body) as {
      results: Array<{ setupType: string }>;
      calibration: { experimental: { productionPromoted: boolean }; strategies: Array<{ setupType: string; baselineCurrentMatches: number; experimentalCurrentMatches: number }> };
      ordersEnabled: boolean;
    };
    expect(body.results.some((item) => item.setupType === "bull_flag")).toBe(true);
    const bull = body.calibration.strategies.find((item) => item.setupType === "bull_flag");
    expect(bull?.baselineCurrentMatches).toBe(1);
    expect(bull?.experimentalCurrentMatches).toBe(0);
    expect(body.calibration.experimental.productionPromoted).toBe(false);
    expect(body.ordersEnabled).toBe(false);
  });
});
