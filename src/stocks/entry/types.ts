import type { DataTimeliness, QuoteFreshness, StockFeedId, StockProviderId, StockSessionState } from "../types/market.js";
import type { StockSetupType } from "../scanner/types.js";

export type StockSignalStatus =
  | "NO_SETUP"
  | "WATCHING"
  | "TRIGGERED"
  | "CONFIRMED_BUY"
  | "EXPIRED"
  | "INVALIDATED"
  | "BLOCKED_BY_DATA";

export type StockEntryTrigger = {
  readonly triggerId: string;
  readonly symbol: "TSLA";
  readonly setupType: StockSetupType;
  readonly triggerPrice: number;
  readonly triggerCandleTimestampUtc: string;
  readonly provider: StockProviderId;
  readonly feed: StockFeedId;
  readonly providerTimestampUtc: string;
  readonly retrievedAtUtc: string;
  readonly conditions: readonly string[];
};

export type StockSignalRecord = {
  readonly signalId: string;
  readonly symbol: "TSLA";
  readonly direction: "BUY" | "NONE";
  readonly setupType: StockSetupType | "none";
  readonly status: StockSignalStatus;
  readonly triggerPrice: number | null;
  readonly triggerCandleTimestampUtc: string | null;
  readonly provider: StockProviderId;
  readonly feed: StockFeedId;
  readonly providerTimestampUtc: string | null;
  readonly retrievedAtUtc: string | null;
  readonly session: StockSessionState;
  readonly analysisId: string;
  readonly setupConditions: readonly string[];
  readonly triggerConditions: readonly string[];
  readonly contradictoryEvidence: readonly string[];
  readonly invalidationCondition: string;
  readonly expirationCondition: string;
  readonly explanation: string;
  readonly freshness: QuoteFreshness | "historical";
  readonly timeliness: DataTimeliness;
  readonly orderAuthorized: false;
};

export type StockEntryResult = {
  readonly symbol: "TSLA";
  readonly evaluatedAtUtc: string;
  readonly analysisId: string;
  readonly signals: readonly StockSignalRecord[];
  readonly triggers: readonly StockEntryTrigger[];
  readonly note: "CONFIRMED_BUY means an entry trigger passed Phase 3 signal rules. It does not authorize an order.";
};
