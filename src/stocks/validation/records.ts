import { STOCK_QUOTE_MAX_AGE_MS } from "../config/alpaca.js";
import { dailyBarComplete } from "../data/session.js";
import { newYorkParts, parseUtcTimestamp, timeframeDurationMs } from "../data/time.js";
import type {
  CandleCompletion,
  QuoteFreshness,
  StockCandle,
  StockDataIssue,
  StockFeedId,
  StockProviderId,
  StockQuote,
  StockTimeframe,
} from "../types/market.js";

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function candleCompletion(timestampUtc: string, timeframe: StockTimeframe, nowMs: number): CandleCompletion {
  const start = Date.parse(timestampUtc);
  if (!Number.isFinite(start) || start > nowMs) {
    return "incomplete";
  }
  if (timeframe === "1d") {
    return dailyBarComplete(timestampUtc, nowMs) ? "complete" : "incomplete";
  }
  const duration = timeframeDurationMs(timeframe);
  if (duration === null) {
    return "incomplete";
  }
  return nowMs >= start + duration ? "complete" : "incomplete";
}

export function quoteFreshness(providerTimestampUtc: string | null, nowMs: number, maxAgeMs = STOCK_QUOTE_MAX_AGE_MS): QuoteFreshness {
  if (providerTimestampUtc === null) {
    return "unknown";
  }
  const stamped = Date.parse(providerTimestampUtc);
  if (!Number.isFinite(stamped) || stamped > nowMs) {
    return "unknown";
  }
  return nowMs - stamped <= maxAgeMs ? "fresh" : "stale";
}

export function validateCandle(
  candle: StockCandle,
  expected: { provider: StockProviderId; feed: StockFeedId },
): StockDataIssue[] {
  const issues: StockDataIssue[] = [];
  if (candle.symbol.trim() === "") {
    issues.push({ code: "invalid_symbol", detail: "Candle symbol is empty." });
  }
  if (parseUtcTimestamp(candle.timestampUtc) === null || parseUtcTimestamp(candle.retrievedAtUtc) === null) {
    issues.push({ code: "invalid_timestamp", detail: "Candle timestamp is not a valid UTC instant." });
  }
  if (![candle.open, candle.high, candle.low, candle.close].every(finitePositive)) {
    issues.push({ code: "invalid_price", detail: "Open, high, low, and close must be positive finite prices." });
  }
  if (!(candle.high >= candle.open && candle.high >= candle.close && candle.high >= candle.low)) {
    issues.push({ code: "invalid_high", detail: "High must be at least open, close, and low." });
  }
  if (!(candle.low <= candle.open && candle.low <= candle.close && candle.low <= candle.high)) {
    issues.push({ code: "invalid_low", detail: "Low must be at most open, close, and high." });
  }
  if (!Number.isFinite(candle.volume) || candle.volume < 0) {
    issues.push({ code: "invalid_volume", detail: "Volume must be a non-negative finite number." });
  }
  if (candle.provider !== expected.provider || candle.feed !== expected.feed) {
    issues.push({ code: "feed_mismatch", detail: "Candle provider or feed does not match the requested source." });
  }
  if (candle.feed === "iex" && candle.volumeScope !== "iex_only" && candle.provider === "alpaca") {
    issues.push({ code: "volume_scope_mismatch", detail: "IEX volume must be labeled iex_only." });
  }
  if (candle.feed === "sip" && candle.volumeScope === "iex_only") {
    issues.push({ code: "volume_scope_mismatch", detail: "SIP volume cannot be labeled iex_only." });
  }
  return issues;
}

export function validateQuote(
  quote: StockQuote,
  expected: { provider: StockProviderId; feed: StockFeedId },
  nowMs: number,
): StockDataIssue[] {
  const issues: StockDataIssue[] = [];
  if (quote.symbol.trim() === "") {
    issues.push({ code: "invalid_symbol", detail: "Quote symbol is empty." });
  }
  if (quote.bid !== null && !finitePositive(quote.bid)) {
    issues.push({ code: "invalid_bid", detail: "Bid must be a positive finite price when present." });
  }
  if (quote.ask !== null && !finitePositive(quote.ask)) {
    issues.push({ code: "invalid_ask", detail: "Ask must be a positive finite price when present." });
  }
  if (quote.bid !== null && quote.ask !== null && quote.ask < quote.bid) {
    issues.push({ code: "crossed_quote", detail: "Ask is below bid." });
  }
  if (quote.lastTradePrice !== null && !finitePositive(quote.lastTradePrice)) {
    issues.push({ code: "invalid_last", detail: "Last trade price must be a positive finite price when present." });
  }
  if (quote.bid === null || quote.ask === null) {
    issues.push({ code: "missing_quote_side", detail: "Bid or ask is missing. No price was invented." });
  }
  if (parseUtcTimestamp(quote.receivedAtUtc) === null) {
    issues.push({ code: "invalid_timestamp", detail: "Received timestamp is not a valid UTC instant." });
  }
  if (quote.providerTimestampUtc !== null && parseUtcTimestamp(quote.providerTimestampUtc) === null) {
    issues.push({ code: "invalid_timestamp", detail: "Provider timestamp is not a valid UTC instant." });
  }
  if (quote.provider !== expected.provider || quote.feed !== expected.feed) {
    issues.push({ code: "feed_mismatch", detail: "Quote provider or feed does not match the requested source." });
  }
  const freshness = quoteFreshness(quote.providerTimestampUtc, nowMs);
  if (freshness === "stale") {
    issues.push({ code: "stale_quote", detail: "Quote provider timestamp is older than the freshness limit." });
  }
  if (freshness === "unknown") {
    issues.push({ code: "unknown_freshness", detail: "Quote freshness cannot be determined from the provider timestamp." });
  }
  return issues;
}

export function findDuplicateCandles(candles: readonly StockCandle[]): StockDataIssue[] {
  const seen = new Set<string>();
  const issues: StockDataIssue[] = [];
  for (const candle of candles) {
    const key = `${candle.symbol}|${candle.timeframe}|${candle.timestampUtc}|${candle.provider}|${candle.feed}`;
    if (seen.has(key)) {
      issues.push({ code: "duplicate_candle", detail: `Duplicate candle ${key}.` });
    }
    seen.add(key);
  }
  return issues;
}

export function findMissingIntervals(candles: readonly StockCandle[], timeframe: StockTimeframe): StockDataIssue[] {
  const duration = timeframeDurationMs(timeframe);
  if (duration === null || candles.length < 2) {
    return [];
  }
  const ordered = [...candles].sort((left, right) => Date.parse(left.timestampUtc) - Date.parse(right.timestampUtc));
  const issues: StockDataIssue[] = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    const current = ordered[index];
    if (previous === undefined || current === undefined) {
      continue;
    }
    const previousMs = Date.parse(previous.timestampUtc);
    const currentMs = Date.parse(current.timestampUtc);
    const previousParts = newYorkParts(previousMs);
    const currentParts = newYorkParts(currentMs);
    if (previousParts === null || currentParts === null || previousParts.dateKey !== currentParts.dateKey) {
      continue;
    }
    const previousMinutes = previousParts.hour * 60 + previousParts.minute;
    const currentMinutes = currentParts.hour * 60 + currentParts.minute;
    const inRegular = previousMinutes >= 9 * 60 + 30 && currentMinutes < 16 * 60;
    if (!inRegular) {
      continue;
    }
    const expected = previousMs + duration;
    if (currentMs > expected) {
      issues.push({
        code: "missing_interval",
        detail: `Missing ${timeframe} candle after ${previous.timestampUtc} and before ${current.timestampUtc}. No candle was invented.`,
      });
    }
  }
  return issues;
}

export function rejectMixedFeeds(candles: readonly StockCandle[], feed: StockFeedId): StockDataIssue[] {
  return candles
    .filter((candle) => candle.feed !== feed)
    .map((candle) => ({
      code: "mixed_feed",
      detail: `Candle feed ${candle.feed} does not match requested feed ${feed}.`,
    }));
}
