import { proposalFingerprint } from "./proposal.js";
import type { StockHumanApprovalRecord, StockOrderProposal } from "./types.js";

export function createPendingApproval(input: {
  proposal: StockOrderProposal;
  riskDecisionId: string;
  expiresAtUtc: string;
}): StockHumanApprovalRecord | null {
  if (Date.parse(input.expiresAtUtc) <= Date.parse(input.proposal.createdAtUtc)) {
    return null;
  }
  return {
    approvalId: `TSLA|approval|${input.proposal.proposalId}|${input.riskDecisionId}`,
    proposalId: input.proposal.proposalId,
    symbol: input.proposal.symbol,
    side: input.proposal.side,
    quantity: input.proposal.quantity,
    orderType: input.proposal.orderType,
    limitPrice: input.proposal.limitPrice,
    stopLoss: input.proposal.stopLoss,
    takeProfit: input.proposal.takeProfit,
    estimatedMaximumLoss: input.proposal.estimatedMaximumLoss,
    riskDecisionId: input.riskDecisionId,
    proposalCreatedAtUtc: input.proposal.createdAtUtc,
    expiresAtUtc: input.expiresAtUtc,
    fingerprint: proposalFingerprint({
      symbol: input.proposal.symbol,
      side: input.proposal.side,
      quantity: input.proposal.quantity,
      orderType: input.proposal.orderType,
      limitPrice: input.proposal.limitPrice,
      stopLoss: input.proposal.stopLoss,
      takeProfit: input.proposal.takeProfit,
      riskDecisionId: input.riskDecisionId,
    }),
    state: "pending",
    humanApproved: false,
    approvedAtUtc: null,
    orderAuthorized: false,
    executableOrder: false,
  };
}

export function recordHumanApproval(input: {
  approval: StockHumanApprovalRecord;
  proposal: StockOrderProposal;
  riskDecisionId: string;
  explicitHumanApproval: boolean;
  nowMs: number;
}): StockHumanApprovalRecord {
  const current = refreshApprovalState(input.approval, input.proposal, input.riskDecisionId, input.nowMs);
  if (current.state !== "pending" || input.explicitHumanApproval !== true) {
    return current;
  }
  return {
    ...current,
    state: "approved",
    humanApproved: true,
    approvedAtUtc: new Date(input.nowMs).toISOString(),
    orderAuthorized: false,
    executableOrder: false,
  };
}

export function refreshApprovalState(
  approval: StockHumanApprovalRecord,
  proposal: StockOrderProposal,
  riskDecisionId: string,
  nowMs: number,
): StockHumanApprovalRecord {
  if (approval.state === "consumed" || approval.state === "invalidated") {
    return approval;
  }
  if (nowMs >= Date.parse(approval.expiresAtUtc)) {
    return { ...approval, state: "expired", humanApproved: false };
  }
  const fingerprint = proposalFingerprint({
    symbol: proposal.symbol,
    side: proposal.side,
    quantity: proposal.quantity,
    orderType: proposal.orderType,
    limitPrice: proposal.limitPrice,
    stopLoss: proposal.stopLoss,
    takeProfit: proposal.takeProfit,
    riskDecisionId,
  });
  if (
    fingerprint !== approval.fingerprint ||
    proposal.proposalId !== approval.proposalId ||
    proposal.quantity !== approval.quantity ||
    proposal.limitPrice !== approval.limitPrice ||
    proposal.side !== approval.side ||
    proposal.symbol !== approval.symbol ||
    riskDecisionId !== approval.riskDecisionId
  ) {
    return { ...approval, state: "invalidated", humanApproved: false };
  }
  return approval;
}

export function consumeApproval(approval: StockHumanApprovalRecord): StockHumanApprovalRecord {
  if (approval.state !== "approved") {
    return approval;
  }
  return { ...approval, state: "consumed" };
}
