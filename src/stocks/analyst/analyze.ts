import { atr, ema, macd, rsi } from "../../analysis/indicators.js";
import { stockSession } from "../data/session.js";
import { TSLA_INSTRUMENT } from "../instruments/catalog.js";
import type { StockNewsItem } from "../news/types.js";
import { completedTslaCandles, isRegularSessionTimestamp, newYorkDateKey, sessionSlotMinutes } from "../scanner/candles.js";
import type { StockCandle, StockFeedId, StockProviderId, StockQuote } from "../types/market.js";
import { quoteFreshness } from "../validation/records.js";
import type {
  IndicatorSnapshot,
  MarketBias,
  NewsContext,
  PriceStructure,
  StockMarketAnalysis,
  VolumeAssessment,
} from "./types.js";

export function analyzeTsla(input: {
  candles1d: readonly StockCandle[];
  candles5m: readonly StockCandle[];
  nowMs: number;
  provider: StockProviderId;
  feed: StockFeedId;
  quote?: StockQuote | null;
  news?: readonly StockNewsItem[] | null;
}): StockMarketAnalysis {
  const analyzedAtUtc = new Date(input.nowMs).toISOString();
  const session = stockSession(TSLA_INSTRUMENT, input.nowMs);
  const daily = completedTslaCandles(input.candles1d, {
    timeframe: "1d",
    provider: input.provider,
    feed: input.feed,
    nowMs: input.nowMs,
  });
  const five = completedTslaCandles(input.candles5m, {
    timeframe: "5m",
    provider: input.provider,
    feed: input.feed,
    nowMs: input.nowMs,
  });
  const missing: string[] = [];
  if (input.feed !== "iex") {
    missing.push("Feed is not IEX. Analysis does not switch feeds.");
  }
  if (daily.candles.length < 30) {
    missing.push(`Daily analysis needs 30 completed daily candles. ${daily.candles.length} were available.`);
  }
  if (five.candles.length === 0) {
    missing.push("No completed 5-minute candles were available.");
  }
  const dailyIndicators = snapshot("1d", daily.candles, null);
  const sessionDate = newYorkDateKey(analyzedAtUtc);
  const sessionFive = five.candles.filter((candle) => newYorkDateKey(candle.timestampUtc) === sessionDate && isRegularSessionTimestamp(candle.timestampUtc));
  const intradayIndicators = snapshot("5m", five.candles, sessionFive);
  if (dailyIndicators.ema20 === null) {
    missing.push("EMA 20 is unavailable because fewer than 20 completed daily candles were supplied.");
  }
  if (dailyIndicators.ema50 === null) {
    missing.push("EMA 50 is unavailable because fewer than 50 completed daily candles were supplied.");
  }
  if (dailyIndicators.ema200 === null) {
    missing.push("EMA 200 is unavailable because fewer than 200 completed daily candles were supplied.");
  }
  if (intradayIndicators.vwap === null) {
    missing.push(intradayIndicators.vwapNote);
  }
  const structure = priceStructure(daily.candles, five.candles, sessionDate);
  const volume = assessVolume(daily.candles);
  const news = newsContext(input.news);
  if (news.status === "unavailable") {
    missing.push(news.note);
  }
  const freshness = input.quote == null
    ? "historical"
    : quoteFreshness(input.quote.providerTimestampUtc, input.nowMs);
  if (input.quote != null && freshness !== "fresh") {
    missing.push("A supplied quote is not fresh.");
  }
  const bullish: string[] = [];
  const bearish: string[] = [];
  const conflicting: string[] = [];
  const latestDaily = daily.candles[daily.candles.length - 1];
  if (latestDaily !== undefined && dailyIndicators.ema20 !== null && dailyIndicators.ema50 !== null) {
    if (latestDaily.close > dailyIndicators.ema20 && dailyIndicators.ema20 > dailyIndicators.ema50) {
      bullish.push("Daily close is above EMA 20 and EMA 20 is above EMA 50.");
    }
    if (latestDaily.close < dailyIndicators.ema20 && dailyIndicators.ema20 < dailyIndicators.ema50) {
      bearish.push("Daily close is below EMA 20 and EMA 20 is below EMA 50.");
    }
  }
  if (dailyIndicators.rsi14 !== null && dailyIndicators.rsi14 < 30) {
    bullish.push("Daily RSI 14 is below 30.");
  }
  if (dailyIndicators.rsi14 !== null && dailyIndicators.rsi14 > 70) {
    bearish.push("Daily RSI 14 is above 70.");
  }
  if (dailyIndicators.macdHistogram !== null && dailyIndicators.macdHistogram > 1e-12) {
    bullish.push("Daily MACD histogram is positive.");
  }
  if (dailyIndicators.macdHistogram !== null && dailyIndicators.macdHistogram < -1e-12) {
    bearish.push("Daily MACD histogram is negative.");
  }
  const structureLabel = swingStructure(structure);
  if (structureLabel === "higher_high_higher_low") {
    bullish.push("Recent daily swing points show higher highs and higher lows.");
  }
  if (structureLabel === "lower_high_lower_low") {
    bearish.push("Recent daily swing points show lower highs and lower lows.");
  }
  for (const item of news.items) {
    if (item.classification === "BULLISH") {
      bullish.push(`News classified BULLISH: ${item.headline}`);
    }
    if (item.classification === "BEARISH") {
      bearish.push(`News classified BEARISH: ${item.headline}`);
    }
  }
  if (bullish.length > 0 && bearish.length > 0) {
    conflicting.push("Bullish and bearish evidence are both present.");
  }
  const bias = marketBias({
    feed: input.feed,
    dailyCount: daily.candles.length,
    ema20: dailyIndicators.ema20,
    ema50: dailyIndicators.ema50,
    close: latestDaily?.close ?? null,
    structure: structureLabel,
    freshness,
    quoteProvided: input.quote != null,
  });
  return {
    analysisId: `TSLA|analysis|${analyzedAtUtc}|${input.provider}|${input.feed}`,
    symbol: "TSLA",
    analyzedAtUtc,
    provider: input.provider,
    feed: input.feed,
    freshness,
    timeliness: latestDaily?.timeliness ?? "historical",
    session: session.state,
    trend: {
      shortTerm: shortTermTrend(five.candles, intradayIndicators),
      longTerm: longTermTrend(latestDaily?.close ?? null, dailyIndicators),
      structure: structureLabel,
      movingAverageAlignment: alignment(dailyIndicators),
    },
    dailyIndicators,
    intradayIndicators,
    priceStructure: structure,
    volume,
    news,
    bullishEvidence: bullish,
    bearishEvidence: bearish,
    conflictingEvidence: conflicting,
    missingInformation: missing,
    marketBias: bias,
    note: "Market bias is contextual information, not an entry signal.",
  };
}

function snapshot(timeframe: "1d" | "5m", candles: readonly StockCandle[], vwapCandles: readonly StockCandle[] | null): IndicatorSnapshot {
  const closes = candles.map((candle) => candle.close);
  const ema20 = lastNumber(ema(closes, 20));
  const ema50 = lastNumber(ema(closes, 50));
  const ema200 = lastNumber(ema(closes, 200));
  const rsi14 = lastNumber(rsi(closes, 14));
  const macdPoints = closes.length === 0 ? [] : macd(closes, 12, 26, 9);
  const lastMacd = macdPoints[macdPoints.length - 1];
  const atr14 = lastNumber(atr(candles.map((candle) => ({ high: candle.high, low: candle.low, close: candle.close })), 14));
  const vwap = vwapCandles === null ? null : sessionVwap(vwapCandles);
  return {
    timeframe,
    asOfCandleUtc: candles[candles.length - 1]?.timestampUtc ?? null,
    ema20,
    ema50,
    ema200,
    rsi14,
    macd: lastMacd?.macd ?? null,
    macdSignal: lastMacd?.signal ?? null,
    macdHistogram: lastMacd?.histogram ?? null,
    atr14,
    vwap: timeframe === "5m" ? vwap : null,
    vwapNote: timeframe === "1d"
      ? "VWAP is not calculated on daily candles."
      : vwap === null
        ? "Session VWAP is unavailable because completed regular-session 5-minute volume is missing or zero."
        : "Session VWAP uses completed regular-session 5-minute candles and IEX-only or fixture volume.",
  };
}

function sessionVwap(candles: readonly StockCandle[]): number | null {
  let weighted = 0;
  let volume = 0;
  for (const candle of candles) {
    if (!(candle.volume > 0)) {
      continue;
    }
    const typical = (candle.high + candle.low + candle.close) / 3;
    weighted += typical * candle.volume;
    volume += candle.volume;
  }
  return volume > 0 ? weighted / volume : null;
}

function priceStructure(
  daily: readonly StockCandle[],
  five: readonly StockCandle[],
  sessionDate: string | null,
): PriceStructure {
  const swingHighs = swings(daily, "high");
  const swingLows = swings(daily, "low");
  const previousDaily = daily.length >= 2 ? daily[daily.length - 2] : undefined;
  const sessionBars = five.filter((candle) => newYorkDateKey(candle.timestampUtc) === sessionDate && isRegularSessionTimestamp(candle.timestampUtc));
  const rangeSlots = new Set([9 * 60 + 30, 9 * 60 + 35, 9 * 60 + 40]);
  const opening = sessionBars.filter((candle) => {
    const slot = sessionSlotMinutes(candle.timestampUtc);
    return slot !== null && rangeSlots.has(slot);
  });
  const openingRangeHigh = opening.length === 3 ? Math.max(...opening.map((candle) => candle.high)) : null;
  const openingRangeLow = opening.length === 3 ? Math.min(...opening.map((candle) => candle.low)) : null;
  const latest = daily[daily.length - 1];
  const prior20 = daily.slice(-21, -1);
  return {
    support: swingLows[swingLows.length - 1]?.price ?? previousDaily?.low ?? null,
    resistance: swingHighs[swingHighs.length - 1]?.price ?? previousDaily?.high ?? null,
    previousSessionHigh: previousDaily?.high ?? null,
    previousSessionLow: previousDaily?.low ?? null,
    openingRangeHigh,
    openingRangeLow,
    swingHighs,
    swingLows,
    breakoutLevels: {
      ...(prior20.length === 20 ? { previous20DayClosingHigh: Math.max(...prior20.map((candle) => candle.close)) } : {}),
      ...(openingRangeHigh === null ? {} : { openingRangeHigh }),
      ...(latest === undefined ? {} : { latestDailyClose: latest.close }),
    },
  };
}

function swings(candles: readonly StockCandle[], field: "high" | "low"): { timestampUtc: string; price: number }[] {
  const points: { timestampUtc: string; price: number }[] = [];
  for (let index = 1; index < candles.length - 1; index += 1) {
    const previous = candles[index - 1];
    const current = candles[index];
    const next = candles[index + 1];
    if (previous === undefined || current === undefined || next === undefined) {
      continue;
    }
    if (field === "high" && current.high > previous.high && current.high > next.high) {
      points.push({ timestampUtc: current.timestampUtc, price: current.high });
    }
    if (field === "low" && current.low < previous.low && current.low < next.low) {
      points.push({ timestampUtc: current.timestampUtc, price: current.low });
    }
  }
  return points;
}

function swingStructure(structure: PriceStructure): string {
  const highs = structure.swingHighs;
  const lows = structure.swingLows;
  const lastHigh = highs[highs.length - 1];
  const prevHigh = highs[highs.length - 2];
  const lastLow = lows[lows.length - 1];
  const prevLow = lows[lows.length - 2];
  if (lastHigh === undefined || prevHigh === undefined || lastLow === undefined || prevLow === undefined) {
    return "insufficient_swings";
  }
  if (lastHigh.price > prevHigh.price && lastLow.price > prevLow.price) {
    return "higher_high_higher_low";
  }
  if (lastHigh.price < prevHigh.price && lastLow.price < prevLow.price) {
    return "lower_high_lower_low";
  }
  return "mixed";
}

function assessVolume(daily: readonly StockCandle[]): VolumeAssessment {
  const latest = daily[daily.length - 1];
  if (latest === undefined) {
    return {
      scope: "unavailable",
      latestVolume: null,
      averageVolume: null,
      comparison: "unavailable",
      note: "Volume is unavailable. Missing volume is not used as confirmation.",
    };
  }
  const scope = latest.volumeScope === "iex_only" ? "iex_only" : latest.volumeScope === "fixture" ? "fixture" : "unavailable";
  const window = daily.slice(-21, -1);
  if (window.length < 20) {
    return {
      scope,
      latestVolume: latest.volume,
      averageVolume: null,
      comparison: "unavailable",
      note: "Historical volume is insufficient. IEX volume is not consolidated US market volume.",
    };
  }
  const average = window.reduce((sum, candle) => sum + candle.volume, 0) / window.length;
  return {
    scope,
    latestVolume: latest.volume,
    averageVolume: average,
    comparison: latest.volume > average ? "above_average" : "below_average",
    note: scope === "iex_only"
      ? "Volume comparison uses IEX-only volume. It is not complete consolidated market volume."
      : "Volume comparison uses fixture volume and is not consolidated US market volume.",
  };
}

function newsContext(news: readonly StockNewsItem[] | null | undefined): NewsContext {
  if (news === undefined || news === null || news.length === 0) {
    return {
      status: "unavailable",
      items: [],
      earningsEvents: [],
      secFilings: [],
      note: "News records are unavailable. Missing news is not treated as neutral.",
    };
  }
  const items = news.map((item) => ({
    headline: item.headline,
    source: item.source,
    category: item.category,
    classification: item.classification,
    publishedAtUtc: item.publishedAtUtc,
    retrievedAtUtc: item.retrievedAtUtc,
    url: item.url,
  }));
  return {
    status: "available",
    items,
    earningsEvents: items.filter((item) => item.category === "earnings" || item.category === "earnings_calendar"),
    secFilings: items.filter((item) => item.category === "sec_filing"),
    note: "News classification is context, not a trading signal.",
  };
}

function marketBias(input: {
  feed: StockFeedId;
  dailyCount: number;
  ema20: number | null;
  ema50: number | null;
  close: number | null;
  structure: string;
  freshness: string;
  quoteProvided: boolean;
}): MarketBias {
  if (input.feed !== "iex" || input.dailyCount < 30 || input.ema20 === null || input.ema50 === null || input.close === null) {
    return "UNCONFIRMED";
  }
  if (input.quoteProvided && input.freshness !== "fresh") {
    return "UNCONFIRMED";
  }
  if (input.close > input.ema20 && input.ema20 > input.ema50 && input.structure === "higher_high_higher_low") {
    return "BULLISH";
  }
  if (input.close < input.ema20 && input.ema20 < input.ema50 && input.structure === "lower_high_lower_low") {
    return "BEARISH";
  }
  return "NEUTRAL";
}

function lastNumber(values: readonly (number | null)[]): number | null {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = values[index];
    if (value !== undefined && value !== null) {
      return value;
    }
  }
  return null;
}

function shortTermTrend(candles: readonly StockCandle[], indicators: IndicatorSnapshot): string {
  const latest = candles[candles.length - 1];
  if (latest === undefined || indicators.ema20 === null) {
    return "unavailable";
  }
  if (latest.close > indicators.ema20) {
    return "5-minute close is above 5-minute EMA 20.";
  }
  if (latest.close < indicators.ema20) {
    return "5-minute close is below 5-minute EMA 20.";
  }
  return "5-minute close equals 5-minute EMA 20.";
}

function longTermTrend(close: number | null, indicators: IndicatorSnapshot): string {
  if (close === null || indicators.ema50 === null) {
    return "unavailable";
  }
  if (indicators.ema200 !== null) {
    if (close > indicators.ema50 && indicators.ema50 > indicators.ema200) {
      return "Daily close is above EMA 50 and EMA 50 is above EMA 200.";
    }
    if (close < indicators.ema50 && indicators.ema50 < indicators.ema200) {
      return "Daily close is below EMA 50 and EMA 50 is below EMA 200.";
    }
  }
  return close > indicators.ema50 ? "Daily close is above EMA 50." : "Daily close is at or below EMA 50.";
}

function alignment(indicators: IndicatorSnapshot): string {
  if (indicators.ema20 === null || indicators.ema50 === null) {
    return "unavailable";
  }
  if (indicators.ema200 !== null) {
    if (indicators.ema20 > indicators.ema50 && indicators.ema50 > indicators.ema200) {
      return "EMA 20 > EMA 50 > EMA 200";
    }
    if (indicators.ema20 < indicators.ema50 && indicators.ema50 < indicators.ema200) {
      return "EMA 20 < EMA 50 < EMA 200";
    }
  }
  if (indicators.ema20 > indicators.ema50) {
    return "EMA 20 > EMA 50";
  }
  if (indicators.ema20 < indicators.ema50) {
    return "EMA 20 < EMA 50";
  }
  return "EMA 20 equals EMA 50";
}
