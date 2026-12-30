import type {
  TraderScannerCandle,
  TraderScannerInstrument,
  TraderScannerProviderId,
  TraderScannerQuote,
} from "../types.js";

export type TraderScannerProviderDescription = {
  readonly providerId: TraderScannerProviderId;
  readonly available: boolean;
  readonly reason: string | null;
  readonly feed: string | null;
  readonly historicalOhlcv: boolean;
  readonly fullMarketCoverage: false;
  readonly licensingNote: string;
};

export type TraderScannerCandleBatch = {
  readonly candles: readonly TraderScannerCandle[];
  readonly source: TraderScannerProviderId;
};

export interface TraderScannerDataProvider {
  describe(): TraderScannerProviderDescription;
  listUniverse(): readonly TraderScannerInstrument[];
  prefetchDailyCandles?(symbols: readonly string[], nowMs: number): Promise<void>;
  getDailyCandles(symbol: string, nowMs: number): Promise<TraderScannerCandleBatch | { readonly error: string }>;
  getLatestCompletedDailyBar?(symbol: string, nowMs: number): Promise<TraderScannerCandle | { readonly error: string } | null>;
  getLatestQuote(symbol: string, nowMs: number): Promise<TraderScannerQuote | null>;
}
