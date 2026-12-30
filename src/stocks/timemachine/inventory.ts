import { existsSync } from "node:fs";
import { findMissingIntervals } from "../validation/records.js";
import { newYorkDateKey, isRegularSessionTimestamp } from "../scanner/candles.js";
import { StockMarketStore } from "../storage/store.js";
import type { StockCandle, StockFeedId, StockProviderId } from "../types/market.js";
import { STOCK_TIMEMACHINE_MIN_SESSIONS } from "./types.js";
import type { StockHistoryInventory } from "./types.js";

export function inspectStoredTslaHistory(input: {
  dbPath: string;
  provider?: StockProviderId;
  feed?: StockFeedId;
}): StockHistoryInventory {
  if (!existsSync(input.dbPath)) {
    return emptyInventory("The stock database is not present. No TSLA history was downloaded in this phase.");
  }
  const store = new StockMarketStore(input.dbPath);
  try {
    const provider = input.provider ?? "alpaca";
    const feed = input.feed ?? "iex";
    return inventoryFromCandles({
      databasePresent: true,
      provider,
      feed,
      candles1m: store.readCandles("TSLA", "1m", provider, feed),
      candles5m: store.readCandles("TSLA", "5m", provider, feed),
      candles1d: store.readCandles("TSLA", "1d", provider, feed),
      newsItems: store.readNewsItems("TSLA").length,
    });
  } finally {
    store.close();
  }
}

export function inventoryFromCandles(input: {
  databasePresent: boolean;
  provider: StockProviderId;
  feed: StockFeedId;
  candles1m: readonly StockCandle[];
  candles5m: readonly StockCandle[];
  candles1d: readonly StockCandle[];
  newsItems: number;
}): StockHistoryInventory {
  const sessions = new Set(
    input.candles5m
      .filter((candle) => isRegularSessionTimestamp(candle.timestampUtc))
      .map((candle) => newYorkDateKey(candle.timestampUtc))
      .filter((value): value is string => value !== null),
  );
  const incompleteSessions = [...sessions].filter((dateKey) => {
    const bars = input.candles5m.filter((candle) => newYorkDateKey(candle.timestampUtc) === dateKey && isRegularSessionTimestamp(candle.timestampUtc));
    return bars.length < 70;
  });
  const missing = findMissingIntervals(input.candles5m, "5m").length;
  const sufficient = input.feed === "iex" && input.candles1d.length >= 30 && sessions.size >= STOCK_TIMEMACHINE_MIN_SESSIONS;
  return {
    databasePresent: input.databasePresent,
    symbol: "TSLA",
    feed: input.feed,
    provider: input.provider,
    candles1m: input.candles1m.length,
    candles5m: input.candles5m.length,
    candles1d: input.candles1d.length,
    range1m: rangeOf(input.candles1m),
    range5m: rangeOf(input.candles5m),
    range1d: rangeOf(input.candles1d),
    missing5mIntervals: missing,
    incompleteSessions,
    iexCoverage: input.feed === "iex" ? "IEX feed attribution is present on stored candles." : "Stored feed is not IEX.",
    newsItems: input.newsItems,
    volumeScopeNote: "IEX volume is iex_only and is not consolidated US market volume.",
    sufficientForRealEvaluation: sufficient,
    status: sufficient ? "AVAILABLE" : "INSUFFICIENT_DATA",
  };
}

function rangeOf(candles: readonly StockCandle[]): { startUtc: string; endUtc: string } | null {
  const first = candles[0];
  const last = candles[candles.length - 1];
  if (first === undefined || last === undefined) {
    return null;
  }
  return { startUtc: first.timestampUtc, endUtc: last.timestampUtc };
}

function emptyInventory(note: string): StockHistoryInventory {
  return {
    databasePresent: false,
    symbol: "TSLA",
    feed: null,
    provider: null,
    candles1m: 0,
    candles5m: 0,
    candles1d: 0,
    range1m: null,
    range5m: null,
    range1d: null,
    missing5mIntervals: 0,
    incompleteSessions: [],
    iexCoverage: note,
    newsItems: 0,
    volumeScopeNote: "IEX volume is iex_only and is not consolidated US market volume.",
    sufficientForRealEvaluation: false,
    status: "INSUFFICIENT_DATA",
  };
}
