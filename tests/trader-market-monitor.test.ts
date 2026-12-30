import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { nepalLocalToUtcMs, readMarketSession } from "../src/trader-market-monitor/calendar.ts";
import { candidateClockMs, isTransientCandidateDataBlock, runMarketMonitorCycle } from "../src/trader-market-monitor/cycle.ts";
import { marketMonitorPaths } from "../src/trader-market-monitor/paths.ts";
import { readMarketMonitorState, writeMarketMonitorLock } from "../src/trader-market-monitor/persist.ts";
import { startMarketMonitorWorker, stopMarketMonitorWorker } from "../src/trader-market-monitor/worker.ts";
import { parseNow, newYorkStamp, newYorkLocalToUtcMs } from "../src/trader-entry/time.ts";
import type { TraderEntryBar } from "../src/trader-entry/types.ts";
import type { TraderScannerQuote } from "../src/trader-scanner/types.ts";
import { parsePaperAccount } from "../src/trader-paperbroker/parse.ts";
import { emptyPaperBrokerState, writePaperBrokerState } from "../src/trader-paperbroker/persist.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/trader-paperbroker/types.ts";
import { createFixtureTraderScannerProvider } from "../src/trader-scanner/provider/fixture.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";
import type { PaperBrokerHttpRequest, PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
import type { TraderScannerCandle } from "../src/trader-scanner/types.ts";

const OPEN_NOW = "2026-10-19 10:50";
const CLOSED_NOW = "2026-12-23 01:04";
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

function defaultHandler(overrides: { fail?: boolean; staleRetrievedAt?: string } = {}) {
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
  const dir = mkdtempSync(join(tmpdir(), "trader-market-monitor-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  mkdirSync(join(dir, "paperbroker"), { recursive: true });
  mkdirSync(join(dir, "papervalidation"), { recursive: true });
  mkdirSync(join(dir, "paperreadiness"), { recursive: true });
  mkdirSync(join(dir, "marketmonitor"), { recursive: true });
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

describe("trader-market-monitor calendar", () => {
  it("uses America/New_York and does not treat Nepal local time as the cash session", () => {
    const nepalMorning = nepalLocalToUtcMs("2026-12-23", 11, 49);
    const stamp = newYorkStamp(nepalMorning);
    expect(stamp?.dateKey).toBe("2026-12-23");
    expect(stamp?.hour).toBe(1);
    expect(stamp?.minute).toBe(4);
    const session = readMarketSession(nepalMorning);
    expect(session.timezone).toBe("America/New_York");
    expect(session.cash_session_open).toBe(false);
    expect(session.phase).toBe("closed");
  });

  it("detects regular session, pre-market, post-market, weekend, holiday, and early close", () => {
    expect(readMarketSession(parseNow("2026-10-19 10:50")).phase).toBe("regular");
    expect(readMarketSession(parseNow("2026-10-19 08:00")).phase).toBe("pre_market");
    expect(readMarketSession(parseNow("2026-10-19 17:00")).phase).toBe("post_market");
    expect(readMarketSession(parseNow("2026-10-17 11:00")).reason).toBe("weekend");
    expect(readMarketSession(parseNow("2026-12-25 11:00")).reason).toMatch(/Christmas/);
    const early = readMarketSession(parseNow("2026-11-27 12:00"));
    expect(early.phase).toBe("regular");
    expect(early.early_close).toBe("day after Thanksgiving");
    expect(early.regular_close).toBe("13:00");
    expect(readMarketSession(parseNow("2026-11-27 13:30")).phase).toBe("post_market");
  });
});

describe("trader-market-monitor cycle", () => {
  it("scans all 20 watchlist symbols and reports NO_SETUP_FOUND during the cash session", async () => {
    const files = work("flat");
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    expect(state.status).toBe("NO_SETUP_FOUND");
    expect(state.symbols_scanned).toBe(20);
    expect(state.watchlist_size).toBe(20);
    expect(state.live_evaluation).toBe(false);
    expect(state.orderAuthorized).toBe(false);
    expect(state.submissionEnabled).toBe(false);
  });

  it("reports MARKET_CLOSED outside the cash session without inventing a candidate", async () => {
    const files = work("flat");
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: "2026-10-19 08:00",
      scannerFixturePath: files.scanner,
      env: env(),
    });
    expect(state.status).toBe("MARKET_CLOSED");
    expect(state.candidates).toEqual([]);
    expect(state.session.cash_session_open).toBe(false);
    expect(state.session.phase).toBe("pre_market");
  });

  it("rejects a forming candle and does not treat it as a completed signal", async () => {
    const files = work("flat");
    const book = universeBook("flat");
    const last = book.TSLA?.at(-1);
    if (last === undefined || book.TSLA === undefined) throw new Error("missing TSLA fixture");
    book.TSLA = [...book.TSLA.slice(0, -1), { ...last, completion: "incomplete" }];
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({ candles: book }),
      env: env(),
    });
    expect(state.status).toBe("DATA_UNAVAILABLE");
    expect(state.reason ?? state.errors.join(" ")).toMatch(/forming candle|incomplete/i);
  });

  it("detects a genuine fixture candidate and can reach READY_FOR_EXPLICIT_PAPER_AUTHORIZATION without authorizing", async () => {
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
    expect(state.status).toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    expect(state.orderAuthorized).toBe(false);
    expect(state.submitted).toBe(false);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
  }, 60000);

  it("does not treat a repeated completed-candle signal as a new candidate", async () => {
    const files = work("breakout");
    const mocked = mockTransport(defaultHandler());
    const first = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    const second = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    expect(first.candidates[0]?.duplicate).toBe(false);
    expect(second.candidates[0]?.duplicate).toBe(true);
    expect(second.candidate_history).toHaveLength(1);
  }, 60000);

  it("blocks a late or missing entry and does not skip the failed stage", async () => {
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
    expect(state.status).toBe("CANDIDATE_BLOCKED");
    expect(state.candidates[0]?.stages.find((item) => item.name === "entry")?.status).toBe("blocked");
  }, 60000);

  it("blocks an invalid stop or target", async () => {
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
      stop: "price:400",
      target: "1R",
    });
    expect(state.status).toBe("CANDIDATE_BLOCKED");
    expect(state.candidates[0]?.stages.find((item) => item.name === "exit")?.status).toBe("blocked");
  }, 60000);

  it("blocks a missing paper budget before promoting a candidate", async () => {
    const files = work("breakout");
    writeFileSync(join(files.dir, "config.json"), JSON.stringify({
      no_entries_before: "09:45",
      no_entries_after: "15:30",
      flat_by: "15:55",
      min_reward_risk: 1,
    }));
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    expect(state.status).toBe("DATA_UNAVAILABLE");
    expect(state.reason ?? "").toMatch(/budget|missing/i);
    expect(state.orderAuthorized).toBe(false);
  });

  it("fails closed on stale scanner data", async () => {
    const files = work("flat");
    const book = universeBook("flat");
    for (const symbol of Object.keys(book)) {
      book[symbol] = series(symbol, Array.from({ length: 30 }, () => 99), () => ({ high: 100 }), "2026-10-01");
    }
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerProvider: createFixtureTraderScannerProvider({ candles: book }),
      env: env(),
    });
    expect(state.status).toBe("DATA_UNAVAILABLE");
  });

  it("fails closed when the paper account GET fails", async () => {
    const files = work("breakout");
    const mocked = mockTransport(defaultHandler({ fail: true }));
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
    });
    expect(state.status).toBe("DATA_UNAVAILABLE");
    expect(state.account.stale).toBe(true);
  }, 60000);

  it("records rate-limit backoff without submitting an order", async () => {
    const files = work("flat");
    const state = await runMarketMonitorCycle({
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
    expect(state.status).toBe("DATA_UNAVAILABLE");
    expect(state.poll_interval_ms).toBeGreaterThanOrEqual(120_000);
    expect(state.submitted).toBe(false);
  });

  it("retries a completed-candle setup after a brief quote gap and does not retry a strategy block", async () => {
    expect(isTransientCandidateDataBlock("candidate quote is stale (181s). The candidate was blocked.")).toBe(true);
    expect(isTransientCandidateDataBlock("required 5-minute candles are incomplete (1 missing bar, first 2026-10-19T14:00:00Z). The candidate was blocked.")).toBe(true);
    expect(isTransientCandidateDataBlock("the 9:45 bar closed above the range high")).toBe(false);
    expect(isTransientCandidateDataBlock("exit plan is invalid: a buy needs stop < entry < target")).toBe(false);

    const files = work("breakout");
    const mocked = mockTransport(defaultHandler());
    const stale = await runMarketMonitorCycle({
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
    expect(stale.status).toBe("CANDIDATE_BLOCKED");
    expect(stale.candidates[0]?.duplicate).toBe(false);
    expect(stale.reason).toMatch(/stale/i);

    const retried = await runMarketMonitorCycle({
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
    });
    expect(retried.candidates[0]?.duplicate).toBe(false);
    expect(retried.candidates[0]?.reason ?? "").not.toMatch(/duplicate signal/i);

    const blocked = work("breakout");
    const strategy = await runMarketMonitorCycle({
      workDir: blocked.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
      stop: "price:400",
      target: "1R",
    });
    const again = await runMarketMonitorCycle({
      workDir: blocked.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      env: env(),
      transport: mocked.transport,
      stop: "price:400",
      target: "1R",
    });
    expect(strategy.status).toBe("CANDIDATE_BLOCKED");
    expect(again.candidates[0]?.duplicate).toBe(true);
    expect(again.candidates[0]?.reason ?? "").toMatch(/duplicate signal/i);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  }, 60000);

  it("judges each live candidate on the current clock and keeps a pinned clock", () => {
    const later = () => 95_000;
    expect(candidateClockMs({ liveEvaluation: true }, 0, later)).toBe(95_000);
    expect(candidateClockMs({ liveEvaluation: true, nowText: null }, 0, later)).toBe(95_000);
    expect(candidateClockMs({ liveEvaluation: true, nowMs: 0 }, 0, later)).toBe(0);
    expect(candidateClockMs({ liveEvaluation: true, nowText: OPEN_NOW }, 0, later)).toBe(0);
    expect(candidateClockMs({}, 0, later)).toBe(0);
  });

  it("refuses live evaluation mixed with fixtures", async () => {
    const files = work("flat");
    const state = await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      liveEvaluation: true,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    expect(state.status).toBe("DATA_UNAVAILABLE");
    expect(state.reason).toMatch(/Fixture candidates cannot be used as live candidates/);
  });
});

describe("trader-market-monitor worker", () => {
  it("prevents a duplicate worker and recovers after restart", async () => {
    const files = work("flat");
    writeMarketMonitorLock(files.paths.lock, {
      pid: process.pid,
      owner: "other",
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
    writeMarketMonitorLock(files.paths.lock, {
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
    await new Promise((resolve) => setTimeout(resolve, 500));
    const recovered = readMarketMonitorState(files.paths.state);
    expect(recovered?.status).toBe("NO_SETUP_FOUND");
    stopMarketMonitorWorker(files.dir);
  });
});

describe("trader-market-monitor dashboard", () => {
  it("serves a read-only dashboard and rejects POST", async () => {
    const files = work("flat");
    await runMarketMonitorCycle({
      workDir: files.dir,
      nowText: OPEN_NOW,
      scannerFixturePath: files.scanner,
      env: env(),
    });
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-market-monitor",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(OPEN_NOW),
      token: null,
      traderMarketMonitorStatePath: files.paths.state,
      traderMarketMonitorLockPath: files.paths.lock,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { orderAuthorized: boolean; submissionEnabled: boolean; credentialSource: string; state: { status: string } | null };
    expect(body.orderAuthorized).toBe(false);
    expect(body.submissionEnabled).toBe(false);
    expect(body.credentialSource).toBe("paper");
    expect(body.state?.status).toBe("NO_SETUP_FOUND");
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
});
