import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOfflineTraderEntryProvider } from "../src/trader-entry/provider/offline.ts";
import { createFixtureTraderScannerProvider } from "../src/trader-scanner/provider/fixture.ts";
import { handleDashboardRequest } from "../src/web/api.ts";
import { parseNow } from "../src/trader-entry/time.ts";
import { parseYahooChart, readOfflineChart } from "../src/trader-timemachine/bars.ts";
import { runTraderIntegrationCli } from "../src/trader-integration/cli.ts";
import { integrationPaths } from "../src/trader-integration/paths.ts";
import { runTraderIntegration } from "../src/trader-integration/run.ts";
import { bindSavedVerdicts } from "../src/trader-integration/verify.ts";
import type { TraderScannerCandle } from "../src/trader-scanner/types.ts";

const NOW = "2026-10-19 10:50";
const TODAY = "2026-10-19";
const ENTRY = "tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json";
const TM = "tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz";
const CFG = "tests/fixtures/trader-budget/paper-config.test.json";
const DAY = 24 * 60 * 60 * 1000;

function candle(symbol: string, index: number, count: number, close: number, extras: Partial<TraderScannerCandle> = {}, lastIso = "2026-10-16T21:00:00.000Z"): TraderScannerCandle {
  const open = extras.open ?? close;
  return {
    symbol,
    timestampUtc: new Date(Date.parse(lastIso) - (count - 1 - index) * DAY).toISOString(),
    open,
    high: extras.high ?? Math.max(open, close) + 0.2,
    low: extras.low ?? Math.min(open, close) - 0.2,
    close,
    volume: extras.volume === undefined ? 1_000 : extras.volume,
    completion: extras.completion ?? "complete",
  };
}

function series(symbol: string, closes: readonly number[], mutate?: (index: number, close: number) => Partial<TraderScannerCandle>, lastIso?: string): TraderScannerCandle[] {
  return closes.map((close, index) => candle(symbol, index, closes.length, close, mutate?.(index, close) ?? {}, lastIso));
}

function breakoutCloses(): number[] {
  return [...Array.from({ length: 29 }, () => 99), 103];
}

function breakoutBars(lastIso?: string): TraderScannerCandle[] {
  return series("TSLA", breakoutCloses(), (index) => index === 29 ? { high: 103.4, volume: 2_000 } : { high: 100 }, lastIso);
}

function work() {
  const dir = mkdtempSync(join(tmpdir(), "trader-integration-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  const scanner = join(dir, "scanner-fixture.json");
  writeFileSync(scanner, JSON.stringify({ candles: { TSLA: breakoutBars() } }));
  writeFileSync(join(dir, "config.json"), readFileSync(CFG));
  writeFileSync(join(dir, "portfolio.json"), JSON.stringify({ cash: 5000, positions: [] }));
  writeFileSync(join(dir, "prices.json"), JSON.stringify({
    as_of: "2026-10-19T14:50:00Z",
    prices: { TSLA: 364.18 },
    detail: { TSLA: { time: "2026-10-19T14:50:00Z" } },
  }));
  writeFileSync(join(dir, "state", "broker.json"), JSON.stringify({ orders: [] }));
  return { dir, scanner, paths: integrationPaths(dir) };
}

function request(files: ReturnType<typeof work>, extra: Record<string, unknown> = {}) {
  return {
    workDir: files.dir,
    nowText: NOW,
    symbol: "TSLA",
    scannerFixturePath: files.scanner,
    entryOfflinePath: ENTRY,
    timemachineOfflinePath: TM,
    stop: "or-mid",
    target: "1R",
    ...extra,
  };
}

function stage(doc: Awaited<ReturnType<typeof runTraderIntegration>>, name: string) {
  return doc.candidates[0]?.stages.find((item) => item.name === name);
}

async function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runTraderIntegrationCli(argv, { log: (line) => out.push(line), error: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** Live mode with the real writers. Only the HTTP boundary is replaced. */
async function liveRun(clockAheadMs: number) {
  const files = work();
  for (const file of [files.paths.portfolio, files.paths.prices, files.paths.broker]) rmSync(file);
  mkdirSync(join(files.dir, "paperbroker"), { recursive: true });
  writeFileSync(join(files.dir, "paperbroker", "config.json"), readFileSync("tests/fixtures/trader-paperbroker/config.example.json"));
  const nowMs = parseNow(NOW);
  const wallMs = nowMs + clockAheadMs;
  vi.useFakeTimers({ toFake: ["Date"], now: wallMs });
  vi.stubGlobal("fetch", async (url: string) => {
    if (!new URL(url).pathname.endsWith("/quotes/latest")) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify({ quote: { t: new Date(wallMs).toISOString(), bp: 364.08, ap: 364.28 } }), { status: 200 });
  });
  const methods: string[] = [];
  const doc = await runTraderIntegration({
    workDir: files.dir,
    nowMs,
    symbol: "TSLA",
    stop: "or-mid",
    target: "1R",
    allowNetwork: true,
    inputMode: "live",
    env: {
      ALPACA_PAPER_API_KEY_ID: "paperkeyid01",
      ALPACA_PAPER_SECRET_KEY: "papersecret01",
      ALPACA_MARKET_DATA_ENABLED: "true",
    },
    scannerProvider: createFixtureTraderScannerProvider({ candles: { TSLA: breakoutBars() } }),
    entryProvider: createOfflineTraderEntryProvider(ENTRY),
    timemachineChart: parseYahooChart(readOfflineChart(TM, "TSLA").text, "TSLA", nowMs, "offline", "offline", false),
    paperTransport: async (call) => {
      methods.push(call.method);
      const path = new URL(call.url).pathname;
      const body = path === "/v2/account"
        ? { id: "acct-paper-1", account_number: "PA12345678", status: "ACTIVE", currency: "USD", cash: "100000", buying_power: "200000", equity: "100000", last_equity: "100000", trading_blocked: false, account_blocked: false }
        : [];
      return { status: 200, body: JSON.stringify(body), headers: {} };
    },
  });
  return { files, doc, methods };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("trader-integration live inputs", () => {
  it("feeds Budget and Risk from the production writers using GET requests only", async () => {
    const { files, doc, methods } = await liveRun(20_000);
    expect(doc.reason).toBeNull();
    expect(doc.status).toBe("passed");
    expect(stage(doc, "budget")?.freshness).toBe("fresh");
    expect(stage(doc, "risk")?.status).toBe("passed");
    expect(JSON.parse(readFileSync(files.paths.portfolio, "utf8"))).toMatchObject({ source: "alpaca_paper", cash: 100000 });
    expect(JSON.parse(readFileSync(files.paths.prices, "utf8"))).toMatchObject({ source: "alpaca_iex" });
    expect(JSON.parse(readFileSync(files.paths.broker, "utf8"))).toMatchObject({ source: "trader-paperbroker" });
    expect(methods.length).toBeGreaterThan(0);
    expect(methods.every((item) => item === "GET")).toBe(true);
    expect(doc.orderAuthorized).toBe(false);
  }, 60000);

  it("stops a live run whose clock cannot use the price instead of sizing at the plan entry", async () => {
    const { files, doc } = await liveRun(120_000);
    expect(doc.status).not.toBe("passed");
    expect(doc.candidates[0]?.stoppedAt).toBe("budget");
    expect(doc.reason).toMatch(/no usable fresh IEX price for TSLA/);
    expect(existsSync(files.paths.orders)).toBe(false);
  }, 60000);
});

describe("trader-integration pipeline", () => {
  it("runs a complete fixture pipeline without authorizing an order", async () => {
    const files = work();
    const doc = await runTraderIntegration(request(files));
    expect(doc.status).toBe("passed");
    expect(doc.date).toBe(TODAY);
    expect(doc.ordersEnabled).toBe(false);
    expect(doc.executionAvailable).toBe(false);
    expect(doc.liveTrading).toBe(false);
    expect(doc.orderAuthorized).toBe(false);
    expect(doc.candidates[0]?.symbol).toBe("TSLA");
    expect(doc.candidates[0]?.stages.map((item) => item.status)).toEqual(["passed", "passed", "passed", "passed", "passed", "passed"]);
    const plan = JSON.parse(readFileSync(files.paths.plan, "utf8")) as { entry: number; stop: number; target: number; date: string };
    expect(plan).toMatchObject({ entry: 364.18, stop: 358.32, target: 370.04, date: TODAY });
    const tm = JSON.parse(readFileSync(files.paths.timemachine, "utf8")) as { plan: { entry: number; stop: number; target: number }; verdict: string };
    expect(tm.plan.entry).toBe(plan.entry);
    expect(tm.plan.stop).toBe(plan.stop);
    expect(tm.plan.target).toBe(plan.target);
    expect(tm.verdict).toContain("coin flip");
    const orders = JSON.parse(readFileSync(files.paths.orders, "utf8")) as { orders: Array<{ qty: string }> };
    expect(orders.orders[0]?.qty).toBe("8");
    const risk = JSON.parse(readFileSync(files.paths.risk, "utf8")) as { results: Array<{ verdict: string; fingerprint: string }>; date: string };
    expect(risk.results[0]?.verdict).toBe("PASS");
    expect(risk.date).toBe(TODAY);
    expect(doc.candidates[0]?.orderFingerprint).toBe(risk.results[0]?.fingerprint);
    expect(bindSavedVerdicts(files.paths, doc).ok).toBe(true);
    expect(JSON.parse(readFileSync("trader/config.json", "utf8"))).toMatchObject({
      no_entries_before: "09:45",
      no_entries_after: "15:30",
      flat_by: "15:55",
      min_reward_risk: 1,
      budget: 10000,
      max_loss_per_trade_usd: 50,
      max_position_pct: 20,
      max_order_usd: 2000,
      cash_buffer_pct: 20,
    });
  }, 60000);

  it("is deterministic for the same fixture inputs", async () => {
    const firstFiles = work();
    const secondFiles = work();
    const first = await runTraderIntegration(request(firstFiles));
    const second = await runTraderIntegration(request(secondFiles));
    expect(first.status).toBe("passed");
    expect(second.candidates[0]?.planFingerprint).toBe(first.candidates[0]?.planFingerprint);
    expect(second.candidates[0]?.orderFingerprint).toBe(first.candidates[0]?.orderFingerprint);
    expect(stage(second, "timemachine")?.reason).toBe(stage(first, "timemachine")?.reason);
  }, 90000);

  it("stops after a scanner rejection and does not start entry", async () => {
    const files = work();
    writeFileSync(files.scanner, JSON.stringify({ candles: { TSLA: series("TSLA", Array.from({ length: 30 }, () => 99), () => ({ high: 100 })) } }));
    const doc = await runTraderIntegration(request(files));
    expect(doc.status).toBe("failed");
    expect(doc.candidates[0]?.stoppedAt).toBe("scanner");
    expect(doc.reason).toMatch(/no scanner setup/);
    expect(stage(doc, "entry")?.status).toBe("skipped");
    expect(existsSync(files.paths.entry)).toBe(false);
    expect(existsSync(files.paths.plan)).toBe(false);
  });

  it("stops when entry has no completed trigger", async () => {
    const files = work();
    const doc = await runTraderIntegration(request(files, { nowText: "2026-10-19 10:00" }));
    expect(doc.status).toBe("failed");
    expect(doc.candidates[0]?.stoppedAt).toBe("entry");
    expect(stage(doc, "exit")?.status).toBe("skipped");
    expect(existsSync(files.paths.plan)).toBe(false);
  });

  it("stops on an invalid exit plan", async () => {
    const files = work();
    const doc = await runTraderIntegration(request(files, { stop: "price:400" }));
    expect(doc.status).toBe("failed");
    expect(doc.candidates[0]?.stoppedAt).toBe("exit");
    expect(stage(doc, "timemachine")?.status).toBe("skipped");
    expect(existsSync(files.paths.timemachine)).toBe(false);
  });

  it("blocks a TimeMachine rejection and skips budget", async () => {
    const files = work();
    const doc = await runTraderIntegration(request(files, { target: "2R" }));
    expect(doc.status).toBe("blocked");
    expect(doc.candidates[0]?.stoppedAt).toBe("timemachine");
    expect(doc.reason).toMatch(/toward the stop/);
    expect(stage(doc, "budget")?.status).toBe("skipped");
    expect(existsSync(files.paths.orders)).toBe(false);
  }, 60000);

  it("stops when TimeMachine history is insufficient", async () => {
    const files = work();
    const chart = parseYahooChart(readOfflineChart(TM, "TSLA").text, "TSLA", parseNow(NOW), "offline", "offline", false);
    const short = { ...chart, bars: chart.bars.filter((bar) => bar.date === TODAY) };
    const doc = await runTraderIntegration(request(files, { timemachineChart: short }));
    expect(doc.status).toBe("failed");
    expect(doc.candidates[0]?.stoppedAt).toBe("timemachine");
    expect(doc.reason).toMatch(/at least 20/);
    expect(stage(doc, "budget")?.status).toBe("skipped");
  });

  it("refuses budget sizing when limits are missing", async () => {
    const files = work();
    writeFileSync(files.paths.config, JSON.stringify({
      no_entries_before: "09:45",
      no_entries_after: "15:30",
      flat_by: "15:55",
      min_reward_risk: 1,
    }));
    const doc = await runTraderIntegration(request(files));
    expect(doc.status).toBe("failed");
    expect(doc.candidates[0]?.stoppedAt).toBe("budget");
    expect(doc.reason).toMatch(/no budget|max loss|missing required paper budget|budget/);
    expect(stage(doc, "risk")?.status).toBe("skipped");
  }, 60000);

  it("blocks at Risk when daily limits are already used", async () => {
    const files = work();
    writeFileSync(files.paths.broker, JSON.stringify({
      orders: [
        { symbol: "AAPL", side: "buy", status: "placed", date: TODAY, at: `${TODAY}T10:20:00-04:00`, max_loss: 46.88 },
        { symbol: "AMD", side: "buy", status: "placed", date: TODAY, at: `${TODAY}T10:20:00-04:00`, max_loss: 46.88 },
        { symbol: "NVDA", side: "buy", status: "placed", date: TODAY, at: `${TODAY}T10:20:00-04:00`, max_loss: 46.88 },
      ],
    }));
    const doc = await runTraderIntegration(request(files));
    expect(doc.status).toBe("blocked");
    expect(doc.candidates[0]?.stoppedAt).toBe("risk");
    expect(doc.reason).toMatch(/trades: 3 entries placed today|daily loss/);
    expect(doc.orderAuthorized).toBe(false);
  }, 60000);

  it("records a stale price and does not invent a replacement", async () => {
    const files = work();
    writeFileSync(files.paths.prices, JSON.stringify({
      as_of: "2026-10-19T13:00:00Z",
      prices: { TSLA: 399.99 },
      detail: { TSLA: { time: "2026-10-19T13:00:00Z" } },
    }));
    const doc = await runTraderIntegration(request(files));
    expect(doc.status).toBe("passed");
    expect(stage(doc, "budget")?.freshness).toBe("stale");
    expect(stage(doc, "budget")?.reason).toMatch(/stale price ignored/);
    const plan = JSON.parse(readFileSync(files.paths.plan, "utf8")) as { entry: number };
    expect(plan.entry).toBe(364.18);
  }, 60000);

  it("fails closed when broker state is missing", async () => {
    const files = work();
    writeFileSync(files.paths.broker, "");
    const missing = join(files.dir, "state", "missing-broker.json");
    const doc = await runTraderIntegration(request(files, { paths: { broker: missing } }));
    expect(doc.status).toBe("failed");
    expect(doc.candidates[0]?.stoppedAt).toBe("risk");
    expect(doc.reason).toMatch(/broker state/);
  }, 60000);

  it("invalidates a TimeMachine result after the plan changes", async () => {
    const files = work();
    const doc = await runTraderIntegration(request(files));
    expect(doc.status).toBe("passed");
    const plan = JSON.parse(readFileSync(files.paths.plan, "utf8")) as Record<string, unknown>;
    plan.stop = 350;
    writeFileSync(files.paths.plan, JSON.stringify(plan));
    const binding = bindSavedVerdicts(files.paths, doc);
    expect(binding.ok).toBe(false);
    expect(binding.reason).toMatch(/plan changed/);
  }, 60000);

  it("invalidates a Risk PASS after the order changes", async () => {
    const files = work();
    const doc = await runTraderIntegration(request(files));
    expect(doc.status).toBe("passed");
    const orders = JSON.parse(readFileSync(files.paths.orders, "utf8")) as { orders: Array<Record<string, unknown>> };
    orders.orders[0]!.qty = "9";
    writeFileSync(files.paths.orders, JSON.stringify(orders));
    const binding = bindSavedVerdicts(files.paths, doc);
    expect(binding.ok).toBe(false);
    expect(binding.reason).toMatch(/order changed/);
  }, 60000);

  it("blocks a duplicate order already placed today", async () => {
    const files = work();
    writeFileSync(files.paths.broker, JSON.stringify({
      orders: [{ symbol: "TSLA", side: "buy", status: "placed", date: TODAY, at: `${TODAY}T10:20:00-04:00`, max_loss: 46.88 }],
    }));
    const doc = await runTraderIntegration(request(files));
    expect(doc.status).toBe("blocked");
    expect(doc.candidates[0]?.stoppedAt).toBe("risk");
    expect(doc.reason).toMatch(/already placed today/);
  }, 60000);

  it("does not treat an incomplete restart as success", async () => {
    const files = work();
    const first = await runTraderIntegration(request(files));
    expect(first.status).toBe("passed");
    writeFileSync(files.paths.integration, JSON.stringify({ ...first, status: "incomplete", reason: "interrupted" }));
    const incomplete = JSON.parse(readFileSync(files.paths.integration, "utf8")) as { status: string };
    expect(incomplete.status).toBe("incomplete");
    expect(bindSavedVerdicts(files.paths).ok).toBe(false);
    const resumed = await runTraderIntegration(request(files, { resume: true }));
    expect(resumed.status).toBe("passed");
    expect(resumed.candidates[0]?.orderFingerprint).toBe(first.candidates[0]?.orderFingerprint);
  }, 90000);

  it("does not let a failed stage proceed", async () => {
    const files = work();
    writeFileSync(files.scanner, JSON.stringify({ candles: { TSLA: series("TSLA", Array.from({ length: 30 }, () => 99), () => ({ high: 100 })) } }));
    const doc = await runTraderIntegration(request(files));
    expect(doc.status).not.toBe("passed");
    expect(doc.candidates[0]?.stages.filter((item) => item.status === "passed")).toEqual([]);
    expect(existsSync(files.paths.orders)).toBe(false);
    expect(existsSync(files.paths.risk)).toBe(false);
  });
});

describe("trader-integration failure inputs", () => {
  it("fails closed on missing files, invalid JSON, stale scanner data, and missing CLI sources", async () => {
    const files = work();
    const missing = await runTraderIntegration(request(files, { scannerFixturePath: join(files.dir, "missing-scanner.json") }));
    expect(missing.status).toBe("failed");
    expect(missing.reason).toMatch(/no scanner fixture|missing-scanner/);

    writeFileSync(files.paths.config, "{");
    const invalid = await runTraderIntegration(request(files));
    expect(invalid.status).toBe("failed");
    expect(invalid.reason).toMatch(/not valid JSON/);

    writeFileSync(files.paths.config, readFileSync(CFG));
    writeFileSync(files.scanner, JSON.stringify({
      candles: { TSLA: breakoutBars("2026-10-10T21:00:00.000Z") },
    }));
    const stale = await runTraderIntegration(request(files));
    expect(stale.status).toBe("failed");
    expect(stale.reason).toMatch(/stale|unavailable|not scanned/);

    const closed = await cli(["--dir", files.dir, "--now", NOW, "--symbol", "TSLA"]);
    expect(closed.code).toBe(1);
    expect(closed.err).toMatch(/explicit data sources/);
  });

  it("serves a read-only dashboard and rejects POST", async () => {
    const files = work();
    const doc = await runTraderIntegration(request(files));
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-integration",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
      traderIntegrationPath: files.paths.integration,
      traderIntegrationWorkDir: files.dir,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as {
      result: { status: string; orderAuthorized: boolean } | null;
      ordersEnabled: boolean;
      executionAvailable: boolean;
      liveTrading: boolean;
      orderAuthorized: boolean;
    };
    expect(body.result?.status).toBe("passed");
    expect(body.ordersEnabled).toBe(false);
    expect(body.executionAvailable).toBe(false);
    expect(body.liveTrading).toBe(false);
    expect(body.orderAuthorized).toBe(false);
    expect(doc.orderAuthorized).toBe(false);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-integration",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
    });
    expect(blocked.status).toBe(405);
  }, 60000);
});
