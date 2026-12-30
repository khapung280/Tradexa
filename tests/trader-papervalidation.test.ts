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
import { clientOrderIdFor } from "../src/trader-paperbroker/validate.ts";
import { inspectBrokerBracket } from "../src/trader-papervalidation/bracket.ts";
import { paperValidationPaths } from "../src/trader-papervalidation/paths.ts";
import { readPaperValidationState } from "../src/trader-papervalidation/persist.ts";
import { runTraderPaperValidation } from "../src/trader-papervalidation/run.ts";
import type { PaperBrokerHttpRequest, PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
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
const DAY = 24 * 60 * 60 * 1000;
const ORDER = JSON.parse(readFileSync("tests/fixtures/trader-risk/orders-tsla.json", "utf8")) as { orders: RiskOrder[] };

function env(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ALPACA_PAPER_API_KEY_ID: KEY,
    ALPACA_PAPER_SECRET_KEY: SECRET,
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

function series(symbol: string, closes: readonly number[], mutate?: (index: number, close: number) => Partial<TraderScannerCandle>): TraderScannerCandle[] {
  return closes.map((close, index) => candle(symbol, index, closes.length, close, mutate?.(index, close) ?? {}));
}

function breakoutBars(): TraderScannerCandle[] {
  return series("TSLA", [...Array.from({ length: 29 }, () => 99), 103], (index) => index === 29 ? { high: 103.4, volume: 2_000 } : { high: 100 });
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
  const dir = mkdtempSync(join(tmpdir(), "trader-papervalidation-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  mkdirSync(join(dir, "paperbroker"), { recursive: true });
  mkdirSync(join(dir, "papervalidation"), { recursive: true });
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
  return { dir, scanner, paths: paperValidationPaths({ workDir: dir }) };
}

function run(files: ReturnType<typeof work>, extra: Record<string, unknown> = {}, handler = defaultHandler()) {
  const mocked = mockTransport(handler);
  return {
    mocked,
    result: runTraderPaperValidation({
      workDir: files.dir,
      nowText: NOW,
      env: env(),
      transport: mocked.transport,
      integration: {
        symbol: "TSLA",
        scannerFixturePath: files.scanner,
        entryOfflinePath: ENTRY,
        timemachineOfflinePath: TM,
        stop: "or-mid",
        target: "1R",
      },
      ...extra,
    }),
  };
}

function brokerOrder(extra: Record<string, unknown> = {}) {
  return {
    id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    client_order_id: clientOrderIdFor(TODAY, fingerprint(ORDER.orders[0]!)),
    symbol: "TSLA",
    side: "buy",
    type: "market",
    order_class: "bracket",
    status: "filled",
    qty: "8",
    filled_qty: "8",
    filled_avg_price: "364.22",
    submitted_at: "2026-10-19T14:36:00Z",
    updated_at: "2026-10-19T14:36:00Z",
    legs: [],
    ...extra,
  };
}

describe("trader-papervalidation account", () => {
  it("verifies a valid paper account from a fresh GET", async () => {
    const files = work();
    const { result, mocked } = run(files, { reusePipelineFiles: true });
    const state = await result;
    expect(state.paper_verified).toBe(true);
    expect(state.account?.cash).toBe(100000);
    expect(state.snapshot_fresh).toBe(true);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(mocked.calls.every((call) => call.url.startsWith("https://paper-api.alpaca.markets/"))).toBe(true);
  });

  it("rejects the live endpoint", async () => {
    const files = work();
    const state = await run(files, { env: env({ ALPACA_TRADING_BASE_URL: "https://api.alpaca.markets" }), reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/live Alpaca endpoint rejected/);
  });

  it("fails closed when paper credentials are missing", async () => {
    const files = work();
    const state = await run(files, { env: { ALPACA_API_KEY_ID: KEY, ALPACA_API_SECRET_KEY: SECRET }, reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/ALPACA_PAPER_API_KEY_ID/);
  });

  it("rejects an account identity mismatch", async () => {
    const files = work();
    writePaperBrokerState(files.paths.paperbrokerState, {
      ...emptyPaperBrokerState(),
      paper_verified: true,
      account: parsePaperAccount(account({ id: "other-account" }), "2026-10-19T14:50:00Z"),
      last_successful_sync: "2026-10-19T14:50:00Z",
    });
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.discrepancies.some((item) => item.kind === "account_identity_mismatch")).toBe(true);
  });

  it("fails closed when the paper account is blocked", async () => {
    const state = await run(work(), { reusePipelineFiles: true }, defaultHandler({ account: account({ trading_blocked: true }) })).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/blocked/);
  });

  it("does not treat a missing account snapshot as zero", async () => {
    const state = await run(work(), { reusePipelineFiles: true }, defaultHandler({ account: null })).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/incomplete|missing|zero/);
  });

  it("refuses to reuse an old account snapshot as fresh", async () => {
    const files = work();
    const state = await run(files, {
      reusePipelineFiles: true,
      reusedSnapshot: parsePaperAccount(account(), "2026-10-19T14:00:00Z"),
    }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/cannot be reused as a fresh/);
  });

  it("fails closed when the broker API is unavailable", async () => {
    const state = await run(work(), { reusePipelineFiles: true }, defaultHandler({ fail: true })).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/unavailable|transport failed/);
  });
});

describe("trader-papervalidation reconciliation", () => {
  it("detects missing local broker state", async () => {
    const state = await run(work({ seedLocal: false }), { reusePipelineFiles: true, syncBroker: false }).result;
    expect(state.reconciliation_status).toBe("MISSING_LOCAL");
    expect(state.verdict).toBe("BLOCK");
  });

  it("recovers missing local broker state with a read-only PaperBroker sync", async () => {
    const state = await run(work({ seedLocal: false }), { reusePipelineFiles: true }).result;
    expect(state.reconciliation_status).toBe("MATCHED");
    expect(state.ordersEnabled).toBe(false);
    expect(state.orderAuthorized).toBe(false);
  });

  it("refuses to substitute today's paper account during historical validation", async () => {
    const state = await run(work(), { reusePipelineFiles: true, inputMode: "historical" }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/historical account evidence/);
    expect(state.account).toBeNull();
  });

  it("detects an unknown broker order", async () => {
    const files = work();
    const state = await run(files, { reusePipelineFiles: true }, defaultHandler({
      open: [brokerOrder({ status: "accepted", filled_qty: "0", client_order_id: "txpb-20261019-unknownorder01" })],
    })).result;
    expect(state.discrepancies.some((item) => item.kind === "unknown_broker_order")).toBe(true);
  });

  it("detects a missing broker order", async () => {
    const files = work();
    const local = writePaperBrokerState(files.paths.paperbrokerState, {
      ...emptyPaperBrokerState(),
      paper_verified: true,
      account: parsePaperAccount(account(), "2026-10-19T14:50:00Z"),
      last_successful_sync: "2026-10-19T14:50:00Z",
      intents: [{
        client_order_id: "txpb-20261019-missingorder1",
        order_fingerprint: "abcd",
        risk_fingerprint: "abcd",
        symbol: "TSLA",
        qty: "8",
        created_at: "2026-10-19T14:36:00Z",
        status: "SUBMITTED",
        request_id: "req-1",
        broker_order_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        detail: null,
      }],
    });
    expect(local.intents).toHaveLength(1);
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.discrepancies.some((item) => item.kind === "missing_broker_order")).toBe(true);
  });

  it("detects a duplicate client order ID", async () => {
    const state = await run(work(), { reusePipelineFiles: true }, defaultHandler({
      open: [
        brokerOrder({ status: "accepted", filled_qty: "0", id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee1" }),
        brokerOrder({ status: "accepted", filled_qty: "0", id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee2" }),
      ],
    })).result;
    expect(state.discrepancies.some((item) => item.kind === "duplicate_client_order_id")).toBe(true);
  });

  it("detects a position mismatch", async () => {
    const files = work();
    writePaperBrokerState(files.paths.paperbrokerState, {
      ...emptyPaperBrokerState(),
      paper_verified: true,
      account: parsePaperAccount(account(), "2026-10-19T14:50:00Z"),
      last_successful_sync: "2026-10-19T14:50:00Z",
      positions: [{ symbol: "TSLA", qty: 8, market_value: 2913, avg_entry_price: 364.18, current_price: 364.18, unrealized_pnl: 0, side: "long" }],
    });
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.discrepancies.some((item) => item.kind === "position_mismatch")).toBe(true);
  });

  it("detects a quantity mismatch", async () => {
    const files = work();
    const clientId = "txpb-20261019-qtymismatch01";
    writePaperBrokerState(files.paths.paperbrokerState, {
      ...emptyPaperBrokerState(),
      paper_verified: true,
      account: parsePaperAccount(account(), "2026-10-19T14:50:00Z"),
      last_successful_sync: "2026-10-19T14:50:00Z",
      ledger: [{
        client_order_id: clientId,
        broker_order_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        symbol: "TSLA",
        side: "buy",
        status: "ACCEPTED",
        qty: 8,
        filled_qty: 0,
        remaining_qty: 8,
        filled_avg_price: null,
        submitted_at: "2026-10-19T14:36:00Z",
        updated_at: "2026-10-19T14:36:00Z",
        request_id: "req-1",
        protection_confirmed: false,
        legs: [],
      }],
    });
    const state = await run(files, { reusePipelineFiles: true }, defaultHandler({
      open: [brokerOrder({ status: "accepted", qty: "7", filled_qty: "0", client_order_id: clientId })],
    })).result;
    expect(state.discrepancies.some((item) => item.kind === "quantity_mismatch")).toBe(true);
  });

  it("detects a fill price mismatch", async () => {
    const files = work();
    const clientId = "txpb-20261019-pricemismatch1";
    writePaperBrokerState(files.paths.paperbrokerState, {
      ...emptyPaperBrokerState(),
      paper_verified: true,
      account: parsePaperAccount(account(), "2026-10-19T14:50:00Z"),
      last_successful_sync: "2026-10-19T14:50:00Z",
      ledger: [{
        client_order_id: clientId,
        broker_order_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        symbol: "TSLA",
        side: "buy",
        status: "FILLED",
        qty: 8,
        filled_qty: 8,
        remaining_qty: 0,
        filled_avg_price: 364.22,
        submitted_at: "2026-10-19T14:36:00Z",
        updated_at: "2026-10-19T14:36:00Z",
        request_id: "req-1",
        protection_confirmed: false,
        legs: [],
      }],
    });
    const state = await run(files, { reusePipelineFiles: true }, defaultHandler({
      closed: [brokerOrder({ client_order_id: clientId, filled_avg_price: "365.00" })],
      positions: [{ symbol: "TSLA", qty: "8", market_value: "2920" }],
    })).result;
    expect(state.discrepancies.some((item) => item.kind === "fill_price_mismatch")).toBe(true);
  });
});

describe("trader-papervalidation pipeline", () => {
  it("blocks insufficient buying power", async () => {
    const files = work();
    await run(files).result;
    const state = await run(files, { reusePipelineFiles: true }, defaultHandler({ account: account({ buying_power: "10" }) })).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/insufficient buying power/);
  }, 60000);

  it("blocks a Risk BLOCK", async () => {
    const files = work();
    writeFileSync(files.paths.orders, readFileSync("tests/fixtures/trader-risk/orders-tsla.json"));
    writeFileSync(files.paths.plan, readFileSync("tests/fixtures/trader-budget/plan-tsla.json"));
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: TODAY,
      results: [{ fingerprint: fingerprint(ORDER.orders[0]!), verdict: "BLOCK" }],
    }));
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/not PASS/);
  });

  it("blocks a stale Risk PASS", async () => {
    const files = work();
    writeFileSync(files.paths.orders, readFileSync("tests/fixtures/trader-risk/orders-tsla.json"));
    writeFileSync(files.paths.plan, readFileSync("tests/fixtures/trader-budget/plan-tsla.json"));
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: "2026-10-16",
      results: [{ fingerprint: fingerprint(ORDER.orders[0]!), verdict: "PASS" }],
    }));
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/stale Risk verdict/);
  });

  it("blocks a changed order fingerprint", async () => {
    const files = work();
    writeFileSync(files.paths.orders, JSON.stringify({ orders: [{ ...ORDER.orders[0]!, qty: "9" }] }));
    writeFileSync(files.paths.plan, readFileSync("tests/fixtures/trader-budget/plan-tsla.json"));
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: TODAY,
      results: [{ fingerprint: fingerprint(ORDER.orders[0]!), verdict: "PASS" }],
    }));
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/fingerprint/);
  });

  it("blocks a changed plan", async () => {
    const files = work();
    writeFileSync(files.paths.orders, readFileSync("tests/fixtures/trader-risk/orders-tsla.json"));
    const plan = JSON.parse(readFileSync("tests/fixtures/trader-budget/plan-tsla.json", "utf8")) as Record<string, unknown>;
    writeFileSync(files.paths.plan, JSON.stringify({ ...plan, entry: 365 }));
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: TODAY,
      results: [{ fingerprint: fingerprint(ORDER.orders[0]!), verdict: "PASS" }],
    }));
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/plan changed/);
  });

  it("blocks a missing scanner setup", async () => {
    const files = work({ scanner: series("TSLA", Array.from({ length: 30 }, () => 99), () => ({ high: 100 })) });
    const state = await run(files).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/no scanner setup/);
  });

  it("blocks a missing entry trigger", async () => {
    const state = await run(work(), { nowText: "2026-10-19 10:00" }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.stages.find((item) => item.name === "entry")?.status).toBe("blocked");
  });

  it("blocks an invalid exit plan", async () => {
    const files = work();
    const state = await runTraderPaperValidation({
      workDir: files.dir,
      nowText: NOW,
      env: env(),
      transport: mockTransport(defaultHandler()).transport,
      integration: {
        symbol: "TSLA",
        scannerFixturePath: files.scanner,
        entryOfflinePath: ENTRY,
        timemachineOfflinePath: TM,
        stop: "price:400",
        target: "1R",
      },
    });
    expect(state.verdict).toBe("BLOCK");
    expect(state.stages.find((item) => item.name === "exit")?.status).toBe("blocked");
  });

  it("blocks insufficient TimeMachine history", async () => {
    const files = work();
    const chart = parseYahooChart(readOfflineChart(TM, "TSLA").text, "TSLA", parseNow(NOW), "offline", "offline", false);
    const state = await runTraderPaperValidation({
      workDir: files.dir,
      nowText: NOW,
      env: env(),
      transport: mockTransport(defaultHandler()).transport,
      integration: {
        symbol: "TSLA",
        scannerFixturePath: files.scanner,
        entryOfflinePath: ENTRY,
        timemachineChart: { ...chart, bars: chart.bars.filter((bar) => bar.date === TODAY) },
        stop: "or-mid",
        target: "1R",
      },
    });
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/at least 20/);
  });

  it("blocks a budget refusal", async () => {
    const files = work({
      config: JSON.stringify({
        no_entries_before: "09:45",
        no_entries_after: "15:30",
        flat_by: "15:55",
        min_reward_risk: 1,
      }),
    });
    const state = await run(files).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/no budget|max loss|missing required paper budget|budget/);
  }, 60000);

  it("blocks an invalid bracket", async () => {
    const files = work();
    const order = { ...ORDER.orders[0]!, order_class: "simple" };
    writeFileSync(files.paths.orders, JSON.stringify({ orders: [order] }));
    writeFileSync(files.paths.plan, readFileSync("tests/fixtures/trader-budget/plan-tsla.json"));
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: TODAY,
      results: [{ fingerprint: fingerprint(order), verdict: "PASS" }],
    }));
    const state = await run(files, { reusePipelineFiles: true }).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/bracket/);
  });
});

describe("trader-papervalidation brackets and recovery", () => {
  it("reconciles a partial fill from broker state", () => {
    const inspected = inspectBrokerBracket(brokerOrder({ status: "partially_filled", filled_qty: "3" }));
    expect(inspected.order.status).toBe("PARTIALLY_FILLED");
    expect(inspected.protection_confirmed).toBe(false);
  });

  it("reconciles a full fill and requires broker legs for protection", () => {
    const bare = inspectBrokerBracket(brokerOrder());
    expect(bare.order.status).toBe("FILLED");
    expect(bare.protection_confirmed).toBe(false);
    const confirmed = inspectBrokerBracket(brokerOrder({
      legs: [
        { id: "stop-leg-0001", symbol: "TSLA", side: "sell", type: "stop", status: "new", qty: "8", filled_qty: "0", stop_price: "358.32" },
        { id: "take-leg-0001", symbol: "TSLA", side: "sell", type: "limit", status: "new", qty: "8", filled_qty: "0", limit_price: "370.04" },
      ],
    }));
    expect(confirmed.protection_confirmed).toBe(true);
  });

  it("recovers after restart without submitting", async () => {
    const files = work();
    const first = await run(files).result;
    expect(first.verdict).toBe("DRY_RUN_PASS");
    const recovered = readPaperValidationState(files.paths.state);
    expect(recovered?.verdict).toBe("DRY_RUN_PASS");
    const second = await run(files).result;
    expect(second.submitted).toBe(false);
    expect(second.orderAuthorized).toBe(false);
  }, 90000);

  it("fails closed on corrupted local validation state", async () => {
    const files = work();
    writeFileSync(files.paths.state, "{not-json");
    await expect(run(files, { reusePipelineFiles: true }).result).rejects.toThrow(/corrupted|not reset/);
  });

  it("blocks when no candidate is available", async () => {
    const files = work({ scanner: series("TSLA", Array.from({ length: 30 }, () => 99), () => ({ high: 100 })) });
    const state = await run(files).result;
    expect(state.verdict).toBe("BLOCK");
    expect(state.reason).toMatch(/no scanner setup|no candidate/);
  });

  it("returns DRY_RUN_PASS for a successful fixture without authorizing", async () => {
    const { result, mocked } = run(work());
    const state = await result;
    expect(state.verdict).toBe("DRY_RUN_PASS");
    expect(state.orderAuthorized).toBe(false);
    expect(state.submissionEnabled).toBe(false);
    expect(state.submitted).toBe(false);
    expect(state.bracket?.prepared?.qty).toBe("8");
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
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

  it("does not submit a broker order during tests", async () => {
    const { result, mocked } = run(work());
    await result;
    expect(mocked.calls.some((call) => call.method === "POST")).toBe(false);
  }, 60000);
});

describe("trader-papervalidation dashboard", () => {
  it("serves a read-only dashboard and rejects POST", async () => {
    const files = work();
    const state = await run(files, { reusePipelineFiles: true }).result;
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-papervalidation",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
      traderPaperValidationStatePath: files.paths.state,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { orderAuthorized: boolean; submissionEnabled: boolean; state: { verdict: string } | null };
    expect(body.orderAuthorized).toBe(false);
    expect(body.submissionEnabled).toBe(false);
    expect(body.state?.verdict).toBe(state.verdict);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-papervalidation",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
    });
    expect(blocked.status).toBe(405);
  });
});
