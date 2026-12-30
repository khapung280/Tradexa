import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeTsla } from "../src/stocks/analyst/analyze.ts";
import { evaluateTslaEntries } from "../src/stocks/entry/engine.ts";
import { persistAnalysis, persistEntryResult } from "../src/stocks/entry/persist.ts";
import { fixtureNewsItem } from "../src/stocks/news/fixture.ts";
import { newYorkParts } from "../src/stocks/data/time.ts";
import { StockMarketStore } from "../src/stocks/storage/store.ts";
import type { StockCandle, StockQuote } from "../src/stocks/types/market.ts";

const RETRIEVED = "2026-12-18T21:00:00.000Z";

function candle(overrides: Partial<StockCandle> & Pick<StockCandle, "timestampUtc" | "timeframe" | "close">): StockCandle {
  const close = overrides.close;
  return {
    symbol: "TSLA",
    open: overrides.open ?? close,
    high: overrides.high ?? close,
    low: overrides.low ?? close,
    volume: 1000,
    provider: "fixture",
    feed: "iex",
    completion: "complete",
    retrievedAtUtc: RETRIEVED,
    timeliness: "historical",
    volumeScope: "fixture",
    ...overrides,
  };
}

function weekdayKeys(endDate: string, count: number): string[] {
  const keys: string[] = [];
  let ms = Date.parse(`${endDate}T17:00:00.000Z`);
  while (keys.length < count) {
    const parts = newYorkParts(ms);
    if (parts !== null && parts.weekday !== "Sat" && parts.weekday !== "Sun") {
      keys.push(parts.dateKey);
    }
    ms -= 24 * 60 * 60 * 1000;
  }
  return keys.reverse();
}

function dailySeries(closes: readonly number[], endDate = "2026-12-18"): StockCandle[] {
  const keys = weekdayKeys(endDate, closes.length);
  return closes.map((close, index) => candle({
    timestampUtc: `${keys[index]}T05:00:00.000Z`,
    timeframe: "1d",
    open: close,
    high: close + 1,
    low: close - 1,
    close,
  }));
}

function fiveMinute(slotUtc: string, values: { open: number; high: number; low: number; close: number; completion?: StockCandle["completion"] }): StockCandle {
  return candle({ timestampUtc: slotUtc, timeframe: "5m", volume: 1200, ...values });
}

function orbRange(): StockCandle[] {
  return [
    fiveMinute("2026-12-18T14:30:00.000Z", { open: 100, high: 101, low: 99, close: 100.5 }),
    fiveMinute("2026-12-18T14:35:00.000Z", { open: 100.5, high: 102, low: 100, close: 101.5 }),
    fiveMinute("2026-12-18T14:40:00.000Z", { open: 101.5, high: 101.8, low: 100.8, close: 101.2 }),
  ];
}

function signalOf(result: ReturnType<typeof evaluateTslaEntries>, setupType: string) {
  return result.signals.find((signal) => signal.setupType === setupType);
}

function bullFlagCloses(): number[] {
  const closes = Array.from({ length: 30 }, () => 100);
  closes[14] = 100;
  closes[24] = 111;
  closes[25] = 110;
  closes[26] = 110.5;
  closes[27] = 111;
  closes[28] = 110.2;
  closes[29] = 110.8;
  return closes;
}

describe("market analyst", () => {
  it("keeps daily and 5-minute indicators separate and reports missing news as unavailable", () => {
    const analysis = analyzeTsla({
      candles1d: dailySeries(Array.from({ length: 40 }, (_, index) => 100 + index * 0.2)),
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 102.2, low: 101, close: 101.8 }),
      ],
      nowMs: Date.parse("2026-12-18T15:00:00.000Z"),
      provider: "fixture",
      feed: "iex",
      news: null,
    });
    expect(analysis.dailyIndicators.timeframe).toBe("1d");
    expect(analysis.intradayIndicators.timeframe).toBe("5m");
    expect(analysis.dailyIndicators.vwap).toBeNull();
    expect(analysis.intradayIndicators.vwap).not.toBeNull();
    expect(analysis.news.status).toBe("unavailable");
    expect(analysis.news.earningsEvents).toEqual([]);
    expect(analysis.news.secFilings).toEqual([]);
    expect(analysis.missingInformation.some((line) => line.includes("unavailable"))).toBe(true);
    expect(analysis.volume.note).toContain("not consolidated");
    expect(analysis.note).toContain("not an entry signal");
    expect(analysis.feed).toBe("iex");
  });

  it("records contradictory news and technical evidence without inventing a score", () => {
    const analysis = analyzeTsla({
      candles1d: dailySeries(Array.from({ length: 60 }, (_, index) => 80 + index)),
      candles5m: orbRange(),
      nowMs: Date.parse("2026-12-18T21:05:00.000Z"),
      provider: "fixture",
      feed: "iex",
      news: [
        fixtureNewsItem({
          source: "fixture",
          sourceItemId: "bear-1",
          headline: "Tesla faces investigation",
          publishedAtUtc: "2026-12-18T13:00:00.000Z",
          retrievedAtUtc: RETRIEVED,
          url: "https://example.test/bear-1",
          category: "headline",
        }),
      ],
    });
    expect(analysis.news.status).toBe("available");
    expect(analysis.bearishEvidence.some((line) => line.includes("BEARISH"))).toBe(true);
    expect(analysis.conflictingEvidence.length).toBeGreaterThan(0);
    expect(JSON.stringify(analysis)).not.toMatch(/confidence|scorePercent/i);
  });

  it("reports earnings events and SEC filings with publication and retrieval timestamps", () => {
    const analysis = analyzeTsla({
      candles1d: dailySeries(Array.from({ length: 40 }, (_, index) => 100 + index * 0.2)),
      candles5m: orbRange(),
      nowMs: Date.parse("2026-12-18T21:05:00.000Z"),
      provider: "fixture",
      feed: "iex",
      news: [
        fixtureNewsItem({
          source: "fixture",
          sourceItemId: "earn-1",
          headline: "Tesla reports quarterly earnings",
          publishedAtUtc: "2026-12-18T12:00:00.000Z",
          retrievedAtUtc: RETRIEVED,
          url: "https://example.test/earn-1",
          category: "earnings",
        }),
        fixtureNewsItem({
          source: "fixture",
          sourceItemId: "sec-1",
          headline: "Tesla files Form 8-K",
          publishedAtUtc: "2026-12-18T12:30:00.000Z",
          retrievedAtUtc: RETRIEVED,
          url: "https://example.test/sec-1",
          category: "sec_filing",
        }),
      ],
    });
    expect(analysis.news.status).toBe("available");
    expect(analysis.news.earningsEvents).toHaveLength(1);
    expect(analysis.news.secFilings).toHaveLength(1);
    expect(analysis.news.earningsEvents[0]?.publishedAtUtc).toBe("2026-12-18T12:00:00.000Z");
    expect(analysis.news.secFilings[0]?.retrievedAtUtc).toBe(RETRIEVED);
    expect(analysis.news.items[0]?.classification).toBeDefined();
  });
});

describe("entry triggers", () => {
  const dailyNow = Date.parse("2026-12-18T21:05:00.000Z");
  const orbNow = Date.parse("2026-12-18T15:00:00.000Z");

  it("confirms an opening-range close trigger and rejects a wick or equal close", () => {
    const confirmed = evaluateTslaEntries({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
      ],
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      nowMs: orbNow,
      provider: "fixture",
      feed: "iex",
    });
    const match = signalOf(confirmed, "opening_range_breakout");
    expect(match?.status).toBe("CONFIRMED_BUY");
    expect(match?.triggerPrice).toBe(102.4);
    expect(match?.triggerCandleTimestampUtc).toBe("2026-12-18T14:45:00.000Z");
    expect(match?.orderAuthorized).toBe(false);
    expect(match?.feed).toBe("iex");

    const wick = evaluateTslaEntries({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102 }),
      ],
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      nowMs: orbNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(wick, "opening_range_breakout")?.status).toBe("WATCHING");
  });

  it("does not trigger from an incomplete candle or a future unfinished bar", () => {
    const incomplete = evaluateTslaEntries({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4, completion: "incomplete" }),
      ],
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      nowMs: Date.parse("2026-12-18T14:47:00.000Z"),
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(incomplete, "opening_range_breakout")?.status).toBe("WATCHING");
    expect(signalOf(incomplete, "opening_range_breakout")?.triggerCandleTimestampUtc).toBeNull();
  });

  it("confirms a 20-day close breakout and rejects an equal close", () => {
    const closes = Array.from({ length: 30 }, () => 100);
    closes[29] = 105;
    const hit = evaluateTslaEntries({
      candles5m: [],
      candles1d: dailySeries(closes),
      nowMs: dailyNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(hit, "breakout_20d")?.status).toBe("CONFIRMED_BUY");
    expect(signalOf(hit, "breakout_20d")?.triggerPrice).toBe(105);

    const equal = [...closes];
    equal[29] = 100;
    const miss = evaluateTslaEntries({
      candles5m: [],
      candles1d: dailySeries(equal),
      nowMs: dailyNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(miss, "breakout_20d")?.status).toBe("NO_SETUP");
  });

  it("keeps a detected bull flag WATCHING until a later close breaks the consolidation high", () => {
    const watching = evaluateTslaEntries({
      candles5m: [],
      candles1d: dailySeries(bullFlagCloses()),
      nowMs: dailyNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(watching, "bull_flag")?.status).toBe("WATCHING");
    expect(signalOf(watching, "bull_flag")?.direction).toBe("NONE");

    const confirmedCloses = [...bullFlagCloses(), 112];
    const confirmed = evaluateTslaEntries({
      candles5m: [],
      candles1d: dailySeries(confirmedCloses),
      nowMs: dailyNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(confirmed, "bull_flag")?.status).toBe("CONFIRMED_BUY");
    expect(signalOf(confirmed, "bull_flag")?.triggerPrice).toBe(112);
    expect(signalOf(confirmed, "bull_flag")?.triggerCandleTimestampUtc).toBe("2026-12-18T05:00:00.000Z");

    const equalCloses = [...bullFlagCloses(), 111];
    const equal = evaluateTslaEntries({
      candles5m: [],
      candles1d: dailySeries(equalCloses),
      nowMs: dailyNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(equal, "bull_flag")?.status).toBe("WATCHING");
  });

  it("confirms SMA20 reclaim and RSI bounce with the Phase 2 formulas", () => {
    const reclaimCloses = Array.from({ length: 30 }, () => 100);
    reclaimCloses[28] = 90;
    reclaimCloses[29] = 110;
    const reclaim = evaluateTslaEntries({
      candles5m: [],
      candles1d: dailySeries(reclaimCloses),
      nowMs: dailyNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(reclaim, "ma20_reclaim")?.status).toBe("CONFIRMED_BUY");
    expect(signalOf(reclaim, "ma20_reclaim")?.triggerConditions.some((line) => line.includes("simple moving average"))).toBe(true);

    const bounceCloses = Array.from({ length: 30 }, (_, index) => 100 - index);
    bounceCloses[29] = (bounceCloses[28] ?? 0) + 1;
    const bounce = evaluateTslaEntries({
      candles5m: [],
      candles1d: dailySeries(bounceCloses),
      nowMs: dailyNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(bounce, "rsi_oversold_bounce")?.status).toBe("CONFIRMED_BUY");
    expect(signalOf(bounce, "rsi_oversold_bounce")?.triggerConditions.some((line) => line.includes("below 30"))).toBe(true);
  });

  it("rejects an incomplete daily breakout candle and blocks missing daily history", () => {
    const closes = Array.from({ length: 30 }, () => 100);
    closes[29] = 105;
    const incompleteDaily = dailySeries(closes);
    const last = incompleteDaily[29];
    if (last === undefined) {
      throw new Error("fixture daily candle missing");
    }
    incompleteDaily[29] = { ...last, completion: "incomplete" };
    const incomplete = evaluateTslaEntries({
      candles5m: [],
      candles1d: incompleteDaily,
      nowMs: dailyNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(incomplete, "breakout_20d")?.status).not.toBe("CONFIRMED_BUY");
    expect(signalOf(incomplete, "breakout_20d")?.triggerCandleTimestampUtc).toBeNull();

    const missing = evaluateTslaEntries({
      candles5m: [],
      candles1d: dailySeries(Array.from({ length: 10 }, () => 100)),
      nowMs: dailyNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(missing, "breakout_20d")?.status).toBe("BLOCKED_BY_DATA");
    expect(signalOf(missing, "bull_flag")?.status).toBe("BLOCKED_BY_DATA");
  });

  it("blocks a trigger when the supplied quote is stale and rejects SIP", () => {
    const staleQuote: StockQuote = {
      symbol: "TSLA",
      bid: 102.3,
      ask: 102.5,
      lastTradePrice: 102.4,
      providerTimestampUtc: "2026-12-18T14:00:00.000Z",
      receivedAtUtc: "2026-12-18T15:00:00.000Z",
      feed: "iex",
      provider: "fixture",
      freshness: "stale",
      timeliness: "real_time",
    };
    const stale = evaluateTslaEntries({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
      ],
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      nowMs: orbNow,
      provider: "fixture",
      feed: "iex",
      quote: staleQuote,
    });
    expect(signalOf(stale, "opening_range_breakout")?.status).toBe("BLOCKED_BY_DATA");

    const sip = evaluateTslaEntries({
      candles5m: orbRange(),
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      nowMs: orbNow,
      provider: "fixture",
      feed: "sip",
    });
    expect(sip.signals.some((signal) => signal.status === "BLOCKED_BY_DATA" || signal.feed === "sip")).toBe(true);
    expect(sip.signals.every((signal) => signal.status !== "CONFIRMED_BUY")).toBe(true);
  });

  it("invalidates and expires opening-range signals and stores one ID per trigger candle", () => {
    const invalidated = evaluateTslaEntries({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.4, high: 102.5, low: 101, close: 101.5 }),
      ],
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      nowMs: orbNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(invalidated, "opening_range_breakout")?.status).toBe("INVALIDATED");

    const expired = evaluateTslaEntries({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
      ],
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      nowMs: Date.parse("2026-12-18T21:05:00.000Z"),
      provider: "fixture",
      feed: "iex",
    });
    expect(signalOf(expired, "opening_range_breakout")?.status).toBe("EXPIRED");

    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-entry-"));
    const store = new StockMarketStore(join(dir, "tradexa-stocks.db"));
    const firstPass = evaluateTslaEntries({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
      ],
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      nowMs: orbNow,
      provider: "fixture",
      feed: "iex",
    });
    const analysis = analyzeTsla({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
      ],
      candles1d: dailySeries(Array.from({ length: 30 }, () => 100)),
      nowMs: orbNow,
      provider: "fixture",
      feed: "iex",
    });
    expect(persistAnalysis(store, analysis)).toBe("inserted");
    expect(persistAnalysis(store, analysis)).toBe("duplicate");
    const first = persistEntryResult(store, firstPass);
    const second = persistEntryResult(store, firstPass);
    expect(first.signalsInserted).toBeGreaterThan(0);
    expect(second.signalsDuplicate).toBe(first.signalsInserted);
    expect(store.readSignals("TSLA").filter((signal) => signal.setupType === "opening_range_breakout")).toHaveLength(1);
    store.close();
  });
});
