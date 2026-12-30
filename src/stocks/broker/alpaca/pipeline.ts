import type { StockPositionSizeProposal } from "../../budget/types.js";
import type { StockTradePlan } from "../../exit/types.js";
import { StockRiskManager } from "../../risk/manager.js";
import type { StockAccountSnapshot, StockEmergencyHaltState, StockOpenPosition, StockOrderIntent } from "../../risk/types.js";
import type { StockMarketStore } from "../../storage/store.js";
import { createPendingApproval } from "./approval.js";
import type { AlpacaPaperBrokerClient } from "./client.js";
import { persistPaperPipeline } from "./persist.js";
import { buildTslaOrderProposal } from "./proposal.js";
import type { AlpacaPaperAccount, AlpacaPaperOrder, AlpacaPaperPosition, StockPaperPipelineResult } from "./types.js";

const riskManager = new StockRiskManager();

export async function evaluatePaperProposal(input: {
  client: AlpacaPaperBrokerClient;
  plan: StockTradePlan;
  sizeProposal: StockPositionSizeProposal;
  riskConfig: unknown;
  emergencyHalt: StockEmergencyHaltState | null;
  expiresAtUtc: string;
  nowMs: number;
  store?: StockMarketStore;
}): Promise<StockPaperPipelineResult> {
  const closed = closedResult();
  if (input.plan.symbol !== "TSLA" || input.sizeProposal.symbol !== "TSLA" || input.plan.status !== "PLAN_CREATED" || input.sizeProposal.status !== "SIZE_PROPOSED") {
    return { ...closed, status: "BLOCKED_DATA", explanation: "The instrument or Phase 4 proposal is invalid." };
  }
  const asset = await input.client.validateInstrument("TSLA");
  if (!asset.ok) {
    return brokerBlock(asset.reason, asset.detail);
  }
  const account = await input.client.getAccount(input.nowMs);
  if (!account.ok) {
    return brokerBlock(account.reason, account.detail);
  }
  const positions = await input.client.getPositions();
  if (!positions.ok) {
    return brokerBlock(positions.reason, positions.detail);
  }
  const orders = await input.client.getOpenOrders();
  if (!orders.ok) {
    return brokerBlock(orders.reason, orders.detail);
  }
  const quote = await input.client.getLatestExecutableQuote("TSLA", input.nowMs);
  if (!quote.ok) {
    return { ...closed, status: "BLOCKED_DATA", explanation: quote.detail };
  }
  const snapshot = toRiskAccount(account.value, positions.value);
  const risk = riskManager.evaluate({
    plan: input.plan,
    proposal: input.sizeProposal,
    quote: quote.value,
    account: snapshot,
    positions: positions.value.map(toRiskPosition),
    openIntents: orders.value.map(toRiskIntent).filter((intent): intent is StockOrderIntent => intent !== null),
    config: input.riskConfig,
    emergencyHalt: input.emergencyHalt,
    nowMs: input.nowMs,
  });
  if (risk.status !== "APPROVED") {
    if (input.store !== undefined) {
      persistPaperPipeline(input.store, {
        account: account.value,
        positions: positions.value,
        orders: orders.value,
        risk,
        connectivity: "ok",
        nowMs: input.nowMs,
      });
    }
    return {
      ...closed,
      status: risk.status === "BLOCKED_CONFIGURATION" ? "BLOCKED_CONFIGURATION" : "BLOCKED_RISK",
      riskDecisionId: risk.decisionId,
      riskStatus: risk.status,
      explanation: `Risk manager returned ${risk.status}. APPROVED is required before human approval can be requested. No order was submitted.`,
    };
  }
  const proposal = buildTslaOrderProposal({
    plan: input.plan,
    sizeProposal: input.sizeProposal,
    riskDecisionId: risk.decisionId,
    createdAtUtc: new Date(input.nowMs).toISOString(),
  });
  if (proposal === null) {
    return { ...closed, status: "BLOCKED_DATA", riskDecisionId: risk.decisionId, riskStatus: risk.status, explanation: "An order proposal could not be constructed from the Phase 4 records." };
  }
  const approval = createPendingApproval({
    proposal,
    riskDecisionId: risk.decisionId,
    expiresAtUtc: input.expiresAtUtc,
  });
  if (approval === null) {
    return { ...closed, status: "BLOCKED_DATA", proposal, riskDecisionId: risk.decisionId, riskStatus: risk.status, explanation: "Approval expiration is missing or not after proposal creation." };
  }
  if (input.store !== undefined) {
    persistPaperPipeline(input.store, {
      account: account.value,
      positions: positions.value,
      orders: orders.value,
      risk,
      proposal,
      approval,
      connectivity: "ok",
      nowMs: input.nowMs,
    });
  }
  return {
    status: "READY_FOR_HUMAN_APPROVAL",
    proposal,
    riskDecisionId: risk.decisionId,
    riskStatus: risk.status,
    approval,
    explanation: "Risk checks passed. A human approval record is pending. APPROVED is not an order authorization, and submission remains disabled.",
    orderAuthorized: false,
    executableOrder: false,
    submissionEnabled: false,
    stockExecutionEnabled: false,
  };
}

function toRiskAccount(account: AlpacaPaperAccount, positions: readonly AlpacaPaperPosition[]): StockAccountSnapshot {
  const unrealized = positions.every((position) => position.unrealizedPnl !== null)
    ? positions.reduce((sum, position) => sum + (position.unrealizedPnl ?? 0), 0)
    : null;
  const totalChange = account.equity - account.lastEquity;
  return {
    equity: account.equity,
    buyingPower: account.buyingPower,
    cash: account.cash,
    realizedPnlToday: unrealized === null ? totalChange : totalChange - unrealized,
    unrealizedPnl: unrealized,
    timestampUtc: account.retrievedAtUtc,
    reliable: account.status === "ACTIVE" && !account.tradingBlocked && !account.accountBlocked && account.equity > 0 && account.cash >= 0,
  };
}

function toRiskPosition(position: AlpacaPaperPosition): StockOpenPosition {
  return {
    symbol: position.symbol,
    shares: position.shares,
    marketValue: position.marketValue,
    unrealizedPnl: position.unrealizedPnl,
  };
}

function toRiskIntent(order: AlpacaPaperOrder): StockOrderIntent | null {
  if (order.qty === null || !(order.qty > 0)) {
    return null;
  }
  return {
    intentId: order.orderId,
    symbol: order.symbol,
    side: order.side === "buy" ? "BUY" : "SELL",
    shares: order.qty,
    status: "open",
  };
}

function brokerBlock(reason: string, detail: string): StockPaperPipelineResult {
  if (reason === "PAPER_BROKER_NOT_CONFIGURED") {
    return { ...closedResult(), status: "PAPER_BROKER_NOT_CONFIGURED", explanation: "PAPER_BROKER_NOT_CONFIGURED" };
  }
  if (reason === "endpoint_rejected" || reason === "invalid_credentials") {
    return { ...closedResult(), status: "BLOCKED_CONFIGURATION", explanation: detail };
  }
  if (reason === "auth_rejected") {
    return { ...closedResult(), status: "BLOCKED_ACCOUNT", explanation: detail };
  }
  return { ...closedResult(), status: "BLOCKED_DATA", explanation: detail };
}

function closedResult(): StockPaperPipelineResult {
  return {
    status: "BLOCKED_DATA",
    proposal: null,
    riskDecisionId: null,
    riskStatus: null,
    approval: null,
    explanation: "The paper proposal was blocked.",
    orderAuthorized: false,
    executableOrder: false,
    submissionEnabled: false,
    stockExecutionEnabled: false,
  };
}
