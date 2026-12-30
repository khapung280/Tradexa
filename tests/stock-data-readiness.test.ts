import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ingestHistoricalCandles } from "../src/stocks/data/ingest.ts";
import {
  assessTslaReadiness,
  candleCloseTimestampUtc,
  collectTslaIexHistory,
  evaluateTslaReadinessTimeMachine,
  initializeStockDatabase,
  reopenStockDatabase,
} from "../src/stocks/data/readiness.ts";
import { createAlpacaStockProvider, type StockHttpTransport } from "../src/stocks/providers/alpaca.ts";
import { createFixtureStockProvider } from "../src/stocks/providers/fixture.ts";
import { StockMarketStore } from "../src/stocks/storage/store.ts";
import { STOCK_BROKER_EXECUTION_ENABLED, STOCK_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/stocks/broker/alpaca/types.ts";
import { PRACTICE_ORDER_NETWORK_ENABLED } from "../src/oanda/practiceExecution.ts";
import type { StockCandle } from "../src/stocks/types/market.ts";

const NOW = Date.parse("2026-12-18T21:00:00.000Z");
const KEY = "paperkeyid01";
const SECRET = "papersecret01";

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
    provider: "alpaca",
    feed: "iex",
    completion: "complete",
    retrievedAtUtc: "2026-12-18T21:00:00.000Z",
    timeliness: "historical",
    volumeScope: "iex_only",
    ...overrides,
  };
}

describe("TSLA data readiness", () => {
  it("initializes the stock database and preserves records after reopen", () => {
    const dir = mkdtempSync(join(tmpdir(), "tradexa-ready-db-"));
    const dbPath = join(dir, "tradexa-stocks.db");
    try {
      const first = initializeStockDatabase(dbPath, NOW);
      expect(first.created).toBe(true);
      expect(existsSync(dbPath)).toBe(true);
      expect(first.instrument).toBe("TSLA");
      const store = new StockMarketStore(dbPath);
      store.insertCandle(candle());
      store.close();
      const second = initializeStockDatabase(dbPath, NOW + 1000);
      expect(second.created).toBe(false);
      const reopened = reopenStockDatabase(dbPath);
      expect(reopened.instrument).toBe("TSLA");
      expect(reopened.candles5m).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("paginates IEX bars and never calls an order endpoint", async () => {
    const calls: { method: string; url: string }[] = [];
    const transport: StockHttpTransport = async (request) => {
      calls.push({ method: request.method, url: request.url });
      expect(request.method).toBe("GET");
      expect(request.url.startsWith("https://data.alpaca.markets/")).toBe(true);
      expect(request.url.includes("feed=iex")).toBe(true);
      expect(request.url.includes("/v2/orders")).toBe(false);
      if (request.url.includes("page_token=page-2")) {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            bars: [{ t: "2026-12-18T20:55:00Z", o: 100, h: 101, l: 99, c: 100.5, v: 50 }],
            next_page_token: null,
          }),
        };
      }
      if (request.url.includes("/bars")) {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            bars: [{ t: "2026-12-18T20:50:00Z", o: 99, h: 100, l: 98, c: 99.5, v: 40 }],
            next_page_token: "page-2",
          }),
        };
      }
      if (request.url.includes("/quotes/latest")) {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({ symbol: "TSLA", quote: { t: "2026-12-18T20:59:55Z", bp: 100.1, ap: 100.2 } }),
        };
      }
      return {
        status: 200,
        headers: {},
        body: JSON.stringify({ symbol: "TSLA", trade: { t: "2026-12-18T20:59:55Z", p: 100.15 } }),
      };
    };
    const dir = mkdtempSync(join(tmpdir(), "tradexa-ready-page-"));
    const dbPath = join(dir, "tradexa-stocks.db");
    try {
      const collected = await collectTslaIexHistory({
        env: paperEnv(),
        dbPath,
        nowMs: NOW,
        provider: createAlpacaStockProvider({ env: paperEnv(), transport }),
        windows: [{ timeframe: "5m", startUtc: "2026-12-18T20:00:00.000Z", endUtc: "2026-12-18T21:00:00.000Z" }],
      });
      expect(collected.attempted).toBe(true);
      expect(collected.results[0]?.result.inserted).toBe(2);
      expect(calls.some((call) => call.url.includes("page_token=page-2"))).toBe(true);
      expect(calls.every((call) => call.method === "GET" && call.url.includes("feed=iex"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects SIP configuration and does not fall back to another feed", async () => {
    const collected = await collectTslaIexHistory({
      env: paperEnv({ ALPACA_DATA_FEED: "sip" }),
      dbPath: join(tmpdir(), "tradexa-ready-sip.db"),
      nowMs: NOW,
    });
    expect(collected.attempted).toBe(false);
    expect(collected.reason).toBe("feed_rejected");
    const sipProvider = createFixtureStockProvider({ feed: "sip", candles: [candle({ feed: "sip", volumeScope: "sip_consolidated" })], quote: null });
    const rejected = await collectTslaIexHistory({
      env: {},
      dbPath: join(tmpdir(), "tradexa-ready-sip-provider.db"),
      nowMs: NOW,
      provider: sipProvider,
    });
    expect(rejected.attempted).toBe(false);
    expect(rejected.reason).toBe("feed_rejected");
  });

  it("detects duplicates, rejects incomplete candles, and stores UTC timestamps", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tradexa-ready-dup-"));
    const dbPath = join(dir, "tradexa-stocks.db");
    const store = new StockMarketStore(dbPath);
    try {
      const provider = createFixtureStockProvider({
        feed: "iex",
        candles: [
          candle({ provider: "fixture", volumeScope: "fixture", timestampUtc: "2026-12-18T15:00:00.000Z" }),
          candle({ provider: "fixture", volumeScope: "fixture", timestampUtc: "2026-12-18T20:58:00.000Z", completion: "incomplete" }),
        ],
        quote: null,
      });
      const first = await ingestHistoricalCandles({
        provider,
        store,
        symbol: "TSLA",
        timeframe: "5m",
        startUtc: "2026-12-18T15:00:00.000Z",
        endUtc: "2026-12-18T21:00:00.000Z",
        nowMs: NOW,
      });
      const second = await ingestHistoricalCandles({
        provider,
        store,
        symbol: "TSLA",
        timeframe: "5m",
        startUtc: "2026-12-18T15:00:00.000Z",
        endUtc: "2026-12-18T21:00:00.000Z",
        nowMs: NOW,
      });
      expect(first.inserted).toBe(1);
      expect(first.rejected).toBe(1);
      expect(second.duplicates).toBe(1);
      const stored = store.readCandles("TSLA", "5m", "fixture", "iex");
      expect(stored).toHaveLength(1);
      expect(stored[0]?.timestampUtc).toBe("2026-12-18T15:00:00.000Z");
      expect(stored[0]?.timestampUtc.endsWith("Z")).toBe(true);
      expect(candleCloseTimestampUtc(stored[0] ?? candle())).toBe("2026-12-18T15:05:00.000Z");
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports insufficient data without treating a stale quote as executable", () => {
    const dir = mkdtempSync(join(tmpdir(), "tradexa-ready-empty-"));
    const dbPath = join(dir, "tradexa-stocks.db");
    try {
      initializeStockDatabase(dbPath, NOW);
      const assessment = assessTslaReadiness({
        dbPath,
        nowMs: NOW,
        quote: {
          symbol: "TSLA",
          bid: 100.1,
          ask: 100.2,
          lastTradePrice: 100.15,
          providerTimestampUtc: "2026-12-18T20:00:00.000Z",
          receivedAtUtc: "2026-12-18T21:00:00.000Z",
          feed: "iex",
          provider: "alpaca",
          freshness: "stale",
          timeliness: "real_time",
        },
      });
      expect(assessment.timeMachineStatus).toBe("INSUFFICIENT_DATA");
      expect(assessment.setups.every((item) => item.ready === false)).toBe(true);
      expect(assessment.quote.executable).toBe(false);
      expect(assessment.quote.freshness).toBe("stale");
      expect(assessment.news).toBe("UNAVAILABLE");
      const run = evaluateTslaReadinessTimeMachine({
        dbPath,
        startedAtUtc: "2026-12-18T21:00:00.000Z",
        tradeConfig: null,
      });
      expect(run.reports[0]?.evidence).toBe("INSUFFICIENT_DATA");
      expect(run.fixtureLabeled).toBe(false);
      expect(run.orderAuthorized).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not collect when market-data credentials are missing and keeps execution disabled", async () => {
    const collected = await collectTslaIexHistory({
      env: {},
      dbPath: join(tmpdir(), "tradexa-ready-missing-creds.db"),
      nowMs: NOW,
    });
    expect(collected.attempted).toBe(false);
    expect(collected.reason).toBe("stock_data_disabled");
    expect(STOCK_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
    expect(STOCK_BROKER_EXECUTION_ENABLED).toBe(false);
    expect(PRACTICE_ORDER_NETWORK_ENABLED).toBe(false);
  });
});
