export const STOCK_PROVIDER_ALPACA = "alpaca" as const;
export const STOCK_PROVIDER_FIXTURE = "fixture" as const;
export const STOCK_FEED_IEX = "iex" as const;
export const STOCK_FEED_SIP = "sip" as const;

export type StockProviderId = typeof STOCK_PROVIDER_ALPACA | typeof STOCK_PROVIDER_FIXTURE;
export type StockFeedId = typeof STOCK_FEED_IEX | typeof STOCK_FEED_SIP;
export type StockTimeframe = "1m" | "5m" | "1d";
export type CandleCompletion = "complete" | "incomplete";
export type DataTimeliness = "historical" | "delayed" | "real_time";
export type QuoteFreshness = "fresh" | "stale" | "unknown";
export type VolumeScope = "iex_only" | "sip_consolidated" | "fixture";

export type StockInstrument = {
  readonly symbol: string;
  readonly name: string;
  readonly assetClass: "us_equity";
  readonly exchange: string;
  readonly currency: "USD";
  readonly sessionCalendar: "us_equity_regular";
  readonly provider: StockProviderId | "tradexa_catalog";
  readonly sourceTimestampUtc: string | null;
};

export type StockCandle = {
  readonly symbol: string;
  readonly timestampUtc: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly timeframe: StockTimeframe;
  readonly provider: StockProviderId;
  readonly feed: StockFeedId;
  readonly completion: CandleCompletion;
  readonly retrievedAtUtc: string;
  readonly timeliness: DataTimeliness;
  readonly volumeScope: VolumeScope;
};

export type StockQuote = {
  readonly symbol: string;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly lastTradePrice: number | null;
  readonly providerTimestampUtc: string | null;
  readonly receivedAtUtc: string;
  readonly feed: StockFeedId;
  readonly provider: StockProviderId;
  readonly freshness: QuoteFreshness;
  readonly timeliness: DataTimeliness;
};

export type StockSessionState = "regular" | "pre_market" | "after_hours" | "closed";

export type StockSessionInfo = {
  readonly symbol: string;
  readonly calendar: "us_equity_regular";
  readonly state: StockSessionState;
  readonly asOfUtc: string;
  readonly timeZone: "America/New_York";
  readonly regularOpenLocal: "09:30";
  readonly regularCloseLocal: string;
  readonly holidayCalendar: "nyse_2026" | "outside_verified_calendar";
  readonly note: string;
};

export type StockDataIssue = {
  readonly code: string;
  readonly detail: string;
};

export type StockDataResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string; readonly detail: string };
