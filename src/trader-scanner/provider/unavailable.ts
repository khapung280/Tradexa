import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../universe.js";
import type { TraderScannerDataProvider } from "./contract.js";

export function createUnavailableTraderScannerProvider(reason: string): TraderScannerDataProvider {
  return {
    describe() {
      return {
        providerId: "unavailable",
        available: false,
        reason,
        feed: null,
        historicalOhlcv: false,
        fullMarketCoverage: false,
        licensingNote: "No live US stock provider is configured. No market price was invented.",
      };
    },
    listUniverse() {
      return DEFAULT_TRADER_SCANNER_UNIVERSE;
    },
    async getDailyCandles() {
      return { error: "provider_unavailable" };
    },
    async getLatestQuote() {
      return null;
    },
  };
}
