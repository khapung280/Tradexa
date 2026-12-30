import type { StockFeedId, StockProviderId, StockSessionState } from "../types/market.js";
import type { StockSetupType } from "../scanner/types.js";

export type StockTradePlanStatus =
  | "PLAN_CREATED"
  | "PLAN_BLOCKED_DATA"
  | "PLAN_BLOCKED_CONFIGURATION"
  | "PLAN_INVALID"
  | "PLAN_EXPIRED";

export type StockTradePlan = {
  readonly planId: string;
  readonly signalId: string;
  readonly symbol: "TSLA";
  readonly setupType: StockSetupType | "none";
  readonly status: StockTradePlanStatus;
  readonly entryPrice: number | null;
  readonly stopLoss: number | null;
  readonly takeProfit: number | null;
  readonly riskPerShare: number | null;
  readonly rewardToRisk: number | null;
  readonly setupInvalidationLevel: number | null;
  readonly stopMethodology: string;
  readonly exitRationale: string;
  readonly holdingRules: string;
  readonly provider: StockProviderId;
  readonly feed: StockFeedId;
  readonly triggerCandleTimestampUtc: string | null;
  readonly quoteTimestampUtc: string | null;
  readonly plannedAtUtc: string;
  readonly session: StockSessionState;
  readonly methodologyVersion: string;
  readonly explanation: string;
  readonly orderAuthorized: false;
  readonly executableOrder: false;
};
