import type {
  DataTimeliness,
  StockCandle,
  StockDataResult,
  StockFeedId,
  StockInstrument,
  StockProviderId,
  StockQuote,
  StockSessionInfo,
  StockTimeframe,
} from "../types/market.js";

export type HistoricalCandleRequest = {
  readonly symbol: string;
  readonly timeframe: StockTimeframe;
  readonly startUtc: string;
  readonly endUtc: string;
  readonly nowMs: number;
};

export type HistoricalCandleBatch = {
  readonly candles: readonly StockCandle[];
  readonly missing: readonly string[];
  readonly incomplete: readonly string[];
  readonly feed: StockFeedId;
  readonly provider: StockProviderId;
  readonly timeliness: DataTimeliness;
};

export type StockStreamReadiness = {
  readonly enabled: false;
  readonly reason: "stream_not_enabled_in_phase_1";
  readonly url: string;
  readonly feed: StockFeedId;
};

export interface StockMarketDataProvider {
  readonly providerId: StockProviderId;
  getFeedId(): StockFeedId;
  getInstrument(symbol: string): Promise<StockDataResult<StockInstrument>>;
  getLatestQuote(symbol: string, nowMs: number): Promise<StockDataResult<StockQuote>>;
  getHistoricalCandles(request: HistoricalCandleRequest): Promise<StockDataResult<HistoricalCandleBatch>>;
  getMarketSession(symbol: string, nowMs: number): Promise<StockDataResult<StockSessionInfo>>;
  describeStream(): StockStreamReadiness;
}
