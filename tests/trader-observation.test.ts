import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { runMarketMonitorCycle } from "../src/trader-market-monitor/cycle.ts";
import { startMarketMonitorWorker, stopMarketMonitorWorker } from "../src/trader-market-monitor/worker.ts";
import { writeMarketMonitorLock } from "../src/trader-market-monitor/persist.ts";
import { observationPaths } from "../src/trader-observation/paths.ts";
import { readEvents, readHistory, readObservationState } from "../src/trader-observation/persist.ts";
import { parseNow } from "../src/trader-entry/time.ts";
import { parsePaperAccount } from "../src/trader-paperbroker/parse.ts";
import { emptyPaperBrokerState, writePaperBrokerState } from "../src/trader-paperbroker/persist.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/trader-paperbroker/types.ts";
import { createFixtureTraderScannerProvider } from "../src/trader-scanner/provider/fixture.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";
import type { PaperBrokerHttpRequest, PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
import type { TraderScannerCandle } from "../src/trader-scanner/types.ts";

const OPEN_NOW = "2026-10-19 10:50";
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

function defaultHandler(overrides: { fail?: boolean } = {}) {
  return (request: PaperBrokerHttpRequest) => {
    if (overrides.fail) throw new Error("broker API unavailable");
    if (request.method !== "GET") throw new Error("submission attempted");
    const url = new URL(request.url);
    if (url.pathname === "/v2/account") return { status: 200, body: account() };
    if (url.pathname === "/v2/positions") return { status: 200, body: [] };
    if (url.pathname === "/v2/orders") return { status: 200, body: [] };
    return { status: 404, body: { message: "unexpected" } };
  };
}

function work(kind: "flat" | "breakout" = "flat") {
  const dir = mkdtempSync(join(tmpdir(), "trader-observation-"));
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
  return { dir, scanner, paths: observationPaths({ workDir: dir }) };
}

async function observe(files: ReturnType<typeof work>, extras: Record<string, unknown> = {}) {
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
    ...extras,
  });
  return { state, mocked, observation: readObservationState(files.paths.state), history: readHistory(files.paths.history), events: readEvents(files.paths.events) };
}

describe("trader-observation persistence", () => {
  it("records no setup across all 20 watchlist symbols without inventing a candidate", async () => {
    const files = work("flat");
    const result = await observe(files);
    expect(result.state.symbols_scanned).toBe(20);
    expect(result.observation?.status).toBe("NO_SETUP_FOUND");
    expect(result.observation?.candidate_count).toBe(0);
    expect(result.history.records).toEqual([]);
    expect(result.observation?.orderAuthorized).toBe(false);
    expect(JSON.stringify(result.observation)).not.toMatch(/papersecret|ALPACA_/);
  });

  it("detects a genuine fixture candidate, persists stage evidence, and does not authorize", async () => {
    const files = work("breakout");
    const result = await observe(files);
    const candidate = result.history.records[0];
    expect(candidate?.symbol).toBe("TSLA");
    expect(candidate?.setup_type).toBe("breakout");
    expect(candidate?.live_evaluation).toBe(false);
    expect(candidate?.stages.map((item) => item.name)).toEqual([
      "market_data", "account", "reconciliation", "scanner", "entry", "exit", "timemachine", "budget", "risk", "integration", "buying_power", "bracket", "paperbroker", "papervalidation",
    ]);
    expect(candidate?.stages.every((item) => item.executed_at_utc.endsWith("Z") && item.executed_at_ny.length > 0)).toBe(true);
    expect(candidate?.status).toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    expect(candidate?.stages.every((item) => item.status === "PASS")).toBe(true);
    expect(candidate?.orderAuthorized).toBe(false);
    expect(candidate?.submitted).toBe(false);
    expect(result.mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
    expect(result.observation?.submissionEnabled).toBe(false);
    expect(result.observation?.signalEligible).toBe(false);
  }, 60000);

  it("suppresses duplicate observations across polling cycles and restarts", async () => {
    const files = work("breakout");
    const first = await observe(files);
    const second = await observe(files);
    expect(first.history.records).toHaveLength(1);
    expect(second.history.records).toHaveLength(1);
    expect(second.events.events.some((item) => item.kind === "duplicate_suppressed")).toBe(true);
    unlinkSync(join(files.dir, "marketmonitor", "state.json"));
    const restarted = await observe(files);
    expect(restarted.history.records).toHaveLength(1);
  }, 60000);

  it("rejects a forming candle and does not record it as a completed candidate", async () => {
    const files = work("flat");
    const book = universeBook("flat");
    const last = book.TSLA?.at(-1);
    if (last === undefined || book.TSLA === undefined) throw new Error("missing TSLA fixture");
    book.TSLA = [...book.TSLA.slice(0, -1), { ...last, completion: "incomplete" }];
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({ candles: book }),
      env: env(),
    });
    const observation = readObservationState(files.paths.state);
    expect(observation?.status).toBe("DATA_UNAVAILABLE");
    expect(observation?.candidate_count).toBe(0);
    expect(readHistory(files.paths.history).records).toEqual([]);
  });
});

describe("trader-observation pipeline stages", () => {
  it("records Entry waiting or blocked and marks later stages NOT_RUN", async () => {
    const files = work("breakout");
    const result = await observe(files, { nowText: "2026-10-19 10:00" });
    const candidate = result.history.records[0];
    const entry = candidate?.stages.find((item) => item.name === "entry");
    expect(entry?.status === "WAITING" || entry?.status === "BLOCK").toBe(true);
    expect(candidate?.stages.find((item) => item.name === "exit")?.status).toBe("NOT_RUN");
    expect(candidate?.stages.find((item) => item.name === "papervalidation")?.status).toBe("NOT_RUN");
    expect(candidate?.status === "CANDIDATE_WAITING" || candidate?.status === "CANDIDATE_BLOCKED").toBe(true);
  }, 60000);

  it("records an Exit blocker and does not skip later stages as PASS", async () => {
    const files = work("breakout");
    const result = await observe(files, { stop: "price:400" });
    const candidate = result.history.records[0];
    expect(candidate?.stages.find((item) => item.name === "exit")?.status).toBe("BLOCK");
    expect(candidate?.stages.find((item) => item.name === "timemachine")?.status).toBe("NOT_RUN");
    expect(candidate?.status).toBe("CANDIDATE_BLOCKED");
  }, 60000);

  it("records a TimeMachine blocker", async () => {
    const files = work("breakout");
    const result = await observe(files, { timemachineOfflinePath: join(files.dir, "missing-tm.json") });
    const candidate = result.history.records[0];
    expect(candidate?.stages.find((item) => item.name === "timemachine")?.status === "BLOCK" || candidate?.stages.find((item) => item.name === "timemachine")?.status === "ERROR").toBe(true);
    expect(candidate?.stages.find((item) => item.name === "budget")?.status).toBe("NOT_RUN");
  }, 60000);

  it("records a Risk blocker", async () => {
    const files = work("breakout");
    unlinkSync(join(files.dir, "prices.json"));
    const result = await observe(files);
    const candidate = result.history.records[0];
    expect(candidate?.stages.find((item) => item.name === "risk")?.status).toBe("BLOCK");
    expect(candidate?.stages.find((item) => item.name === "integration")?.status).toBe("NOT_RUN");
    expect(candidate?.status).toBe("CANDIDATE_BLOCKED");
  }, 60000);

  it("records missing budget before promoting a candidate", async () => {
    const files = work("breakout");
    writeFileSync(join(files.dir, "config.json"), JSON.stringify({
      no_entries_before: "09:45",
      no_entries_after: "15:30",
      flat_by: "15:55",
      min_reward_risk: 1,
    }));
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    const observation = readObservationState(files.paths.state);
    expect(observation?.status).toBe("DATA_UNAVAILABLE");
    expect(observation?.reason ?? "").toMatch(/budget|missing/i);
    expect(observation?.candidate_count).toBe(0);
  });

  it("records failed reconciliation and does not show READY", async () => {
    const files = work("breakout");
    writePaperBrokerState(join(files.dir, "paperbroker", "state.json"), {
      ...emptyPaperBrokerState(),
      paper_verified: true,
      account: parsePaperAccount(account(), "2026-10-19T14:50:00Z"),
      last_successful_sync: "2026-10-19T14:50:00Z",
      ledger: [{
        client_order_id: "txpb-20261019-missinglocal01",
        broker_order_id: "missing-broker-order",
        symbol: "TSLA",
        side: "buy",
        status: "ACCEPTED",
        qty: 1,
        filled_qty: 0,
        remaining_qty: 1,
        filled_avg_price: null,
        submitted_at: "2026-10-19T14:50:00Z",
        updated_at: "2026-10-19T14:50:00Z",
        request_id: null,
        protection_confirmed: false,
        legs: [],
      }],
    });
    const result = await observe(files);
    expect(result.history.records[0]?.status).not.toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    expect(result.observation?.reconciliation_status === "DISCREPANCY" || result.history.records[0]?.stages.find((item) => item.name === "reconciliation")?.status === "BLOCK").toBe(true);
  }, 60000);
});

describe("trader-observation failures and recovery", () => {
  it("records missing or stale data without inventing a candidate", async () => {
    const files = work("flat");
    const book = universeBook("flat");
    for (const symbol of Object.keys(book)) {
      book[symbol] = series(symbol, Array.from({ length: 30 }, () => 99), () => ({ high: 100 }), "2026-10-01");
    }
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({ candles: book }),
      env: env(),
    });
    const observation = readObservationState(files.paths.state);
    expect(observation?.status).toBe("DATA_UNAVAILABLE");
    expect(readEvents(files.paths.events).events.some((item) => item.kind === "stale_data" || item.kind === "data_failure")).toBe(true);
  });

  it("records API and rate-limit errors", async () => {
    const files = work("flat");
    await runMarketMonitorCycle({
      workDir: files.dir,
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
    expect(readEvents(files.paths.events).events.some((item) => item.kind === "rate_limit" || item.kind === "data_failure")).toBe(true);

    const failed = work("breakout");
    const mocked = mockTransport(defaultHandler({ fail: true }));
    await runMarketMonitorCycle({
      workDir: failed.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: failed.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    expect(readObservationState(failed.paths.state)?.status).toBe("DATA_UNAVAILABLE");
    expect(readEvents(failed.paths.events).events.some((item) => item.kind === "api_error" || item.kind === "data_failure" || item.kind === "stale_data")).toBe(true);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("preserves valid history when a corrupted record is present", async () => {
    const files = work("breakout");
    await observe(files);
    appendFileSync(files.paths.history, "{not-json\n", "utf8");
    const recovered = readHistory(files.paths.history);
    expect(recovered.corrupt).toBe(1);
    expect(recovered.records).toHaveLength(1);
    await observe(files);
    expect(readHistory(files.paths.history).records).toHaveLength(1);
    expect(readEvents(files.paths.events).events.some((item) => item.kind === "corrupt_record")).toBe(true);
  }, 60000);

  it("records worker restart and interrupted monitoring", async () => {
    const files = work("flat");
    writeMarketMonitorLock(join(files.dir, "marketmonitor", "lock.json"), {
      pid: 999_999,
      owner: "dead",
      started_at_utc: "2026-10-19T14:50:00Z",
      heartbeat_utc: "2026-10-19T14:50:00Z",
    });
    const started = startMarketMonitorWorker({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
      once: true,
      owner: "test",
    });
    expect(started.started).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 800));
    const events = readEvents(files.paths.events).events;
    expect(events.some((item) => item.kind === "worker_restart")).toBe(true);
    expect(events.some((item) => item.kind === "interruption")).toBe(true);
    stopMarketMonitorWorker(files.dir);
  });
});

describe("trader-observation dashboard", () => {
  it("serves read-only GET endpoints and rejects POST", async () => {
    const files = work("flat");
    await observe(files);
    const monitor = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-market-monitor",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(OPEN_NOW),
      token: null,
      traderMarketMonitorStatePath: join(files.dir, "marketmonitor", "state.json"),
      traderMarketMonitorLockPath: join(files.dir, "marketmonitor", "lock.json"),
    });
    expect(monitor.status).toBe(200);
    const monitorBody = JSON.parse(monitor.body) as { observation: { state: { status: string } | null }; orderAuthorized: boolean };
    expect(monitorBody.orderAuthorized).toBe(false);
    expect(monitorBody.observation.state?.status).toBe("NO_SETUP_FOUND");
    const observation = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-observation",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(OPEN_NOW),
      token: null,
      traderObservationStatePath: files.paths.state,
      traderObservationHistoryPath: files.paths.history,
      traderObservationEventsPath: files.paths.events,
    });
    expect(observation.status).toBe(200);
    const body = JSON.parse(observation.body) as { orderAuthorized: boolean; submissionEnabled: boolean; signalEligible: boolean };
    expect(body.orderAuthorized).toBe(false);
    expect(body.submissionEnabled).toBe(false);
    expect(body.signalEligible).toBe(false);
    const blockedMonitor = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-market-monitor",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(OPEN_NOW),
      token: null,
    });
    const blockedObservation = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-observation",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(OPEN_NOW),
      token: null,
    });
    expect(blockedMonitor.status).toBe(405);
    expect(blockedObservation.status).toBe(405);
  });
});
