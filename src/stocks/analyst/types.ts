import type { DataTimeliness, QuoteFreshness, StockFeedId, StockProviderId, StockSessionState } from "../types/market.js";
import type { NewsClassification, NewsEventCategory } from "../news/types.js";

export type MarketBias = "BULLISH" | "BEARISH" | "NEUTRAL" | "UNCONFIRMED";

export type IndicatorSnapshot = {
  readonly timeframe: "1d" | "5m";
  readonly asOfCandleUtc: string | null;
  readonly ema20: number | null;
  readonly ema50: number | null;
  readonly ema200: number | null;
  readonly rsi14: number | null;
  readonly macd: number | null;
  readonly macdSignal: number | null;
  readonly macdHistogram: number | null;
  readonly atr14: number | null;
  readonly vwap: number | null;
  readonly vwapNote: string;
};

export type PriceStructure = {
  readonly support: number | null;
  readonly resistance: number | null;
  readonly previousSessionHigh: number | null;
  readonly previousSessionLow: number | null;
  readonly openingRangeHigh: number | null;
  readonly openingRangeLow: number | null;
  readonly swingHighs: readonly { timestampUtc: string; price: number }[];
  readonly swingLows: readonly { timestampUtc: string; price: number }[];
  readonly breakoutLevels: Readonly<Record<string, number>>;
};

export type VolumeAssessment = {
  readonly scope: "iex_only" | "fixture" | "unavailable";
  readonly latestVolume: number | null;
  readonly averageVolume: number | null;
  readonly comparison: "above_average" | "below_average" | "unavailable";
  readonly note: string;
};

export type NewsContextItem = {
  readonly headline: string;
  readonly source: string;
  readonly category: NewsEventCategory;
  readonly classification: NewsClassification;
  readonly publishedAtUtc: string | null;
  readonly retrievedAtUtc: string;
  readonly url: string;
};

export type NewsContext = {
  readonly status: "available" | "unavailable";
  readonly items: readonly NewsContextItem[];
  readonly earningsEvents: readonly NewsContextItem[];
  readonly secFilings: readonly NewsContextItem[];
  readonly note: string;
};

export type StockMarketAnalysis = {
  readonly analysisId: string;
  readonly symbol: "TSLA";
  readonly analyzedAtUtc: string;
  readonly provider: StockProviderId;
  readonly feed: StockFeedId;
  readonly freshness: QuoteFreshness | "historical";
  readonly timeliness: DataTimeliness;
  readonly session: StockSessionState;
  readonly trend: {
    readonly shortTerm: string;
    readonly longTerm: string;
    readonly structure: string;
    readonly movingAverageAlignment: string;
  };
  readonly dailyIndicators: IndicatorSnapshot;
  readonly intradayIndicators: IndicatorSnapshot;
  readonly priceStructure: PriceStructure;
  readonly volume: VolumeAssessment;
  readonly news: NewsContext;
  readonly bullishEvidence: readonly string[];
  readonly bearishEvidence: readonly string[];
  readonly conflictingEvidence: readonly string[];
  readonly missingInformation: readonly string[];
  readonly marketBias: MarketBias;
  readonly note: "Market bias is contextual information, not an entry signal.";
};
