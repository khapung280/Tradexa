import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { renderHelpReply } from "../src/commands/help.ts";
import { renderStartReply } from "../src/commands/start.ts";
import { renderStockTelegramReply, STOCK_TELEGRAM_COMMANDS } from "../src/commands/stocks.ts";
import { createPendingApproval } from "../src/stocks/broker/alpaca/approval.ts";
import { buildTslaOrderProposal } from "../src/stocks/broker/alpaca/proposal.ts";
import { submitPaperOrder } from "../src/stocks/broker/alpaca/submit.ts";
import { STOCK_BROKER_EXECUTION_ENABLED, STOCK_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/stocks/broker/alpaca/types.ts";
import { renderStockDashboardHtml } from "../src/stocks/dashboard/render.ts";
import { readStockDashboardSnapshot } from "../src/stocks/dashboard/snapshot.ts";
import { createFixtureStockProvider } from "../src/stocks/providers/fixture.ts";
import type { StockMarketDataProvider } from "../src/stocks/providers/contract.ts";
import { StockRiskManager } from "../src/stocks/risk/manager.ts";
import type { StockRiskConfig } from "../src/stocks/risk/types.ts";
import { DEFAULT_STOCK_DATABASE_PATH, StockMarketStore } from "../src/stocks/storage/store.ts";
import type { StockPositionSizeProposal } from "../src/stocks/budget/types.ts";
import type { StockTradePlan } from "../src/stocks/exit/types.ts";
import type { StockSignalRecord } from "../src/stocks/entry/types.ts";
import type { StockSetupObservation } from "../src/stocks/scanner/types.ts";
import type { StockQuote } from "../src/stocks/types/market.ts";
import { handleDashboardRequest } from "../src/web/api.ts";
import { PRACTICE_ORDER_NETWORK_ENABLED } from "../src/oanda/practiceExecution.ts";

const NOW = Date.parse("2026-12-18T15:00:00.000Z");
const SATURDAY = Date.parse("2026-12-19T15:00:00.000Z");
const KEY = "paperkeyid01";
const SECRET = "papersecret01";
const DEFAULT_DB_PRESENT = existsSync(DEFAULT_STOCK_DATABASE_PATH);

const STOCK_ROUTES = [
  "/api/stocks/status",
  "/api/stocks/account",
  "/api/stocks/positions",
  "/api/stocks/orders",
  "/api/stocks/quote",
  "/api/stocks/scanner",
  "/api/stocks/signals",
  "/api/stocks/risk",
  "/api/stocks/approvals",
  "/api/stocks/timemachine",
] as const;

function paperEnv(): NodeJS.ProcessEnv {
  return {
    ALPACA_PAPER_BROKER_ENABLED: "true",
    ALPACA_TRADING_BASE_URL: "https://paper-api.alpaca.markets",
    ALPACA_MARKET_DATA_ENABLED: "true",
    ALPACA_DATA_FEED: "iex",
    ALPACA_API_KEY_ID: KEY,
    ALPACA_API_SECRET_KEY: SECRET,
  };
}

function quote(overrides: Partial<StockQuote> = {}): StockQuote {
  return {
    symbol: "TSLA",
    bid: 102.3,
    ask: 102.4,
    lastTradePrice: 102.35,
    providerTimestampUtc: "2026-12-18T14:59:59.000Z",
    receivedAtUtc: "2026-12-18T15:00:00.000Z",
    feed: "iex",
    provider: "fixture",
    freshness: "fresh",
    timeliness: "real_time",
    ...overrides,
  };
}

function plan(): StockTradePlan {
  return {
    planId: "TSLA|plan|fixture",
    signalId: "TSLA|signal|fixture",
    symbol: "TSLA",
    setupType: "opening_range_breakout",
    status: "PLAN_CREATED",
    entryPrice: 102.4,
    stopLoss: 100.5,
    takeProfit: 104.3,
    riskPerShare: 1.9,
    rewardToRisk: 1,
    setupInvalidationLevel: 99,
    stopMethodology: "opening_range_midpoint",
    exitRationale: "fixture plan",
    holdingRules: "Opening-range plans are same-session only.",
    provider: "fixture",
    feed: "iex",
    triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
    quoteTimestampUtc: "2026-12-18T14:59:59.000Z",
    plannedAtUtc: "2026-12-18T15:00:00.000Z",
    session: "regular",
    methodologyVersion: "tradexa-stock-exit-v1",
    explanation: "fixture",
    orderAuthorized: false,
    executableOrder: false,
  };
}

function size(): StockPositionSizeProposal {
  return {
    proposalId: "TSLA|size|fixture",
    planId: "TSLA|plan|fixture",
    signalId: "TSLA|signal|fixture",
    symbol: "TSLA",
    status: "SIZE_PROPOSED",
    proposedShares: 26,
    proposedOrderValue: 2662.4,
    sizingEntryPrice: 102.4,
    riskPerShare: 1.9,
    estimatedMaximumLoss: 49.4,
    estimatedFees: 0,
    estimatedSlippage: 0,
    remainingBuyingPower: 1837.6,
    bindingConstraint: "risk_based_quantity",
    riskBasedQuantity: 26,
    exposureQuantity: 36,
    maxOrderQuantity: 39,
    buyingPowerQuantity: 43,
    fractionalShares: false,
    provider: "fixture",
    feed: "iex",
    sizedAtUtc: "2026-12-18T15:00:00.000Z",
    methodologyVersion: "tradexa-stock-budget-v1",
    explanation: "fixture proposal",
    orderAuthorized: false,
    executableOrder: false,
  };
}

function riskConfig(): StockRiskConfig {
  return {
    riskManagerEnabled: true,
    stockAccountEquity: 5000,
    maxRiskPerTrade: 50,
    maxPositionValue: 4000,
    maxPortfolioExposure: 4500,
    maxSimultaneousPositions: 3,
    maxDailyRealizedLoss: 150,
    maxDailyTotalLoss: 200,
    buyingPowerSafetyBufferPct: 10,
    maxInstrumentConcentrationPct: 80,
    feePerShare: 0,
    slippagePerShare: 0,
    fractionalSharePermission: false,
    tradingSessionCutoff: "15:55",
    accountMaxAgeMs: 15_000,
  };
}

function signal(): StockSignalRecord {
  return {
    signalId: "TSLA|signal|fixture",
    symbol: "TSLA",
    direction: "BUY",
    setupType: "opening_range_breakout",
    status: "CONFIRMED_BUY",
    triggerPrice: 102.4,
    triggerCandleTimestampUtc: "2026-12-18T14:45:00.000Z",
    provider: "fixture",
    feed: "iex",
    providerTimestampUtc: "2026-12-18T14:59:59.000Z",
    retrievedAtUtc: "2026-12-18T15:00:00.000Z",
    session: "regular",
    analysisId: "analysis-1",
    setupConditions: ["fixture"],
    triggerConditions: ["fixture"],
    contradictoryEvidence: [],
    invalidationCondition: "fixture",
    expirationCondition: "fixture",
    explanation: "fixture confirmed trigger",
    freshness: "fresh",
    timeliness: "real_time",
    orderAuthorized: false,
  };
}

function observation(): StockSetupObservation {
  return {
    symbol: "TSLA",
    setupType: "opening_range_breakout",
    lifecycle: "DETECTED",
    detectedAtUtc: "2026-12-18T14:45:00.000Z",
    candleTimestampUtc: "2026-12-18T14:45:00.000Z",
    provider: "fixture",
    feed: "iex",
    freshness: "historical",
    timeliness: "historical",
    volumeScope: "fixture",
    priceLevels: { rangeHigh: 102 },
    conditionsMet: ["fixture"],
    conditionsFailed: [],
    note: "fixture setup",
  };
}

function broker(overrides: {
  accountFail?: boolean;
} = {}) {
  return {
    async getAccount() {
      if (overrides.accountFail === true) {
        return { ok: false as const, reason: "timeout", detail: "Alpaca paper broker timed out." };
      }
      return {
        ok: true as const,
        value: {
          accountId: "paper-account-secret",
          status: "ACTIVE",
          currency: "USD",
          cash: 5000,
          buyingPower: 5000,
          equity: 5000,
          lastEquity: 5000,
          tradingBlocked: false,
          accountBlocked: false,
          retrievedAtUtc: "2026-12-18T15:00:00.000Z",
        },
      };
    },
    async getPositions() {
      return { ok: true as const, value: [{ symbol: "TSLA", shares: 2, marketValue: 204.8, unrealizedPnl: 1.2, currentPrice: 102.4 }] };
    },
    async getOpenOrders() {
      return {
        ok: true as const,
        value: [{
          orderId: "order-1",
          clientOrderId: null,
          symbol: "TSLA",
          side: "buy" as const,
          type: "limit",
          status: "new",
          qty: 2,
          filledQty: 0,
          filledAvgPrice: null,
          limitPrice: 102.4,
          submittedAtUtc: "2026-12-18T15:00:00.000Z",
          filledAtUtc: null,
        }],
      };
    },
  };
}

function alpacaQuoteProvider(latest: StockQuote): StockMarketDataProvider {
  return {
    providerId: "alpaca",
    getFeedId() {
      return "iex";
    },
    async getInstrument() {
      return { ok: false, reason: "unused", detail: "unused" };
    },
    async getLatestQuote() {
      return { ok: true, value: { ...latest, provider: "alpaca" } };
    },
    async getHistoricalCandles() {
      throw new Error("historical candles must not be downloaded");
    },
    async getMarketSession() {
      return { ok: false, reason: "unused", detail: "unused" };
    },
    describeStream() {
      return { enabled: false, reason: "stream_not_enabled_in_phase_1", url: "", feed: "iex" };
    },
  };
}

function seedDb(dbPath: string): void {
  const store = new StockMarketStore(dbPath);
  try {
    store.insertQuote(quote());
    store.insertSetupObservation(observation());
    store.insertSignal(signal());
    store.insertTradePlan(plan());
    store.insertSizeProposal(size());
    const decision = new StockRiskManager().evaluate({
      plan: plan(),
      proposal: size(),
      quote: quote(),
      account: {
        equity: 5000,
        buyingPower: 5000,
        cash: 5000,
        realizedPnlToday: 0,
        unrealizedPnl: 0,
        timestampUtc: "2026-12-18T14:59:59.000Z",
        reliable: true,
      },
      positions: [],
      openIntents: [],
      config: riskConfig(),
      emergencyHalt: "cleared",
      nowMs: NOW,
    });
    store.insertRiskDecision(decision);
    const proposal = buildTslaOrderProposal({
      plan: plan(),
      sizeProposal: size(),
      riskDecisionId: decision.decisionId,
      createdAtUtc: "2026-12-18T15:00:00.000Z",
    });
    if (proposal === null) {
      throw new Error("fixture proposal missing");
    }
    const approval = createPendingApproval({
      proposal,
      riskDecisionId: decision.decisionId,
      expiresAtUtc: "2026-12-18T15:05:00.000Z",
    });
    if (approval === null) {
      throw new Error("fixture approval missing");
    }
    store.insertHumanApproval(approval);
  } finally {
    store.close();
  }
}

async function stockRequest(
  path: string,
  extras: {
    method?: string;
    nowMs?: number;
    stockDashboard?: Parameters<typeof handleDashboardRequest>[0]["stockDashboard"];
    peer?: string;
  } = {},
) {
  const url = new URL(path, "http://127.0.0.1");
  return handleDashboardRequest({
    method: extras.method ?? "GET",
    path: url.pathname,
    search: url.searchParams,
    peer: extras.peer ?? "127.0.0.1",
    authorization: null,
    nowMs: extras.nowMs ?? NOW,
    token: null,
    ...(extras.stockDashboard !== undefined ? { stockDashboard: extras.stockDashboard } : {}),
  });
}

describe("stock dashboard and telegram", () => {
  it("serves every read-only stock route from stored and mocked data", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-dash-"));
    const dbPath = join(dir, "tradexa-stocks.db");
    seedDb(dbPath);
    const stockDashboard = {
      dbPath,
      env: paperEnv(),
      allowNetwork: false,
      marketData: createFixtureStockProvider({ feed: "iex", candles: [], quote: quote() }),
      broker: broker(),
    };
    try {
      for (const path of STOCK_ROUTES) {
        const response = await stockRequest(path, { stockDashboard });
        expect(response.status, path).toBe(200);
        expect(response.body).toContain("PAPER_MODE");
        expect(response.body).toContain("STOCK_EXECUTION_DISABLED");
        expect(response.body).toContain("NO_ORDER_SUBMISSION");
        expect(response.body).toContain("IEX_DATA_FEED");
        expect(response.body).not.toContain(KEY);
        expect(response.body).not.toContain(SECRET);
        expect(response.body).not.toContain("paper-account-secret");
      }
      const account = JSON.parse((await stockRequest("/api/stocks/account", { stockDashboard })).body) as {
        account: { equity: number; cash: number; buyingPower: number; accountId?: string };
      };
      expect(account.account.equity).toBe(5000);
      expect(account.account.cash).toBe(5000);
      expect(account.account.buyingPower).toBe(5000);
      expect(account.account.accountId).toBeUndefined();
      const positions = JSON.parse((await stockRequest("/api/stocks/positions", { stockDashboard })).body) as { positions: { symbol: string }[] };
      expect(positions.positions[0]?.symbol).toBe("TSLA");
      const orders = JSON.parse((await stockRequest("/api/stocks/orders", { stockDashboard })).body) as { orders: { status: string }[] };
      expect(orders.orders[0]?.status).toBe("new");
      const scanner = JSON.parse((await stockRequest("/api/stocks/scanner", { stockDashboard })).body) as { scanner: { setupType: string }[] };
      expect(scanner.scanner[0]?.setupType).toBe("opening_range_breakout");
      const signals = JSON.parse((await stockRequest("/api/stocks/signals", { stockDashboard })).body) as {
        signals: { status: string }[];
        plans: { status: string }[];
        sizes: { proposedShares: number }[];
      };
      expect(signals.signals[0]?.status).toBe("CONFIRMED_BUY");
      expect(signals.plans[0]?.status).toBe("PLAN_CREATED");
      expect(signals.sizes[0]?.proposedShares).toBe(26);
      const risk = JSON.parse((await stockRequest("/api/stocks/risk", { stockDashboard })).body) as { risk: { status: string }[] };
      expect(risk.risk[0]?.status).toBe("APPROVED");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports a missing stock database without creating the default file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-missing-"));
    const dbPath = join(dir, "missing-stocks.db");
    try {
      const response = await stockRequest("/api/stocks/status", {
        stockDashboard: { dbPath, env: {}, allowNetwork: false },
      });
      const body = JSON.parse(response.body) as { databasePresent: boolean; timeMachine: string; safety: { historicalValidation: string } };
      expect(response.status).toBe(200);
      expect(body.databasePresent).toBe(false);
      expect(body.timeMachine).toBe("INSUFFICIENT_DATA");
      expect(body.safety.historicalValidation).toBe("INSUFFICIENT_DATA");
      expect(existsSync(dbPath)).toBe(false);
      expect(existsSync(DEFAULT_STOCK_DATABASE_PATH)).toBe(DEFAULT_DB_PRESENT);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports missing Alpaca credentials without calling the broker", async () => {
    const response = await stockRequest("/api/stocks/account", {
      stockDashboard: { dbPath: join(tmpdir(), "no-stock-db.db"), env: {}, allowNetwork: true },
    });
    const body = JSON.parse(response.body) as { status: string; account: null; detail: string };
    expect(response.status).toBe(200);
    expect(body.account).toBeNull();
    expect(body.status).toBe("PAPER_BROKER_NOT_CONFIGURED");
    expect(response.body).not.toContain(KEY);
  });

  it("reports an unavailable broker without inventing account data", async () => {
    const response = await stockRequest("/api/stocks/account", {
      stockDashboard: {
        dbPath: join(tmpdir(), "no-stock-db.db"),
        env: paperEnv(),
        allowNetwork: false,
        broker: broker({ accountFail: true }),
      },
    });
    const body = JSON.parse(response.body) as { account: null; status: string; detail: string };
    expect(body.account).toBeNull();
    expect(body.status).toBe("timeout");
    expect(body.detail).toContain("timed out");
  });

  it("marks a stale quote and refuses a green success reading", async () => {
    const stale = quote({ providerTimestampUtc: "2026-12-18T14:00:00.000Z", freshness: "stale" });
    const snapshot = await readStockDashboardSnapshot({
      nowMs: NOW,
      dbPath: join(tmpdir(), "no-stock-db.db"),
      env: {},
      allowNetwork: false,
      marketData: createFixtureStockProvider({ feed: "iex", candles: [], quote: stale }),
    });
    expect(snapshot.quote.freshness).toBe("QUOTE_STALE");
    expect(snapshot.safety.quoteStale).toBe(true);
    const html = renderStockDashboardHtml(snapshot);
    expect(html).toContain("QUOTE_STALE");
    expect(html).not.toContain("tone-buy");
    expect(html).toContain("No trade is executing");
  });

  it("handles a closed market session", async () => {
    const snapshot = await readStockDashboardSnapshot({
      nowMs: SATURDAY,
      dbPath: join(tmpdir(), "no-stock-db.db"),
      env: {},
      allowNetwork: false,
    });
    expect(snapshot.session.state).toBe("closed");
    const response = await stockRequest("/api/stocks/quote", {
      nowMs: SATURDAY,
      stockDashboard: { dbPath: join(tmpdir(), "no-stock-db.db"), env: {}, allowNetwork: false },
    });
    expect(response.body).toContain("\"state\":\"closed\"");
  });

  it("labels fixture quotes separately from real IEX market data", async () => {
    const fixtureSnapshot = await readStockDashboardSnapshot({
      nowMs: NOW,
      dbPath: join(tmpdir(), "no-stock-db.db"),
      env: {},
      allowNetwork: false,
      marketData: createFixtureStockProvider({ feed: "iex", candles: [], quote: quote() }),
    });
    expect(fixtureSnapshot.quote.origin).toBe("fixture");
    expect(renderStockDashboardHtml(fixtureSnapshot)).toContain("Fixture TSLA quote (not live)");
    expect(renderStockDashboardHtml(fixtureSnapshot)).not.toContain("Real IEX TSLA quote");

    const liveSnapshot = await readStockDashboardSnapshot({
      nowMs: NOW,
      dbPath: join(tmpdir(), "no-stock-db.db"),
      env: {},
      allowNetwork: false,
      marketData: alpacaQuoteProvider(quote({ provider: "alpaca" })),
    });
    expect(liveSnapshot.quote.origin).toBe("real_market_data");
    expect(renderStockDashboardHtml(liveSnapshot)).toContain("Real IEX TSLA quote");
    expect(renderStockDashboardHtml(liveSnapshot)).toContain("REAL MARKET DATA");
  });

  it("shows pending approvals without treating them as approved orders", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-approval-"));
    const dbPath = join(dir, "tradexa-stocks.db");
    seedDb(dbPath);
    try {
      const response = await stockRequest("/api/stocks/approvals", {
        stockDashboard: { dbPath, env: {}, allowNetwork: false },
      });
      const body = JSON.parse(response.body) as {
        note: string;
        approvals: {
          symbol: string;
          side: string;
          quantity: number;
          limitPrice: number;
          stopLoss: number;
          takeProfit: number;
          estimatedMaximumLoss: number;
          riskDecisionId: string;
          proposalCreatedAtUtc: string;
          expiresAtUtc: string;
          state: string;
        }[];
      };
      expect(body.approvals[0]?.symbol).toBe("TSLA");
      expect(body.approvals[0]?.side).toBe("BUY");
      expect(body.approvals[0]?.quantity).toBe(26);
      expect(body.approvals[0]?.limitPrice).toBe(102.4);
      expect(body.approvals[0]?.stopLoss).toBe(100.5);
      expect(body.approvals[0]?.takeProfit).toBe(104.3);
      expect(body.approvals[0]?.estimatedMaximumLoss).toBe(49.4);
      expect(body.approvals[0]?.state).toBe("pending");
      expect(body.note).toContain("Pending approval is not an approved order");
      const html = renderStockDashboardHtml(await readStockDashboardSnapshot({ nowMs: NOW, dbPath, env: {}, allowNetwork: false }));
      expect(html).toContain("status pending");
      expect(html).toContain("Pending approval is not an approved order");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects stock writes, invalid symbols, and remote dashboard peers", async () => {
    const posted = await stockRequest("/api/stocks/status", { method: "POST" });
    expect(posted.status).toBe(405);
    expect(posted.body).toContain("No order was sent");
    const badSymbol = await stockRequest("/api/stocks/quote?symbol=AAPL");
    expect(badSymbol.status).toBe(400);
    const remote = await stockRequest("/api/stocks/status", { peer: "203.0.113.8" });
    expect(remote.status).toBe(403);
    const missing = await stockRequest("/api/stocks/submit");
    expect(missing.status).toBe(404);
  });

  it("renders Telegram stock commands and rejects unauthorized chats", async () => {
    const snapshot = await readStockDashboardSnapshot({
      nowMs: NOW,
      dbPath: join(tmpdir(), "no-stock-db.db"),
      env: {},
      allowNetwork: false,
      marketData: createFixtureStockProvider({ feed: "iex", candles: [], quote: quote() }),
      broker: broker(),
    });
    for (const command of STOCK_TELEGRAM_COMMANDS) {
      const reply = renderStockTelegramReply({ chatType: "private", command, snapshot });
      expect(reply).toContain("PAPER_MODE");
      expect(reply).toContain("NO_ORDER_SUBMISSION");
      expect(reply.toLowerCase()).not.toContain("order submitted");
    }
    expect(renderStockTelegramReply({ chatType: "private", command: "tsla", snapshot })).toContain("FIXTURE / TEST");
    expect(renderStockTelegramReply({ chatType: "private", command: "stockaccount", snapshot })).toContain("Equity: 5000");
    expect(renderStockTelegramReply({ chatType: "group", command: "stocks", snapshot })).toContain("private chat only");
    expect(renderStockTelegramReply({ chatType: undefined, command: "stockstatus", snapshot })).toContain("private chat only");
  });

  it("keeps Forex dashboard and Telegram behavior unchanged", async () => {
    const overview = await handleDashboardRequest({
      method: "GET",
      path: "/api/overview",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(overview.status).toBe(200);
    expect(overview.body).toContain("\"ordersEnabled\":false");
    const bad = await handleDashboardRequest({
      method: "GET",
      path: "/api/overview",
      search: new URLSearchParams("symbol=TSLA"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(bad.status).toBe(400);
    expect(renderHelpReply()).toContain("/timeframe — Supported chart timeframes (M1–D1)");
    expect(renderHelpReply()).toContain("/session — Current Forex session status and London/New York overlap");
    expect(renderHelpReply()).toContain("/stocks — Stock system overview (monitoring only)");
    expect(renderStartReply()).toContain("/timeframe");
    expect(renderStartReply()).toContain("/session");
  });

  it("does not add order submission and keeps execution flags false", async () => {
    expect(STOCK_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
    expect(STOCK_BROKER_EXECUTION_ENABLED).toBe(false);
    expect(PRACTICE_ORDER_NETWORK_ENABLED).toBe(false);
    const proposal = buildTslaOrderProposal({
      plan: plan(),
      sizeProposal: size(),
      riskDecisionId: "risk-1",
      createdAtUtc: "2026-12-18T15:00:00.000Z",
    });
    expect(proposal).not.toBeNull();
    if (proposal === null) {
      throw new Error("proposal");
    }
    const submitted = submitPaperOrder({ proposal, approval: null });
    expect(submitted.status).toBe("SUBMISSION_DISABLED");
    expect(submitted.networkCalled).toBe(false);
    const register = readFileSync(resolve("src/commands/register.ts"), "utf8");
    expect(register).not.toContain("stockbuy");
    expect(register).not.toContain("submitPaperOrder");
    const app = readFileSync(resolve("src/web/public/app.js"), "utf8");
    expect(app).toContain("/api/stocks/status");
    expect(app).toContain("Pending approval is not an approved order");
    expect(app).not.toContain("setInterval(() => { show(\"stocks\")");
    const html = readFileSync(resolve("src/web/public/index.html"), "utf8");
    expect(html).toContain("data-page=\"stocks\"");
    expect(html).toContain("data-page=\"overview\"");
    const snapshotSource = readFileSync(resolve("src/stocks/dashboard/snapshot.ts"), "utf8");
    expect(snapshotSource).not.toContain("getHistoricalCandles");
    expect(snapshotSource).not.toContain("submitPaperOrder");
    expect(existsSync(DEFAULT_STOCK_DATABASE_PATH)).toBe(DEFAULT_DB_PRESENT);
  });
});
