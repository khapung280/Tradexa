import { candleCompletion, quoteFreshness } from "../validation/records.js";
import { parseUtcTimestamp } from "../data/time.js";
import type { StockCandle, StockQuote, StockTimeframe } from "../types/market.js";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseAlpacaBar(
  value: unknown,
  input: {
    symbol: string;
    timeframe: StockTimeframe;
    retrievedAtUtc: string;
    nowMs: number;
  },
): StockCandle | null {
  const row = asRecord(value);
  if (row === null) {
    return null;
  }
  const timestampUtc = typeof row.t === "string" ? parseUtcTimestamp(row.t) : null;
  const open = finiteNumber(row.o);
  const high = finiteNumber(row.h);
  const low = finiteNumber(row.l);
  const close = finiteNumber(row.c);
  const volume = finiteNumber(row.v);
  if (timestampUtc === null || open === null || high === null || low === null || close === null || volume === null) {
    return null;
  }
  return {
    symbol: input.symbol,
    timestampUtc,
    open,
    high,
    low,
    close,
    volume,
    timeframe: input.timeframe,
    provider: "alpaca",
    feed: "iex",
    completion: candleCompletion(timestampUtc, input.timeframe, input.nowMs),
    retrievedAtUtc: input.retrievedAtUtc,
    timeliness: "historical",
    volumeScope: "iex_only",
  };
}

export function parseAlpacaQuote(
  value: unknown,
  input: { symbol: string; receivedAtUtc: string; nowMs: number; lastTradePrice: number | null },
): StockQuote | null {
  const root = asRecord(value);
  const quote = root === null ? null : asRecord(root.quote);
  if (root === null || quote === null) {
    return null;
  }
  if (typeof root.symbol === "string" && root.symbol.toUpperCase() !== input.symbol) {
    return null;
  }
  const providerTimestampUtc = typeof quote.t === "string" ? parseUtcTimestamp(quote.t) : null;
  const bid = finiteNumber(quote.bp);
  const ask = finiteNumber(quote.ap);
  return {
    symbol: input.symbol,
    bid: bid !== null && bid > 0 ? bid : null,
    ask: ask !== null && ask > 0 ? ask : null,
    lastTradePrice: input.lastTradePrice,
    providerTimestampUtc,
    receivedAtUtc: input.receivedAtUtc,
    feed: "iex",
    provider: "alpaca",
    freshness: quoteFreshness(providerTimestampUtc, input.nowMs),
    timeliness: "real_time",
  };
}

export function parseAlpacaTradePrice(value: unknown, symbol: string): number | null {
  const root = asRecord(value);
  const trade = root === null ? null : asRecord(root.trade);
  if (root === null || trade === null) {
    return null;
  }
  if (typeof root.symbol === "string" && root.symbol.toUpperCase() !== symbol) {
    return null;
  }
  const price = finiteNumber(trade.p);
  return price !== null && price > 0 ? price : null;
}

export function parseAlpacaBarsPage(value: unknown): { bars: unknown[]; nextPageToken: string | null } | null {
  const root = asRecord(value);
  if (root === null) {
    return null;
  }
  if (root.bars === null || root.bars === undefined) {
    return { bars: [], nextPageToken: null };
  }
  if (!Array.isArray(root.bars)) {
    return null;
  }
  const token = root.next_page_token;
  return {
    bars: root.bars,
    nextPageToken: typeof token === "string" && token.length > 0 ? token : null,
  };
}
