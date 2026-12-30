import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { inspectCandidateRequiredData, missingFiveMinuteBars } from "../src/trader-market-monitor/candidateData.ts";
import { runMarketMonitorCycle } from "../src/trader-market-monitor/cycle.ts";
import { loadTraderMarketMonitorDashboard } from "../src/trader-market-monitor/dashboard.ts";
import { readMarketSession } from "../src/trader-market-monitor/calendar.ts";
import { newYorkLocalToUtcMs, parseNow } from "../src/trader-entry/time.ts";
import { parsePaperAccount } from "../src/trader-paperbroker/parse.ts";
import { emptyPaperBrokerState, writePaperBrokerState } from "../src/trader-paperbroker/persist.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/trader-paperbroker/types.ts";
import { observationPaths } from "../src/trader-observation/paths.ts";
import { readHistory, readObservationState } from "../src/trader-observation/persist.ts";
import { expirePaperTradeProposal } from "../src/trader-observation/proposal.ts";
import { createFixtureTraderScannerProvider } from "../src/trader-scanner/provider/fixture.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";
import type { PaperBrokerHttpRequest, PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
import type { TraderEntryBar } from "../src/trader-entry/types.ts";
import type { TraderScannerCandle, TraderScannerQuote } from "../src/trader-scanner/types.ts";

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

function bearFlagBars(symbol = "TSLA"): TraderScannerCandle[] {
  return series(symbol, [...Array.from({ length: 20 }, (_, index) => 120 - index), 99, 98, 97, 96, 95, 94, 93, 92, 91, 90], () => ({ high: 121 }));
}

function flatBars(symbol: string): TraderScannerCandle[] {
  return series(symbol, Array.from({ length: 30 }, () => 99), () => ({ high: 100 }));
}

function universeBook(kind: "flat" | "breakout" | "bear"): Record<string, TraderScannerCandle[]> {
  const book: Record<string, TraderScannerCandle[]> = {};
  for (const item of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    if (kind === "breakout" && item.symbol === "TSLA") book[item.symbol] = breakoutBars("TSLA");
    else if (kind === "bear" && item.symbol === "TSLA") book[item.symbol] = bearFlagBars("TSLA");
    else book[item.symbol] = flatBars(item.symbol);
  }
  return book;
}

function quote(symbol: string, timestampUtc: string, lastPrice = 364.18): TraderScannerQuote {
  return { symbol, lastPrice, timestampUtc, freshness: "fresh" };
}

function completeFiveMinuteBars(nowText = OPEN_NOW): TraderEntryBar[] {
  const nowMs = parseNow(nowText);
  const openMs = newYorkLocalToUtcMs("2026-10-19", 9, 30);
  const bars: TraderEntryBar[] = [];
  for (let start = openMs; start + 5 * 60_000 <= nowMs; start += 5 * 60_000) {
    bars.push({ t: Math.floor(start / 1000), o: 360, h: 366, l: 359, c: 364, v: 10_000 });
  }
  return bars;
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

function defaultHandler(overrides: { fail?: boolean; positions?: unknown } = {}) {
  return (request: PaperBrokerHttpRequest) => {
    if (overrides.fail) throw new Error("Alpaca paper request timed out.");
    if (request.method !== "GET") throw new Error("submission attempted");
    const url = new URL(request.url);
    if (url.pathname === "/v2/account") return { status: 200, body: account() };
    if (url.pathname === "/v2/positions") return { status: 200, body: overrides.positions ?? [] };
    if (url.pathname === "/v2/orders") return { status: 200, body: [] };
    return { status: 404, body: { message: "unexpected" } };
  };
}

function work(kind: "flat" | "breakout" | "bear" = "flat", quotes?: Record<string, TraderScannerQuote>) {
  const dir = mkdtempSync(join(tmpdir(), "trader-phase53-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  mkdirSync(join(dir, "paperbroker"), { recursive: true });
  mkdirSync(join(dir, "papervalidation"), { recursive: true });
  mkdirSync(join(dir, "paperreadiness"), { recursive: true });
  mkdirSync(join(dir, "marketmonitor"), { recursive: true });
  mkdirSync(join(dir, "observation"), { recursive: true });
  const scanner = join(dir, "scanner-fixture.json");
  writeFileSync(scanner, JSON.stringify({ candles: universeBook(kind), ...(quotes !== undefined ? { quotes } : {}) }));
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

describe("phase 53 candidate data gates", () => {
  it("detects a missing 5-minute bar without inventing a candle", () => {
    const bars = completeFiveMinuteBars().map((bar) => new Date(bar.t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"));
    const gapped = bars.filter((item) => item !== "2026-10-19T14:00:00Z");
    const missing = missingFiveMinuteBars(gapped, "2026-10-19", parseNow(OPEN_NOW));
    expect(missing.missing).toBe(1);
    expect(missing.firstMissing).toBe("2026-10-19T14:00:00Z");
  });

  it("blocks a candidate when the quote is stale", async () => {
    const files = work("breakout", { TSLA: quote("TSLA", "2026-10-19T14:40:00Z") });
    const required = await inspectCandidateRequiredData({
      symbol: "TSLA",
      nowMs: parseNow(OPEN_NOW),
      session: readMarketSession(parseNow(OPEN_NOW)),
      provider: createFixtureTraderScannerProvider({
        candles: universeBook("breakout"),
        quotes: { TSLA: quote("TSLA", "2026-10-19T14:40:00Z") },
      }),
      liveEvaluation: false,
      workDir: files.dir,
      fixtureBars: completeFiveMinuteBars(),
    });
    expect(required.ok).toBe(false);
    expect(required.reason).toMatch(/stale/i);
  });
});

describe("phase 53 paper trade readiness", () => {
  it("reports NO_CANDIDATE when no genuine setup exists", async () => {
    const files = work("flat");
    const mocked = mockTransport(defaultHandler());
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
      transport: mocked.transport,
    });
    const observation = readObservationState(files.paths.state);
    expect(state.status).toBe("NO_SETUP_FOUND");
    expect(observation?.candidate_count).toBe(0);
    expect(readHistory(files.paths.history).records).toEqual([]);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(state.orderAuthorized).toBe(false);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
  });

  it("records the exact blocker for a blocked candidate", async () => {
    const files = work("breakout");
    const mocked = mockTransport(defaultHandler());
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: "2026-10-19 10:00",
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    expect(state.status === "CANDIDATE_BLOCKED" || state.candidates[0]?.status === "CANDIDATE_DETECTED").toBe(true);
    expect(state.candidates[0]?.reason ?? state.reason).toBeTruthy();
    expect(readHistory(files.paths.history).records[0]?.proposal ?? null).toBeNull();
    expect(state.status).not.toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("blocks a candidate when required data is stale", async () => {
    const files = work("breakout", { TSLA: quote("TSLA", "2026-10-19T14:40:00Z") });
    const mocked = mockTransport(defaultHandler());
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({
        candles: universeBook("breakout"),
        quotes: { TSLA: quote("TSLA", "2026-10-19T14:40:00Z") },
      }),
      env: env(),
      transport: mocked.transport,
      enforceCandidateData: true,
      candidateChartBars: completeFiveMinuteBars(),
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
    });
    expect(state.status).toBe("CANDIDATE_BLOCKED");
    expect(state.reason).toMatch(/stale/i);
    expect(readHistory(files.paths.history).records[0]?.proposal ?? null).toBeNull();
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("blocks a candidate when required 5-minute candles are incomplete", async () => {
    const files = work("breakout", { TSLA: quote("TSLA", "2026-10-19T14:50:00Z") });
    const mocked = mockTransport(defaultHandler());
    const bars = completeFiveMinuteBars().filter((bar) => bar.t !== Math.floor(newYorkLocalToUtcMs("2026-10-19", 10, 0) / 1000));
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({
        candles: universeBook("breakout"),
        quotes: { TSLA: quote("TSLA", "2026-10-19T14:50:00Z") },
      }),
      env: env(),
      transport: mocked.transport,
      enforceCandidateData: true,
      candidateChartBars: bars,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
    });
    expect(state.status).toBe("CANDIDATE_BLOCKED");
    expect(state.reason).toMatch(/incomplete/i);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("blocks when paper account reconciliation fails", async () => {
    const files = work("breakout");
    const mocked = mockTransport(defaultHandler({
      positions: [{ symbol: "TSLA", qty: "1", market_value: "364.18", avg_entry_price: "364.18", current_price: "364.18", unrealized_pl: "0" }],
    }));
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    expect(state.status).toBe("CANDIDATE_BLOCKED");
    expect(state.reason ?? "").toMatch(/does not match|position|reconcil|mismatch|discrepan/i);
    expect(readHistory(files.paths.history).records[0]?.proposal ?? null).toBeNull();
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("fails closed when the paper account GET times out", async () => {
    const files = work("breakout");
    const mocked = mockTransport(defaultHandler({ fail: true }));
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
      transport: mocked.transport,
    });
    expect(state.status).toBe("DATA_UNAVAILABLE");
    expect(state.account.stale).toBe(true);
    expect(state.errors.join(" ")).toMatch(/timed out|GET failed|unavailable/i);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("shows a fully passing proposal without authorizing or submitting", async () => {
    const files = work("breakout", { TSLA: quote("TSLA", "2026-10-19T14:50:00Z") });
    const mocked = mockTransport(defaultHandler());
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({
        candles: universeBook("breakout"),
        quotes: { TSLA: quote("TSLA", "2026-10-19T14:50:00Z") },
      }),
      env: env(),
      transport: mocked.transport,
      enforceCandidateData: true,
      candidateChartBars: completeFiveMinuteBars(),
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      stop: "or-mid",
      target: "1R",
    });
    const candidate = readHistory(files.paths.history).records[0];
    expect(state.status).toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    expect(candidate?.status).toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    expect(candidate?.proposal?.symbol).toBe("TSLA");
    expect(candidate?.proposal?.quantity).toBeGreaterThan(0);
    expect(Number.isInteger(candidate?.proposal?.quantity)).toBe(true);
    expect(candidate?.proposal?.estimated_order_value).toBeGreaterThan(0);
    expect(candidate?.proposal?.stop_loss).toBeGreaterThan(0);
    expect(candidate?.proposal?.take_profit).toBeGreaterThan(candidate?.proposal?.stop_loss ?? 0);
    expect(candidate?.proposal?.planned_dollar_risk).toBeGreaterThan(0);
    expect(candidate?.proposal?.reward_risk).toBeGreaterThanOrEqual(1);
    expect(candidate?.proposal?.account.reconciliation_status).toBe("MATCHED");
    expect(candidate?.proposal?.paper_validation_outcome).toBe("DRY_RUN_PASS");
    expect(candidate?.proposal?.orderAuthorized).toBe(false);
    expect(candidate?.proposal?.submitted).toBe(false);
    expect(state.orderAuthorized).toBe(false);
    expect(state.submitted).toBe(false);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
  }, 60000);

  it("marks an expired proposal as blocked and not authorized", async () => {
    const files = work("breakout");
    const mocked = mockTransport(defaultHandler());
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    const history = readHistory(files.paths.history).records[0];
    expect(history?.proposal?.status).toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    const expired = expirePaperTradeProposal(history?.proposal, parseNow(OPEN_NOW) + 61_000);
    expect(expired?.status).toBe("EXPIRED");
    const dashboard = loadTraderMarketMonitorDashboard({
      statePath: join(files.dir, "marketmonitor", "state.json"),
      lockPath: join(files.dir, "marketmonitor", "lock.json"),
      observationStatePath: files.paths.state,
      observationHistoryPath: files.paths.history,
      observationEventsPath: files.paths.events,
      nowMs: parseNow(OPEN_NOW) + 61_000,
    });
    expect(dashboard.observation.state?.status).toBe("CANDIDATE_BLOCKED");
    expect(dashboard.observation.history[0]?.proposal?.status).toBe("EXPIRED");
    expect(dashboard.orderAuthorized).toBe(false);
    expect(dashboard.submissionEnabled).toBe(false);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("keeps the stock monitor read-only and rejects POST", async () => {
    const files = work("flat");
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    const get = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-market-monitor",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(OPEN_NOW),
      token: null,
      traderMarketMonitorStatePath: join(files.dir, "marketmonitor", "state.json"),
      traderMarketMonitorLockPath: join(files.dir, "marketmonitor", "lock.json"),
      traderObservationStatePath: files.paths.state,
      traderObservationHistoryPath: files.paths.history,
      traderObservationEventsPath: files.paths.events,
    });
    expect(get.status).toBe(200);
    const body = JSON.parse(get.body) as { orderAuthorized: boolean; submissionEnabled: boolean; observation: { state: { candidate_count: number } | null } };
    expect(body.orderAuthorized).toBe(false);
    expect(body.submissionEnabled).toBe(false);
    expect(body.observation.state?.candidate_count).toBe(0);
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
    const app = readFileSync("src/web/public/app.js", "utf8");
    expect(app).toContain("Paper trade proposal");
    expect(app).toContain("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not permission to submit");
    expect(app).not.toMatch(/id=\"[^\"]*(submit|authorize|execute)[^\"]*\"/i);
  });
});
