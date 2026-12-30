import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../universe.js";
import type { TraderScannerCandle, TraderScannerInstrument, TraderScannerQuote } from "../types.js";
import type { TraderScannerCandleBatch, TraderScannerDataProvider } from "./contract.js";

export type TraderScannerFixtureBook = {
  readonly candles: Readonly<Record<string, readonly TraderScannerCandle[]>>;
  readonly quotes?: Readonly<Record<string, TraderScannerQuote>>;
  readonly universe?: readonly TraderScannerInstrument[];
};

/** Deterministic fixture provider. It never invents a missing candle or quote. */
export function createFixtureTraderScannerProvider(book: TraderScannerFixtureBook): TraderScannerDataProvider {
  const universe = book.universe ?? DEFAULT_TRADER_SCANNER_UNIVERSE;
  return {
    describe() {
      return {
        providerId: "fixture",
        available: true,
        reason: null,
        feed: "fixture",
        historicalOhlcv: true,
        fullMarketCoverage: false,
        licensingNote: "Fixture candles are test data. They are not live market prices.",
      };
    },
    listUniverse() {
      return universe;
    },
    async getDailyCandles(symbol) {
      const key = symbol.trim().toUpperCase();
      const candles = book.candles[key];
      if (candles === undefined) {
        return { error: "missing_history" };
      }
      return { candles, source: "fixture" } satisfies TraderScannerCandleBatch;
    },
    async getLatestQuote(symbol) {
      const key = symbol.trim().toUpperCase();
      return book.quotes?.[key] ?? null;
    },
  };
}
