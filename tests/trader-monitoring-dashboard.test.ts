import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { loadTraderMonitorChart } from "../src/trader-market-monitor/chart.ts";
import { runMarketMonitorCycle } from "../src/trader-market-monitor/cycle.ts";
import { loadTraderMarketMonitorDashboard } from "../src/trader-market-monitor/dashboard.ts";
import { evaluateMonitorHealth, heartbeatStaleAfterMs } from "../src/trader-market-monitor/health.ts";
import { marketMonitorPaths } from "../src/trader-market-monitor/paths.ts";
import { checksumState, writeMarketMonitorLock } from "../src/trader-market-monitor/persist.ts";
import { startMarketMonitorWorker, stopMarketMonitorWorker } from "../src/trader-market-monitor/worker.ts";
import { newYorkLocalToUtcMs, parseNow } from "../src/trader-entry/time.ts";
import { parsePaperAccount } from "../src/trader-paperbroker/parse.ts";
import { emptyPaperBrokerState, writePaperBrokerState } from "../src/trader-paperbroker/persist.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/trader-paperbroker/types.ts";
import { readHistory } from "../src/trader-observation/persist.ts";
import { observationPaths } from "../src/trader-observation/paths.ts";
import { createAlpacaTraderScannerProvider } from "../src/trader-scanner/provider/alpaca.ts";
import { createFixtureTraderScannerProvider } from "../src/trader-scanner/provider/fixture.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";
import type { PaperBrokerHttpRequest, PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
import type { TraderEntryChartProvider } from "../src/trader-entry/provider/contract.ts";
import type { TraderEntryBar } from "../src/trader-entry/types.ts";
import type { TraderScannerCandle, TraderScannerQuote } from "../src/trader-scanner/types.ts";
import type { MarketMonitorState } from "../src/trader-market-monitor/types.ts";

const OPEN_NOW = "2026-10-19 10:50";
const CLOSED_NOW = "2026-10-19 08:00";
const ENTRY = "tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json";
const TM = "tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz";
const CFG = "tests/fixtures/trader-budget/paper-config.test.json";
const PAPER_CFG = "tests/fixtures/trader-paperbroker/config.example.json";
const KEY = "paperkeyid01";
const SECRET = "papersecret01";
const NYSE_2026_CLOSED = new Set(["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"]);

function env(): NodeJS.ProcessEnv {
  return {
    ALPACA_PAPER_API_KEY_ID: KEY,
    ALPACA_PAPER_SECRET_KEY: SECRET,
    ALPACA_MARKET_DATA_ENABLED: "true",
    ALPACA_API_KEY_ID: "datakeyid01",
    ALPACA_API_SECRET_KEY: "datasecret01",
    ALPACA_DATA_FEED: "iex",
  };
}

function account() {
  return {
    id: "acct-paper-1",
    account_number: "PA12345678",
    status: "ACTIVE",
    currency: "USD",
    cash: "100000",
    buying_power: "200000",
    equity: "100000",
    last_equity: "100000",
    trading_blocked: false,
    account_blocked: false,
  };
}

function weekdayKeys(endDate: string, count: number): string[] {
  const keys: string[] = [];
  const cursor = new Date(`${endDate}T12:00:00.000Z`);
  while (keys.length < count) {
    const day = cursor.getUTCDay();
    const key = cursor.toISOString().slice(0, 10);
    if (day !== 0 && day !== 6 && !NYSE_2026_CLOSED.has(key)) keys.push(key);
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return keys.reverse();
}

function candle(symbol: string, dateKey: string, close: number, extras: Partial<TraderScannerCandle> = {}): TraderScannerCandle {
  const open = extras.open ?? close;
  return {
    symbol,
    timestampUtc: extras.timestampUtc ?? `${dateKey}T20:00:00.000Z`,
    open,
    high: extras.high ?? Math.max(open, close) + 0.2,
    low: extras.low ?? Math.min(open, close) - 0.2,
    close,
    volume: extras.volume === undefined ? 1_000 : extras.volume,
    completion: extras.completion ?? "complete",
  };
}

function series(symbol: string, closes: readonly number[], mutate?: (index: number, close: number) => Partial<TraderScannerCandle>, endDate = "2026-10-16"): TraderScannerCandle[] {
  const dates = weekdayKeys(endDate, closes.length);
  return closes.map((close, index) => candle(symbol, dates[index] ?? endDate, close, mutate?.(index, close) ?? {}));
}

function breakoutBars(symbol = "TSLA"): TraderScannerCandle[] {
  return series(symbol, [...Array.from({ length: 29 }, () => 99), 103], (index) => index === 29 ? { high: 103.4, volume: 2_000 } : { high: 100 });
}

function flatBars(symbol: string): TraderScannerCandle[] {
  return series(symbol, Array.from({ length: 30 }, () => 99), () => ({ high: 100 }));
}

function universeBook(kind: "flat" | "breakout"): Record<string, TraderScannerCandle[]> {
  const book: Record<string, TraderScannerCandle[]> = {};
  for (const item of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    book[item.symbol] = kind === "breakout" && item.symbol === "TSLA" ? breakoutBars("TSLA") : flatBars(item.symbol);
  }
  return book;
}

function quotes(nowMs: number, ageMs: number, lastPrice = 190.25): Record<string, TraderScannerQuote> {
  const timestampUtc = new Date(nowMs - ageMs).toISOString().replace(/\.\d{3}Z$/, "Z");
  const book: Record<string, TraderScannerQuote> = {};
  for (const item of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    book[item.symbol] = { symbol: item.symbol, lastPrice, timestampUtc, freshness: ageMs <= 15_000 ? "fresh" : "stale" };
  }
  return book;
}

function mockTransport(handler: (request: PaperBrokerHttpRequest) => { status: number; body: unknown }): {
  transport: PaperBrokerHttpTransport;
  calls: PaperBrokerHttpRequest[];
} {
  const calls: PaperBrokerHttpRequest[] = [];
  return {
    calls,
    transport: async (request) => {
      calls.push(request);
      const result = handler(request);
      return { status: result.status, body: JSON.stringify(result.body), headers: { "x-request-id": "req-1" } };
    },
  };
}

function defaultHandler() {
  return (request: PaperBrokerHttpRequest) => {
    if (request.method !== "GET") throw new Error("submission attempted");
    const url = new URL(request.url);
    if (url.pathname === "/v2/account") return { status: 200, body: account() };
    if (url.pathname === "/v2/positions") return { status: 200, body: [] };
    if (url.pathname === "/v2/orders") return { status: 200, body: [] };
    return { status: 404, body: { message: "unexpected" } };
  };
}

function work(kind: "flat" | "breakout" = "flat") {
  const dir = mkdtempSync(join(tmpdir(), "trader-monitoring-dashboard-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  mkdirSync(join(dir, "paperbroker"), { recursive: true });
  mkdirSync(join(dir, "papervalidation"), { recursive: true });
  mkdirSync(join(dir, "paperreadiness"), { recursive: true });
  mkdirSync(join(dir, "marketmonitor"), { recursive: true });
  mkdirSync(join(dir, "observation"), { recursive: true });
  const scanner = join(dir, "scanner-fixture.json");
  writeFileSync(scanner, JSON.stringify({ candles: universeBook(kind) }));
  writeFileSync(join(dir, "config.json"), readFileSync(CFG));
  writeFileSync(join(dir, "portfolio.json"), JSON.stringify({ cash: 5000, positions: [] }));
  writeFileSync(join(dir, "prices.json"), JSON.stringify({
    as_of: "2026-10-19T14:50:00Z",
    prices: { TSLA: 364.18 },
    detail: { TSLA: { time: "2026-10-19T14:50:00Z" } },
  }));
  writeFileSync(join(dir, "state", "broker.json"), JSON.stringify({ orders: [] }));
  writeFileSync(join(dir, "paperbroker", "config.json"), readFileSync(PAPER_CFG));
  writePaperBrokerState(join(dir, "paperbroker", "state.json"), {
    ...emptyPaperBrokerState(),
    paper_verified: true,
    account: parsePaperAccount(account(), "2026-10-19T14:50:00Z"),
    last_successful_sync: "2026-10-19T14:50:00Z",
  });
  return { dir, scanner, paths: marketMonitorPaths({ workDir: dir }) };
}

function bar(dateKey: string, hour: number, minute: number, close: number): TraderEntryBar {
  return {
    t: Math.floor(newYorkLocalToUtcMs(dateKey, hour, minute) / 1000),
    o: close - 0.2,
    h: close + 0.3,
    l: close - 0.4,
    c: close,
    v: 1_200,
  };
}

function dashboardRequest(path: string, extras: Record<string, unknown> = {}) {
  const url = new URL(path, "http://127.0.0.1");
  return handleDashboardRequest({
    method: "GET",
    path: url.pathname,
    search: url.searchParams,
    peer: "127.0.0.1",
    authorization: null,
    nowMs: parseNow(OPEN_NOW),
    token: null,
    ...extras,
  });
}

describe("trader monitoring dashboard watchlist", () => {
  it("renders all 20 symbols and shows — when a quote is missing", async () => {
    const files = work("flat");
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    expect(state.watchlist).toHaveLength(20);
    expect(state.watchlist.map((item) => item.symbol)).toEqual(DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol));
    expect(state.watchlist.every((item) => item.last_price === null && item.change === null && item.change_pct === null)).toBe(true);
    expect(state.watchlist.every((item) => item.name.length > 0)).toBe(true);
    expect(state.watchlist.every((item) => item.quote_status === "DATA UNAVAILABLE")).toBe(true);
  });

  it("sources actual fixture quotes and computes change only when previous close exists", async () => {
    const files = work("flat");
    const nowMs = parseNow(OPEN_NOW);
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({
        candles: universeBook("flat"),
        quotes: quotes(nowMs, 4_000, 101.5),
      }),
      env: env(),
    });
    const apple = state.watchlist.find((item) => item.symbol === "AAPL");
    expect(apple?.last_price).toBe(101.5);
    expect(apple?.previous_close).toBe(99);
    expect(apple?.change).toBe(2.5);
    expect(apple?.change_pct).toBeCloseTo((2.5 / 99) * 100, 4);
    expect(apple?.quote_status).toBe("LIVE");
    expect(apple?.quote_timestamp_utc).toBe(new Date(nowMs - 4_000).toISOString().replace(/\.\d{3}Z$/, "Z"));
  });

  it("labels delayed, stale, and market-closed quotes without inventing prices", async () => {
    const files = work("flat");
    const openMs = parseNow(OPEN_NOW);
    const delayed = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({
        candles: universeBook("flat"),
        quotes: quotes(openMs, 30_000, 100.1),
      }),
      env: env(),
    });
    expect(delayed.watchlist[0]?.quote_status).toBe("DELAYED");
    const staleFiles = work("flat");
    const stale = await runMarketMonitorCycle({
      workDir: staleFiles.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({
        candles: universeBook("flat"),
        quotes: quotes(openMs, 90_000, 100.1),
      }),
      env: env(),
    });
    expect(stale.watchlist[0]?.quote_status).toBe("STALE");
    expect(stale.watchlist[0]?.last_price).toBe(100.1);
    const closedFiles = work("flat");
    const closedMs = parseNow(CLOSED_NOW);
    const closed = await runMarketMonitorCycle({
      workDir: closedFiles.dir,
      nowText: CLOSED_NOW,
      scannerProvider: createFixtureTraderScannerProvider({
        candles: universeBook("flat"),
        quotes: quotes(closedMs, 3_600_000, 100.1),
      }),
      env: env(),
    });
    expect(closed.status).toBe("MARKET_CLOSED");
    expect(closed.watchlist[0]?.quote_status).toBe("MARKET CLOSED");
    expect(closed.watchlist[0]?.last_price).toBe(100.1);
  });

  it("does not treat a one-sided IEX quote as a last price", async () => {
    const provider = createAlpacaTraderScannerProvider({
      env: env(),
      transport: async (request) => {
        const url = new URL(request.url);
        if (url.pathname.endsWith("/quotes/latest")) {
          return {
            status: 200,
            body: JSON.stringify({ quote: { bp: 327.74, ap: 0, t: "2026-12-22T21:00:02Z" } }),
          };
        }
        return { status: 404, body: "{}" };
      },
    });
    const quote = await provider.getLatestQuote("AAPL", parseNow(CLOSED_NOW));
    expect(quote?.lastPrice).toBeNull();
    expect(quote?.timestampUtc).toBe("2026-12-22T21:00:02Z");
  });

  it("records scanner rejection reasons for the four existing strategies", async () => {
    const files = work("flat");
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    const strategies = new Set(state.scanner_rows.map((item) => item.setup_type));
    expect([...strategies].sort()).toEqual(["bear_flag", "breakout", "bull_flag", "oversold_bounce"]);
    expect(state.scanner_rows).toHaveLength(80);
    expect(state.scanner_rows.every((item) => item.matched === false && item.rejection_reason !== null)).toBe(true);
    expect(state.watchlist.every((item) => item.scanner_status === "Rejected" || item.scanner_status === "No setup")).toBe(true);
  });
});

describe("trader monitoring dashboard charts", () => {
  it("returns completed 1m and 5m candles and excludes a forming candle", async () => {
    const nowMs = parseNow(OPEN_NOW);
    const five = [
      bar("2026-10-19", 9, 30, 100),
      bar("2026-10-19", 9, 35, 101),
      bar("2026-10-19", 10, 45, 102),
      bar("2026-10-19", 10, 50, 103),
    ];
    const one = [
      bar("2026-10-19", 10, 47, 102),
      bar("2026-10-19", 10, 48, 102.2),
      bar("2026-10-19", 10, 50, 102.4),
    ];
    const cacheDir = mkdtempSync(join(tmpdir(), "trader-monitor-charts-"));
    const fiveChart = await loadTraderMonitorChart({
      symbol: "AAPL",
      interval: "5m",
      nowMs,
      allowNetwork: false,
      cacheDir,
      fixtureBars: five,
    });
    const oneChart = await loadTraderMonitorChart({
      symbol: "AAPL",
      interval: "1m",
      nowMs,
      allowNetwork: false,
      cacheDir,
      fixtureBars: one,
    });
    expect(fiveChart.interval).toBe("5m");
    expect(oneChart.interval).toBe("1m");
    expect(fiveChart.forming_excluded).toBe(true);
    expect(fiveChart.bars.every((item) => item.completion === "complete")).toBe(true);
    expect(fiveChart.bars.map((item) => item.close)).toEqual([100, 101, 102]);
    expect(fiveChart.bars.some((item) => item.close === 103)).toBe(false);
    expect(fiveChart.forming_bar?.completion).toBe("forming");
    expect(fiveChart.forming_bar?.close).toBe(103);
    expect(oneChart.bars.map((item) => item.close)).toEqual([102, 102.2]);
    expect(oneChart.bars.some((item) => item.close === 102.4)).toBe(false);
    expect(oneChart.forming_bar?.close).toBe(102.4);
    const traded = await loadTraderMonitorChart({
      symbol: "AAPL",
      interval: "5m",
      nowMs,
      allowNetwork: false,
      cacheDir: mkdtempSync(join(tmpdir(), "trader-monitor-trade-")),
      fixtureBars: five,
      latestTrade: { price: 103.4, timeMs: nowMs },
    });
    expect(traded.bars.map((item) => item.close)).toEqual([100, 101, 102]);
    expect(traded.forming_bar?.completion).toBe("forming");
    expect(traded.forming_bar?.close).toBe(103.4);
    expect(traded.forming_bar?.high).toBe(103.4);
    expect(traded.last_completed_candle_utc).toBe(fiveChart.last_completed_candle_utc);
    expect(fiveChart.last_completed_candle_utc).toBe(fiveChart.bars.at(-1)?.time_utc ?? null);
    expect(fiveChart.provider).toBe("fixture");
    expect(fiveChart.mixed_sources).toBe(false);
    expect(fiveChart.bars.every((item) => item.time_utc.includes("T"))).toBe(true);
  });

  it("does not mix Yahoo bars and does not substitute daily candles", async () => {
    const yahoo: TraderEntryChartProvider = {
      describe() {
        return { providerId: "yahoo", feed: "yahoo", available: true, reason: null, unofficial: true, note: "yahoo" };
      },
      async getChart() {
        return {
          symbol: "AAPL",
          bars: [bar("2026-10-19", 9, 30, 100)],
          prevClose: 99,
          dataTime: Math.floor(parseNow(OPEN_NOW) / 1000),
          source: "yahoo",
          feed: "yahoo",
          unofficial: true,
          granularity: "5m",
        };
      },
    };
    const rejected = await loadTraderMonitorChart({
      symbol: "AAPL",
      interval: "5m",
      nowMs: parseNow(OPEN_NOW),
      allowNetwork: false,
      cacheDir: mkdtempSync(join(tmpdir(), "trader-monitor-yahoo-")),
      provider: yahoo,
    });
    expect(rejected.bars).toEqual([]);
    expect(rejected.reason ?? "").toMatch(/Yahoo/);
    const dailyOnly = await loadTraderMonitorChart({
      symbol: "AAPL",
      interval: "5m",
      nowMs: parseNow(OPEN_NOW),
      allowNetwork: false,
      cacheDir: mkdtempSync(join(tmpdir(), "trader-monitor-daily-")),
      fixtureBars: [{ t: Math.floor(Date.parse("2026-10-16T20:00:00.000Z") / 1000), o: 99, h: 100, l: 98, c: 99, v: 1000 }],
    });
    expect(dailyOnly.bars).toEqual([]);
    expect(dailyOnly.reason ?? "").toMatch(/Daily candles were not substituted|unavailable/i);
  });

  it("labels a closed-market chart and reuses the cached snapshot", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "trader-monitor-closed-"));
    const bars = [bar("2026-10-16", 9, 30, 100), bar("2026-10-16", 15, 55, 101)];
    const first = await loadTraderMonitorChart({
      symbol: "MSFT",
      interval: "5m",
      nowMs: parseNow(CLOSED_NOW),
      allowNetwork: false,
      cacheDir,
      fixtureBars: bars,
    });
    const second = await loadTraderMonitorChart({
      symbol: "MSFT",
      interval: "5m",
      nowMs: parseNow(CLOSED_NOW) + 5_000,
      allowNetwork: false,
      cacheDir,
      fixtureBars: bars,
    });
    expect(first.market_status).toBe("MARKET CLOSED");
    expect(first.bars.length).toBeGreaterThan(0);
    expect(second.cached).toBe(true);
    expect(second.bars).toEqual(first.bars);
  });
});

describe("trader monitoring dashboard health and API", () => {
  it("keeps worker health ok during a 5-minute closed poll when the heartbeat is 4 minutes old", () => {
    expect(heartbeatStaleAfterMs(300_000)).toBe(360_000);
    const nowMs = Date.parse("2026-12-23T06:27:09Z");
    const healthy = evaluateMonitorHealth({
      workerRunning: true,
      heartbeatUtc: "2026-12-23T06:22:52Z",
      lastSuccessUtc: "2026-12-23T06:22:52Z",
      pollIntervalMs: 300_000,
      nowMs,
      stateHealth: "ok",
      dataFreshness: "fresh",
    });
    expect(healthy.health).toBe("ok");
    expect(healthy.worker_stale).toBe(false);
    expect(healthy.data_stale).toBe(false);
    const missed = evaluateMonitorHealth({
      workerRunning: true,
      heartbeatUtc: "2026-12-23T06:20:00Z",
      lastSuccessUtc: "2026-12-23T06:22:52Z",
      pollIntervalMs: 300_000,
      nowMs,
      stateHealth: "ok",
      dataFreshness: "fresh",
    });
    expect(missed.health).toBe("stale");
    const oldPoll = evaluateMonitorHealth({
      workerRunning: true,
      heartbeatUtc: "2026-12-23T06:27:00Z",
      lastSuccessUtc: "2026-12-23T06:00:00Z",
      pollIntervalMs: 300_000,
      nowMs,
      stateHealth: "ok",
      dataFreshness: "fresh",
    });
    expect(oldPoll.health).toBe("ok");
    expect(oldPoll.data_stale).toBe(true);
  });

  it("serves a read-only watchlist snapshot and rejects POST", async () => {
    const files = work("flat");
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    writeMarketMonitorLock(files.paths.lock, {
      pid: process.pid,
      owner: "dashboard",
      started_at_utc: "2026-10-19T14:50:00Z",
      heartbeat_utc: "2026-10-19T14:46:00Z",
    });
    const response = await dashboardRequest("/api/trader-market-monitor", {
      traderMarketMonitorStatePath: files.paths.state,
      traderMarketMonitorLockPath: files.paths.lock,
      traderObservationStatePath: observationPaths({ workDir: files.dir }).state,
      traderObservationHistoryPath: observationPaths({ workDir: files.dir }).history,
      traderObservationEventsPath: observationPaths({ workDir: files.dir }).events,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as {
      orderAuthorized: boolean;
      submissionEnabled: boolean;
      refresh_interval_ms: number;
      health: string;
      data_stale: boolean;
      state: { watchlist: { symbol: string; last_price: number | null }[] } | null;
    };
    expect(body.orderAuthorized).toBe(false);
    expect(body.submissionEnabled).toBe(false);
    expect(body.refresh_interval_ms).toBe(8000);
    expect(body.state?.watchlist).toHaveLength(20);
    expect(body.state?.watchlist.every((item) => item.last_price === null)).toBe(true);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-market-monitor",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(OPEN_NOW),
      token: null,
    });
    expect(blocked.status).toBe(405);
  });

  it("serves a read-only chart endpoint and rejects POST", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "trader-monitor-api-chart-"));
    const response = await dashboardRequest("/api/trader-market-monitor/chart?symbol=AAPL&interval=5m", {
      traderMarketMonitorChartCacheDir: cacheDir,
      traderMarketMonitorChartAllowNetwork: false,
      traderMarketMonitorChartBars: [bar("2026-10-19", 9, 30, 100), bar("2026-10-19", 10, 45, 101), bar("2026-10-19", 10, 50, 102)],
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { bars: { close: number }[]; forming_bar: { close: number; completion: string } | null; forming_excluded: boolean; orderAuthorized: boolean; mixed_sources: boolean; provider: string };
    expect(body.forming_excluded).toBe(true);
    expect(body.bars.map((item) => item.close)).toEqual([100, 101]);
    expect(body.forming_bar?.completion).toBe("forming");
    expect(body.forming_bar?.close).toBe(102);
    expect(body.orderAuthorized).toBe(false);
    expect(body.mixed_sources).toBe(false);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-market-monitor/chart",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(OPEN_NOW),
      token: null,
    });
    expect(blocked.status).toBe(405);
  });

  it("tolerates an older monitor snapshot without a watchlist and reports a missing backend snapshot", async () => {
    const files = work("flat");
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    const { watchlist: _watchlist, checksum: _checksum, ...rest } = state;
    const legacy = { ...rest, checksum: checksumState({ ...rest, checksum: "" } as MarketMonitorState) };
    writeFileSync(files.paths.state, JSON.stringify(legacy));
    const loaded = loadTraderMarketMonitorDashboard({
      statePath: files.paths.state,
      lockPath: files.paths.lock,
      nowMs: parseNow(OPEN_NOW),
    });
    expect(loaded.state?.watchlist).toHaveLength(20);
    expect(loaded.state?.watchlist.every((item) => item.last_price === null)).toBe(true);
    const missing = loadTraderMarketMonitorDashboard({
      statePath: join(files.dir, "missing-state.json"),
      lockPath: files.paths.lock,
      nowMs: parseNow(OPEN_NOW),
    });
    expect(missing.state).toBeNull();
    expect(missing.error).toMatch(/No market monitor state/);
    expect(missing.data_stale).toBe(true);
  });

  it("does not start a second worker when the dashboard is refreshed", async () => {
    const files = work("flat");
    writeMarketMonitorLock(files.paths.lock, {
      pid: process.pid,
      owner: "dashboard",
      started_at_utc: "2026-10-19T14:50:00Z",
      heartbeat_utc: "2026-10-19T14:50:00Z",
    });
    const blocked = startMarketMonitorWorker({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
      once: true,
    });
    expect(blocked.started).toBe(false);
    stopMarketMonitorWorker(files.dir);
  });
});

describe("trader monitoring dashboard candidates and safety", () => {
  it("persists candidate stage evidence and a genuine trigger price when entry recorded one", async () => {
    const files = work("breakout");
    const mocked = mockTransport(defaultHandler());
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
      stop: "or-mid",
      target: "1R",
    });
    expect(state.candidates[0]?.symbol).toBe("TSLA");
    const history = readHistory(observationPaths({ workDir: files.dir }).history).records;
    expect(history.length).toBeGreaterThan(0);
    expect(history[0]?.stages.length).toBeGreaterThan(0);
    expect(history[0]?.submitted).toBe(false);
    expect(history[0]?.orderAuthorized).toBe(false);
    if (history[0]?.trigger_price !== null && history[0]?.trigger_price !== undefined) {
      expect(Number.isFinite(history[0].trigger_price)).toBe(true);
    }
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
  }, 60000);

  it("keeps dashboard presentation files free of order controls and documents disconnected handling", () => {
    const app = readFileSync("src/web/public/app.js", "utf8");
    const html = readFileSync("src/web/public/index.html", "utf8");
    expect(app).toContain("Dashboard backend is disconnected");
    expect(app).toContain("Last UI refresh");
    expect(app).toContain("Last successful market data");
    expect(app).toContain("/api/trader-market-monitor/chart");
    expect(app).toContain("forming_bar");
    expect(app).toContain("Live forming candle");
    expect(app).toContain("MARKET CLOSED");
    expect(app).toContain("DATA UNAVAILABLE");
    expect(app).toContain("No genuine candidate is recorded");
    expect(app).toContain("This page cannot approve, submit, execute, cancel, or modify an order.");
    expect(app).not.toMatch(/id=\"[^\"]*(submit|authorize|execute)[^\"]*\"/i);
    expect(html).not.toMatch(/submit order|authorize order/i);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
  });
});
