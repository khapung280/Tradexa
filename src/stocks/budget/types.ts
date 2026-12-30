import type { StockFeedId, StockProviderId } from "../types/market.js";

export type StockSizeProposalStatus =
  | "SIZE_PROPOSED"
  | "CONFIGURATION_REQUIRED"
  | "PLAN_BLOCKED_DATA"
  | "PLAN_INVALID"
  | "PLAN_EXPIRED";

export type StockSizingConstraint =
  | "risk_based_quantity"
  | "maximum_position_exposure"
  | "maximum_order_value"
  | "available_buying_power";

export type StockPositionSizeProposal = {
  readonly proposalId: string;
  readonly planId: string;
  readonly signalId: string;
  readonly symbol: "TSLA";
  readonly status: StockSizeProposalStatus;
  readonly proposedShares: number | null;
  readonly proposedOrderValue: number | null;
  readonly sizingEntryPrice: number | null;
  readonly riskPerShare: number | null;
  readonly estimatedMaximumLoss: number | null;
  readonly estimatedFees: number | null;
  readonly estimatedSlippage: number | null;
  readonly remainingBuyingPower: number | null;
  readonly bindingConstraint: StockSizingConstraint | null;
  readonly riskBasedQuantity: number | null;
  readonly exposureQuantity: number | null;
  readonly maxOrderQuantity: number | null;
  readonly buyingPowerQuantity: number | null;
  readonly fractionalShares: boolean;
  readonly provider: StockProviderId;
  readonly feed: StockFeedId;
  readonly sizedAtUtc: string;
  readonly methodologyVersion: string;
  readonly explanation: string;
  readonly orderAuthorized: false;
  readonly executableOrder: false;
};
