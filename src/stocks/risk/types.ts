import type { StockFeedId, StockProviderId } from "../types/market.js";

export const STOCK_RISK_METHODOLOGY_VERSION = "tradexa-stock-risk-v1";

export type StockRiskDecisionStatus =
  | "APPROVED"
  | "REJECTED"
  | "BLOCKED_CONFIGURATION"
  | "BLOCKED_DATA"
  | "BLOCKED_ACCOUNT"
  | "BLOCKED_MARKET_SESSION"
  | "BLOCKED_EMERGENCY_HALT";

export type StockEmergencyHaltState = "cleared" | "halted";

export type StockRiskConfig = {
  readonly riskManagerEnabled: boolean;
  readonly stockAccountEquity: number;
  readonly maxRiskPerTrade: number;
  readonly maxPositionValue: number;
  readonly maxPortfolioExposure: number;
  readonly maxSimultaneousPositions: number;
  readonly maxDailyRealizedLoss: number;
  readonly maxDailyTotalLoss: number;
  readonly buyingPowerSafetyBufferPct: number;
  readonly maxInstrumentConcentrationPct: number;
  readonly feePerShare: number;
  readonly slippagePerShare: number;
  readonly fractionalSharePermission: boolean;
  readonly tradingSessionCutoff: string;
  readonly accountMaxAgeMs: number;
};

export type StockAccountSnapshot = {
  readonly equity: number;
  readonly buyingPower: number;
  readonly cash: number;
  readonly realizedPnlToday: number;
  readonly unrealizedPnl: number | null;
  readonly timestampUtc: string;
  readonly reliable: boolean;
};

export type StockOpenPosition = {
  readonly symbol: string;
  readonly shares: number;
  readonly marketValue: number;
  readonly unrealizedPnl: number | null;
};

export type StockOrderIntent = {
  readonly intentId: string;
  readonly symbol: string;
  readonly side: "BUY" | "SELL";
  readonly shares: number;
  readonly status: "open" | "pending";
};

export type StockRiskCheckRecord = {
  readonly code: string;
  readonly passed: boolean;
  readonly detail: string;
};

export type StockRiskAuditRecord = {
  readonly decisionId: string;
  readonly evaluatedAtUtc: string;
  readonly methodologyVersion: string;
  readonly planId: string;
  readonly proposalId: string;
  readonly quoteTimestampUtc: string | null;
  readonly accountTimestampUtc: string | null;
  readonly checks: readonly StockRiskCheckRecord[];
  readonly note: string;
};

export type StockRiskDecision = {
  readonly decisionId: string;
  readonly status: StockRiskDecisionStatus;
  readonly reasonCodes: readonly string[];
  readonly configuredLimits: StockRiskConfig | null;
  readonly proposedShares: number | null;
  readonly estimatedPositionValue: number | null;
  readonly estimatedMaximumLoss: number | null;
  readonly estimatedFees: number | null;
  readonly estimatedSlippage: number | null;
  readonly portfolioExposureBefore: number | null;
  readonly portfolioExposureAfter: number | null;
  readonly quoteTimestampUtc: string | null;
  readonly accountTimestampUtc: string | null;
  readonly provider: StockProviderId | null;
  readonly feed: StockFeedId | null;
  readonly evaluatedAtUtc: string;
  readonly explanation: string;
  readonly audit: StockRiskAuditRecord;
  readonly orderAuthorized: false;
  readonly executableOrder: false;
  readonly stockExecutionEnabled: false;
};
