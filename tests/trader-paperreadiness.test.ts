import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { parseNow } from "../src/trader-entry/time.ts";
import { parseYahooChart, readOfflineChart } from "../src/trader-timemachine/bars.ts";
import { fingerprint } from "../src/trader-risk/fingerprint.ts";
import { parsePaperAccount } from "../src/trader-paperbroker/parse.ts";
import { emptyPaperBrokerState, writePaperBrokerState } from "../src/trader-paperbroker/persist.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/trader-paperbroker/types.ts";
import { paperReadinessPaths } from "../src/trader-paperreadiness/paths.ts";
import { readPaperReadinessState } from "../src/trader-paperreadiness/persist.ts";
import { validateSymbolCandles } from "../src/trader-paperreadiness/marketData.ts";
import { runTraderPaperReadiness } from "../src/trader-paperreadiness/run.ts";
import type { PaperBrokerHttpRequest, PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
import type { TraderScannerHttpTransport } from "../src/trader-scanner/provider/alpaca.ts";
import type { TraderScannerCandle } from "../src/trader-scanner/types.ts";
import type { RiskOrder } from "../src/trader-risk/types.ts";

const NOW = "2026-10-19 10:50";
const TODAY = "2026-10-19";
const ENTRY = "tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json";
const TM = "tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz";
const CFG = "tests/fixtures/trader-budget/paper-config.test.json";
const PAPER_CFG = "tests/fixtures/trader-paperbroker/config.example.json";
const KEY = "paperkeyid01";
const SECRET = "papersecret01";
const DATA_KEY = "datakeyid01";
const DATA_SECRET = "datasecret01";
const ORDER = JSON.parse(readFileSync("tests/fixtures/trader-risk/orders-tsla.json", "utf8")) as { orders: RiskOrder[] };

function env(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ALPACA_PAPER_API_KEY_ID: KEY,
    ALPACA_PAPER_SECRET_KEY: SECRET,
    ALPACA_MARKET_DATA_ENABLED: "true",
    ALPACA_API_KEY_ID: DATA_KEY,
    ALPACA_API_SECRET_KEY: DATA_SECRET,
    ALPACA_DATA_FEED: "iex",
    ...extra,
  };
}

function account(extra: Record<string, unknown> = {}) {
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
    ...extra,
  };
}

const NYSE_2026_CLOSED = new Set(["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"]);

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

function breakoutBars(): TraderScannerCandle[] {
  return series("TSLA", [...Array.from({ length: 29 }, () => 99), 103], (index) => index === 29 ? { high: 103.4, volume: 2_000 } : { high: 100 });
}

function flatBars(): TraderScannerCandle[] {
  return series("TSLA", Array.from({ length: 30 }, () => 99), () => ({ high: 100 }));
}

function mockTransport(handler: (request: PaperBrokerHttpRequest) => { status: number; body: unknown } | never): {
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

function defaultHandler(overrides: {
  account?: Record<string, unknown> | null;
  positions?: unknown;
  open?: unknown;
  closed?: unknown;
  fail?: boolean;
} = {}) {
  return (request: PaperBrokerHttpRequest) => {
    if (overrides.fail) throw new Error("broker API unavailable");
    if (request.method !== "GET") throw new Error("submission attempted");
    const url = new URL(request.url);
    if (url.pathname === "/v2/account") return { status: 200, body: overrides.account === null ? {} : (overrides.account ?? account()) };
    if (url.pathname === "/v2/positions") return { status: 200, body: overrides.positions ?? [] };
    if (url.pathname === "/v2/orders" && url.searchParams.get("status") === "open") return { status: 200, body: overrides.open ?? [] };
    if (url.pathname === "/v2/orders" && url.searchParams.get("status") === "closed") return { status: 200, body: overrides.closed ?? [] };
    if (url.pathname === "/v2/orders:by_client_order_id") return { status: 404, body: { message: "not found" } };
    return { status: 404, body: { message: "unexpected" } };
  };
}

function work(extra: { scanner?: TraderScannerCandle[]; seedLocal?: boolean; config?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "trader-paperreadiness-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  mkdirSync(join(dir, "paperbroker"), { recursive: true });
  mkdirSync(join(dir, "papervalidation"), { recursive: true });
  mkdirSync(join(dir, "paperreadiness"), { recursive: true });
  const scanner = join(dir, "scanner-fixture.json");
  writeFileSync(scanner, JSON.stringify({ candles: { TSLA: extra.scanner ?? breakoutBars() } }));
  writeFileSync(join(dir, "config.json"), extra.config ?? readFileSync(CFG));
  writeFileSync(join(dir, "portfolio.json"), JSON.stringify({ cash: 5000, positions: [] }));
  writeFileSync(join(dir, "prices.json"), JSON.stringify({
    as_of: "2026-10-19T14:50:00Z",
    prices: { TSLA: 364.18 },
    detail: { TSLA: { time: "2026-10-19T14:50:00Z" } },
  }));
  writeFileSync(join(dir, "state", "broker.json"), JSON.stringify({ orders: [] }));
  writeFileSync(join(dir, "paperbroker", "config.json"), readFileSync(PAPER_CFG));
  if (extra.seedLocal !== false) {
    writePaperBrokerState(join(dir, "paperbroker", "state.json"), {
      ...emptyPaperBrokerState(),
      paper_verified: true,
      account: parsePaperAccount(account(), "2026-10-19T14:50:00Z"),
      last_successful_sync: "2026-10-19T14:50:00Z",
    });
  }
  return { dir, scanner, paths: paperReadinessPaths({ workDir: dir }) };
}

function run(files: ReturnType<typeof work>, extra: Record<string, unknown> = {}, handler = defaultHandler()) {
  const mocked = mockTransport(handler);
  return {
    mocked,
    result: runTraderPaperReadiness({
      workDir: files.dir,
      nowText: NOW,
      env: env(),
      transport: mocked.transport,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
      symbol: "TSLA",
      stop: "or-mid",
      target: "1R",
      ...extra,
    }),
  };
}

function alpacaBars(count = 30, endDate = "2026-10-16") {
  return weekdayKeys(endDate, count).map((dateKey, index) => ({
    t: `${dateKey}T04:00:00Z`,
    o: index === count - 1 ? 103 : 99,
    h: index === count - 1 ? 103.4 : 100,
    l: 98.8,
    c: index === count - 1 ? 103 : 99,
    v: index === count - 1 ? 2_000 : 1_000,
  }));
}

function scannerTransport(handler: (url: string) => { status: number; body: unknown }): TraderScannerHttpTransport {
  return async (request) => {
    const result = handler(request.url);
    return { status: result.status, body: typeof result.body === "string" ? result.body : JSON.stringify(result.body) };
  };
}

describe("trader-paperreadiness market data", () => {
  it("accepts a successful historical candle retrieval", async () => {
    const files = work();
    const state = await runTraderPaperReadiness({
      workDir: files.dir,
      nowText: NOW,
      env: env(),
      transport: mockTransport(defaultHandler()).transport,
      allowNetwork: true,
      symbol: "TSLA",
      scannerTransport: scannerTransport((url) => {
        if (url.includes("/quotes/latest")) return { status: 200, body: { quotes: { TSLA: { t: "2026-10-19T14:49:50Z", bp: 364, ap: 364.2 } } } };
        return { status: 200, body: { bars: { TSLA: alpacaBars() }, next_page_token: null } };
      }),
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
    });
    expect(state.market_data.retrieval_ok).toBe(true);
    expect(state.market_data.provider).toBe("alpaca_iex");
    expect(state.market_data.feed).toBe("iex");
    expect(state.market_data.checks.find((item) => item.name === "historical_retrieval")?.ok).toBe(true);
  }, 60000);

  it("uses paper credentials for IEX GET only when explicitly selected", async () => {
    const files = work();
    const keys: string[] = [];
    const state = await runTraderPaperReadiness({
      workDir: files.dir,
      nowText: NOW,
      env: {
        ALPACA_PAPER_API_KEY_ID: KEY,
        ALPACA_PAPER_SECRET_KEY: SECRET,
        ALPACA_MARKET_DATA_ENABLED: "true",
        ALPACA_DATA_FEED: "iex",
      },
      credentialSource: "paper",
      transport: mockTransport(defaultHandler()).transport,
      allowNetwork: true,
      symbol: "TSLA",
      scannerTransport: async (request) => {
        keys.push(request.headers["APCA-API-KEY-ID"] ?? "");
        const url = request.url;
        const body = url.includes("/quotes/latest")
          ? { quotes: { TSLA: { t: "2026-10-19T14:49:50Z", bp: 364, ap: 364.2 } } }
          : { bars: { TSLA: alpacaBars() }, next_page_token: null };
        return { status: 200, body: JSON.stringify(body) };
      },
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
    });
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((item) => item === KEY)).toBe(true);
    expect(state.orderAuthorized).toBe(false);
    expect(state.submissionEnabled).toBe(false);
  }, 60000);

  it("blocks a failed historical candle retrieval", async () => {
    const files = work();
    const state = await runTraderPaperReadiness({
      workDir: files.dir,
      nowText: NOW,
      env: env(),
      transport: mockTransport(defaultHandler()).transport,
      allowNetwork: true,
      symbol: "TSLA",
      scannerTransport: scannerTransport(() => ({ status: 401, body: "unauthorized" })),
    });
    expect(state.verdict).toBe("BLOCK");
    expect(state.market_data.retrieval_ok).toBe(false);
    expect(state.reason ?? state.blockers.join(" ")).toMatch(/auth_rejected|retrieval failed|unavailable/i);
  });

  it("rejects invalid OHLCV candles", () => {
    const bars = breakoutBars();
    const broken = bars.map((item, index) => index === 0 ? { ...item, high: 1, low: 9 } : item);
    const checked = validateSymbolCandles("TSLA", broken, parseNow(NOW));
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.detail).toMatch(/OHLCV/);
  });

  it("rejects stale candles", () => {
    const checked = validateSymbolCandles("TSLA", series("TSLA", Array.from({ length: 30 }, () => 99), undefined, "2026-10-01"), parseNow(NOW));
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.detail).toMatch(/stale/);
  });

  it("rejects incomplete candles", () => {
    const bars = breakoutBars();
    const last = bars[bars.length - 1]!;
    const checked = validateSymbolCandles("TSLA", [...bars.slice(0, -1), { ...last, completion: "incomplete" }], parseNow(NOW));
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.detail).toMatch(/incomplete/i);
  });

  it("rejects duplicate candles", () => {
    const bars = breakoutBars();
    const checked = validateSymbolCandles("TSLA", [...bars, bars[0]!], parseNow(NOW));
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.detail).toMatch(/Duplicate|chronological/);
  });

  it("detects a missing session", () => {
    const bars = breakoutBars().filter((_, index) => index !== 10);
    const checked = validateSymbolCandles("TSLA", bars, parseNow(NOW));
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.detail).toMatch(/Missing/);
  });

  it("rejects a timezone or session error", () => {
    const bars = breakoutBars();
    const weekend = { ...bars[bars.length - 1]!, timestampUtc: "2026-10-17T20:00:00.000Z" };
    const checked = validateSymbolCandles("TSLA", [...bars.slice(0, -1), weekend], parseNow(NOW));
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.detail).toMatch(/session|chronological|timezone|New York/);
  });

  it("rejects a provider or feed mismatch", async () => {
    const files = work();
    const state = await run(files, {
      scannerProvider: {
        describe: () => ({
          providerId: "fixture",
          available: true,
          reason: null,
          feed: "yahoo",
          historicalOhlcv: true,
          fullMarketCoverage: false,
          licensingNote: "mismatch",
        }),
        listUniverse: () => [{ symbol: "TSLA", name: "Tesla", exchange: "NASDAQ", market: "US", assetClass: "us_equity", etf: false, listed: true }],
        getDailyCandles: async () => ({ candles: breakoutBars(), source: "fixture" }),
        getLatestQuote: async () => null,
      },
    }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.market_data.checks.find((item) => item.name === "provider_feed_consistency")?.ok).toBe(false);
  }, 60000);
});

describe("trader-paperreadiness pipeline", () => {
  it("returns READY_FOR_EXPLICIT_PAPER_AUTHORIZATION for a genuine fixture candidate without authorizing", async () => {
    const { result, mocked } = run(work());
    const state = await result;
    expect(state.verdict).toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    expect(state.live_evaluation).toBe(false);
    expect(state.orderAuthorized).toBe(false);
    expect(state.submissionEnabled).toBe(false);
    expect(state.submitted).toBe(false);
    expect(state.ordersEnabled).toBe(false);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
  }, 60000);

  it("returns NO_CANDIDATE when no genuine setup exists", async () => {
    const state = await run(work({ scanner: flatBars() })).result;
    expect(state.verdict).toBe("NO_CANDIDATE");
    expect(state.reason).toMatch(/no scanner setup|no candidate/i);
  }, 60000);

  it("blocks a missing entry trigger", async () => {
    const state = await run(work(), { nowText: "2026-10-19 10:00" }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.stages.find((item) => item.name === "entry")?.status).toBe("blocked");
  }, 60000);

  it("blocks an invalid exit plan", async () => {
    const state = await run(work(), { target: "1R", stop: "price:400" }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.stages.find((item) => item.name === "exit")?.status).toBe("blocked");
  }, 60000);

  it("blocks insufficient TimeMachine history", async () => {
    const files = work();
    const chart = parseYahooChart(readOfflineChart(TM, "TSLA").text, "TSLA", parseNow(NOW), "offline", "offline", false);
    const state = await runTraderPaperReadiness({
      workDir: files.dir,
      nowText: NOW,
      env: env(),
      transport: mockTransport(defaultHandler()).transport,
      scannerFixturePath: files.scanner,
      entryOfflinePath: ENTRY,
      symbol: "TSLA",
      stop: "or-mid",
      target: "1R",
      timemachineChart: { ...chart, bars: chart.bars.filter((bar) => bar.date === TODAY) },
    });
    expect(state.verdict).toBe("BLOCK");
    expect(state.stages.find((item) => item.name === "timemachine")?.status).toBe("blocked");
  }, 60000);

  it("blocks a Risk stage failure", async () => {
    const files = work();
    writeFileSync(join(files.dir, "orders.json"), readFileSync("tests/fixtures/trader-risk/orders-tsla.json"));
    writeFileSync(join(files.dir, "plan.json"), readFileSync("tests/fixtures/trader-budget/plan-tsla.json"));
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: TODAY,
      results: [{ fingerprint: fingerprint(ORDER.orders[0]!), verdict: "BLOCK" }],
    }));
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason ?? state.blockers.join(" ")).toMatch(/not PASS|Risk/);
  });

  it("blocks a budget refusal", async () => {
    const state = await run(work({
      config: JSON.stringify({
        no_entries_before: "09:45",
        no_entries_after: "15:30",
        flat_by: "15:55",
        min_reward_risk: 1,
      }),
    })).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason ?? state.blockers.join(" ")).toMatch(/no budget|max loss|missing required paper budget|budget/);
  }, 60000);

  it("blocks insufficient buying power", async () => {
    const state = await run(work(), {}, defaultHandler({ account: account({ buying_power: "10" }) })).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason ?? state.blockers.join(" ")).toMatch(/insufficient buying power|buying power/);
  }, 60000);

  it("accounts for existing positions and open orders", async () => {
    const state = await run(work(), {}, defaultHandler({
      positions: [{ symbol: "TSLA", qty: "8", market_value: "2913.44", avg_entry_price: "364.18", current_price: "364.18", unrealized_pl: "0", side: "long" }],
      open: [{
        id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        client_order_id: "txpb-20261019-openorder0001",
        symbol: "TSLA",
        side: "buy",
        type: "limit",
        status: "accepted",
        qty: "8",
        filled_qty: "0",
        limit_price: "364.18",
      }],
    })).result;
    expect(state.positions_count).toBe(1);
    expect(state.open_orders_count).toBe(1);
    expect(state.verdict).toBe("BLOCK");
  }, 60000);

  it("blocks invalid quantity through a changed plan fingerprint", async () => {
    const files = work();
    const first = await run(files).result;
    expect(first.verdict).toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    writeFileSync(join(files.dir, "orders.json"), JSON.stringify({ orders: [{ ...ORDER.orders[0]!, qty: "9" }] }));
    writeFileSync(join(files.dir, "plan.json"), readFileSync("tests/fixtures/trader-budget/plan-tsla.json"));
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: TODAY,
      results: [{ fingerprint: fingerprint(ORDER.orders[0]!), verdict: "PASS" }],
    }));
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason ?? state.blockers.join(" ")).toMatch(/fingerprint|quantity|qty/i);
  }, 90000);

  it("blocks a stale fingerprint or changed plan", async () => {
    const files = work();
    await run(files).result;
    const plan = JSON.parse(readFileSync("tests/fixtures/trader-budget/plan-tsla.json", "utf8")) as Record<string, unknown>;
    writeFileSync(join(files.dir, "orders.json"), readFileSync("tests/fixtures/trader-risk/orders-tsla.json"));
    writeFileSync(join(files.dir, "plan.json"), JSON.stringify({ ...plan, entry: 365 }));
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: TODAY,
      results: [{ fingerprint: fingerprint(ORDER.orders[0]!), verdict: "PASS" }],
    }));
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason ?? state.blockers.join(" ")).toMatch(/plan changed|fingerprint/);
  }, 90000);

  it("fails closed when market-data credentials are missing", async () => {
    const files = work();
    const state = await runTraderPaperReadiness({
      workDir: files.dir,
      nowText: NOW,
      env: env({ ALPACA_PAPER_API_KEY_ID: "", ALPACA_PAPER_SECRET_KEY: "" }),
      transport: mockTransport(defaultHandler()).transport,
      allowNetwork: true,
      symbol: "TSLA",
    });
    expect(state.verdict).toBe("BLOCK");
    expect(state.market_data.retrieval_ok).toBe(false);
  });

  it("selects paper credentials for live IEX GET and does not fall back", async () => {
    const files = work();
    const keys: string[] = [];
    const missingPaper = await runTraderPaperReadiness({
      workDir: files.dir,
      nowText: NOW,
      env: {
        ALPACA_API_KEY_ID: DATA_KEY,
        ALPACA_API_SECRET_KEY: DATA_SECRET,
        ALPACA_MARKET_DATA_ENABLED: "true",
        ALPACA_DATA_FEED: "iex",
      },
      transport: mockTransport(defaultHandler()).transport,
      allowNetwork: true,
      symbol: "TSLA",
      scannerTransport: async (request) => {
        keys.push(request.headers["APCA-API-KEY-ID"] ?? "");
        return { status: 200, body: JSON.stringify({ bars: { TSLA: alpacaBars() }, next_page_token: null }) };
      },
    });
    expect(missingPaper.verdict).toBe("BLOCK");
    expect(keys).toEqual([]);
    const selected: string[] = [];
    await runTraderPaperReadiness({
      workDir: work().dir,
      nowText: NOW,
      env: env(),
      transport: mockTransport(defaultHandler()).transport,
      allowNetwork: true,
      symbol: "TSLA",
      scannerTransport: async (request) => {
        selected.push(request.headers["APCA-API-KEY-ID"] ?? "");
        const url = request.url;
        const body = url.includes("/quotes/latest")
          ? { quotes: { TSLA: { t: "2026-10-19T14:49:50Z", bp: 364, ap: 364.2 } } }
          : { bars: { TSLA: alpacaBars() }, next_page_token: null };
        return { status: 200, body: JSON.stringify(body) };
      },
      entryOfflinePath: ENTRY,
      timemachineOfflinePath: TM,
    });
    expect(selected.length).toBeGreaterThan(0);
    expect(selected.every((item) => item === KEY)).toBe(true);
    expect(selected.includes(DATA_KEY)).toBe(false);
  }, 60000);

  it("fails closed when paper credentials are missing", async () => {
    const state = await run(work(), { env: { ALPACA_API_KEY_ID: DATA_KEY, ALPACA_API_SECRET_KEY: DATA_SECRET, ALPACA_MARKET_DATA_ENABLED: "true" } }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason ?? state.blockers.join(" ")).toMatch(/ALPACA_PAPER_API_KEY_ID|credentials|missing/i);
  }, 60000);

  it("fails closed when the broker API is unavailable", async () => {
    const state = await run(work(), {}, defaultHandler({ fail: true })).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason ?? state.blockers.join(" ")).toMatch(/unavailable|transport failed/);
  });

  it("recovers after restart without submitting", async () => {
    const files = work();
    const first = await run(files).result;
    expect(first.verdict).toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    const recovered = readPaperReadinessState(files.paths.state);
    expect(recovered?.verdict).toBe("READY_FOR_EXPLICIT_PAPER_AUTHORIZATION");
    const second = await run(files).result;
    expect(second.submitted).toBe(false);
    expect(second.orderAuthorized).toBe(false);
    expect(second.submissionEnabled).toBe(false);
  }, 90000);

  it("does not call a broker submission function", async () => {
    const { result, mocked } = run(work());
    await result;
    expect(mocked.calls.some((call) => call.method !== "GET")).toBe(false);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
  }, 60000);
});

describe("trader-paperreadiness dashboard", () => {
  it("serves a read-only dashboard and rejects POST", async () => {
    const files = work();
    const state = await run(files).result;
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-paperreadiness",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
      traderPaperReadinessStatePath: files.paths.state,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { orderAuthorized: boolean; submissionEnabled: boolean; credentialSource: string; budgetStatus: string; configuredAllocation: number | null; state: { verdict: string } | null };
    expect(body.orderAuthorized).toBe(false);
    expect(body.submissionEnabled).toBe(false);
    expect(body.credentialSource).toBe("paper");
    expect(body.state?.verdict).toBe(state.verdict);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-paperreadiness",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
    });
    expect(blocked.status).toBe(405);
  }, 60000);
});
