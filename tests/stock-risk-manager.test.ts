import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { persistRiskDecision } from "../src/stocks/risk/persist.ts";
import { readStockRiskConfig } from "../src/stocks/risk/config.ts";
import { StockRiskManager } from "../src/stocks/risk/manager.ts";
import type { StockAccountSnapshot, StockOpenPosition, StockOrderIntent, StockRiskConfig } from "../src/stocks/risk/types.ts";
import { StockMarketStore } from "../src/stocks/storage/store.ts";
import type { StockPositionSizeProposal } from "../src/stocks/budget/types.ts";
import type { StockTradePlan } from "../src/stocks/exit/types.ts";
import type { StockQuote } from "../src/stocks/types/market.ts";

const NOW = Date.parse("2026-12-18T15:00:00.000Z");
const manager = new StockRiskManager();

function fixtureConfig(overrides: Partial<StockRiskConfig> = {}): StockRiskConfig {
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

function fixturePlan(overrides: Partial<StockTradePlan> = {}): StockTradePlan {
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
    ...overrides,
  };
}

function fixtureProposal(overrides: Partial<StockPositionSizeProposal> = {}): StockPositionSizeProposal {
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
    ...overrides,
  };
}

function freshQuote(nowMs = NOW, ask = 102.4): StockQuote {
  return {
    symbol: "TSLA",
    bid: ask - 0.1,
    ask,
    lastTradePrice: ask - 0.05,
    providerTimestampUtc: new Date(nowMs - 1000).toISOString(),
    receivedAtUtc: new Date(nowMs).toISOString(),
    feed: "iex",
    provider: "fixture",
    freshness: "fresh",
    timeliness: "real_time",
  };
}

function account(overrides: Partial<StockAccountSnapshot> = {}): StockAccountSnapshot {
  return {
    equity: 5000,
    buyingPower: 5000,
    cash: 5000,
    realizedPnlToday: 0,
    unrealizedPnl: 0,
    timestampUtc: new Date(NOW - 1000).toISOString(),
    reliable: true,
    ...overrides,
  };
}

function evaluate(overrides: {
  plan?: StockTradePlan;
  proposal?: StockPositionSizeProposal;
  quote?: StockQuote | null;
  account?: StockAccountSnapshot | null;
  positions?: readonly StockOpenPosition[] | null;
  openIntents?: readonly StockOrderIntent[] | null;
  config?: unknown;
  emergencyHalt?: "cleared" | "halted" | null;
  nowMs?: number;
} = {}) {
  return manager.evaluate({
    plan: overrides.plan ?? fixturePlan(),
    proposal: overrides.proposal ?? fixtureProposal(),
    quote: overrides.quote === undefined ? freshQuote(overrides.nowMs ?? NOW) : overrides.quote,
    account: overrides.account === undefined ? account() : overrides.account,
    positions: overrides.positions === undefined ? [] : overrides.positions,
    openIntents: overrides.openIntents === undefined ? [] : overrides.openIntents,
    config: overrides.config ?? fixtureConfig(),
    emergencyHalt: overrides.emergencyHalt === undefined ? "cleared" : overrides.emergencyHalt,
    nowMs: overrides.nowMs ?? NOW,
  });
}

describe("stock risk manager fixtures", () => {
  it("approves a valid fixture proposal without authorizing an order", () => {
    const decision = evaluate();
    expect(decision.status).toBe("APPROVED");
    expect(decision.orderAuthorized).toBe(false);
    expect(decision.executableOrder).toBe(false);
    expect(decision.stockExecutionEnabled).toBe(false);
    expect(decision.proposedShares).toBe(26);
    expect(decision.estimatedPositionValue).toBe(2662.4);
    expect(decision.estimatedMaximumLoss).toBe(49.4);
    expect(decision.portfolioExposureBefore).toBe(0);
    expect(decision.portfolioExposureAfter).toBe(2662.4);
    expect(decision.explanation).toContain("does not authorize");
    expect(decision.audit.note).toContain("independent of Forex");
  });

  it("rejects each individual risk limit", () => {
    expect(evaluate({ config: fixtureConfig({ maxRiskPerTrade: 10 }) }).reasonCodes).toContain("max_risk_per_trade");
    expect(evaluate({ config: fixtureConfig({ maxPositionValue: 2000, maxPortfolioExposure: 4500 }) }).reasonCodes).toContain("max_position_value");
    expect(evaluate({
      positions: [{ symbol: "AAPL", shares: 10, marketValue: 2000, unrealizedPnl: 0 }],
      config: fixtureConfig({ maxPortfolioExposure: 4000 }),
    }).reasonCodes).toContain("max_portfolio_exposure");
    expect(evaluate({
      positions: [{ symbol: "AAPL", shares: 1, marketValue: 100, unrealizedPnl: 0 }],
      config: fixtureConfig({ maxSimultaneousPositions: 1 }),
    }).reasonCodes).toContain("max_simultaneous_positions");
    expect(evaluate({ account: account({ realizedPnlToday: -160 }) }).reasonCodes).toContain("daily_realized_loss");
    expect(evaluate({ account: account({ realizedPnlToday: -40, unrealizedPnl: -170 }) }).reasonCodes).toContain("daily_total_loss");
    expect(evaluate({
      positions: [{ symbol: "TSLA", shares: 10, marketValue: 2000, unrealizedPnl: 0 }],
    }).reasonCodes).toContain("instrument_concentration");
  });

  it("fails closed on missing, invalid, and contradictory configuration", () => {
    expect(readStockRiskConfig(null).ok).toBe(false);
    expect(evaluate({ config: {} }).status).toBe("BLOCKED_CONFIGURATION");
    expect(evaluate({ config: fixtureConfig({ buyingPowerSafetyBufferPct: 100 }) }).status).toBe("BLOCKED_CONFIGURATION");
    expect(evaluate({
      config: fixtureConfig({ maxDailyRealizedLoss: 250, maxDailyTotalLoss: 200 }),
    }).status).toBe("BLOCKED_CONFIGURATION");
    expect(evaluate({
      config: fixtureConfig({ maxPositionValue: 5000, maxPortfolioExposure: 4500 }),
    }).status).toBe("BLOCKED_CONFIGURATION");
    expect(evaluate({ config: fixtureConfig({ riskManagerEnabled: false }) }).status).toBe("REJECTED");
    expect(evaluate({ config: fixtureConfig({ riskManagerEnabled: false }) }).reasonCodes).toContain("risk_manager_disabled");
  });

  it("blocks stale quotes and stale or missing account snapshots", () => {
    const staleQuote = { ...freshQuote(), providerTimestampUtc: "2026-12-18T14:59:00.000Z" };
    expect(evaluate({ quote: staleQuote }).status).toBe("BLOCKED_DATA");
    expect(evaluate({ quote: null }).status).toBe("BLOCKED_DATA");
    expect(evaluate({ account: null }).status).toBe("BLOCKED_ACCOUNT");
    expect(evaluate({
      account: account({ timestampUtc: "2026-12-18T14:59:00.000Z" }),
    }).status).toBe("BLOCKED_ACCOUNT");
    expect(evaluate({ account: account({ reliable: false }) }).status).toBe("BLOCKED_ACCOUNT");
    expect(evaluate({ account: account({ unrealizedPnl: null }) }).status).toBe("BLOCKED_ACCOUNT");
    expect(evaluate({ positions: null }).status).toBe("BLOCKED_ACCOUNT");
  });

  it("rejects insufficient buying power and includes fees and slippage", () => {
    expect(evaluate({ account: account({ buyingPower: 100 }) }).reasonCodes).toContain("insufficient_buying_power");
    const costed = evaluate({
      config: fixtureConfig({ feePerShare: 0.01, slippagePerShare: 0.02, maxRiskPerTrade: 50 }),
    });
    expect(costed.estimatedFees).toBe(0.52);
    expect(costed.estimatedSlippage).toBe(0.52);
    expect(costed.estimatedMaximumLoss).toBe(50.44);
    expect(costed.status).toBe("REJECTED");
    expect(costed.reasonCodes).toContain("max_risk_per_trade");
  });

  it("rejects duplicate intents, conflicting intents, and existing-position concentration", () => {
    expect(evaluate({
      openIntents: [{ intentId: "buy-1", symbol: "TSLA", side: "BUY", shares: 5, status: "open" }],
    }).reasonCodes).toContain("duplicate_order_intent");
    expect(evaluate({
      openIntents: [{ intentId: "sell-1", symbol: "TSLA", side: "SELL", shares: 5, status: "pending" }],
    }).reasonCodes).toContain("conflicting_order_intent");
    expect(evaluate({
      positions: [{ symbol: "TSLA", shares: 8, marketValue: 1800, unrealizedPnl: -10 }],
      config: fixtureConfig({ maxInstrumentConcentrationPct: 70 }),
    }).reasonCodes).toContain("instrument_concentration");
  });

  it("blocks emergency halt, invalid stop or quantity, and ineligible sessions", () => {
    expect(evaluate({ emergencyHalt: "halted" }).status).toBe("BLOCKED_EMERGENCY_HALT");
    expect(evaluate({ emergencyHalt: null }).status).toBe("BLOCKED_EMERGENCY_HALT");
    expect(evaluate({ plan: fixturePlan({ stopLoss: 103 }) }).reasonCodes).toContain("invalid_stop_loss");
    expect(evaluate({ proposal: fixtureProposal({ proposedShares: 0 }) }).reasonCodes).toContain("invalid_prices_or_quantity");
    expect(evaluate({ proposal: fixtureProposal({ proposedShares: 1.5 }) }).reasonCodes).toContain("invalid_quantity");
    expect(evaluate({ nowMs: Date.parse("2026-12-19T15:00:00.000Z"), quote: freshQuote(Date.parse("2026-12-19T15:00:00.000Z")), account: account({ timestampUtc: "2026-12-19T14:59:59.000Z" }) }).status).toBe("BLOCKED_MARKET_SESSION");
    expect(evaluate({ nowMs: Date.parse("2026-12-18T21:00:00.000Z"), quote: freshQuote(Date.parse("2026-12-18T21:00:00.000Z")), account: account({ timestampUtc: "2026-12-18T20:59:59.000Z" }) }).status).toBe("BLOCKED_MARKET_SESSION");
  });

  it("fails closed when order intents are missing and stores one audit decision", () => {
    expect(evaluate({ openIntents: null }).status).toBe("BLOCKED_DATA");
    const decision = evaluate();
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-risk-"));
    const store = new StockMarketStore(join(dir, "tradexa-stocks.db"));
    expect(persistRiskDecision(store, decision)).toBe("inserted");
    expect(persistRiskDecision(store, decision)).toBe("duplicate");
    store.close();
  });

  it("keeps stock risk isolated from Forex risk calculations", () => {
    const managerSource = readFileSync(new URL("../src/stocks/risk/manager.ts", import.meta.url), "utf8");
    const configSource = readFileSync(new URL("../src/stocks/risk/config.ts", import.meta.url), "utf8");
    expect(managerSource).not.toMatch(/from \"\.\.\/\.\.\/risk|pip|lot-size|RISK_MAX_PERCENT|tradexa-demo/);
    expect(configSource).not.toMatch(/RISK_MAX_DAILY_LOSS|RISK_MAX_LOTS/);
    const decision = evaluate();
    expect(decision.configuredLimits?.maxRiskPerTrade).toBe(50);
    expect(JSON.stringify(decision)).not.toMatch(/EUR_USD|lot/i);
  });
});
