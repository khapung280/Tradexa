import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newYorkParts } from "../src/stocks/data/time.ts";
import { persistScan } from "../src/stocks/scanner/persist.ts";
import { scanTsla } from "../src/stocks/scanner/scan.ts";
import { smaAt, wilderRsi } from "../src/stocks/scanner/indicators.ts";
import { classifyNews } from "../src/stocks/news/classify.ts";
import { fixtureNewsItem } from "../src/stocks/news/fixture.ts";
import { collectTslaNews, persistNews } from "../src/stocks/news/monitor.ts";
import { dedupeNews, parseAlpacaNews, parseRssItems, parseSecAtom } from "../src/stocks/news/parse.ts";
import { StockMarketStore } from "../src/stocks/storage/store.ts";
import type { StockCandle } from "../src/stocks/types/market.ts";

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
    high: close,
    low: close,
    close,
  }));
}

function fiveMinute(slotUtc: string, values: { open: number; high: number; low: number; close: number; completion?: StockCandle["completion"] }): StockCandle {
  return candle({
    timestampUtc: slotUtc,
    timeframe: "5m",
    ...values,
  });
}

function orbRange(): StockCandle[] {
  return [
    fiveMinute("2026-12-18T14:30:00.000Z", { open: 100, high: 101, low: 99, close: 100.5 }),
    fiveMinute("2026-12-18T14:35:00.000Z", { open: 100.5, high: 102, low: 100, close: 101.5 }),
    fiveMinute("2026-12-18T14:40:00.000Z", { open: 101.5, high: 101.8, low: 100.8, close: 101.2 }),
  ];
}

describe("scanner indicators", () => {
  it("computes SMA and Wilder RSI on completed closes", () => {
    expect(smaAt([1, 2, 3, 4, 5], 3, 4)).toBe(4);
    const rising = Array.from({ length: 16 }, (_, index) => index + 1);
    const rsi = wilderRsi(rising, 14);
    expect(rsi[14]).toBe(100);
    expect(rsi[13]).toBeNull();
  });
});

describe("opening range breakout", () => {
  it("detects the first completed close above the 15-minute range and ignores a wick", () => {
    const nowMs = Date.parse("2026-12-18T15:00:00.000Z");
    const wickOnly = scanTsla({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 101.9 }),
      ],
      candles1d: [],
      nowMs,
      provider: "fixture",
      feed: "iex",
    });
    expect(wickOnly.observations.find((item) => item.setupType === "opening_range_breakout")?.lifecycle).toBe("WATCHING");
    expect(wickOnly.issues.some((issue) => issue.code === "wick_not_trigger")).toBe(true);

    const breakout = scanTsla({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
      ],
      candles1d: [],
      nowMs,
      provider: "fixture",
      feed: "iex",
    });
    const match = breakout.observations.find((item) => item.setupType === "opening_range_breakout");
    expect(match?.lifecycle).toBe("DETECTED");
    expect(match?.priceLevels.rangeHigh).toBe(102);
    expect(match?.priceLevels.rangeLow).toBe(99);
    expect(match?.candleTimestampUtc).toBe("2026-12-18T14:45:00.000Z");
    expect(match?.feed).toBe("iex");
    expect(match?.volumeScope).toBe("fixture");
    expect(match?.note).toContain("not a trade recommendation");
    expect(JSON.stringify(match)).not.toMatch(/BUY|SELL/);

    const invalidated = scanTsla({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
        fiveMinute("2026-12-18T14:50:00.000Z", { open: 102.4, high: 102.5, low: 101, close: 101.5 }),
      ],
      candles1d: [],
      nowMs: Date.parse("2026-12-18T15:00:00.000Z"),
      provider: "fixture",
      feed: "iex",
    });
    expect(invalidated.observations.find((item) => item.setupType === "opening_range_breakout")?.lifecycle).toBe("INVALIDATED");

    const expired = scanTsla({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
      ],
      candles1d: [],
      nowMs: Date.parse("2026-12-18T21:05:00.000Z"),
      provider: "fixture",
      feed: "iex",
    });
    expect(expired.observations.find((item) => item.setupType === "opening_range_breakout")?.lifecycle).toBe("EXPIRED");
  });

  it("rejects incomplete candles, missing range bars, holidays, and a SIP feed", () => {
    const incomplete = scanTsla({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101, high: 103, low: 101, close: 102.5, completion: "incomplete" }),
      ],
      candles1d: [],
      nowMs: Date.parse("2026-12-18T14:47:00.000Z"),
      provider: "fixture",
      feed: "iex",
    });
    expect(incomplete.issues.some((issue) => issue.code === "incomplete_candle")).toBe(true);
    expect(incomplete.observations.find((item) => item.setupType === "opening_range_breakout")?.lifecycle).toBe("WATCHING");

    const missing = scanTsla({
      candles5m: [
        fiveMinute("2026-12-18T14:30:00.000Z", { open: 100, high: 101, low: 99, close: 100.5 }),
        fiveMinute("2026-12-18T14:40:00.000Z", { open: 101.5, high: 101.8, low: 100.8, close: 101.2 }),
      ],
      candles1d: [],
      nowMs: Date.parse("2026-12-18T15:00:00.000Z"),
      provider: "fixture",
      feed: "iex",
    });
    expect(missing.issues.some((issue) => issue.code === "missing_candle")).toBe(true);
    expect(missing.observations).toEqual([]);

    const holiday = scanTsla({
      candles5m: [],
      candles1d: [],
      nowMs: Date.parse("2026-12-25T15:00:00.000Z"),
      provider: "fixture",
      feed: "iex",
    });
    expect(holiday.issues.some((issue) => issue.code === "session_closed")).toBe(true);

    const sip = scanTsla({
      candles5m: orbRange(),
      candles1d: [],
      nowMs: Date.parse("2026-12-18T15:00:00.000Z"),
      provider: "fixture",
      feed: "sip",
    });
    expect(sip.issues.some((issue) => issue.code === "feed_rejected")).toBe(true);
    expect(sip.observations).toEqual([]);
  });

  it("uses New York session slots for the opening range", () => {
    expect(newYorkParts(Date.parse("2026-12-18T14:30:00.000Z"))).toMatchObject({
      dateKey: "2026-12-18",
      hour: 9,
      minute: 30,
    });
  });
});

describe("daily setup detectors", () => {
  const nowMs = Date.parse("2026-12-18T21:05:00.000Z");

  it("detects a 20-day closing-high breakout and rejects an equal close", () => {
    const closes = Array.from({ length: 30 }, () => 100);
    closes[29] = 105;
    const hit = scanTsla({ candles5m: [], candles1d: dailySeries(closes), nowMs, provider: "fixture", feed: "iex" });
    const match = hit.observations.find((item) => item.setupType === "breakout_20d");
    expect(match?.priceLevels.referenceHigh).toBe(100);
    expect(match?.priceLevels.breakoutClose).toBe(105);
    expect(match?.lifecycle).toBe("DETECTED");

    const equal = [...closes];
    equal[29] = 100;
    const miss = scanTsla({ candles5m: [], candles1d: dailySeries(equal), nowMs, provider: "fixture", feed: "iex" });
    expect(miss.observations.some((item) => item.setupType === "breakout_20d")).toBe(false);
  });

  it("detects a bull flag from the documented close calculations", () => {
    const closes = Array.from({ length: 30 }, () => 100);
    closes[14] = 100;
    closes[24] = 111;
    closes[25] = 110;
    closes[26] = 110.5;
    closes[27] = 111;
    closes[28] = 110.2;
    closes[29] = 110.8;
    const hit = scanTsla({ candles5m: [], candles1d: dailySeries(closes), nowMs, provider: "fixture", feed: "iex" });
    const match = hit.observations.find((item) => item.setupType === "bull_flag");
    expect(match?.priceLevels.runPct).toBeGreaterThan(10);
    expect(match?.priceLevels.range5Pct).toBeLessThan(5);

    const boundary = [...closes];
    boundary[24] = 109;
    const miss = scanTsla({ candles5m: [], candles1d: dailySeries(boundary), nowMs, provider: "fixture", feed: "iex" });
    expect(miss.observations.some((item) => item.setupType === "bull_flag")).toBe(false);
  });

  it("detects an SMA20 reclaim and does not treat an EMA as the formula", () => {
    const closes = Array.from({ length: 30 }, () => 100);
    closes[28] = 90;
    closes[29] = 110;
    const hit = scanTsla({ candles5m: [], candles1d: dailySeries(closes), nowMs, provider: "fixture", feed: "iex" });
    const match = hit.observations.find((item) => item.setupType === "ma20_reclaim");
    expect(match?.conditionsMet.some((line) => line.includes("simple moving average"))).toBe(true);
    expect(match?.priceLevels.previousClose).toBe(90);
    expect(match?.priceLevels.latestClose).toBe(110);
    expect(match?.priceLevels.latestSma20).toBe(smaAt(closes, 20, 29));
  });

  it("detects an RSI oversold bounce and records both RSI readings", () => {
    const closes = Array.from({ length: 30 }, (_, index) => 100 - index);
    closes[29] = (closes[28] ?? 0) + 1;
    const series = wilderRsi(closes, 14);
    expect(series[28]).toBeLessThan(30);
    const hit = scanTsla({ candles5m: [], candles1d: dailySeries(closes), nowMs, provider: "fixture", feed: "iex" });
    const match = hit.observations.find((item) => item.setupType === "rsi_oversold_bounce");
    expect(match?.priceLevels.previousRsi).toBe(series[28]);
    expect(match?.priceLevels.latestRsi).toBe(series[29]);
    expect(match?.conditionsMet.some((line) => line.includes("Wilder"))).toBe(true);
  });

  it("does not invent missing daily history", () => {
    const short = scanTsla({
      candles5m: [],
      candles1d: dailySeries(Array.from({ length: 10 }, () => 100)),
      nowMs,
      provider: "fixture",
      feed: "iex",
    });
    expect(short.issues.some((issue) => issue.code === "insufficient_history")).toBe(true);
    expect(short.observations.filter((item) => item.setupType !== "opening_range_breakout")).toEqual([]);
  });
});

describe("news monitor", () => {
  it("parses attributed headlines and filings without inventing times", () => {
    const rss = parseRssItems(
      `<rss><channel><item><title>Tesla announces record deliveries</title><link>https://ir.tesla.com/example</link><guid>ir-1</guid><pubDate>Fri, 18 Dec 2026 13:00:00 GMT</pubDate></item><item><title>No time item</title><link>https://ir.tesla.com/no-time</link><guid>ir-2</guid></item></channel></rss>`,
      { source: "Tesla Investor Relations", category: "investor_relations", retrievedAtUtc: RETRIEVED },
    );
    expect(rss[0]?.publishedAtUtc).toBe("2026-12-18T13:00:00.000Z");
    expect(rss[0]?.classification).toBe("BULLISH");
    expect(rss[1]?.publishedAtUtc).toBeNull();
    const sec = parseSecAtom(
      `<feed><entry><title>8-K</title><updated>2026-12-18T16:00:00-05:00</updated><link href="https://www.sec.gov/Archives/edgar/data/1318605/example.htm"/><accession-number>0001318605-26-000001</accession-number><filing-type>8-K</filing-type><items-desc>Item 2.02 Results of Operations and Financial Condition</items-desc></entry></feed>`,
      RETRIEVED,
    );
    expect(sec[0]?.category).toBe("earnings");
    expect(sec[0]?.source).toBe("SEC EDGAR");
    expect(sec[0]?.publishedAtUtc).toBe("2026-12-18T21:00:00.000Z");
    const alpaca = parseAlpacaNews({
      news: [{ id: 9, headline: "Tesla faces investigation", url: "https://example.test/tsla", created_at: "2026-12-18T12:00:00Z", symbols: ["TSLA"], source: "benzinga" }],
    }, RETRIEVED);
    expect(alpaca[0]?.classification).toBe("BEARISH");
    expect(dedupeNews([...rss, ...rss])).toHaveLength(2);
  });

  it("explains classification and does not treat it as a signal", () => {
    const mixed = classifyNews({ headline: "Tesla upgrade follows lawsuit", summary: null, category: "headline" });
    expect(mixed.classification).toBe("UNCLEAR");
    expect(mixed.reason).toContain("not a trading signal");
    const calendar = classifyNews({ headline: "Tesla earnings date set", summary: null, category: "earnings_calendar" });
    expect(calendar.classification).toBe("NEUTRAL");
  });

  it("collects fixture feeds through an injected transport and stores unique articles", async () => {
    const transport = async (request: { url: string }) => {
      if (request.url.includes("ir.tesla.com")) {
        return {
          status: 200,
          body: `<rss><channel><item><title>Tesla releases financial results</title><link>https://ir.tesla.com/q</link><guid>ir-q</guid><pubDate>Fri, 18 Dec 2026 21:00:00 GMT</pubDate></item></channel></rss>`,
        };
      }
      if (request.url.includes("businesswire.com")) {
        return { status: 200, body: `<rss><channel></channel></rss>` };
      }
      if (request.url.includes("sec.gov")) {
        return {
          status: 200,
          body: `<feed><entry><updated>2026-12-17T20:00:00Z</updated><link href="https://www.sec.gov/example-8k"/><accession-number>0001318605-26-000002</accession-number><filing-type>8-K</filing-type><items-desc>Item 8.01 Other Events</items-desc></entry></feed>`,
        };
      }
      return { status: 200, body: JSON.stringify({ news: [] }) };
    };
    const collected = await collectTslaNews({
      nowMs: Date.parse(RETRIEVED),
      transport,
      env: {
        SEC_USER_AGENT: "TradexaStockNews tests@example.com",
        ALPACA_MARKET_DATA_ENABLED: "true",
        ALPACA_API_KEY_ID: "paperkeyid01",
        ALPACA_API_SECRET_KEY: "papersecret01",
        ALPACA_DATA_FEED: "iex",
        ALPACA_DATA_BASE_URL: "https://data.alpaca.markets",
        ALPACA_TRADING_BASE_URL: "https://paper-api.alpaca.markets",
      },
    });
    expect(collected.items.length).toBeGreaterThanOrEqual(2);
    expect(collected.items.every((item) => item.symbol === "TSLA" && item.url !== "" && item.retrievedAtUtc === RETRIEVED)).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-news-"));
    const store = new StockMarketStore(join(dir, "tradexa-stocks.db"));
    const first = persistNews(store, collected.items);
    const second = persistNews(store, collected.items);
    expect(first.inserted).toBe(collected.items.length);
    expect(second.duplicates).toBe(collected.items.length);
    expect(store.readNewsItems("TSLA")[0]?.source).toBeTruthy();
    store.close();
  });
});

describe("scanner persistence", () => {
  it("stores setup observations once and keeps IEX attribution", () => {
    const dir = mkdtempSync(join(tmpdir(), "tradexa-stock-scan-"));
    const store = new StockMarketStore(join(dir, "tradexa-stocks.db"));
    const result = scanTsla({
      candles5m: [
        ...orbRange(),
        fiveMinute("2026-12-18T14:45:00.000Z", { open: 101.2, high: 103, low: 101, close: 102.4 }),
      ],
      candles1d: [],
      nowMs: Date.parse("2026-12-18T15:00:00.000Z"),
      provider: "fixture",
      feed: "iex",
    });
    const first = persistScan(store, result);
    const second = persistScan(store, result);
    expect(first.inserted).toBeGreaterThan(0);
    expect(second.duplicates).toBe(first.inserted);
    const stored = store.readSetupObservations("TSLA", "fixture", "iex");
    expect(stored[0]?.feed).toBe("iex");
    expect(stored[0]?.candleTimestampUtc).toBe("2026-12-18T14:45:00.000Z");
    store.insertNewsItem(fixtureNewsItem({
      source: "fixture",
      sourceItemId: "n1",
      headline: "Tesla announces record deliveries",
      publishedAtUtc: "2026-12-18T13:00:00.000Z",
      retrievedAtUtc: RETRIEVED,
      url: "https://example.test/n1",
      category: "headline",
    }));
    expect(store.insertNewsItem(fixtureNewsItem({
      source: "fixture",
      sourceItemId: "n1",
      headline: "Tesla announces record deliveries",
      publishedAtUtc: "2026-12-18T13:00:00.000Z",
      retrievedAtUtc: RETRIEVED,
      url: "https://example.test/n1",
      category: "headline",
    }))).toBe("duplicate");
    store.close();
  });
});
