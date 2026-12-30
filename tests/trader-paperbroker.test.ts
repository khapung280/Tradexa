import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { parseNow } from "../src/trader-entry/time.ts";
import { fingerprint } from "../src/trader-risk/fingerprint.ts";
import { createPendingApproval, recordHumanApproval, refreshApproval } from "../src/trader-paperbroker/approval.ts";
import { createPaperBrokerClient } from "../src/trader-paperbroker/client.ts";
import { loadPaperBrokerConfig, readPaperBrokerCredentials } from "../src/trader-paperbroker/config.ts";
import { paperBrokerPaths } from "../src/trader-paperbroker/paths.ts";
import { readPaperBrokerState, writePaperBrokerState } from "../src/trader-paperbroker/persist.ts";
import { preparePaperOrder } from "../src/trader-paperbroker/prepare.ts";
import { runTraderPaperBroker } from "../src/trader-paperbroker/run.ts";
import { submitPreparedPaperOrder } from "../src/trader-paperbroker/submit.ts";
import { paperBrokerUrlAllowed } from "../src/trader-paperbroker/transport.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED, type PaperBrokerHttpRequest, type PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
import { clientOrderIdFor, type ValidatedPaperOrder } from "../src/trader-paperbroker/validate.ts";
import type { RiskOrder } from "../src/trader-risk/types.ts";

const NOW = "2026-10-19 10:36";
const TODAY = "2026-10-19";
const CFG = "tests/fixtures/trader-paperbroker/config.example.json";
const KEY = "paperkeyid01";
const SECRET = "papersecret01";
const ORDER = JSON.parse(readFileSync("tests/fixtures/trader-risk/orders-tsla.json", "utf8")) as { orders: RiskOrder[] };
const PLAN = JSON.parse(readFileSync("tests/fixtures/trader-budget/plan-tsla.json", "utf8")) as Record<string, unknown>;

type Call = PaperBrokerHttpRequest;

function env(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ALPACA_PAPER_API_KEY_ID: KEY,
    ALPACA_PAPER_SECRET_KEY: SECRET,
    ALPACA_API_KEY_ID: "marketdatakey01",
    ALPACA_API_SECRET_KEY: "marketdatasecret01",
    ...extra,
  };
}

function account(extra: Record<string, unknown> = {}) {
  return {
    id: "acct-paper-1",
    account_number: "PA12345678",
    status: "ACTIVE",
    currency: "USD",
    cash: "10000",
    buying_power: "20000",
    equity: "10000",
    last_equity: "10000",
    trading_blocked: false,
    account_blocked: false,
    ...extra,
  };
}

function brokerOrder(extra: Record<string, unknown> = {}) {
  const fp = fingerprint(ORDER.orders[0]!);
  return {
    id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    client_order_id: clientOrderIdFor(TODAY, fp),
    symbol: "TSLA",
    side: "buy",
    type: "market",
    order_class: "bracket",
    status: "accepted",
    qty: "8",
    filled_qty: "0",
    filled_avg_price: null,
    submitted_at: "2026-10-19T14:36:00Z",
    updated_at: "2026-10-19T14:36:00Z",
    legs: [],
    ...extra,
  };
}

function mockTransport(handler: (request: PaperBrokerHttpRequest) => { status: number; body: unknown; headers?: Record<string, string> } | Promise<never>): {
  transport: PaperBrokerHttpTransport;
  calls: Call[];
} {
  const calls: Call[] = [];
  const transport: PaperBrokerHttpTransport = async (request) => {
    calls.push(request);
    const result = await handler(request);
    return {
      status: result.status,
      body: typeof result.body === "string" ? result.body : JSON.stringify(result.body),
      headers: result.headers ?? { "x-request-id": "req-1" },
    };
  };
  return { transport, calls };
}

function defaultHandler(overrides: {
  account?: Record<string, unknown> | null;
  positions?: unknown;
  open?: unknown;
  closed?: unknown;
  byClient?: unknown;
  submit?: { status: number; body: unknown } | "timeout" | "reject";
} = {}) {
  return (request: PaperBrokerHttpRequest) => {
    const url = new URL(request.url);
    if (request.method === "POST") {
      if (overrides.submit === "timeout") throw new Error("timeout");
      if (overrides.submit === "reject") return { status: 422, body: { message: "rejected" } };
      if (overrides.submit) return overrides.submit;
      return { status: 200, body: brokerOrder({ status: "accepted" }) };
    }
    if (url.pathname === "/v2/account") {
      if (overrides.account === null) return { status: 200, body: {} };
      return { status: 200, body: overrides.account ?? account() };
    }
    if (url.pathname === "/v2/positions") return { status: 200, body: overrides.positions ?? [] };
    if (url.pathname === "/v2/orders" && url.searchParams.get("status") === "open") {
      return { status: 200, body: overrides.open ?? [] };
    }
    if (url.pathname === "/v2/orders" && url.searchParams.get("status") === "closed") {
      return { status: 200, body: overrides.closed ?? [] };
    }
    if (url.pathname === "/v2/orders:by_client_order_id") {
      if (overrides.byClient === undefined) return { status: 404, body: { message: "not found" } };
      return { status: 200, body: overrides.byClient };
    }
    return { status: 404, body: { message: "unexpected" } };
  };
}

function work(extra: {
  order?: RiskOrder;
  verdict?: "PASS" | "BLOCK";
  riskDate?: string;
  plan?: Record<string, unknown>;
  config?: Record<string, unknown> | null;
  omitRisk?: boolean;
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "trader-paperbroker-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  mkdirSync(join(dir, "paperbroker"), { recursive: true });
  const order = extra.order ?? ORDER.orders[0]!;
  writeFileSync(join(dir, "orders.json"), JSON.stringify({ orders: [order] }));
  writeFileSync(join(dir, "plan.json"), JSON.stringify(extra.plan ?? PLAN));
  if (extra.omitRisk !== true) {
    writeFileSync(join(dir, "state", "risk.json"), JSON.stringify({
      date: extra.riskDate ?? TODAY,
      results: [{ fingerprint: fingerprint(order), verdict: extra.verdict ?? "PASS" }],
    }));
  }
  if (extra.config !== null) {
    writeFileSync(join(dir, "paperbroker", "config.json"), JSON.stringify(extra.config ?? JSON.parse(readFileSync(CFG, "utf8"))));
  }
  return { dir, paths: paperBrokerPaths({ workDir: dir }), order };
}

function run(files: ReturnType<typeof work>, extra: Record<string, unknown> = {}, handler = defaultHandler()) {
  const mocked = mockTransport(handler);
  return {
    mocked,
    result: runTraderPaperBroker({
      workDir: files.dir,
      nowText: NOW,
      env: env(),
      transport: mocked.transport,
      ...extra,
    }),
  };
}

function preparedOrder(): ReturnType<typeof preparePaperOrder> {
  const order = ORDER.orders[0]!;
  const validated: ValidatedPaperOrder = {
    order,
    fingerprint: fingerprint(order),
    riskFingerprint: fingerprint(order),
    symbol: "TSLA",
    side: "buy",
    qty: 8,
    qtyText: "8",
    type: "market",
    limit: null,
    limitText: null,
    entry: 364.18,
    stop: 358.32,
    target: 370.04,
    stopText: "358.32",
    targetText: "370.04",
    date: TODAY,
    planFingerprint: "planfp",
  };
  return preparePaperOrder(validated);
}

describe("trader-paperbroker connection", () => {
  it("connects to a valid paper account", async () => {
    const files = work();
    const { result, mocked } = run(files);
    const done = await result;
    expect(done.state.account?.environment).toBe("ALPACA PAPER");
    expect(done.state.account?.paper_verified).toBe(true);
    expect(done.state.account?.cash).toBe(10000);
    expect(done.orderAuthorized).toBe(false);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(mocked.calls.every((call) => call.url.startsWith("https://paper-api.alpaca.markets/"))).toBe(true);
  });

  it("fails closed when paper credentials are missing and does not reuse market-data keys", async () => {
    const files = work();
    const mocked = mockTransport(defaultHandler());
    await expect(runTraderPaperBroker({
      workDir: files.dir,
      nowText: NOW,
      env: { ALPACA_API_KEY_ID: KEY, ALPACA_API_SECRET_KEY: SECRET },
      transport: mocked.transport,
    })).rejects.toThrow(/ALPACA_PAPER_API_KEY_ID/);
    expect(mocked.calls).toHaveLength(0);
    expect(readPaperBrokerCredentials({ ALPACA_API_KEY_ID: KEY, ALPACA_API_SECRET_KEY: SECRET }).ok).toBe(false);
  });

  it("rejects invalid paper credentials", async () => {
    expect(readPaperBrokerCredentials(env({ ALPACA_PAPER_API_KEY_ID: "bad key" })).ok).toBe(false);
    const files = work();
    await expect(runTraderPaperBroker({
      workDir: files.dir,
      nowText: NOW,
      env: env({ ALPACA_PAPER_SECRET_KEY: "nope" }),
      transport: mockTransport(defaultHandler()).transport,
    })).rejects.toThrow(/invalid/);
  });

  it("rejects the live Alpaca endpoint", async () => {
    expect(readPaperBrokerCredentials(env({ ALPACA_TRADING_BASE_URL: "https://api.alpaca.markets" }))).toEqual({
      ok: false,
      reason: "live_endpoint_rejected",
    });
    expect(paperBrokerUrlAllowed("https://api.alpaca.markets/v2/account", "GET", false)).toBe(false);
    const files = work({ config: { paper_only: true, endpoint: "https://api.alpaca.markets" } });
    await expect(run(files).result).rejects.toThrow(/live Alpaca endpoint rejected/);
  });

  it("rejects an unexpected trading host", async () => {
    expect(readPaperBrokerCredentials(env({ ALPACA_TRADING_BASE_URL: "https://example.com" }))).toEqual({
      ok: false,
      reason: "unexpected_host_rejected",
    });
    expect(paperBrokerUrlAllowed("https://example.com/v2/orders", "POST", true)).toBe(false);
  });

  it("verifies the connected account is PAPER", async () => {
    const files = work();
    const done = await run(files).result;
    expect(done.state.paper_verified).toBe(true);
    expect(done.state.account?.account_number.startsWith("PA")).toBe(true);
  });

  it("fails closed when the paper account is blocked", async () => {
    const files = work();
    await expect(run(files, {}, defaultHandler({ account: account({ trading_blocked: true }) })).result)
      .rejects.toThrow(/blocked/);
  });

  it("does not treat a missing account snapshot as zero balances", async () => {
    const files = work();
    await expect(run(files, {}, defaultHandler({ account: null })).result)
      .rejects.toThrow(/incomplete|missing|not treated as a zero/);
  });
});

describe("trader-paperbroker order validation", () => {
  it("rejects a Risk BLOCK order", async () => {
    await expect(run(work({ verdict: "BLOCK" }), { action: "prepare" }).result).rejects.toThrow(/not PASS/);
  });

  it("fails closed when the risk file is missing", async () => {
    await expect(run(work({ omitRisk: true }), { action: "prepare" }).result).rejects.toThrow(/risk file/);
  });

  it("rejects a stale Risk verdict", async () => {
    await expect(run(work({ riskDate: "2026-10-16" }), { action: "prepare" }).result).rejects.toThrow(/stale Risk verdict/);
  });

  it("rejects a changed order fingerprint", async () => {
    const files = work();
    writeFileSync(join(files.dir, "orders.json"), JSON.stringify({ orders: [{ ...ORDER.orders[0]!, qty: "9" }] }));
    await expect(run(files, { action: "prepare" }).result).rejects.toThrow(/fingerprint/);
  });

  it("rejects a changed plan", async () => {
    await expect(run(work({ plan: { ...PLAN, entry: 365 } }), { action: "prepare" }).result).rejects.toThrow(/plan changed/);
  });

  it("rejects insufficient buying power without changing quantity", async () => {
    await expect(run(work(), { action: "prepare" }, defaultHandler({ account: account({ buying_power: "10" }) })).result)
      .rejects.toThrow(/insufficient buying power/);
  });

  it("rejects a duplicate client order ID", async () => {
    const files = work();
    const first = await run(files, { action: "prepare" }).result;
    const clientId = first.prepared[0]!.client_order_id;
    writePaperBrokerState(files.paths.state, {
      ...first.state,
      ledger: [{
        client_order_id: clientId,
        broker_order_id: "bbbbbbbb-cccc-dddd-eeee-ffffffffffff",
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
    await expect(run(files, { action: "prepare" }).result).rejects.toThrow(/duplicate client order ID/);
  });

  it("detects an existing broker order", async () => {
    await expect(run(work(), { action: "prepare" }, defaultHandler({ open: [brokerOrder()] })).result)
      .rejects.toThrow(/duplicate client order ID|existing broker order/);
  });

  it("rejects a missing stop", async () => {
    const order = { ...ORDER.orders[0]! };
    delete order.stop_loss_stop_price;
    const files = work({ order });
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: TODAY,
      results: [{ fingerprint: fingerprint(order), verdict: "PASS" }],
    }));
    await expect(run(files, { action: "prepare" }).result).rejects.toThrow(/missing a stop/);
  });

  it("rejects an invalid bracket", async () => {
    const order = { ...ORDER.orders[0]!, order_class: "simple" };
    const files = work({ order });
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify({
      date: TODAY,
      results: [{ fingerprint: fingerprint(order), verdict: "PASS" }],
    }));
    await expect(run(files, { action: "prepare" }).result).rejects.toThrow(/not a bracket order/);
  });
});

describe("trader-paperbroker submission safety", () => {
  it("keeps submission disabled by default", async () => {
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
    const files = work();
    const { result, mocked } = run(files, { action: "submit" });
    const done = await result;
    expect(done.submitted).toBe(false);
    expect(done.submissionStatus).toBe("SUBMISSION_DISABLED");
    expect(done.networkSubmitCalled).toBe(false);
    expect(mocked.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("treats an absent submission flag as disabled", async () => {
    const files = work({ config: { paper_only: true, endpoint: "https://paper-api.alpaca.markets" } });
    expect(loadPaperBrokerConfig(files.paths.config).submission_enabled).toBe(false);
    const done = await run(files, { action: "submit" }).result;
    expect(done.submitted).toBe(false);
    expect(done.networkSubmitCalled).toBe(false);
  });

  it("requires explicit approval before a mocked submission", async () => {
    const order = preparedOrder();
    const mocked = mockTransport(defaultHandler());
    const client = createPaperBrokerClient({
      credentials: readPaperBrokerCredentials(env()) as Extract<ReturnType<typeof readPaperBrokerCredentials>, { ok: true }>,
      transport: mocked.transport,
      getRetryLimit: 0,
      allowSubmit: true,
    });
    const result = await submitPreparedPaperOrder({
      order,
      approval: undefined,
      account: (await run(work()).result).state.account!,
      config: loadPaperBrokerConfig(work().paths.config),
      client,
      existing: null,
      nowMs: parseNow(NOW),
      testEnableSubmission: true,
    });
    expect(result.status).toBe("SUBMISSION_DISABLED");
    expect(result.networkCalled).toBe(false);
    expect(mocked.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("invalidates approval when the order is modified", () => {
    const order = preparedOrder();
    const approved = recordHumanApproval({
      approval: createPendingApproval(order),
      order,
      explicitHumanApproval: true,
      nowIso: "2026-10-19T14:36:00Z",
    });
    const changed = { ...order, qty: "9", order_fingerprint: "changedfp" };
    expect(refreshApproval(approved, changed).state).toBe("invalidated");
  });

  it("rejects the wrong account environment", async () => {
    await expect(run(work(), {}, defaultHandler({ account: account({ account_number: "LIVE9999" }) })).result)
      .rejects.toThrow(/ALPACA PAPER/);
  });

  it("records a successful mocked submission without assuming a fill", async () => {
    const files = work();
    const synced = await run(files).result;
    const order = preparedOrder();
    const approval = recordHumanApproval({
      approval: createPendingApproval(order),
      order,
      explicitHumanApproval: true,
      nowIso: "2026-10-19T14:36:00Z",
    });
    const mocked = mockTransport(defaultHandler({ submit: { status: 200, body: brokerOrder({ status: "accepted", filled_qty: "0" }) } }));
    const client = createPaperBrokerClient({
      credentials: readPaperBrokerCredentials(env()) as Extract<ReturnType<typeof readPaperBrokerCredentials>, { ok: true }>,
      transport: mocked.transport,
      getRetryLimit: 0,
      allowSubmit: true,
    });
    const result = await submitPreparedPaperOrder({
      order,
      approval,
      account: synced.state.account!,
      config: loadPaperBrokerConfig(files.paths.config),
      client,
      existing: null,
      nowMs: parseNow(NOW),
      testEnableSubmission: true,
    });
    expect(result.status).toBe("SUBMITTED");
    expect(result.ledger?.status).toBe("ACCEPTED");
    expect(result.ledger?.filled_qty).toBe(0);
    expect(result.ledger?.protection_confirmed).toBe(false);
    expect(mocked.calls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect(result.orderAuthorized).toBe(false);
  });

  it("records a broker rejection from a mocked submit", async () => {
    const files = work();
    const synced = await run(files).result;
    const order = preparedOrder();
    const approval = recordHumanApproval({
      approval: createPendingApproval(order),
      order,
      explicitHumanApproval: true,
      nowIso: "2026-10-19T14:36:00Z",
    });
    const mocked = mockTransport(defaultHandler({ submit: "reject" }));
    const client = createPaperBrokerClient({
      credentials: readPaperBrokerCredentials(env()) as Extract<ReturnType<typeof readPaperBrokerCredentials>, { ok: true }>,
      transport: mocked.transport,
      getRetryLimit: 0,
      allowSubmit: true,
    });
    const result = await submitPreparedPaperOrder({
      order,
      approval,
      account: synced.state.account!,
      config: loadPaperBrokerConfig(files.paths.config),
      client,
      existing: null,
      nowMs: parseNow(NOW),
      testEnableSubmission: true,
    });
    expect(result.status).toBe("REJECTED");
    expect(result.submitted).toBe(false);
  });

  it("marks a network timeout as UNKNOWN and does not resend", async () => {
    const files = work();
    const synced = await run(files).result;
    const order = preparedOrder();
    const approval = recordHumanApproval({
      approval: createPendingApproval(order),
      order,
      explicitHumanApproval: true,
      nowIso: "2026-10-19T14:36:00Z",
    });
    const mocked = mockTransport(defaultHandler({ submit: "timeout" }));
    const client = createPaperBrokerClient({
      credentials: readPaperBrokerCredentials(env()) as Extract<ReturnType<typeof readPaperBrokerCredentials>, { ok: true }>,
      transport: mocked.transport,
      getRetryLimit: 1,
      allowSubmit: true,
    });
    const result = await submitPreparedPaperOrder({
      order,
      approval,
      account: synced.state.account!,
      config: loadPaperBrokerConfig(files.paths.config),
      client,
      existing: null,
      nowMs: parseNow(NOW),
      testEnableSubmission: true,
    });
    expect(result.status).toBe("UNKNOWN");
    expect(mocked.calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });
});

describe("trader-paperbroker lifecycle", () => {
  it("reconciles an UNKNOWN outcome by client_order_id", async () => {
    const files = work();
    const first = await run(files).result;
    const order = preparedOrder();
    writePaperBrokerState(files.paths.state, {
      ...first.state,
      intents: [{
        client_order_id: order.client_order_id,
        order_fingerprint: order.order_fingerprint,
        risk_fingerprint: order.risk_fingerprint,
        symbol: "TSLA",
        qty: "8",
        created_at: "2026-10-19T14:36:00Z",
        status: "UNKNOWN",
        request_id: null,
        broker_order_id: null,
        detail: "timeout",
      }],
    });
    const done = await run(files, { action: "reconcile" }, defaultHandler({
      byClient: brokerOrder({ status: "accepted" }),
    })).result;
    expect(done.state.ledger[0]?.status).toBe("ACCEPTED");
    expect(done.state.unknown_outcomes).toHaveLength(0);
    expect(done.networkSubmitCalled).toBe(false);
  });

  it("tracks a partial fill from broker state", async () => {
    const files = work();
    const first = await run(files).result;
    const order = preparedOrder();
    writePaperBrokerState(files.paths.state, {
      ...first.state,
      intents: [{
        client_order_id: order.client_order_id,
        order_fingerprint: order.order_fingerprint,
        risk_fingerprint: order.risk_fingerprint,
        symbol: "TSLA",
        qty: "8",
        created_at: "2026-10-19T14:36:00Z",
        status: "SUBMITTED",
        request_id: "req-1",
        broker_order_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        detail: null,
      }],
    });
    const done = await run(files, { action: "reconcile" }, defaultHandler({
      open: [brokerOrder({ status: "partially_filled", filled_qty: "3", filled_avg_price: "364.20" })],
    })).result;
    expect(done.state.ledger[0]?.status).toBe("PARTIALLY_FILLED");
    expect(done.state.ledger[0]?.filled_qty).toBe(3);
    expect(done.state.ledger[0]?.remaining_qty).toBe(5);
  });

  it("tracks a full fill and does not assume protection until legs confirm it", async () => {
    const files = work();
    const first = await run(files).result;
    const order = preparedOrder();
    writePaperBrokerState(files.paths.state, {
      ...first.state,
      intents: [{
        client_order_id: order.client_order_id,
        order_fingerprint: order.order_fingerprint,
        risk_fingerprint: order.risk_fingerprint,
        symbol: "TSLA",
        qty: "8",
        created_at: "2026-10-19T14:36:00Z",
        status: "SUBMITTED",
        request_id: "req-1",
        broker_order_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        detail: null,
      }],
    });
    const unconfirmed = await run(files, { action: "reconcile" }, defaultHandler({
      closed: [brokerOrder({ status: "filled", filled_qty: "8", filled_avg_price: "364.22" })],
      positions: [{ symbol: "TSLA", qty: "8", market_value: "2913.76" }],
    })).result;
    expect(unconfirmed.state.ledger[0]?.status).toBe("FILLED");
    expect(unconfirmed.state.ledger[0]?.protection_confirmed).toBe(false);

    const confirmed = await run(files, { action: "reconcile" }, defaultHandler({
      closed: [brokerOrder({
        status: "filled",
        filled_qty: "8",
        filled_avg_price: "364.22",
        legs: [
          { id: "stop-leg-0001", symbol: "TSLA", side: "sell", type: "stop", status: "new", qty: "8", filled_qty: "0", stop_price: "358.32" },
          { id: "take-leg-0001", symbol: "TSLA", side: "sell", type: "limit", status: "new", qty: "8", filled_qty: "0", limit_price: "370.04" },
        ],
      })],
      positions: [{ symbol: "TSLA", qty: "8", market_value: "2913.76" }],
    })).result;
    expect(confirmed.state.ledger[0]?.protection_confirmed).toBe(true);
  });

  it("tracks a canceled order", async () => {
    const files = work();
    const first = await run(files).result;
    const order = preparedOrder();
    writePaperBrokerState(files.paths.state, {
      ...first.state,
      intents: [{
        client_order_id: order.client_order_id,
        order_fingerprint: order.order_fingerprint,
        risk_fingerprint: order.risk_fingerprint,
        symbol: "TSLA",
        qty: "8",
        created_at: "2026-10-19T14:36:00Z",
        status: "SUBMITTED",
        request_id: "req-1",
        broker_order_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        detail: null,
      }],
    });
    const done = await run(files, { action: "reconcile" }, defaultHandler({
      closed: [brokerOrder({ status: "canceled", filled_qty: "0" })],
    })).result;
    expect(done.state.ledger[0]?.status).toBe("CANCELED");
  });

  it("tracks a rejected order", async () => {
    const files = work();
    const first = await run(files).result;
    const order = preparedOrder();
    writePaperBrokerState(files.paths.state, {
      ...first.state,
      intents: [{
        client_order_id: order.client_order_id,
        order_fingerprint: order.order_fingerprint,
        risk_fingerprint: order.risk_fingerprint,
        symbol: "TSLA",
        qty: "8",
        created_at: "2026-10-19T14:36:00Z",
        status: "SUBMITTED",
        request_id: "req-1",
        broker_order_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        detail: null,
      }],
    });
    const done = await run(files, { action: "reconcile" }, defaultHandler({
      closed: [brokerOrder({ status: "rejected", filled_qty: "0" })],
    })).result;
    expect(done.state.ledger[0]?.status).toBe("REJECTED");
  });

  it("recovers persisted state after restart without submitting", async () => {
    const files = work();
    const first = await run(files, { action: "prepare" }).result;
    const recovered = readPaperBrokerState(files.paths.state);
    expect(recovered?.prepared[0]?.client_order_id).toBe(first.prepared[0]?.client_order_id);
    const second = await run(files).result;
    expect(second.state.account?.cash).toBe(10000);
    expect(second.submitted).toBe(false);
    expect(second.networkSubmitCalled).toBe(false);
  });

  it("fails closed on corrupted persistence", async () => {
    const files = work();
    await run(files).result;
    writeFileSync(files.paths.state, "{not-json");
    await expect(run(files).result).rejects.toThrow(/corrupted|not reset/);
  });

  it("does not submit on the real network in tests", async () => {
    const files = work();
    const { result, mocked } = run(files, { action: "prepare" });
    const done = await result;
    expect(done.prepared[0]?.qty).toBe("8");
    expect(done.prepared[0]?.stop_loss_stop_price).toBe("358.32");
    expect(done.prepared[0]?.take_profit_limit_price).toBe("370.04");
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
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
  });
});

describe("trader-paperbroker dashboard", () => {
  it("serves a read-only ALPACA PAPER dashboard and rejects POST", async () => {
    const files = work();
    const done = await run(files).result;
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-paperbroker",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
      traderPaperBrokerStatePath: files.paths.state,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as {
      environment: string;
      submissionEnabled: boolean;
      orderAuthorized: boolean;
      state: { account: { cash: number; account_number: string } | null } | null;
    };
    expect(body.environment).toBe("ALPACA PAPER");
    expect(body.submissionEnabled).toBe(false);
    expect(body.orderAuthorized).toBe(false);
    expect(body.state?.account?.cash).toBe(done.state.account?.cash);
    expect(body.state?.account?.account_number.endsWith("5678")).toBe(true);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-paperbroker",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
    });
    expect(blocked.status).toBe(405);
  });
});
