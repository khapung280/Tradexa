import { stockInstrument } from "../instruments/catalog.js";
import { stockSession } from "../data/session.js";
import { candleCompletion, quoteFreshness } from "../validation/records.js";
import type { StockCandle, StockFeedId, StockQuote } from "../types/market.js";
import type { HistoricalCandleBatch, HistoricalCandleRequest, StockMarketDataProvider, StockStreamReadiness } from "./contract.js";

export type FixtureStockBook = {
  readonly feed: StockFeedId;
  readonly candles: readonly StockCandle[];
  readonly quote: StockQuote | null;
};

export function createFixtureStockProvider(book: FixtureStockBook): StockMarketDataProvider {
  return {
    providerId: "fixture",
    getFeedId() {
      return book.feed;
    },
    async getInstrument(symbol) {
      const instrument = stockInstrument(symbol);
      if (instrument === null) {
        return { ok: false, reason: "unknown_instrument", detail: "Fixture catalog has no record for that symbol." };
      }
      return { ok: true, value: { ...instrument, provider: "fixture" } };
    },
    async getLatestQuote(symbol, nowMs) {
      if (book.quote === null || book.quote.symbol !== symbol.trim().toUpperCase()) {
        return { ok: false, reason: "missing_quote", detail: "Fixture book has no quote for that symbol." };
      }
      if (book.quote.feed !== book.feed) {
        return { ok: false, reason: "feed_mismatch", detail: "Fixture quote feed does not match the provider feed." };
      }
      const freshness = quoteFreshness(book.quote.providerTimestampUtc, nowMs);
      return {
        ok: true,
        value: {
          ...book.quote,
          freshness,
          receivedAtUtc: new Date(nowMs).toISOString(),
        },
      };
    },
    async getHistoricalCandles(request: HistoricalCandleRequest) {
      const start = Date.parse(request.startUtc);
      const end = Date.parse(request.endUtc);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
        return { ok: false, reason: "invalid_range", detail: "Historical range is invalid." };
      }
      const candles = book.candles
        .filter((candle) => candle.symbol === request.symbol.trim().toUpperCase() && candle.timeframe === request.timeframe)
        .filter((candle) => {
          const stamped = Date.parse(candle.timestampUtc);
          return stamped >= start && stamped <= end;
        })
        .map((candle) => ({
          ...candle,
          completion: candleCompletion(candle.timestampUtc, candle.timeframe, request.nowMs),
        }));
      if (candles.some((candle) => candle.feed !== book.feed || candle.provider !== "fixture")) {
        return { ok: false, reason: "feed_mismatch", detail: "Fixture candles do not all use the provider feed." };
      }
      const batch: HistoricalCandleBatch = {
        candles,
        missing: candles.length === 0 ? ["no_fixture_candles_in_range"] : [],
        incomplete: candles.filter((candle) => candle.completion === "incomplete").map((candle) => candle.timestampUtc),
        feed: book.feed,
        provider: "fixture",
        timeliness: "historical",
      };
      return { ok: true, value: batch };
    },
    async getMarketSession(symbol, nowMs) {
      const instrument = stockInstrument(symbol);
      if (instrument === null) {
        return { ok: false, reason: "unknown_instrument", detail: "Fixture catalog has no record for that symbol." };
      }
      return { ok: true, value: stockSession(instrument, nowMs) };
    },
    describeStream(): StockStreamReadiness {
      return {
        enabled: false,
        reason: "stream_not_enabled_in_phase_1",
        url: "fixture://stream-disabled",
        feed: book.feed,
      };
    },
  };
}
