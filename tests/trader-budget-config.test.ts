import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { loadConfig } from "../src/trader-budget/config.ts";
import { applyPaperBudgetToBudgetConfig } from "../src/trader-budget/paperApply.ts";
import { runPaperBudgetCli } from "../src/trader-budget/paperCli.ts";
import { inspectPaperBudgetConfig, PAPER_BUDGET_REQUIRED_FIELDS, validatePaperBudgetDocument } from "../src/trader-budget/paperConfig.ts";
import { loadTraderPaperBudgetDashboard } from "../src/trader-budget/paperDashboard.ts";
import { readPaperBudgetState } from "../src/trader-budget/paperPersist.ts";
import { orderExceedsPaperBudget, reconcilePaperBudget } from "../src/trader-budget/paperReconcile.ts";
import { runPaperBudgetConfiguration } from "../src/trader-budget/paperRun.ts";
import { sizeTrade } from "../src/trader-budget/sizeTrade.ts";
import { assessFromFiles } from "../src/trader-risk/run.ts";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";
import { overlayCredentialSource } from "../src/trader-alpaca-auth/run.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/trader-paperbroker/types.ts";
import type { PaperBrokerHttpRequest, PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
import type { PaperBrokerAccount, PaperBrokerOrder, PaperBrokerPosition } from "../src/trader-paperbroker/types.ts";

const LIVE_CFG = "trader/config.json";
const TEST_CFG = "tests/fixtures/trader-budget/paper-config.test.json";
const PLAN = "tests/fixtures/trader-budget/plan-tsla.json";
const PAPER_CFG = "tests/fixtures/trader-paperbroker/config.example.json";
const KEY = "paperkeyid01";
const SECRET = "papersecret01";
const DATA_KEY = "datakeyid01";
const DATA_SECRET = "datasecret01";

function validDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...JSON.parse(readFileSync(TEST_CFG, "utf8")) as Record<string, unknown>, ...over };
}

function work(config: unknown = validDoc()) {
  const dir = mkdtempSync(join(tmpdir(), "trader-paperbudget-"));
  mkdirSync(join(dir, "paperbroker"), { recursive: true });
  mkdirSync(join(dir, "paperbudget"), { recursive: true });
  mkdirSync(join(dir, "state"), { recursive: true });
  const configPath = join(dir, "config.json");
  writeFileSync(configPath, typeof config === "string" ? config : JSON.stringify(config));
  writeFileSync(join(dir, "paperbroker", "config.json"), readFileSync(PAPER_CFG));
  return {
    dir,
    configPath,
    statePath: join(dir, "paperbudget", "state.json"),
    paperbrokerConfigPath: join(dir, "paperbroker", "config.json"),
  };
}

function account(extra: Partial<PaperBrokerAccount> = {}): PaperBrokerAccount {
  return {
    account_id: "acct-paper-1",
    account_number: "PA12345678",
    status: "ACTIVE",
    currency: "USD",
    cash: 100000,
    buying_power: 200000,
    equity: 100000,
    last_equity: 100000,
    trading_blocked: false,
    account_blocked: false,
    pattern_day_trader: false,
    environment: "ALPACA PAPER",
    paper_verified: true,
    retrieved_at: "2026-10-19T14:50:00Z",
    ...extra,
  };
}

function snapshot(extra: { cash?: number; equity?: number; buying_power?: number; positions?: PaperBrokerPosition[]; open_orders?: PaperBrokerOrder[] } = {}) {
  return {
    cash: extra.cash ?? 100000,
    equity: extra.equity ?? 100000,
    buying_power: extra.buying_power ?? 200000,
    positions: extra.positions ?? [],
    open_orders: extra.open_orders ?? [],
    retrieved_at: "2026-10-19T14:50:00Z",
  };
}

function env(): NodeJS.ProcessEnv {
  return {
    ALPACA_PAPER_API_KEY_ID: KEY,
    ALPACA_PAPER_SECRET_KEY: SECRET,
    ALPACA_API_KEY_ID: DATA_KEY,
    ALPACA_API_SECRET_KEY: DATA_SECRET,
    ALPACA_MARKET_DATA_ENABLED: "true",
    ALPACA_DATA_FEED: "iex",
  };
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
      if (request.method !== "GET") throw new Error("submission attempted");
      const result = handler(request);
      return { status: result.status, body: typeof result.body === "string" ? result.body : JSON.stringify(result.body), headers: {} };
    },
  };
}

function defaultHandler(overrides: { cash?: string; equity?: string; buying_power?: string; positions?: unknown[] } = {}) {
  return (request: PaperBrokerHttpRequest) => {
    const url = new URL(request.url);
    if (url.pathname === "/v2/account") {
      return {
        status: 200,
        body: {
          id: "acct-paper-1",
          account_number: "PA12345678",
          status: "ACTIVE",
          currency: "USD",
          cash: overrides.cash ?? "100000",
          buying_power: overrides.buying_power ?? "200000",
          equity: overrides.equity ?? "100000",
          last_equity: "100000",
          trading_blocked: false,
          account_blocked: false,
        },
      };
    }
    if (url.pathname === "/v2/positions") return { status: 200, body: overrides.positions ?? [] };
    if (url.pathname === "/v2/orders") return { status: 200, body: [] };
    return { status: 404, body: { message: "unexpected" } };
  };
}

describe("trader paper budget configuration", () => {
  it("loads the saved live paper budget without using the full paper balance", () => {
    const live = JSON.parse(readFileSync(LIVE_CFG, "utf8")) as Record<string, unknown>;
    expect(live.budget).toBe(10000);
    expect(live.max_loss_per_trade_usd).toBe(50);
    expect(live.max_position_pct).toBe(20);
    expect(live.max_order_usd).toBe(2000);
    expect(live.cash_buffer_pct).toBe(20);
    expect(live.min_reward_risk).toBe(1);
    expect(live.max_daily_loss_usd).toBe(150);
    expect(live.max_trades_per_day).toBe(3);
    expect(live.max_concurrent_positions).toBe(3);
    expect(live.allowed_symbols).toEqual([
      "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "AVGO", "COST", "NFLX",
      "JPM", "V", "JNJ", "XOM", "UNH", "WMT", "PG", "HD", "BAC", "DIS",
    ]);
    const inspected = inspectPaperBudgetConfig(LIVE_CFG);
    expect(inspected.status).toBe("VALID");
    expect(inspected.config?.budget).toBe(10000);
    expect(inspected.config?.budget).not.toBe(100000);
    expect(inspected.config?.max_position_pct).toBe(20);
    expect(inspected.config?.cash_buffer_pct).toBe(20);
    expect(PAPER_BUDGET_REQUIRED_FIELDS.every((field) => live[field] !== undefined)).toBe(true);
  });

  it("accepts a complete explicit paper budget", () => {
    const inspected = validatePaperBudgetDocument(validDoc());
    expect(inspected.status).toBe("VALID");
    expect(inspected.config?.budget).toBe(5000);
    expect(inspected.config?.fractional).toBe(false);
    expect(inspected.config?.paper).toBe(true);
  });

  it("rejects invalid and inconsistent limits", () => {
    expect(validatePaperBudgetDocument(validDoc({ budget: 0 })).status).toBe("INVALID");
    expect(validatePaperBudgetDocument(validDoc({ max_order_usd: 6000 })).blockers.join(" ")).toMatch(/max_order_usd cannot exceed/);
    expect(validatePaperBudgetDocument(validDoc({ max_loss_per_trade_usd: 200 })).blockers.join(" ")).toMatch(/max_daily_loss/);
    expect(validatePaperBudgetDocument(validDoc({ cash_buffer_pct: 100 })).status).toBe("INVALID");
    expect(validatePaperBudgetDocument(validDoc({ allowed_symbols: ["NOTREAL"] })).status).toBe("INVALID");
    expect(validatePaperBudgetDocument(validDoc({ max_concurrent_positions: 1.5 })).status).toBe("INVALID");
    expect(validatePaperBudgetDocument(validDoc({ fractional: true })).blockers.join(" ")).toMatch(/fractional/);
    expect(validatePaperBudgetDocument(validDoc({ paper: false })).blockers.join(" ")).toMatch(/paper: true/);
  });

  it("does not treat the full paper account as the allocation", () => {
    const paper = validatePaperBudgetDocument(validDoc()).config!;
    const recon = reconcilePaperBudget({ config: paper, account: snapshot() });
    expect(recon.ok).toBe(true);
    expect(recon.allocation).toBe(5000);
    expect(recon.allocation).not.toBe(100000);
    expect(recon.remaining_allocation).toBe(4500);
    expect(recon.buying_power).toBe(200000);
  });

  it("blocks insufficient cash and excess allocation", () => {
    const paper = validatePaperBudgetDocument(validDoc({ budget: 8000, max_order_usd: 4000, max_daily_loss_usd: 150 })).config!;
    const cash = reconcilePaperBudget({ config: paper, account: snapshot({ cash: 5000, equity: 5000 }) });
    expect(cash.ok).toBe(false);
    expect(cash.blockers.join(" ")).toMatch(/exceeds paper cash/);
    const excess = reconcilePaperBudget({
      config: validatePaperBudgetDocument(validDoc({ budget: 100000, max_order_usd: 4000, max_daily_loss_usd: 150, max_loss_per_trade_usd: 50 })).config!,
      account: snapshot({ cash: 90000, equity: 90000 }),
    });
    expect(excess.ok).toBe(false);
    expect(excess.blockers.join(" ")).toMatch(/exceeds paper cash|exceeds paper equity/);
  });

  it("keeps whole-share sizing from the existing engine", () => {
    const paper = validatePaperBudgetDocument(validDoc()).config!;
    const cfg = applyPaperBudgetToBudgetConfig(loadConfig(TEST_CFG), paper);
    const sizing = sizeTrade({
      plan: JSON.parse(readFileSync(PLAN, "utf8")),
      cfg,
      today: "2026-10-19",
    });
    expect(Number.isInteger(sizing.qty)).toBe(true);
    expect(sizing.qty).toBe(8);
    expect(sizing.bound_by).toBe("max loss");
  });

  it("blocks a proposed order that exceeds a configured limit", () => {
    const paper = validatePaperBudgetDocument(validDoc()).config!;
    expect(orderExceedsPaperBudget({
      config: paper, symbol: "TSLA", qty: 8.5, entry: 364.18, stop: 358.32, buyingPower: 200000,
    })).toMatch(/whole number/);
    expect(orderExceedsPaperBudget({
      config: paper, symbol: "TSLA", qty: 20, entry: 364.18, stop: 358.32, buyingPower: 200000,
    })).toMatch(/max_order_usd|position allocation|max loss|remaining/);
    expect(orderExceedsPaperBudget({
      config: paper, symbol: "AMD", qty: 1, entry: 10, stop: 9, buyingPower: 200000,
    })).toMatch(/allowed_symbols/);
    expect(orderExceedsPaperBudget({
      config: paper, symbol: "TSLA", qty: 8, entry: 364.18, stop: 358.32, buyingPower: 10,
    })).toMatch(/buying power/);
    expect(orderExceedsPaperBudget({
      config: paper, symbol: "TSLA", qty: 8, entry: 364.18, stop: 350, buyingPower: 200000,
    })).toMatch(/max_loss_per_trade_usd/);
  });

  it("fails closed on missing or invalid budget during risk checks", () => {
    const files = work({
      no_entries_before: "09:45",
      no_entries_after: "15:30",
      flat_by: "15:55",
      min_reward_risk: 1,
    });
    writeFileSync(join(files.dir, "orders.json"), readFileSync("tests/fixtures/trader-risk/orders-tsla.json"));
    writeFileSync(join(files.dir, "portfolio.json"), JSON.stringify({ cash: 5000, positions: [] }));
    writeFileSync(join(files.dir, "prices.json"), JSON.stringify({ as_of: "2026-10-19T14:50:00Z", prices: { TSLA: 364.18 } }));
    writeFileSync(join(files.dir, "state", "broker.json"), JSON.stringify({ orders: [] }));
    expect(() => assessFromFiles({
      ordersPath: join(files.dir, "orders.json"),
      configPath: files.configPath,
      portfolioPath: join(files.dir, "portfolio.json"),
      pricesPath: join(files.dir, "prices.json"),
      statePath: join(files.dir, "state", "broker.json"),
      nowText: "2026-10-19 10:50",
      write: false,
      requirePaperBudget: true,
    })).toThrow(/missing required paper budget|budget/);
  });

  it("persists inspection state across restart and refuses to write a budget", async () => {
    const files = work();
    const first = await runPaperBudgetConfiguration({
      configPath: files.configPath,
      statePath: files.statePath,
      write: true,
    });
    expect(first.status).toBe("VALID");
    expect(first.written_config).toBe(false);
    expect(first.orderAuthorized).toBe(false);
    expect(first.submissionEnabled).toBe(false);
    const restarted = readPaperBudgetState(files.statePath);
    expect(restarted?.checksum).toBe(first.checksum);
    expect(restarted?.config?.budget).toBe(5000);
    writeFileSync(files.statePath, "{");
    expect(() => readPaperBudgetState(files.statePath)).toThrow(/corrupted|not reset/);
    const before = readFileSync(LIVE_CFG, "utf8");
    const code = await runPaperBudgetCli(["--write"], { log: () => undefined, error: () => undefined });
    expect(code).toBe(1);
    expect(readFileSync(LIVE_CFG, "utf8")).toBe(before);
  });

  it("reconciles a fresh paper GET without submitting orders", async () => {
    const files = work();
    const mocked = mockTransport(defaultHandler());
    const state = await runPaperBudgetConfiguration({
      configPath: files.configPath,
      statePath: files.statePath,
      paperbrokerConfigPath: files.paperbrokerConfigPath,
      env: env(),
      transport: mocked.transport,
      allowNetwork: true,
      nowMs: Date.parse("2026-10-19T14:50:00Z"),
    });
    expect(state.status).toBe("VALID");
    expect(state.reconciliation.buying_power).toBe(200000);
    expect(state.reconciliation.allocation).toBe(5000);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
    expect(mocked.calls.some((call) => call.url.includes("/v2/orders") && call.method !== "GET")).toBe(false);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
    expect(state.orderAuthorized).toBe(false);
  });

  it("blocks network reconciliation when cash cannot cover the allocation", async () => {
    const files = work(validDoc({ budget: 8000 }));
    const mocked = mockTransport(defaultHandler({ cash: "5000", equity: "5000" }));
    const state = await runPaperBudgetConfiguration({
      configPath: files.configPath,
      statePath: files.statePath,
      paperbrokerConfigPath: files.paperbrokerConfigPath,
      env: env(),
      transport: mocked.transport,
      allowNetwork: true,
      nowMs: Date.parse("2026-10-19T14:50:00Z"),
    });
    expect(state.status).toBe("BLOCK");
    expect(state.blockers.join(" ")).toMatch(/exceeds paper cash/);
    expect(state.orderAuthorized).toBe(false);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("uses the paper credential source for IEX GET only when selected", () => {
    const paperEnv = overlayCredentialSource({
      ALPACA_PAPER_API_KEY_ID: KEY,
      ALPACA_PAPER_SECRET_KEY: SECRET,
      ALPACA_MARKET_DATA_ENABLED: "true",
      ALPACA_DATA_FEED: "iex",
    }, "paper");
    const selected = readStockMarketDataConfig(paperEnv);
    expect(selected.ok).toBe(true);
    if (selected.ok) {
      expect(selected.credentialSource).toBe("paper");
      expect(selected.keyId).toBe(KEY);
    }
    const missingDefault = readStockMarketDataConfig({
      ALPACA_PAPER_API_KEY_ID: KEY,
      ALPACA_PAPER_SECRET_KEY: SECRET,
      ALPACA_MARKET_DATA_ENABLED: "true",
      ALPACA_DATA_FEED: "iex",
    });
    expect(missingDefault.ok).toBe(false);
  });

  it("serves a read-only dashboard and rejects POST", async () => {
    const files = work({
      no_entries_before: "09:45",
      no_entries_after: "15:30",
      flat_by: "15:55",
      min_reward_risk: 1,
    });
    await runPaperBudgetConfiguration({
      configPath: files.configPath,
      statePath: files.statePath,
      write: true,
    });
    const dashboard = loadTraderPaperBudgetDashboard({
      statePath: files.statePath,
      configPath: files.configPath,
    });
    expect(dashboard.inspection.status).toBe("MISSING");
    expect(dashboard.orderAuthorized).toBe(false);
    expect(dashboard.submissionEnabled).toBe(false);
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-paperbudget",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: Date.now(),
      token: null,
      traderPaperBudgetStatePath: files.statePath,
      traderPaperBudgetConfigPath: files.configPath,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { orderAuthorized: boolean; inspection: { status: string; missing: string[] } };
    expect(body.orderAuthorized).toBe(false);
    expect(body.inspection.status).toBe("MISSING");
    expect(body.inspection.missing).toContain("budget");
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-paperbudget",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: Date.now(),
      token: null,
    });
    expect(blocked.status).toBe(405);
  });
});
