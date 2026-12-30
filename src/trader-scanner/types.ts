export const TRADER_SCANNER_MARKETS = ["US"] as const;
export const TRADER_SCANNER_EXCHANGES = ["NASDAQ", "NYSE"] as const;
export const TRADER_SCANNER_SETUPS = ["breakout", "bull_flag", "bear_flag", "oversold_bounce"] as const;

export type TraderScannerMarket = (typeof TRADER_SCANNER_MARKETS)[number];
export type TraderScannerExchange = (typeof TRADER_SCANNER_EXCHANGES)[number];
export type TraderScannerSetupType = (typeof TRADER_SCANNER_SETUPS)[number];
export type TraderScannerDirection = "bullish" | "bearish";
export type TraderScannerFreshness = "fresh" | "stale" | "unknown" | "unavailable";
export type TraderScannerProviderId = "fixture" | "alpaca_iex" | "unavailable";

export type TraderScannerCandle = {
  readonly symbol: string;
  readonly timestampUtc: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
  readonly completion: "complete" | "incomplete";
};

export type TraderScannerQuote = {
  readonly symbol: string;
  readonly lastPrice: number | null;
  readonly timestampUtc: string | null;
  readonly freshness: TraderScannerFreshness;
};

export type TraderScannerInstrument = {
  readonly symbol: string;
  readonly name: string;
  readonly exchange: TraderScannerExchange;
  readonly market: TraderScannerMarket;
  readonly assetClass: "us_equity";
  readonly etf: boolean;
  readonly listed: boolean;
};

export type TraderScannerCondition = {
  readonly id: string;
  readonly label: string;
  readonly weight: number;
};

export type TraderScannerResult = {
  readonly symbol: string;
  readonly exchange: TraderScannerExchange;
  readonly setupType: TraderScannerSetupType;
  readonly direction: TraderScannerDirection;
  readonly latestCompletedCandleUtc: string;
  readonly detectionPrice: number;
  readonly setupScore: number;
  readonly scoreLabel: "heuristic_setup_score";
  readonly scoreNote: "This heuristic score is not a probability of profit.";
  readonly conditionsSatisfied: readonly string[];
  readonly conditionsMissing: readonly string[];
  readonly invalidationLevel: number | null;
  readonly dataSource: TraderScannerProviderId;
  readonly freshness: TraderScannerFreshness;
  readonly confidenceLimitations: readonly string[];
  readonly recommendation: "none";
};

export type TraderScannerIssue = {
  readonly symbol: string | null;
  readonly code: string;
  readonly detail: string;
};

export type TraderScannerScanStatus = "DATA_UNAVAILABLE" | "NO_SETUP_FOUND" | "SETUPS_FOUND";

export type TraderScannerEvaluationRecord = {
  readonly symbol: string;
  readonly exchange: TraderScannerExchange;
  readonly setupType: TraderScannerSetupType;
  readonly direction: TraderScannerDirection | null;
  readonly detectionTimestampUtc: string;
  readonly matched: boolean;
  readonly rejectionReason: string | null;
  readonly conditionsSatisfied: readonly string[];
  readonly conditionsMissing: readonly string[];
  readonly setupScore: number | null;
  readonly invalidationLevel: number | null;
  readonly freshness: TraderScannerFreshness;
  readonly dataSource: TraderScannerProviderId;
  readonly feed: string | null;
};

export type TraderScannerStrategyCount = {
  readonly setupType: TraderScannerSetupType;
  readonly scanned: number;
  readonly matched: number;
  readonly rejected: number;
  readonly rejectionReasons: Readonly<Record<string, number>>;
};

export type TraderScannerScan = {
  readonly scannedAtUtc: string;
  readonly market: TraderScannerMarket;
  readonly provider: TraderScannerProviderId;
  readonly providerName: "Alpaca" | "fixture" | "none";
  readonly providerAvailable: boolean;
  readonly providerReason: string | null;
  readonly feed: string | null;
  readonly intendedFeed: "iex";
  readonly liveDataEnabled: boolean;
  readonly lastSuccessfulRefreshUtc: string | null;
  readonly latestCompletedCandleUtc: string | null;
  readonly freshness: TraderScannerFreshness;
  readonly symbolsFetched: number;
  readonly symbolsScanned: number;
  readonly validSetups: number;
  readonly scanStatus: TraderScannerScanStatus;
  readonly universeSize: number;
  readonly fullMarketCoverage: false;
  readonly results: readonly TraderScannerResult[];
  readonly evaluations: readonly TraderScannerEvaluationRecord[];
  readonly strategyCounts: readonly TraderScannerStrategyCount[];
  readonly issues: readonly TraderScannerIssue[];
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly note: "A scanner match is a research watchlist result. It is not a BUY or SELL recommendation and not an order.";
};
