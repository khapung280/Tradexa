import type { StockCandle, StockFeedId, StockProviderId, StockQuote } from "../types/market.js";
import { quoteFreshness } from "../validation/records.js";
import { completedTslaCandles } from "./candles.js";
import { applyDailyLifecycle, detectDailySetups } from "./daily.js";
import { detectOpeningRangeBreakout } from "./orb.js";
import type { StockScanResult, StockSetupObservation } from "./types.js";

export function scanTsla(input: {
  candles5m: readonly StockCandle[];
  candles1d: readonly StockCandle[];
  nowMs: number;
  provider: StockProviderId;
  feed: StockFeedId;
  quote?: StockQuote | null;
}): StockScanResult {
  const scannedAtUtc = new Date(input.nowMs).toISOString();
  const five = completedTslaCandles(input.candles5m, {
    timeframe: "5m",
    provider: input.provider,
    feed: input.feed,
    nowMs: input.nowMs,
  });
  const daily = completedTslaCandles(input.candles1d, {
    timeframe: "1d",
    provider: input.provider,
    feed: input.feed,
    nowMs: input.nowMs,
  });
  const issues = [...five.issues, ...daily.issues];
  const observations: StockSetupObservation[] = [];
  if (input.feed === "iex" && five.issues.every((issue) => issue.code !== "feed_rejected" && issue.code !== "mixed_feed")) {
    const orb = detectOpeningRangeBreakout({
      candles: five.candles,
      nowMs: input.nowMs,
      detectedAtUtc: scannedAtUtc,
    });
    issues.push(...orb.issues);
    if (orb.observation !== null) {
      observations.push(withFreshness(orb.observation, input.quote ?? null, input.nowMs));
    }
  }
  if (input.feed === "iex" && daily.issues.every((issue) => issue.code !== "feed_rejected" && issue.code !== "mixed_feed")) {
    const dailyResult = detectDailySetups({ candles: daily.candles, detectedAtUtc: scannedAtUtc });
    issues.push(...dailyResult.issues);
    for (const observation of dailyResult.observations) {
      observations.push(withFreshness(applyDailyLifecycle(observation, daily.candles), input.quote ?? null, input.nowMs));
    }
  }
  return {
    symbol: "TSLA",
    scannedAtUtc,
    provider: input.provider,
    feed: input.feed,
    observations,
    issues,
    note: "A scanner match is not a trade recommendation.",
  };
}

function withFreshness(observation: StockSetupObservation, quote: StockQuote | null, nowMs: number): StockSetupObservation {
  if (quote === null) {
    return observation;
  }
  return {
    ...observation,
    freshness: quoteFreshness(quote.providerTimestampUtc, nowMs),
  };
}
