import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TSLA_INSTRUMENT, stockInstrument } from "../src/stocks/instruments/catalog.ts";
import {
  ALPACA_LIVE_ORIGIN,
  assertStockModuleSafe,
  readStockMarketDataConfig,
} from "../src/stocks/config/alpaca.ts";
import { alpacaTimeframe, normalizeTimeframe, parseUtcTimestamp } from "../src/stocks/data/time.ts";
import { stockSession } from "../src/stocks/data/session.ts";
import { ingestHistoricalCandles } from "../src/stocks/data/ingest.ts";
import { createFixtureStockProvider } from "../src/stocks/providers/fixture.ts";
import { alpacaDataUrlAllowed, createAlpacaStockProvider, type StockHttpTransport } from "../src/stocks/providers/alpaca.ts";
import { parseAlpacaBar, parseAlpacaQuote } from "../src/stocks/providers/alpacaParse.ts";
import { StockMarketStore, assertStockDatabasePath } from "../src/stocks/storage/store.ts";
import {
  candleCompletion,
  findMissingIntervals,
  quoteFreshness,
  rejectMixedFeeds,
  validateCandle,
  validateQuote,
} from "../src/stocks/validation/records.ts";
import type { StockCandle, StockQuote } from "../src/stocks/types/market.ts";

const NOW = Date.parse("2026-12-18T21:00:00.000Z");
const KEY = "paperkeyid01";
const SECRET = "papersecret01";

function candle(overrides: Partial<StockCandle> = {}): StockCandle {
  return {
    symbol: "TSLA",
    timestampUtc: "2026-12-18T20:55:00.000Z",
    open: 100,
    high: 101,
    low: 99,
    close: 100.5,
    volume: 1200,
    timeframe: "5m",
    provider: "fixture",
    feed: "iex",
    completion: "complete",
    retrievedAtUtc: "2026-12-18T21:00:00.000Z",
    timeliness: "historical",
    volumeScope: "fixture",
    ...overrides,
  };
}

function quote(overrides: Partial<StockQuote> = {}): StockQuote {
  return {
    symbol: "TSLA",
    bid: 100.1,
    ask: 100.2,
    lastTradePrice: 100.15,
    providerTimestampUtc: "2026-12-18T20:59:55.000Z",
    receivedAtUtc: "2026-12-18T21:00:00.000Z",
    feed: "iex",
    provider: "fixture",
    freshness: "fresh",
    timeliness: "real_time",
    ...overrides,
  };
}

function paperEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    ALPACA_MARKET_DATA_ENABLED: "true",
    ALPACA_API_KEY_ID: KEY,
    ALPACA_API_SECRET_KEY: SECRET,
    ALPACA_DATA_FEED: "iex",
    ALPACA_DATA_BASE_URL: "https://data.alpaca.markets",
    ALPACA_TRADING_BASE_URL: "https://paper-api.alpaca.markets",
    ...overrides,
  };
}

describe("TSLA instrument and session", () => {
  it("represents TSLA as a US equity separate from Forex pairs", () => {
    expect(stockInstrument("tsla")).toEqual(TSLA_INSTRUMENT);
    expect(TSLA_INSTRUMENT.exchange).toBe("NASDAQ");
    expect(TSLA_INSTRUMENT.currency).toBe("USD");
    expect(stockInstrument("EURUSD")).toBeNull();
  });

  it("marks the Saturday session closed", () => {
    const session = stockSession(TSLA_INSTRUMENT, Date.parse("2026-12-19T15:00:00.000Z"));
    expect(session.state).toBe("closed");
    expect(session.holidayCalendar).toBe("nyse_2026");
  });
});

describe("timeframe and timestamp normalization", () => {
  it("normalizes supported timeframes and rejects others", () => {
    expect(normalizeTimeframe("1Min")).toBe("1m");
    expect(normalizeTimeframe("5m")).toBe("5m");
    expect(normalizeTimeframe("1Day")).toBe("1d");
    expect(normalizeTimeframe("1h")).toBeNull();
    expect(alpacaTimeframe("5m")).toBe("5Min");
  });

  it("converts provider timestamps to UTC ISO strings", () => {
    expect(parseUtcTimestamp("2026-12-18T15:55:00Z")).toBe("2026-12-18T15:55:00.000Z");
    expect(parseUtcTimestamp("not-a-time")).toBeNull();
  });
});

describe("fixture provider", () => {
  it("returns normalized completed candles and preserves feed identity", async () => {
    const provider = createFixtureStockProvider({
      feed: "iex",
      candles: [candle()],
      quote: quote(),
    });
    const batch = await provider.getHistoricalCandles({
      symbol: "TSLA",
      timeframe: "5m",
      startUtc: "2026-12-18T20:00:00.000Z",
      endUtc: "2026-12-18T21:00:00.000Z",
      nowMs: NOW,
    });
    expect(batch.ok).toBe(true);
    if (!batch.ok) {
      return;
    }
    expect(batch.value.feed).toBe("iex");
    expect(batch.value.candles[0]?.completion).toBe("complete");
    expect(batch.value.candles[0]?.timestampUtc).toBe("2026-12-18T20:55:00.000Z");
    const latest = await provider.getLatestQuote("TSLA", NOW);
    expect(latest.ok).toBe(true);
    if (latest.ok) {
      expect(latest.value.bid).toBe(100.1);
      expect(latest.value.feed).toBe("iex");
      expect(latest.value.freshness).toBe("fresh");
    }
    expect(provider.describeStream().enabled).toBe(false);
  });

  it("reports a missing fixture range without inventing candles", async () => {
    const provider = createFixtureStockProvider({ feed: "iex", candles: [], quote: null });
    const batch = await provider.getHistoricalCandles({
      symbol: "TSLA",
      timeframe: "1m",
      startUtc: "2026-12-18T20:00:00.000Z",
      endUtc: "2026-12-18T21:00:00.000Z",
      nowMs: NOW,
    });
    expect(batch.ok).toBe(true);
    if (batch.ok) {
      expect(batch.value.candles).toEqual([]);
      expect(batch.value.missing).toContain("no_fixture_candles_in_range");
    }
  });
});

describe("validation", () => {
  it("rejects invalid OHLC, stale quotes, incomplete candles, and mixed feeds", () => {
    expect(validateCandle(candle({ high: 99 }), { provider: "fixture", feed: "iex" }).some((issue) => issue.code === "invalid_high")).toBe(true);
    expect(validateCandle(candle({ volume: -1 }), { provider: "fixture", feed: "iex" }).some((issue) => issue.code === "invalid_volume")).toBe(true);
    expect(candleCompletion("2026-12-18T20:58:00.000Z", "5m", NOW)).toBe("incomplete");
    expect(quoteFreshness("2026-12-18T20:59:00.000Z", NOW)).toBe("stale");
    expect(validateQuote(quote({ providerTimestampUtc: "2026-12-18T20:59:00.000Z" }), { provider: "fixture", feed: "iex" }, NOW).some((issue) => issue.code === "stale_quote")).toBe(true);
    expect(rejectMixedFeeds([candle({ feed: "sip", volumeScope: "sip_consolidated" })], "iex")).toHaveLength(1);
  });

  it("reports a missing regular-session interval and does not fill it", () => {
    const issues = findMissingIntervals([
      candle({ timestampUtc: "2026-12-18T15:00:00.000Z" }),
      candle({ timestampUtc: "2026-12-18T15:10:00.000Z" }),
    ], "5m");
    expect(issues[0]?.code).toBe("missing_interval");
  });
});

describe("Alpaca parsing and adapter", () => {
  it("parses an IEX bar and quote without switching feeds", () => {
    const bar = parseAlpacaBar(
      { t: "2026-12-18T20:55:00Z", o: 100, h: 101, l: 99, c: 100.5, v: 50 },
      { symbol: "TSLA", timeframe: "5m", retrievedAtUtc: "2026-12-18T21:00:00.000Z", nowMs: NOW },
    );
    expect(bar?.feed).toBe("iex");
    expect(bar?.volumeScope).toBe("iex_only");
    expect(bar?.provider).toBe("alpaca");
    const parsedQuote = parseAlpacaQuote(
      { symbol: "TSLA", quote: { t: "2026-12-18T20:59:55Z", bp: 100.1, ap: 100.2 } },
      { symbol: "TSLA", receivedAtUtc: "2026-12-18T21:00:00.000Z", nowMs: NOW, lastTradePrice: 100.15 },
    );
    expect(parsedQuote?.bid).toBe(100.1);
    expect(parsedQuote?.ask).toBe(100.2);
    expect(parsedQuote?.feed).toBe("iex");
  });

  it("allows only IEX market-data URLs and rejects live or SIP URLs", () => {
    expect(alpacaDataUrlAllowed("https://data.alpaca.markets/v2/stocks/TSLA/bars?feed=iex&timeframe=5Min")).toBe(true);
    expect(alpacaDataUrlAllowed("https://data.alpaca.markets/v2/stocks/TSLA/bars?feed=sip&timeframe=5Min")).toBe(false);
    expect(alpacaDataUrlAllowed(`${ALPACA_LIVE_ORIGIN}/v2/stocks/TSLA/bars?feed=iex`)).toBe(false);
    expect(alpacaDataUrlAllowed("https://paper-api.alpaca.markets/v2/orders?feed=iex")).toBe(false);
  });

  it("reads historical bars through a fake transport and records rate limits", async () => {
    const calls: string[] = [];
    const transport: StockHttpTransport = async (request) => {
      calls.push(request.url);
      expect(request.headers["APCA-API-KEY-ID"]).toBe(KEY);
      if (request.url.includes("/bars")) {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            bars: [{ t: "2026-12-18T20:55:00Z", o: 100, h: 101, l: 99, c: 100.5, v: 50 }],
            next_page_token: null,
          }),
        };
      }
      return { status: 429, headers: {}, body: "{}" };
    };
    const provider = createAlpacaStockProvider({ env: paperEnv(), transport });
    const batch = await provider.getHistoricalCandles({
      symbol: "TSLA",
      timeframe: "5m",
      startUtc: "2026-12-18T20:00:00.000Z",
      endUtc: "2026-12-18T21:00:00.000Z",
      nowMs: NOW,
    });
    expect(batch.ok).toBe(true);
    if (batch.ok) {
      expect(batch.value.candles).toHaveLength(1);
      expect(batch.value.feed).toBe("iex");
      expect(batch.value.candles[0]?.volumeScope).toBe("iex_only");
    }
    expect(calls.every((url) => url.startsWith("https://data.alpaca.markets/") && url.includes("feed=iex"))).toBe(true);
    const limited = await provider.getLatestQuote("TSLA", NOW);
    expect(limited.ok).toBe(false);
    if (!limited.ok) {
      expect(limited.reason).toBe("rate_limited");
    }
  });

  it("reports provider errors and empty Alpaca ranges without inventing candles", async () => {
    const failing = createAlpacaStockProvider({
      env: paperEnv(),
      transport: async () => ({ status: 500, headers: {}, body: "{}" }),
    });
    const failed = await failing.getHistoricalCandles({
      symbol: "TSLA",
      timeframe: "1m",
      startUtc: "2026-12-18T15:00:00.000Z",
      endUtc: "2026-12-18T16:00:00.000Z",
      nowMs: NOW,
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.reason).toBe("provider_error");
    }
    const empty = createAlpacaStockProvider({
      env: paperEnv(),
      transport: async () => ({
        status: 200,
        headers: {},
        body: JSON.stringify({ bars: null, next_page_token: null }),
      }),
    });
    const missing = await empty.getHistoricalCandles({
      symbol: "TSLA",
      timeframe: "1m",
      startUtc: "2026-12-18T15:00:00.000Z",
      endUtc: "2026-12-18T16:00:00.000Z",
      nowMs: NOW,
    });
    expect(missing.ok).toBe(true);
    if (missing.ok) {
      expect(missing.value.candles).toEqual([]);
      expect(missing.value.missing.length).toBeGreaterThan(0);
      expect(missing.value.feed).toBe("iex");
    }
  });

  it("rejects a live trading host and a SIP feed request", () => {
    expect(readStockMarketDataConfig(paperEnv({ ALPACA_TRADING_BASE_URL: "https://api.alpaca.markets" })).ok).toBe(false);
    expect(readStockMarketDataConfig(paperEnv({ ALPACA_DATA_FEED: "sip" })).ok).toBe(false);
    expect(() => assertStockModuleSafe(paperEnv({ STOCK_LIVE_TRADING: "true" }))).toThrow(/live_trading_rejected/);
    expect(readStockMarketDataConfig(paperEnv()).ok).toBe(true);
  });
});

describe("stock database", () => {
  it("stores and retrieves TSLA candles and refuses the Forex database path", async () => {
    expect(() => assertStockDatabasePath("data/tradexa.db")).toThrow(/stock_database_path_rejected/);
    expect(() => assertStockDatabasePath("tradexa.db")).toThrow(/stock_database_path_rejected/);
    expect(() => assertStockDatabasePath("data/tradexa-demo.db")).toThrow(/stock_database_path_rejected/);
    expect(() => assertStockDatabasePath("data\\tradexa-demo.db")).toThrow(/stock_database_path_rejected/);
    expect(() => assertStockDatabasePath("data/../data/tradexa-demo.db")).toThrow(/stock_database_path_rejected/);
    expect(() => assertStockDatabasePath("data/tradexa-stocks-missing-phase5.db")).toThrow(/stock_database_path_rejected/);
    expect(() => assertStockDatabasePath("")).toThrow(/stock_database_path_rejected/);
    expect(() => assertStockDatabasePath("data/tradexa-stocks.db")).not.toThrow();
    expect(() => assertStockDatabasePath(":memory:")).not.toThrow();
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stocks-"));
    const store = new StockMarketStore(join(dir, "tradexa-stocks.db"));
    store.upsertInstrument(TSLA_INSTRUMENT, "2026-12-18T21:00:00.000Z");
    expect(store.readInstrument("TSLA")?.name).toBe("Tesla, Inc.");
    const provider = createFixtureStockProvider({
      feed: "iex",
      candles: [
        candle({ timestampUtc: "2026-12-18T15:00:00.000Z" }),
        candle({ timestampUtc: "2026-12-18T15:05:00.000Z", close: 100.6, high: 101 }),
      ],
      quote: quote(),
    });
    const first = await ingestHistoricalCandles({
      provider,
      store,
      symbol: "TSLA",
      timeframe: "5m",
      startUtc: "2026-12-18T15:00:00.000Z",
      endUtc: "2026-12-18T16:00:00.000Z",
      nowMs: NOW,
    });
    expect(first.inserted).toBe(2);
    const second = await ingestHistoricalCandles({
      provider,
      store,
      symbol: "TSLA",
      timeframe: "5m",
      startUtc: "2026-12-18T15:00:00.000Z",
      endUtc: "2026-12-18T16:00:00.000Z",
      nowMs: NOW,
    });
    expect(second.duplicates).toBe(2);
    expect(second.inserted).toBe(0);
    const stored = store.readCandles("TSLA", "5m", "fixture", "iex");
    expect(stored).toHaveLength(2);
    expect(stored[0]?.feed).toBe("iex");
    expect(stored[0]?.timestampUtc).toBe("2026-12-18T15:00:00.000Z");
    store.insertQuote(quote());
    const conflict = store.insertCandle(candle({ timestampUtc: "2026-12-18T15:00:00.000Z", close: 100.9 }));
    expect(conflict.status).toBe("conflict");
    store.close();
  });

  it("does not store an incomplete candle", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stocks-incomplete-"));
    const store = new StockMarketStore(join(dir, "tradexa-stocks.db"));
    const provider = createFixtureStockProvider({
      feed: "iex",
      candles: [candle({ timestampUtc: "2026-12-18T20:58:00.000Z", completion: "incomplete" })],
      quote: null,
    });
    const result = await ingestHistoricalCandles({
      provider,
      store,
      symbol: "TSLA",
      timeframe: "5m",
      startUtc: "2026-12-18T20:00:00.000Z",
      endUtc: "2026-12-18T21:00:00.000Z",
      nowMs: NOW,
    });
    expect(result.rejected).toBe(1);
    expect(result.inserted).toBe(0);
    expect(store.readCandles("TSLA", "5m", "fixture", "iex")).toEqual([]);
    store.close();
  });
});
