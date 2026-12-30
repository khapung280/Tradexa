import {
  STOCK_BUDGET_METHODOLOGY_VERSION,
  STOCK_FRACTIONAL_SHARE_INCREMENT,
  readStockTradePlanConfig,
} from "../config/tradePlan.js";
import type { StockQuote } from "../types/market.js";
import { quoteFreshness, validateQuote } from "../validation/records.js";
import type { StockTradePlan } from "../exit/types.js";
import { roundCents } from "../exit/plan.js";
import type { StockPositionSizeProposal, StockSizeProposalStatus, StockSizingConstraint } from "./types.js";

export function sizeTslaPosition(input: {
  plan: StockTradePlan;
  quote: StockQuote | null;
  config: unknown;
  nowMs: number;
}): StockPositionSizeProposal {
  const sizedAtUtc = new Date(input.nowMs).toISOString();
  const base = emptyProposal(input.plan, sizedAtUtc);
  const configRead = readStockTradePlanConfig(input.config);
  if (!configRead.ok) {
    return blocked(base, "CONFIGURATION_REQUIRED", `CONFIGURATION_REQUIRED: ${configRead.missing.join(", ")}.`);
  }
  const config = configRead.config;
  if (input.plan.status === "PLAN_EXPIRED") {
    return blocked(base, "PLAN_EXPIRED", "The trade plan is expired. No quantity was proposed.");
  }
  if (input.plan.status !== "PLAN_CREATED" || input.plan.entryPrice === null || input.plan.stopLoss === null || input.plan.takeProfit === null) {
    return blocked(base, "PLAN_INVALID", "Position sizing requires a PLAN_CREATED exit plan.");
  }
  if (input.quote === null || input.quote.timeliness === "historical") {
    return blocked(base, "PLAN_BLOCKED_DATA", "A fresh validated quote is required. A historical quote is not an executable price.");
  }
  if (input.quote.symbol !== "TSLA" || input.quote.feed !== "iex" || input.quote.provider !== input.plan.provider) {
    return blocked(base, "PLAN_BLOCKED_DATA", "Quote identity, provider, or feed does not match the IEX TSLA plan.");
  }
  const issues = validateQuote(input.quote, { provider: input.plan.provider, feed: "iex" }, input.nowMs);
  if (issues.length > 0 || quoteFreshness(input.quote.providerTimestampUtc, input.nowMs) !== "fresh") {
    return blocked(base, "PLAN_BLOCKED_DATA", "Supplied quote is stale, incomplete, or inconsistent.");
  }
  if (input.quote.ask === null) {
    return blocked(base, "PLAN_BLOCKED_DATA", "Ask price is missing. No executable price was invented.");
  }
  const sizingEntry = roundCents(Math.max(input.plan.entryPrice, input.quote.ask));
  const stop = input.plan.stopLoss;
  if (!(stop < sizingEntry)) {
    return blocked(base, "PLAN_INVALID", "Stop Loss is not below the sizing entry.");
  }
  if (!(input.plan.takeProfit > sizingEntry)) {
    return blocked(base, "PLAN_INVALID", "Take Profit is not above the sizing entry. The planned move may already have happened.");
  }
  const riskPerShare = roundCents(sizingEntry - stop);
  if (!(riskPerShare > 0)) {
    return blocked(base, "PLAN_INVALID", "Risk per share is not positive.");
  }
  const rewardToRisk = roundCents((input.plan.takeProfit - sizingEntry) / riskPerShare);
  if (rewardToRisk < config.minRewardRisk) {
    return blocked(base, "PLAN_INVALID", `Reward-to-risk ${rewardToRisk} is below the configured minimum ${config.minRewardRisk}.`);
  }
  const roundTripCostPerShare = config.feePerShare * 2 + config.slippagePerShare;
  const effectiveRiskPerShare = riskPerShare + roundTripCostPerShare;
  const increment = config.fractionalSharePermission ? STOCK_FRACTIONAL_SHARE_INCREMENT : 1;
  const riskBasedQuantity = floorToIncrement(config.maxLossPerTrade / effectiveRiskPerShare, increment);
  const exposureCap = config.stockAccountEquity * (config.maxPositionExposurePct / 100);
  const exposureQuantity = floorToIncrement(exposureCap / sizingEntry, increment);
  const maxOrderQuantity = floorToIncrement(config.maxOrderValue / sizingEntry, increment);
  const cashBuffer = config.stockAccountEquity * (config.cashBuyingPowerBufferPct / 100);
  const usableBuyingPower = Math.max(0, Math.min(config.availableBuyingPower, config.stockAccountEquity - cashBuffer));
  const buyingPowerQuantity = floorToIncrement(usableBuyingPower / (sizingEntry + config.feePerShare + config.slippagePerShare), increment);
  const quantities: { constraint: StockSizingConstraint; quantity: number }[] = [
    { constraint: "risk_based_quantity", quantity: riskBasedQuantity },
    { constraint: "maximum_position_exposure", quantity: exposureQuantity },
    { constraint: "maximum_order_value", quantity: maxOrderQuantity },
    { constraint: "available_buying_power", quantity: buyingPowerQuantity },
  ];
  const proposedShares = Math.min(...quantities.map((item) => item.quantity));
  const binding = quantities.find((item) => item.quantity === proposedShares)?.constraint ?? "risk_based_quantity";
  if (!(proposedShares > 0)) {
    return {
      ...blocked(base, "PLAN_INVALID", "Final quantity is zero under the configured limits. No order was created."),
      sizingEntryPrice: sizingEntry,
      riskPerShare,
      riskBasedQuantity,
      exposureQuantity,
      maxOrderQuantity,
      buyingPowerQuantity,
      bindingConstraint: binding,
      fractionalShares: config.fractionalSharePermission,
    };
  }
  const estimatedFees = roundCents(proposedShares * config.feePerShare * 2);
  const estimatedSlippage = roundCents(proposedShares * config.slippagePerShare);
  const estimatedMaximumLoss = roundCents(proposedShares * riskPerShare + estimatedFees + estimatedSlippage);
  if (estimatedMaximumLoss > config.maxLossPerTrade + 1e-9) {
    return blocked(base, "PLAN_INVALID", "Estimated maximum loss exceeds the configured maximum loss per trade.");
  }
  const proposedOrderValue = roundCents(proposedShares * sizingEntry);
  const remainingBuyingPower = roundCents(usableBuyingPower - proposedOrderValue - estimatedFees - estimatedSlippage);
  return {
    ...base,
    status: "SIZE_PROPOSED",
    proposedShares,
    proposedOrderValue,
    sizingEntryPrice: sizingEntry,
    riskPerShare,
    estimatedMaximumLoss,
    estimatedFees,
    estimatedSlippage,
    remainingBuyingPower,
    bindingConstraint: binding,
    riskBasedQuantity,
    exposureQuantity,
    maxOrderQuantity,
    buyingPowerQuantity,
    fractionalShares: config.fractionalSharePermission,
    explanation: `SIZE_PROPOSED is a quantity proposal bound by ${binding}. It is not an order and it does not authorize execution.`,
  };
}

function floorToIncrement(value: number, increment: number): number {
  if (!(value > 0) || !(increment > 0)) {
    return 0;
  }
  const units = Math.floor(value / increment + 1e-9);
  return Math.round(units * increment * 1000) / 1000;
}

function emptyProposal(plan: StockTradePlan, sizedAtUtc: string): StockPositionSizeProposal {
  return {
    proposalId: `TSLA|size|${plan.planId}`,
    planId: plan.planId,
    signalId: plan.signalId,
    symbol: "TSLA",
    status: "PLAN_INVALID",
    proposedShares: null,
    proposedOrderValue: null,
    sizingEntryPrice: null,
    riskPerShare: null,
    estimatedMaximumLoss: null,
    estimatedFees: null,
    estimatedSlippage: null,
    remainingBuyingPower: null,
    bindingConstraint: null,
    riskBasedQuantity: null,
    exposureQuantity: null,
    maxOrderQuantity: null,
    buyingPowerQuantity: null,
    fractionalShares: false,
    provider: plan.provider,
    feed: plan.feed,
    sizedAtUtc,
    methodologyVersion: STOCK_BUDGET_METHODOLOGY_VERSION,
    explanation: "No quantity was proposed.",
    orderAuthorized: false,
    executableOrder: false,
  };
}

function blocked(
  proposal: StockPositionSizeProposal,
  status: StockSizeProposalStatus,
  explanation: string,
): StockPositionSizeProposal {
  return { ...proposal, status, explanation };
}
