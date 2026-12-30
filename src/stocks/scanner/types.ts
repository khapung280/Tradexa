import type { DataTimeliness, QuoteFreshness, StockFeedId, StockProviderId, VolumeScope } from "../types/market.js";

export const SETUP_OPENING_RANGE_BREAKOUT = "opening_range_breakout" as const;
export const SETUP_BREAKOUT_20D = "breakout_20d" as const;
export const SETUP_BULL_FLAG = "bull_flag" as const;
export const SETUP_MA20_RECLAIM = "ma20_reclaim" as const;
export const SETUP_RSI_OVERSOLD_BOUNCE = "rsi_oversold_bounce" as const;

export type StockSetupType =
  | typeof SETUP_OPENING_RANGE_BREAKOUT
  | typeof SETUP_BREAKOUT_20D
  | typeof SETUP_BULL_FLAG
  | typeof SETUP_MA20_RECLAIM
  | typeof SETUP_RSI_OVERSOLD_BOUNCE;

export type SetupLifecycle = "DETECTED" | "WATCHING" | "EXPIRED" | "INVALIDATED";

export type StockSetupObservation = {
  readonly symbol: "TSLA";
  readonly setupType: StockSetupType;
  readonly lifecycle: SetupLifecycle;
  readonly detectedAtUtc: string;
  readonly candleTimestampUtc: string;
  readonly provider: StockProviderId;
  readonly feed: StockFeedId;
  readonly freshness: QuoteFreshness | "historical";
  readonly timeliness: DataTimeliness;
  readonly volumeScope: VolumeScope;
  readonly priceLevels: Readonly<Record<string, number>>;
  readonly conditionsMet: readonly string[];
  readonly conditionsFailed: readonly string[];
  readonly note: string;
};

export type StockScanIssue = {
  readonly code: string;
  readonly detail: string;
};

export type StockScanResult = {
  readonly symbol: "TSLA";
  readonly scannedAtUtc: string;
  readonly provider: StockProviderId;
  readonly feed: StockFeedId;
  readonly observations: readonly StockSetupObservation[];
  readonly issues: readonly StockScanIssue[];
  readonly note: "A scanner match is not a trade recommendation.";
};
