import { existsSync } from "node:fs";
import { readStockMarketDataConfig } from "../config/alpaca.js";
import { stockSession } from "../data/session.js";
import { TSLA_INSTRUMENT } from "../instruments/catalog.js";
import { createAlpacaPaperBrokerClient } from "../broker/alpaca/client.js";
import { readAlpacaPaperBrokerConfig } from "../broker/alpaca/config.js";
import { createAlpacaPaperFetchTransport } from "../broker/alpaca/transport.js";
import {
  STOCK_BROKER_EXECUTION_ENABLED,
  STOCK_PAPER_ORDER_SUBMISSION_ENABLED,
  type AlpacaPaperAccount,
  type AlpacaPaperOrder,
  type AlpacaPaperPosition,
  type StockHumanApprovalRecord,
} from "../broker/alpaca/types.js";
import { createAlpacaFetchTransport, createAlpacaStockProvider } from "../providers/alpaca.js";
import type { StockMarketDataProvider } from "../providers/contract.js";
import { scanTsla } from "../scanner/scan.js";
import { DEFAULT_STOCK_DATABASE_PATH, StockMarketStore } from "../storage/store.js";
import { inspectStoredTslaHistory } from "../timemachine/inventory.js";
import type { StockQuote } from "../types/market.js";
import { quoteFreshness } from "../validation/records.js";
import type { StockDashboardSafety, StockDataOrigin } from "./types.js";

export type StockDashboardDeps = {
  readonly env?: NodeJS.ProcessEnv;
  readonly dbPath?: string;
  readonly nowMs: number;
  readonly marketData?: StockMarketDataProvider;
  readonly broker?: {
    getAccount(nowMs: number): Promise<{ ok: true; value: AlpacaPaperAccount } | { ok: false; reason: string; detail: string }>;
    getPositions(): Promise<{ ok: true; value: readonly AlpacaPaperPosition[] } | { ok: false; reason: string; detail: string }>;
    getOpenOrders(): Promise<{ ok: true; value: readonly AlpacaPaperOrder[] } | { ok: false; reason: string; detail: string }>;
  };
  readonly allowNetwork?: boolean;
};

export type StockDashboardSnapshot = {
  readonly generatedAtUtc: string;
  readonly symbol: "TSLA";
  readonly safety: StockDashboardSafety;
  readonly labels: {
    readonly broker: StockDataOrigin;
    readonly quote: StockDataOrigin;
    readonly research: StockDataOrigin;
    readonly proposals: StockDataOrigin;
  };
  readonly databasePresent: boolean;
  readonly session: { readonly state: string; readonly note: string };
  readonly broker: {
    readonly status: string;
    readonly paperConfigured: boolean;
    readonly account: Omit<AlpacaPaperAccount, "accountId"> | null;
    readonly positions: readonly AlpacaPaperPosition[];
    readonly orders: readonly AlpacaPaperOrder[];
    readonly detail: string;
  };
  readonly quote: {
    readonly available: boolean;
    readonly feed: "iex";
    readonly freshness: string;
    readonly timestampUtc: string | null;
    readonly bid: number | null;
    readonly ask: number | null;
    readonly lastTradePrice: number | null;
    readonly origin: StockDataOrigin;
    readonly detail: string;
  };
  readonly scanner: readonly { setupType: string; lifecycle: string; candleTimestampUtc: string; origin: StockDataOrigin }[];
  readonly signals: readonly { signalId: string; setupType: string; status: string; triggerPrice: number | null; origin: StockDataOrigin }[];
  readonly plans: readonly { planId: string; status: string; entryPrice: number | null; stopLoss: number | null; takeProfit: number | null; origin: StockDataOrigin }[];
  readonly sizes: readonly { proposalId: string; status: string; proposedShares: number | null; origin: StockDataOrigin }[];
  readonly timeMachine: {
    readonly status: "INSUFFICIENT_DATA" | "AVAILABLE";
    readonly candles1d: number;
    readonly candles5m: number;
    readonly origin: StockDataOrigin;
    readonly detail: string;
  };
  readonly risk: readonly { decisionId: string; status: string; reasonCodes: readonly string[]; origin: StockDataOrigin }[];
  readonly approvals: readonly {
    approvalId: string;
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
    origin: StockDataOrigin;
  }[];
  readonly execution: {
    readonly status: "STOCK_EXECUTION_DISABLED";
    readonly note: string;
  };
};

export async function readStockDashboardSnapshot(deps: StockDashboardDeps): Promise<StockDashboardSnapshot> {
  const env = deps.env ?? process.env;
  const dbPath = deps.dbPath ?? DEFAULT_STOCK_DATABASE_PATH;
  const nowMs = deps.nowMs;
  const generatedAtUtc = new Date(nowMs).toISOString();
  const session = stockSession(TSLA_INSTRUMENT, nowMs);
  const databasePresent = existsSync(dbPath);
  const stored = readStored(dbPath, databasePresent);
  const inventory = inspectHistory(dbPath, stored.fixtureLabeled);
  const quote = await readQuote(deps, env, stored.quote, nowMs);
  const broker = await readBroker(deps, env, nowMs);
  const scanner = stored.scanner.length > 0
    ? stored.scanner
    : scanStored(stored, nowMs);
  const researchOrigin: StockDataOrigin = inventory.status === "INSUFFICIENT_DATA"
    ? "unavailable"
    : stored.fixtureLabeled
      ? "fixture"
      : "historical_research";
  return {
    generatedAtUtc,
    symbol: "TSLA",
    safety: safety(quote.freshness === "stale" || quote.freshness === "QUOTE_STALE", inventory.status),
    labels: {
      broker: broker.account === null ? "unavailable" : broker.origin,
      quote: quote.origin,
      research: researchOrigin,
      proposals: stored.plans.length + stored.sizes.length + stored.approvals.length > 0
        ? (stored.fixtureLabeled ? "fixture" : "simulated_proposal")
        : "unavailable",
    },
    databasePresent,
    session: { state: session.state, note: session.note },
    broker: {
      status: broker.status,
      paperConfigured: broker.paperConfigured,
      account: broker.account,
      positions: broker.positions,
      orders: broker.orders,
      detail: broker.detail,
    },
    quote,
    scanner,
    signals: stored.signals,
    plans: stored.plans,
    sizes: stored.sizes,
    timeMachine: {
      status: inventory.status,
      candles1d: inventory.candles1d,
      candles5m: inventory.candles5m,
      origin: researchOrigin,
      detail: inventory.status === "INSUFFICIENT_DATA"
        ? "Historical TSLA validation is INSUFFICIENT_DATA. Fixture results are not live TSLA performance."
        : "Stored TSLA history is available for research labeling only.",
    },
    risk: stored.risk,
    approvals: stored.approvals,
    execution: {
      status: "STOCK_EXECUTION_DISABLED",
      note: "Stock execution is disabled. Pending approval is not an approved order. No trade is executing.",
    },
  };
}

function safety(quoteStale: boolean, historical: "INSUFFICIENT_DATA" | "AVAILABLE"): StockDashboardSafety {
  return {
    paperMode: "PAPER_MODE",
    stockExecution: "STOCK_EXECUTION_DISABLED",
    orderSubmission: "NO_ORDER_SUBMISSION",
    dataFeed: "IEX_DATA_FEED",
    quoteStale,
    historicalValidation: historical,
    ordersEnabled: false,
    orderAuthorized: false,
    executionAvailable: false,
    stockExecutionEnabled: STOCK_BROKER_EXECUTION_ENABLED,
    submissionEnabled: STOCK_PAPER_ORDER_SUBMISSION_ENABLED,
  };
}

function readStored(dbPath: string, databasePresent: boolean) {
  const empty = {
    provider: "alpaca" as const,
    fixtureLabeled: false,
    quote: null as StockQuote | null,
    scanner: [] as StockDashboardSnapshot["scanner"],
    signals: [] as StockDashboardSnapshot["signals"],
    plans: [] as StockDashboardSnapshot["plans"],
    sizes: [] as StockDashboardSnapshot["sizes"],
    risk: [] as StockDashboardSnapshot["risk"],
    approvals: [] as StockDashboardSnapshot["approvals"],
    candles1dAlpaca: [] as ReturnType<StockMarketStore["readCandles"]>,
    candles5mAlpaca: [] as ReturnType<StockMarketStore["readCandles"]>,
    candles1dFixture: [] as ReturnType<StockMarketStore["readCandles"]>,
    candles5mFixture: [] as ReturnType<StockMarketStore["readCandles"]>,
  };
  if (!databasePresent) {
    return empty;
  }
  const store = new StockMarketStore(dbPath);
  try {
    const quote = store.readLatestQuote("TSLA");
    const candles1dAlpaca = store.readCandles("TSLA", "1d", "alpaca", "iex");
    const candles5mAlpaca = store.readCandles("TSLA", "5m", "alpaca", "iex");
    const candles1dFixture = store.readCandles("TSLA", "1d", "fixture", "iex");
    const candles5mFixture = store.readCandles("TSLA", "5m", "fixture", "iex");
    const fixtureLabeled = quote?.provider === "fixture"
      || (quote !== null && quote.feed !== "iex")
      || (candles1dAlpaca.length + candles5mAlpaca.length === 0 && candles1dFixture.length + candles5mFixture.length > 0);
    const observations = [
      ...store.readSetupObservations("TSLA", "alpaca", "iex"),
      ...store.readSetupObservations("TSLA", "fixture", "iex"),
    ];
    return {
      provider: quote?.provider ?? (candles1dAlpaca.length + candles5mAlpaca.length > 0 ? "alpaca" : "fixture"),
      fixtureLabeled: fixtureLabeled || observations.some((item) => item.provider === "fixture"),
      quote,
      scanner: observations.map((item) => ({
        setupType: item.setupType,
        lifecycle: item.lifecycle,
        candleTimestampUtc: item.candleTimestampUtc,
        origin: item.provider === "fixture" ? "fixture" as const : "historical_research" as const,
      })),
      signals: store.readSignals("TSLA").map((item) => ({
        signalId: item.signalId,
        setupType: item.setupType,
        status: item.status,
        triggerPrice: item.triggerPrice,
        origin: item.provider === "fixture" ? "fixture" as const : "simulated_proposal" as const,
      })),
      plans: store.readTradePlans("TSLA").map((item) => ({
        planId: item.planId,
        status: item.status,
        entryPrice: item.entryPrice,
        stopLoss: item.stopLoss,
        takeProfit: item.takeProfit,
        origin: item.provider === "fixture" ? "fixture" as const : "simulated_proposal" as const,
      })),
      sizes: store.readSizeProposals("TSLA").map((item) => ({
        proposalId: item.proposalId,
        status: item.status,
        proposedShares: item.proposedShares,
        origin: item.provider === "fixture" ? "fixture" as const : "simulated_proposal" as const,
      })),
      risk: store.readRiskDecisions().map((item) => ({
        decisionId: item.decisionId,
        status: item.status,
        reasonCodes: item.reasonCodes,
        origin: "simulated_proposal" as const,
      })),
      approvals: store.readHumanApprovals().map(publicApproval),
      candles1dAlpaca,
      candles5mAlpaca,
      candles1dFixture,
      candles5mFixture,
    };
  } finally {
    store.close();
  }
}

function inspectHistory(dbPath: string, fixtureLabeled: boolean) {
  const alpaca = inspectStoredTslaHistory({ dbPath, provider: "alpaca", feed: "iex" });
  if (!fixtureLabeled && (alpaca.status === "AVAILABLE" || alpaca.candles1d + alpaca.candles5m + alpaca.candles1m > 0)) {
    return alpaca;
  }
  const fixture = inspectStoredTslaHistory({ dbPath, provider: "fixture", feed: "iex" });
  if (fixture.candles1d + fixture.candles5m + fixture.candles1m > 0) {
    return fixture;
  }
  return alpaca;
}

function scanStored(
  stored: ReturnType<typeof readStored>,
  nowMs: number,
): StockDashboardSnapshot["scanner"] {
  const useAlpaca = stored.candles1dAlpaca.length + stored.candles5mAlpaca.length > 0;
  const candles1d = useAlpaca ? stored.candles1dAlpaca : stored.candles1dFixture;
  const candles5m = useAlpaca ? stored.candles5mAlpaca : stored.candles5mFixture;
  if (candles1d.length === 0 && candles5m.length === 0) {
    return [];
  }
  const provider = useAlpaca ? "alpaca" : "fixture";
  const scan = scanTsla({
    candles1d,
    candles5m,
    nowMs,
    provider,
    feed: "iex",
  });
  return scan.observations.map((item) => ({
    setupType: item.setupType,
    lifecycle: item.lifecycle,
    candleTimestampUtc: item.candleTimestampUtc,
    origin: provider === "fixture" ? "fixture" : "historical_research",
  }));
}

async function readQuote(
  deps: StockDashboardDeps,
  env: NodeJS.ProcessEnv,
  stored: StockQuote | null,
  nowMs: number,
): Promise<StockDashboardSnapshot["quote"]> {
  const provider = deps.marketData ?? liveMarketData(deps, env);
  if (provider !== null) {
    const result = await provider.getLatestQuote("TSLA", nowMs);
    if (result.ok) {
      return publicQuote(result.value, nowMs, result.value.provider === "fixture" ? "fixture" : "real_market_data");
    }
    if (stored !== null) {
      return publicQuote(stored, nowMs, stored.provider === "fixture" ? "fixture" : "historical_research", result.detail);
    }
    return unavailableQuote(result.detail);
  }
  if (stored !== null) {
    return publicQuote(stored, nowMs, stored.provider === "fixture" ? "fixture" : "historical_research");
  }
  const config = readStockMarketDataConfig(env);
  return unavailableQuote(config.ok ? "No TSLA quote is available." : config.reason);
}

function liveMarketData(deps: StockDashboardDeps, env: NodeJS.ProcessEnv): StockMarketDataProvider | null {
  if (deps.allowNetwork !== true) {
    return null;
  }
  const config = readStockMarketDataConfig(env);
  if (!config.ok) {
    return null;
  }
  return createAlpacaStockProvider({ env, transport: createAlpacaFetchTransport() });
}

async function readBroker(deps: StockDashboardDeps, env: NodeJS.ProcessEnv, nowMs: number) {
  const paper = readAlpacaPaperBrokerConfig(env);
  const client = deps.broker ?? liveBroker(deps, env);
  if (client === null) {
    return {
      status: paper.ok ? "unavailable" : paper.reason,
      paperConfigured: paper.ok,
      account: null,
      positions: [] as AlpacaPaperPosition[],
      orders: [] as AlpacaPaperOrder[],
      detail: paper.ok ? "Paper broker client is unavailable." : paper.reason,
      origin: "unavailable" as const,
    };
  }
  const account = await client.getAccount(nowMs);
  if (!account.ok) {
    return {
      status: account.reason,
      paperConfigured: paper.ok || deps.broker !== undefined,
      account: null,
      positions: [] as AlpacaPaperPosition[],
      orders: [] as AlpacaPaperOrder[],
      detail: account.detail,
      origin: "unavailable" as const,
    };
  }
  const positions = await client.getPositions();
  const orders = await client.getOpenOrders();
  const { accountId: _accountId, ...publicAccount } = account.value;
  return {
    status: account.value.status,
    paperConfigured: true,
    account: publicAccount,
    positions: positions.ok ? positions.value : [],
    orders: orders.ok ? orders.value : [],
    detail: "Alpaca Paper account snapshot. This is paper-broker information, not a live trading account.",
    origin: deps.broker !== undefined ? "fixture" as const : "real_broker_paper" as const,
  };
}

function liveBroker(deps: StockDashboardDeps, env: NodeJS.ProcessEnv) {
  if (deps.allowNetwork !== true) {
    return null;
  }
  const paper = readAlpacaPaperBrokerConfig(env);
  const data = readStockMarketDataConfig(env);
  if (!paper.ok || !data.ok) {
    return null;
  }
  return createAlpacaPaperBrokerClient({
    env,
    tradingTransport: createAlpacaPaperFetchTransport(),
    marketData: createAlpacaStockProvider({ env, transport: createAlpacaFetchTransport() }),
  });
}

function publicQuote(
  quote: StockQuote,
  nowMs: number,
  origin: StockDataOrigin,
  detail = "Latest TSLA quote.",
): StockDashboardSnapshot["quote"] {
  const freshness = quoteFreshness(quote.providerTimestampUtc, nowMs);
  return {
    available: true,
    feed: "iex",
    freshness: freshness === "stale" ? "QUOTE_STALE" : freshness,
    timestampUtc: quote.providerTimestampUtc,
    bid: quote.bid,
    ask: quote.ask,
    lastTradePrice: quote.lastTradePrice,
    origin,
    detail: origin === "fixture" ? "Fixture quote. This is not live TSLA data." : detail,
  };
}

function unavailableQuote(detail: string): StockDashboardSnapshot["quote"] {
  return {
    available: false,
    feed: "iex",
    freshness: "unknown",
    timestampUtc: null,
    bid: null,
    ask: null,
    lastTradePrice: null,
    origin: "unavailable",
    detail,
  };
}

function publicApproval(approval: StockHumanApprovalRecord): StockDashboardSnapshot["approvals"][number] {
  return {
    approvalId: approval.approvalId,
    symbol: approval.symbol,
    side: approval.side,
    quantity: approval.quantity,
    limitPrice: approval.limitPrice,
    stopLoss: approval.stopLoss,
    takeProfit: approval.takeProfit,
    estimatedMaximumLoss: approval.estimatedMaximumLoss,
    riskDecisionId: approval.riskDecisionId,
    proposalCreatedAtUtc: approval.proposalCreatedAtUtc,
    expiresAtUtc: approval.expiresAtUtc,
    state: approval.state,
    origin: "simulated_proposal",
  };
}
