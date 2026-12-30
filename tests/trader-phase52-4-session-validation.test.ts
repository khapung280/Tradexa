import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { loadTraderMonitorChart } from "../src/trader-market-monitor/chart.ts";
import { readMarketSession } from "../src/trader-market-monitor/calendar.ts";
import { runMarketMonitorCycle } from "../src/trader-market-monitor/cycle.ts";
import { marketMonitorPaths } from "../src/trader-market-monitor/paths.ts";
import { readMarketMonitorLock, writeMarketMonitorLock } from "../src/trader-market-monitor/persist.ts";
import { startMarketMonitorWorker, stopMarketMonitorWorker } from "../src/trader-market-monitor/worker.ts";
import { newYorkLocalToUtcMs, parseNow } from "../src/trader-entry/time.ts";
import { parsePaperAccount } from "../src/trader-paperbroker/parse.ts";
import { emptyPaperBrokerState, writePaperBrokerState } from "../src/trader-paperbroker/persist.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/trader-paperbroker/types.ts";
import { PRACTICE_ORDER_NETWORK_ENABLED } from "../src/oanda/practiceExecution.ts";
import { readHistory } from "../src/trader-observation/persist.ts";
import { observationPaths } from "../src/trader-observation/paths.ts";
import { createFixtureTraderScannerProvider } from "../src/trader-scanner/provider/fixture.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";
import type { PaperBrokerHttpRequest, PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
import type { TraderEntryBar } from "../src/trader-entry/types.ts";
import type { TraderScannerCandle } from "../src/trader-scanner/types.ts";

const OPEN_NOW = "2026-10-19 10:50";
const ENTRY = "tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json";
const TM = "tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz";
const CFG = "tests/fixtures/trader-budget/paper-config.test.json";
const PAPER_CFG = "tests/fixtures/trader-paperbroker/config.example.json";
const NYSE_2026_CLOSED = new Set(["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"]);

function env(): NodeJS.ProcessEnv {
  return {
    ALPACA_PAPER_API_KEY_ID: "paperkeyid01",
    ALPACA_PAPER_SECRET_KEY: "papersecret01",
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

function mockTransport(): { transport: PaperBrokerHttpTransport; calls: PaperBrokerHttpRequest[] } {
  const calls: PaperBrokerHttpRequest[] = [];
  return {
    calls,
    transport: async (request) => {
      calls.push(request);
      if (request.method !== "GET") throw new Error("submission attempted");
      const url = new URL(request.url);
      if (url.pathname === "/v2/account") return { status: 200, body: JSON.stringify(account()), headers: { "x-request-id": "req-1" } };
      if (url.pathname === "/v2/positions") return { status: 200, body: "[]", headers: { "x-request-id": "req-1" } };
      if (url.pathname === "/v2/orders") return { status: 200, body: "[]", headers: { "x-request-id": "req-1" } };
      return { status: 404, body: JSON.stringify({ message: "unexpected" }), headers: { "x-request-id": "req-1" } };
    },
  };
}

function work(kind: "flat" | "breakout" = "flat") {
  const dir = mkdtempSync(join(tmpdir(), "trader-phase52-4-"));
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

function bar(dateKey: string, hour: number, minute: number, ohlc: { o: number; h: number; l: number; c: number; v?: number }): TraderEntryBar {
  return {
    t: Math.floor(newYorkLocalToUtcMs(dateKey, hour, minute) / 1000),
    o: ohlc.o,
    h: ohlc.h,
    l: ohlc.l,
    c: ohlc.c,
    v: ohlc.v ?? 1_000,
  };
}

describe("phase 52.4 session boundaries", () => {
  it("opens the cash session at 09:30 ET and closes it at 16:00 ET", () => {
    expect(readMarketSession(parseNow("2026-12-23 09:29")).cash_session_open).toBe(false);
    expect(readMarketSession(parseNow("2026-12-23 09:29")).phase).toBe("pre_market");
    expect(readMarketSession(parseNow("2026-12-23 09:30")).cash_session_open).toBe(true);
    expect(readMarketSession(parseNow("2026-12-23 09:30")).phase).toBe("regular");
    expect(readMarketSession(parseNow("2026-12-23 15:59")).cash_session_open).toBe(true);
    expect(readMarketSession(parseNow("2026-12-23 16:00")).cash_session_open).toBe(false);
    expect(readMarketSession(parseNow("2026-12-23 16:00")).phase).toBe("post_market");
  });

  it("does not treat overnight, pre-market, or post-market as regular-session validation", () => {
    expect(readMarketSession(parseNow("2026-12-23 01:41")).phase).toBe("closed");
    expect(readMarketSession(parseNow("2026-12-23 08:00")).phase).toBe("pre_market");
    expect(readMarketSession(parseNow("2026-12-23 17:00")).phase).toBe("post_market");
    expect(readMarketSession(parseNow("2026-12-23 01:41")).cash_session_open).toBe(false);
    expect(readMarketSession(parseNow("2026-12-25 11:00")).cash_session_open).toBe(false);
  });
});

describe("phase 52.4 coverage, freshness, and candles", () => {
  it("covers all 20 symbols and records scanner rejection reasons without inventing a candidate", async () => {
    const files = work("flat");
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    expect(state.symbols_scanned).toBe(20);
    expect(state.watchlist).toHaveLength(20);
    expect(state.scanner_rows).toHaveLength(80);
    expect(state.candidates).toEqual([]);
    expect(state.scanner_status).toBe("NO_SETUP_FOUND");
    expect(state.scanner_rows.every((item) => item.rejection_reason !== null)).toBe(true);
    expect(new Set(state.scanner_rows.map((item) => item.setup_type))).toEqual(new Set(["breakout", "bull_flag", "bear_flag", "oversold_bounce"]));
  });

  it("marks a stale quote delayed or stale during the cash session and keeps a missing price unavailable", async () => {
    const files = work("flat");
    const nowMs = parseNow(OPEN_NOW);
    const delayed = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({
        candles: universeBook("flat"),
        quotes: Object.fromEntries(DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => [item.symbol, {
          symbol: item.symbol,
          lastPrice: 100,
          timestampUtc: new Date(nowMs - 30_000).toISOString().replace(/\.\d{3}Z$/, "Z"),
          freshness: "stale" as const,
        }])),
      }),
      env: env(),
    });
    expect(delayed.watchlist[0]?.quote_status).toBe("DELAYED");
    const missing = work("flat");
    const unavailable = await runMarketMonitorCycle({
      workDir: missing.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: missing.scanner,
      env: env(),
    });
    expect(unavailable.watchlist.every((item) => item.last_price === null)).toBe(true);
    expect(unavailable.watchlist.every((item) => item.quote_status === "DATA UNAVAILABLE")).toBe(true);
  });

  it("keeps completed 1m and 5m candles consistent and excludes a forming candle", async () => {
    const nowMs = parseNow(OPEN_NOW);
    const one = [
      bar("2026-10-19", 10, 45, { o: 100, h: 101, l: 99.5, c: 100.4, v: 100 }),
      bar("2026-10-19", 10, 46, { o: 100.4, h: 101.2, l: 100.1, c: 100.8, v: 110 }),
      bar("2026-10-19", 10, 47, { o: 100.8, h: 101.5, l: 100.6, c: 101.1, v: 120 }),
      bar("2026-10-19", 10, 48, { o: 101.1, h: 101.6, l: 100.9, c: 101.3, v: 130 }),
      bar("2026-10-19", 10, 49, { o: 101.3, h: 101.8, l: 101.0, c: 101.4, v: 140 }),
      bar("2026-10-19", 10, 50, { o: 101.4, h: 102.0, l: 101.2, c: 101.7, v: 150 }),
    ];
    const five = [
      bar("2026-10-19", 10, 45, { o: 100, h: 101.8, l: 99.5, c: 101.4, v: 600 }),
      bar("2026-10-19", 10, 50, { o: 101.4, h: 102.0, l: 101.2, c: 101.7, v: 150 }),
    ];
    const cacheDir = mkdtempSync(join(tmpdir(), "phase52-4-charts-"));
    const oneChart = await loadTraderMonitorChart({ symbol: "AAPL", interval: "1m", nowMs, allowNetwork: false, cacheDir, fixtureBars: one });
    const fiveChart = await loadTraderMonitorChart({ symbol: "AAPL", interval: "5m", nowMs, allowNetwork: false, cacheDir, fixtureBars: five });
    expect(oneChart.bars.map((item) => item.time_utc)).toEqual([...oneChart.bars.map((item) => item.time_utc)].sort());
    expect(fiveChart.bars).toHaveLength(1);
    expect(oneChart.bars).toHaveLength(5);
    expect(fiveChart.bars[0]?.open).toBe(oneChart.bars[0]?.open);
    expect(fiveChart.bars[0]?.close).toBe(oneChart.bars.at(-1)?.close);
    expect(fiveChart.bars[0]?.high).toBe(Math.max(...oneChart.bars.map((item) => item.high)));
    expect(fiveChart.bars[0]?.low).toBe(Math.min(...oneChart.bars.map((item) => item.low)));
    expect(fiveChart.bars[0]?.volume).toBe(oneChart.bars.reduce((sum, item) => sum + (item.volume ?? 0), 0));
    expect(oneChart.bars.some((item) => item.close === 101.7)).toBe(false);
    expect(fiveChart.bars.some((item) => item.close === 101.7)).toBe(false);
    expect(oneChart.forming_bar?.close).toBe(101.7);
    expect(fiveChart.forming_bar?.close).toBe(101.7);
  });
});

describe("phase 52.4 worker, recovery, pipeline, and safety", () => {
  it("updates the worker heartbeat while waiting between polls", async () => {
    const files = work("flat");
    const started = startMarketMonitorWorker({
      workDir: files.dir,
      nowText: "2026-10-19 08:00",
      scannerFixturePath: files.scanner,
      env: env(),
      closedPollIntervalMs: 30_000,
      owner: "test",
    });
    expect(started.started).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const first = readMarketMonitorLock(files.paths.lock);
    expect(first?.heartbeat_utc).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 31_000));
    const later = readMarketMonitorLock(files.paths.lock);
    expect(later?.pid).toBe(first?.pid);
    expect(Date.parse(later?.heartbeat_utc ?? "")).toBeGreaterThan(Date.parse(first?.heartbeat_utc ?? ""));
    stopMarketMonitorWorker(files.dir);
  }, 45000);

  it("prevents a duplicate worker and recovers persisted observation history after restart", async () => {
    const files = work("breakout");
    const mocked = mockTransport();
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    const firstHistory = readHistory(observationPaths({ workDir: files.dir }).history).records;
    expect(firstHistory.length).toBeGreaterThan(0);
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
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    expect(readHistory(observationPaths({ workDir: files.dir }).history).records).toHaveLength(firstHistory.length);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("keeps later pipeline stages NOT_RUN after an Entry blocker", async () => {
    const files = work("breakout");
    const mocked = mockTransport();
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: "2026-10-19 10:00",
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    const candidate = readHistory(observationPaths({ workDir: files.dir }).history).records[0];
    expect(candidate?.stages.find((item) => item.name === "entry")?.status === "WAITING" || candidate?.stages.find((item) => item.name === "entry")?.status === "BLOCK").toBe(true);
    expect(candidate?.stages.find((item) => item.name === "exit")?.status).toBe("NOT_RUN");
    expect(candidate?.stages.find((item) => item.name === "papervalidation")?.status).toBe("NOT_RUN");
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("fails closed on API errors and records rate-limit backoff without submitting an order", async () => {
    const failed = work("breakout");
    const mocked = mockTransport();
    mocked.transport = async (request) => {
      mocked.calls.push(request);
      if (request.method !== "GET") throw new Error("submission attempted");
      return { status: 500, body: JSON.stringify({ message: "unavailable" }), headers: { "x-request-id": "req-fail" } };
    };
    const apiState = await runMarketMonitorCycle({
      workDir: failed.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: failed.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    expect(apiState.status).toBe("DATA_UNAVAILABLE");
    expect(apiState.submitted).toBe(false);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);

    const limited = work("flat");
    const rateState = await runMarketMonitorCycle({
      workDir: limited.dir,
      nowText: OPEN_NOW,
      env: env(),
      scannerProvider: {
        describe: () => ({
          providerId: "alpaca_iex",
          available: true,
          reason: null,
          feed: "iex",
          historicalOhlcv: true,
          fullMarketCoverage: false,
          licensingNote: "rate limit fixture",
        }),
        listUniverse: () => DEFAULT_TRADER_SCANNER_UNIVERSE,
        getDailyCandles: async () => ({ error: "rate_limited" }),
        getLatestQuote: async () => null,
      },
    });
    expect(rateState.status).toBe("DATA_UNAVAILABLE");
    expect(rateState.poll_interval_ms).toBeGreaterThanOrEqual(120_000);
    expect(rateState.submitted).toBe(false);
  }, 60000);

  it("keeps dashboard endpoints read-only and submission flags disabled", async () => {
    const posted = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-market-monitor",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(OPEN_NOW),
      token: null,
    });
    expect(posted.status).toBe(405);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
    expect(PRACTICE_ORDER_NETWORK_ENABLED).toBe(false);
  });
});
