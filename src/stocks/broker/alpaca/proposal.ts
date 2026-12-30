import type { StockPositionSizeProposal } from "../../budget/types.js";
import type { StockTradePlan } from "../../exit/types.js";
import type { StockOrderProposal } from "./types.js";

export function proposalFingerprint(input: {
  symbol: string;
  side: string;
  quantity: number;
  orderType: string;
  limitPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskDecisionId: string;
}): string {
  return [
    input.symbol,
    input.side,
    String(input.quantity),
    input.orderType,
    String(input.limitPrice),
    String(input.stopLoss),
    String(input.takeProfit),
    input.riskDecisionId,
  ].join("|");
}

export function buildTslaOrderProposal(input: {
  plan: StockTradePlan;
  sizeProposal: StockPositionSizeProposal;
  riskDecisionId: string;
  createdAtUtc: string;
}): StockOrderProposal | null {
  if (input.plan.status !== "PLAN_CREATED" || input.sizeProposal.status !== "SIZE_PROPOSED") {
    return null;
  }
  if (input.plan.symbol !== "TSLA" || input.sizeProposal.symbol !== "TSLA") {
    return null;
  }
  const quantity = input.sizeProposal.proposedShares;
  const limitPrice = input.sizeProposal.sizingEntryPrice ?? input.plan.entryPrice;
  const stopLoss = input.plan.stopLoss;
  const takeProfit = input.plan.takeProfit;
  const estimatedMaximumLoss = input.sizeProposal.estimatedMaximumLoss;
  if (
    quantity === null ||
    limitPrice === null ||
    stopLoss === null ||
    takeProfit === null ||
    estimatedMaximumLoss === null ||
    !(quantity > 0) ||
    !(limitPrice > 0) ||
    !(stopLoss < limitPrice) ||
    !(takeProfit > limitPrice)
  ) {
    return null;
  }
  const proposalId = `TSLA|paper|${input.sizeProposal.proposalId}`;
  return {
    proposalId,
    planId: input.plan.planId,
    sizeProposalId: input.sizeProposal.proposalId,
    symbol: "TSLA",
    side: "BUY",
    quantity,
    orderType: "limit",
    limitPrice,
    stopLoss,
    takeProfit,
    estimatedMaximumLoss,
    createdAtUtc: input.createdAtUtc,
    fingerprint: proposalFingerprint({
      symbol: "TSLA",
      side: "BUY",
      quantity,
      orderType: "limit",
      limitPrice,
      stopLoss,
      takeProfit,
      riskDecisionId: input.riskDecisionId,
    }),
    orderAuthorized: false,
    executableOrder: false,
    submissionEnabled: false,
  };
}
