import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPendingApproval, recordHumanApproval, refreshApprovalState } from "../src/stocks/broker/alpaca/approval.ts";
import { createAlpacaPaperBrokerClient } from "../src/stocks/broker/alpaca/client.ts";
import { readAlpacaPaperBrokerConfig } from "../src/stocks/broker/alpaca/config.ts";
import { evaluatePaperProposal } from "../src/stocks/broker/alpaca/pipeline.ts";
import { buildTslaOrderProposal } from "../src/stocks/broker/alpaca/proposal.ts";
import { submitPaperOrder } from "../src/stocks/broker/alpaca/submit.ts";
import { alpacaPaperUrlAllowed } from "../src/stocks/broker/alpaca/transport.ts";
import type { AlpacaPaperHttpTransport } from "../src/stocks/broker/alpaca/types.ts";
import { STOCK_BROKER_EXECUTION_ENABLED, STOCK_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/stocks/broker/alpaca/types.ts";
import { createFixtureStockProvider } from "../src/stocks/providers/fixture.ts";
import type { StockRiskConfig } from "../src/stocks/risk/types.ts";
import { StockMarketStore } from "../src/stocks/storage/store.ts";
import type { StockPositionSizeProposal } from "../src/stocks/budget/types.ts";
import type { StockTradePlan } from "../src/stocks/exit/types.ts";
import type { StockQuote } from "../src/stocks/types/market.ts";

const NOW = Date.parse("2026-12-18T15:00:00.000Z");
const KEY = "paperkeyid01";
const SECRET = "papersecret01";

function paperEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    ALPACA_PAPER_BROKER_ENABLED: "true",
    ALPACA_TRADING_BASE_URL: "https://paper-api.alpaca.markets",
    ALPACA_API_KEY_ID: KEY,
    ALPACA_API_SECRET_KEY: SECRET,
    ...overrides,
  };
}

function accountBody() {
  return {
    id: "paper-account-1",
    status: "ACTIVE",
    currency: "USD",
    cash: "5000",
    buying_power: "5000",
    equity: "5000",
    last_equity: "5000",
    trading_blocked: false,
    account_blocked: false,
  };
}

function tradingTransport(calls: { method: string; url: string }[], overrides: {
  accountStatus?: number;
  timeout?: boolean;
  rateLimit?: boolean;
} = {}): AlpacaPaperHttpTransport {
  return async (request) => {
    calls.push({ method: request.method, url: request.url });
    expect(request.method).toBe("GET");
    expect(request.url.startsWith("https://paper-api.alpaca.markets/")).toBe(true);
    expect(request.headers["APCA-API-KEY-ID"]).toBe(KEY);
    if (overrides.timeout === true) {
      throw new Error("timeout");
    }
    if (overrides.rateLimit === true) {
      return { status: 429, body: "{}", headers: {} };
    }
    if (request.url.endsWith("/v2/account")) {
      return { status: overrides.accountStatus ?? 200, body: JSON.stringify(accountBody()), headers: {} };
    }
    if (request.url.endsWith("/v2/positions")) {
      return { status: 200, body: "[]", headers: {} };
    }
    if (request.url.includes("/v2/orders?status=open")) {
      return { status: 200, body: "[]", headers: {} };
    }
    if (request.url.endsWith("/v2/assets/TSLA")) {
      return {
        status: 200,
        body: JSON.stringify({ symbol: "TSLA", status: "active", tradable: true, class: "us_equity", exchange: "NASDAQ" }),
        headers: {},
      };
    }
    if (request.url.includes("/v2/orders/")) {
      return {
        status: 200,
        body: JSON.stringify({
          id: "order-12345678",
          client_order_id: "client-1",
          symbol: "TSLA",
          side: "buy",
          type: "limit",
          status: "filled",
          qty: "26",
          filled_qty: "26",
          filled_avg_price: "102.4",
          limit_price: "102.4",
          submitted_at: "2026-12-18T15:00:00Z",
          filled_at: "2026-12-18T15:00:01Z",
        }),
        headers: {},
      };
    }
    if (request.url.includes("/v2/account/activities/FILL")) {
      return { status: 200, body: "[]", headers: {} };
    }
    return { status: 404, body: "{}", headers: {} };
  };
}

function freshQuote(overrides: Partial<StockQuote> = {}): StockQuote {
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

function fixturePlan(): StockTradePlan {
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

function fixtureProposal(): StockPositionSizeProposal {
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

function riskConfig(overrides: Partial<StockRiskConfig> = {}): StockRiskConfig {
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
    ...overrides,
  };
}

function client(calls: { method: string; url: string }[], env = paperEnv(), quote = freshQuote(), transportOverrides: Parameters<typeof tradingTransport>[1] = {}) {
  return createAlpacaPaperBrokerClient({
    env,
    tradingTransport: tradingTransport(calls, transportOverrides),
    marketData: createFixtureStockProvider({ feed: "iex", candles: [], quote }),
  });
}

describe("alpaca paper broker fixtures", () => {
  it("enforces the paper host and rejects live or unknown hosts", () => {
    expect(readAlpacaPaperBrokerConfig(paperEnv()).ok).toBe(true);
    expect(readAlpacaPaperBrokerConfig(paperEnv({ ALPACA_TRADING_BASE_URL: "https://api.alpaca.markets" }))).toEqual({
      ok: false,
      reason: "live_endpoint_rejected",
    });
    expect(readAlpacaPaperBrokerConfig(paperEnv({ ALPACA_TRADING_BASE_URL: "https://broker.example.test" })).ok).toBe(false);
    expect(alpacaPaperUrlAllowed("https://paper-api.alpaca.markets/v2/account", "GET")).toBe(true);
    expect(alpacaPaperUrlAllowed("https://api.alpaca.markets/v2/account", "GET")).toBe(false);
    expect(alpacaPaperUrlAllowed("https://paper-api.alpaca.markets/v2/orders", "POST")).toBe(false);
    expect(alpacaPaperUrlAllowed("https://paper-api.alpaca.markets/v2/orders", "GET")).toBe(false);
  });

  it("reports missing and invalid paper credentials without requesting them", async () => {
    expect(readAlpacaPaperBrokerConfig(paperEnv({ ALPACA_API_KEY_ID: undefined, ALPACA_API_SECRET_KEY: undefined })).reason).toBe("PAPER_BROKER_NOT_CONFIGURED");
    expect(readAlpacaPaperBrokerConfig(paperEnv({ ALPACA_PAPER_BROKER_ENABLED: undefined })).reason).toBe("PAPER_BROKER_NOT_CONFIGURED");
    expect(readAlpacaPaperBrokerConfig(paperEnv({ ALPACA_API_KEY_ID: "bad key" })).reason).toBe("invalid_credentials");
    const calls: { method: string; url: string }[] = [];
    const missing = client(calls, paperEnv({ ALPACA_API_KEY_ID: "", ALPACA_API_SECRET_KEY: "" }));
    const account = await missing.getAccount(NOW);
    expect(account.ok).toBe(false);
    if (!account.ok) {
      expect(account.reason).toBe("PAPER_BROKER_NOT_CONFIGURED");
    }
    expect(calls).toEqual([]);
  });

  it("retrieves account, buying power, positions, open orders, fills, and order status through GET only", async () => {
    const calls: { method: string; url: string }[] = [];
    const broker = client(calls);
    const account = await broker.getAccount(NOW);
    const positions = await broker.getPositions();
    const orders = await broker.getOpenOrders();
    const order = await broker.getOrder("order-12345678");
    const fills = await broker.getFills();
    const asset = await broker.validateInstrument("TSLA");
    expect(account.ok).toBe(true);
    if (account.ok) {
      expect(account.value.buyingPower).toBe(5000);
      expect(account.value.cash).toBe(5000);
    }
    expect(positions.ok).toBe(true);
    expect(orders.ok).toBe(true);
    expect(order.ok).toBe(true);
    if (order.ok) {
      expect(order.value.filledQty).toBe(26);
      expect(order.value.filledAvgPrice).toBe(102.4);
    }
    expect(fills.ok).toBe(true);
    expect(asset.ok).toBe(true);
    expect(calls.every((call) => call.method === "GET")).toBe(true);
    expect(calls.some((call) => call.url.includes("/v2/orders") && call.method !== "GET")).toBe(false);
  });

  it("blocks stale quotes, timeouts, and rate limits", async () => {
    const staleCalls: { method: string; url: string }[] = [];
    const stale = client(staleCalls, paperEnv(), freshQuote({ providerTimestampUtc: "2026-12-18T14:59:00.000Z" }));
    const staleQuote = await stale.getLatestExecutableQuote("TSLA", NOW);
    expect(staleQuote.ok).toBe(false);

    const timeoutCalls: { method: string; url: string }[] = [];
    const timed = client(timeoutCalls, paperEnv(), freshQuote(), { timeout: true });
    const timeoutAccount = await timed.getAccount(NOW);
    expect(timeoutAccount.ok).toBe(false);
    if (!timeoutAccount.ok) {
      expect(timeoutAccount.reason).toBe("timeout");
    }
    expect(timeoutCalls.length).toBe(2);

    const limitedCalls: { method: string; url: string }[] = [];
    const limited = client(limitedCalls, paperEnv(), freshQuote(), { rateLimit: true });
    const limitedAccount = await limited.getAccount(NOW);
    expect(limitedAccount.ok).toBe(false);
    if (!limitedAccount.ok) {
      expect(limitedAccount.reason).toBe("rate_limited");
    }
    expect(limitedCalls).toHaveLength(1);
  });

  it("connects a valid proposal to the risk manager and leaves approval pending", async () => {
    const calls: { method: string; url: string }[] = [];
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-paper-"));
    const store = new StockMarketStore(join(dir, "tradexa-stocks.db"));
    const result = await evaluatePaperProposal({
      client: client(calls),
      plan: fixturePlan(),
      sizeProposal: fixtureProposal(),
      riskConfig: riskConfig(),
      emergencyHalt: "cleared",
      expiresAtUtc: "2026-12-18T15:05:00.000Z",
      nowMs: NOW,
      store,
    });
    expect(result.status).toBe("READY_FOR_HUMAN_APPROVAL");
    expect(result.riskStatus).toBe("APPROVED");
    expect(result.approval?.state).toBe("pending");
    expect(result.approval?.humanApproved).toBe(false);
    expect(result.orderAuthorized).toBe(false);
    expect(result.submissionEnabled).toBe(false);
    expect(store.insertOrderProposal(result.proposal!)).toBe("duplicate");
    store.close();
    expect(calls.every((call) => call.method === "GET")).toBe(true);
    expect(calls.some((call) => call.url === "https://paper-api.alpaca.markets/v2/orders" && call.method === "GET")).toBe(false);
  });

  it("rejects a proposal when the risk manager rejects it", async () => {
    const calls: { method: string; url: string }[] = [];
    const result = await evaluatePaperProposal({
      client: client(calls),
      plan: fixturePlan(),
      sizeProposal: fixtureProposal(),
      riskConfig: riskConfig({ maxRiskPerTrade: 10 }),
      emergencyHalt: "cleared",
      expiresAtUtc: "2026-12-18T15:05:00.000Z",
      nowMs: NOW,
    });
    expect(result.status).toBe("BLOCKED_RISK");
    expect(result.riskStatus).toBe("REJECTED");
    expect(result.approval).toBeNull();
  });

  it("expires and invalidates human approval after time or proposal changes", () => {
    const proposal = buildTslaOrderProposal({
      plan: fixturePlan(),
      sizeProposal: fixtureProposal(),
      riskDecisionId: "risk-1",
      createdAtUtc: "2026-12-18T15:00:00.000Z",
    });
    expect(proposal).not.toBeNull();
    const pending = createPendingApproval({
      proposal: proposal!,
      riskDecisionId: "risk-1",
      expiresAtUtc: "2026-12-18T15:05:00.000Z",
    });
    expect(pending?.state).toBe("pending");
    expect(pending?.humanApproved).toBe(false);
    const approved = recordHumanApproval({
      approval: pending!,
      proposal: proposal!,
      riskDecisionId: "risk-1",
      explicitHumanApproval: true,
      nowMs: NOW,
    });
    expect(approved.state).toBe("approved");
    expect(approved.orderAuthorized).toBe(false);
    const expired = refreshApprovalState(approved, proposal!, "risk-1", Date.parse("2026-12-18T15:06:00.000Z"));
    expect(expired.state).toBe("expired");
    const changed = { ...proposal!, quantity: 10, fingerprint: "changed" };
    const invalidated = refreshApprovalState(approved, changed, "risk-1", NOW);
    expect(invalidated.state).toBe("invalidated");
    const auto = recordHumanApproval({
      approval: pending!,
      proposal: proposal!,
      riskDecisionId: "risk-1",
      explicitHumanApproval: false,
      nowMs: NOW,
    });
    expect(auto.state).toBe("pending");
  });

  it("keeps submission disabled and never calls an order endpoint", async () => {
    expect(STOCK_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
    expect(STOCK_BROKER_EXECUTION_ENABLED).toBe(false);
    const proposal = buildTslaOrderProposal({
      plan: fixturePlan(),
      sizeProposal: fixtureProposal(),
      riskDecisionId: "risk-1",
      createdAtUtc: "2026-12-18T15:00:00.000Z",
    });
    const submitted = submitPaperOrder({ proposal: proposal!, approval: null });
    expect(submitted.status).toBe("SUBMISSION_DISABLED");
    expect(submitted.submitted).toBe(false);
    expect(submitted.networkCalled).toBe(false);
    const calls: { method: string; url: string }[] = [];
    await evaluatePaperProposal({
      client: client(calls),
      plan: fixturePlan(),
      sizeProposal: fixtureProposal(),
      riskConfig: riskConfig(),
      emergencyHalt: "cleared",
      expiresAtUtc: "2026-12-18T15:05:00.000Z",
      nowMs: NOW,
    });
    expect(calls.every((call) => call.method === "GET")).toBe(true);
    expect(calls.some((call) => /\/v2\/orders$/.test(new URL(call.url).pathname) && !call.url.includes("status=open"))).toBe(false);
  });
});
