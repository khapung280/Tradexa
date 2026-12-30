import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { selectSessionBars, sessionCloseMs, sessionOpenMs } from "../src/trader-entry/candles.ts";
import { checkTraderEntry } from "../src/trader-entry/check.ts";
import { sessionTimes, tradingDay } from "../src/trader-entry/calendar.ts";
import { describeTraderEntry } from "../src/trader-entry/describe.ts";
import { evaluateTraderEntry } from "../src/trader-entry/evaluate.ts";
import { TraderEntryError } from "../src/trader-entry/errors.ts";
import { alreadyTriggered, entryDocument, readEntryDocument, writeEntryDocument } from "../src/trader-entry/persist.ts";
import { createAlpacaTraderEntryProvider, traderEntryAlpacaUrlAllowed } from "../src/trader-entry/provider/alpaca.ts";
import { createFixtureTraderEntryProvider } from "../src/trader-entry/provider/fixture.ts";
import { createOfflineTraderEntryProvider, readOfflineChart } from "../src/trader-entry/provider/offline.ts";
import { parseYahooChart } from "../src/trader-entry/provider/yahooParse.ts";
import { yahooGet } from "../src/trader-entry/provider/yahoo.ts";
import { parseNow } from "../src/trader-entry/time.ts";
import { SimClock, watchTraderEntry } from "../src/trader-entry/watch.ts";
import { checkTraderEntryWatchlist } from "../src/trader-entry/watchlist.ts";
import { DEFAULT_ENTRY_CONFIG, type TraderEntryChart } from "../src/trader-entry/types.ts";
import { handleDashboardRequest } from "../src/web/api.ts";

const TSLA = "tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json";
const DEMO = "tests/fixtures/trader-entry/DEMO-1m-synthetic.json";
const OPEN_TS = 1792416600;

function doc(path = TSLA): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

function chart(d: unknown = doc(), symbol = "TSLA"): TraderEntryChart {
  return parseYahooChart(JSON.stringify(d), symbol, "offline", "offline");
}

function at(text: string, d: unknown = doc(), options: Parameters<typeof evaluateTraderEntry>[2] = {}) {
  return evaluateTraderEntry(chart(d), parseNow(text), options);
}

function shiftTo(source: unknown, day: string, edt: boolean): unknown {
  const copy = JSON.parse(JSON.stringify(source)) as {
    chart: { result: Array<{ timestamp: number[]; meta: { regularMarketTime: number; timezone: string } }> };
  };
  const result = copy.chart.result[0];
  if (result === undefined) throw new Error("missing result");
  const hour = edt ? 13 : 14;
  const newOpen = Date.parse(`${day}T${String(hour).padStart(2, "0")}:30:00Z`) / 1000;
  const delta = newOpen - OPEN_TS;
  result.timestamp = result.timestamp.map((value) => value + delta);
  result.meta.regularMarketTime += delta;
  result.meta.timezone = edt ? "EDT" : "EST";
  return copy;
}

function noBreakout(source: unknown = doc()): unknown {
  const copy = JSON.parse(JSON.stringify(source)) as {
    chart: { result: Array<{ indicators: { quote: Array<{ close: number[]; high: number[]; open: number[] }> } }> };
  };
  const quote = copy.chart.result[0]?.indicators.quote[0];
  if (quote === undefined) throw new Error("missing quote");
  for (let i = 3; i < quote.close.length; i += 1) {
    quote.close[i] = Math.min(quote.close[i] ?? 0, 362);
    quote.high[i] = Math.min(quote.high[i] ?? 0, 362.1);
    quote.open[i] = Math.min(quote.open[i] ?? 0, 362);
  }
  return copy;
}

function liveProvider(source: unknown, lagUntil: number | null = null) {
  const base = chart(source);
  return async (nowMs: number): Promise<TraderEntryChart> => {
    const nts = Math.floor(nowMs / 1000);
    const lagging = lagUntil !== null && nowMs < lagUntil;
    const dataTs = lagging ? nts - 30 : nts;
    const bars = [];
    for (const bar of base.bars) {
      if (bar.t % 300 !== 0 || bar.t > dataTs) continue;
      const next = { ...bar };
      if (bar.t + 300 > dataTs) {
        next.c = 363;
        next.h = Math.max(bar.h, 363);
      }
      bars.push(next);
    }
    if (dataTs % 300 !== 0) bars.push({ t: dataTs, o: 363, h: 363, l: 363, c: 363, v: 0 });
    return { symbol: "TSLA", bars, prevClose: 354.72, dataTime: dataTs, source: "offline", feed: "offline", unofficial: false, granularity: "5m" };
  };
}

describe("original reel ORB", () => {
  it("triggers at 10:15 on the 10:10 bar", () => {
    const result = at("2026-10-19 10:15");
    expect(result.status).toBe("triggered");
    expect(result.displayStatus).toBe("TRIGGERED");
    expect(result.openingRange?.high).toBe(362.18);
    expect(result.openingRange?.low).toBe(354.47);
    expect(result.openingRange?.bars).toBe(3);
    expect(result.trigger?.time).toBe("10:15 AM");
    expect(result.trigger?.barStart).toBe("10:10");
    expect(result.trigger?.barIndex).toBe(8);
    expect(result.trigger?.price).toBe(364.18);
    expect(result.trigger?.close).toBe(364.1759948730469);
    expect(result.trigger?.pctOver).toBe(0.55);
    expect(result.level).toBe(362.18);
    expect(result.prevClose).toBe(354.72);
    expect(result.ordersEnabled).toBe(false);
  });

  it("keeps the 10:10 bar forming at 10:12", () => {
    const result = at("2026-10-19 10:12");
    expect(result.status).toBe("waiting");
    expect(result.trigger).toBeNull();
    expect(result.last?.barStart).toBe("10:05");
    expect(result.last?.close).toBe(361.68);
    expect(result.forming?.barStart).toBe("10:10");
    expect(result.reason).toContain("$0.50 under the range high $362.18");
    expect(at("2026-10-19 10:14:59").status).toBe("waiting");
  });

  it("reports pre-open and range forming", () => {
    expect(at("2026-10-19 09:20")).toMatchObject({ status: "waiting", phase: "pre-open", displayStatus: "NOT_OPEN_YET" });
    const forming = at("2026-10-19 09:44");
    expect(forming).toMatchObject({ status: "waiting", phase: "forming", displayStatus: "RANGE_FORMING" });
    expect(forming.openingRange?.bars).toBe(2);
    expect(forming.openingRange?.complete).toBe(false);
    const open = at("2026-10-19 09:46");
    expect(open).toMatchObject({ status: "waiting", phase: "open" });
    expect(open.openingRange?.bars).toBe(3);
  });

  it("drops the live tick and waits for publication delay", () => {
    const parsed = chart();
    expect(parsed.bars[parsed.bars.length - 1]?.t).toBe(1792421385);
    const asOfFile = evaluateTraderEntry(parsed, (parsed.dataTime ?? 0) * 1000);
    expect(asOfFile.now).toBe("2026-10-19 10:49:45");
    const selected = selectSessionBars({
      bars: parsed.bars,
      interval: "5m",
      dateKey: "2026-10-19",
      openMs: sessionOpenMs("2026-10-19"),
      closeMs: sessionCloseMs("2026-10-19", 16, 0),
      nowMs: (parsed.dataTime ?? 0) * 1000,
      dataTime: parsed.dataTime,
    });
    expect(selected.closed[selected.closed.length - 1]?.slot).toBe(14);
    expect(asOfFile.forming?.barStart).toBe("10:45");
    expect(asOfFile.barsClosed).toBe(15);
    const lag = at("2026-10-19 10:50");
    expect(lag.barsClosed).toBe(15);
    expect(lag.lagNote).toContain("10:49:45");
    const settled = at("2026-10-19 10:51");
    expect(settled.barsClosed).toBe(16);
  });

  it("stays triggered after the close and says the entry is late", () => {
    const result = at("2026-10-19 16:05");
    expect(result.status).toBe("triggered");
    expect(result.phase).toBe("after-close");
    expect(result.trigger?.late).toBe(true);
    const text = describeTraderEntry(result).join("\n");
    expect(text).toContain("minutes ago");
    expect(text).not.toContain("This is a research entry time");
  });
});

describe("rules", () => {
  it("moves the trigger when volume confirmation is required", () => {
    const result = at("2026-10-19 10:49", doc(), { minVolumeX: 1 });
    expect(result.openingRange?.avgVolume).toBe(1658945);
    expect(result.trigger?.time).toBe("10:35 AM");
    expect(result.trigger?.barIndex).toBe(12);
    expect(result.trigger?.price).toBe(365.75);
    expect(result.trigger?.volumeX).toBe(7.98);
    const waiting = at("2026-10-19 10:16", doc(), { minVolumeX: 1 });
    expect(waiting.status).toBe("waiting");
    expect(waiting.reason).toContain("0.60x the range's volume, under your 1.00x");
  });

  it("does not invent missing volume", () => {
    const copy = JSON.parse(JSON.stringify(doc())) as {
      chart: { result: Array<{ indicators: { quote: Array<{ volume: Array<number | null> }> } }> };
    };
    const quote = copy.chart.result[0]?.indicators.quote[0];
    if (quote === undefined) throw new Error("missing quote");
    quote.volume[8] = null;
    const result = at("2026-10-19 10:15", copy, { minVolumeX: 1 });
    expect(result.status).toBe("waiting");
    expect(result.reason.toLowerCase()).toContain("volume");
  });

  it("supports a custom level breakout", () => {
    const result = at("2026-10-19 10:30", doc(), { setup: "level", level: 365.5 });
    expect(result.trigger?.time).toBe("10:25 AM");
    expect(result.trigger?.barIndex).toBe(10);
    expect(result.trigger?.price).toBe(365.75);
    const underOpen = at("2026-10-19 10:30", doc(), { setup: "level", level: 350 });
    expect(underOpen.trigger?.time).toBe("9:45 AM");
    expect(underOpen.trigger?.barIndex).toBe(2);
    expect(() => at("2026-10-19 10:30", doc(), { setup: "level" })).toThrow(TraderEntryError);
  });

  it("waits, then expires at the cutoff when there is no breakout", () => {
    const quiet = noBreakout();
    expect(at("2026-10-19 10:49", quiet).status).toBe("waiting");
    expect(at("2026-10-19 15:29", quiet).status).toBe("waiting");
    const expired = at("2026-10-19 15:30", quiet);
    expect(expired.status).toBe("expired");
    expect(expired.reason).toContain("by 15:30");
    expect(at("2026-10-19 16:30", quiet).phase).toBe("after-close");
  });

  it("still counts the cutoff bar when the provider lags", () => {
    const quiet = noBreakout() as {
      chart: { result: Array<{ timestamp: number[]; meta: { regularMarketTime: number }; indicators: { quote: Array<Record<string, Array<number | null>>> } }> };
    };
    const result0 = quiet.chart.result[0];
    if (result0 === undefined) throw new Error("missing");
    const keep = result0.timestamp.map((value, index) => ({ value, index })).filter((item) => item.value <= OPEN_TS + 14 * 300);
    result0.timestamp = keep.map((item) => item.value);
    const quote = result0.indicators.quote[0];
    if (quote === undefined) throw new Error("missing quote");
    for (const key of Object.keys(quote)) {
      quote[key] = keep.map((item) => quote[key]?.[item.index] ?? null);
    }
    result0.meta.regularMarketTime = OPEN_TS + 74 * 60 + 40;
    const cfg = { noEntriesBefore: "09:45", noEntriesAfter: "10:45" };
    const waiting = at("2026-10-19 10:45:10", quiet, { cfg });
    expect(waiting.status).toBe("waiting");
    expect(waiting.lagNote).toContain("10:44:40");
    expect(at("2026-10-19 10:46", quiet, { cfg }).status).toBe("expired");
  });

  it("honors config cutoffs", () => {
    expect(at("2026-10-19 10:15", doc(), { cfg: { noEntriesBefore: "09:45", noEntriesAfter: "10:10" } }).status).toBe("expired");
    const delayed = at("2026-10-19 10:30", doc(), { cfg: { noEntriesBefore: "10:20", noEntriesAfter: "15:30" } });
    expect(delayed.trigger?.time).toBe("10:20 AM");
  });

  it("rejects bad inputs and parses New York times", () => {
    expect(() => at("2026-10-19 10:15", doc(), { orMinutes: 7 })).toThrow(TraderEntryError);
    expect(() => evaluateTraderEntry(chart(), parseNow("2026-10-19 10:15"), { interval: "15m" as "5m" })).toThrow(TraderEntryError);
    expect(() => parseNow("tomorrow")).toThrow(TraderEntryError);
    expect(parseNow("2026-10-19 10:15")).toBe(Date.parse("2026-10-19T14:15:00Z"));
    expect(parseNow("2026-10-19T14:15:00Z")).toBe(Date.parse("2026-10-19T14:15:00Z"));
    expect(parseNow("2026-10-19 10:15 ET")).toBe(Date.parse("2026-10-19T14:15:00Z"));
    expect(parseNow("2026-12-07 10:15")).toBe(Date.parse("2026-12-07T15:15:00Z"));
  });

  it("supports a 30-minute opening range", () => {
    const result = at("2026-10-19 10:49", doc(), { orMinutes: 30 });
    expect(result.openingRange?.bars).toBe(6);
    expect(result.openingRange?.high).toBe(362.92);
    expect(result.trigger?.time).toBe("10:15 AM");
  });

  it("keeps the last duplicate bar and ignores off-grid ticks", () => {
    const parsed = chart();
    const first = parsed.bars[0];
    if (first === undefined) throw new Error("missing bar");
    const duplicated = { ...parsed, bars: [...parsed.bars, { ...first, c: first.c, h: first.h }] };
    const selected = selectSessionBars({
      bars: duplicated.bars,
      interval: "5m",
      dateKey: "2026-10-19",
      openMs: sessionOpenMs("2026-10-19"),
      closeMs: sessionCloseMs("2026-10-19", 16, 0),
      nowMs: parseNow("2026-10-19 10:15"),
      dataTime: duplicated.dataTime,
    });
    expect(selected.duplicates).toBe(1);
    expect(selected.offGrid).toBe(1);
  });
});

describe("one minute", () => {
  it("rejects a wick and a close at the high", () => {
    const parsed = parseYahooChart(readFileSync(DEMO, "utf8"), "DEMO", "offline", "offline");
    const result = evaluateTraderEntry(parsed, (parsed.dataTime ?? 0) * 1000, { interval: "1m" });
    expect(result.now).toBe("2026-10-19 10:06:30");
    expect(result.openingRange).toMatchObject({ high: 100.5, low: 99, minutes: 15, bars: 15, of: 15, complete: true, avgVolume: 10667 });
    expect(result.trigger).toMatchObject({ time: "9:59 AM", barStart: "09:58", barIndex: 28, price: 100.62 });
    const waiting = evaluateTraderEntry(parsed, parseNow("2026-10-19 09:58:59"), { interval: "1m" });
    expect(waiting.status).toBe("waiting");
    expect(waiting.forming?.barStart).toBe("09:58");
    expect(waiting.last?.close).toBe(100.5);
  });

  it("drops the null bar and live tick, and applies volume", () => {
    const parsed = parseYahooChart(readFileSync(DEMO, "utf8"), "DEMO", "offline", "offline");
    const result = evaluateTraderEntry(parsed, (parsed.dataTime ?? 0) * 1000, { interval: "1m", minVolumeX: 2 });
    expect(result.trigger?.time).toBe("10:02 AM");
    expect(result.trigger?.barIndex).toBe(31);
    const selected = selectSessionBars({
      bars: parsed.bars,
      interval: "1m",
      dateKey: "2026-10-19",
      openMs: sessionOpenMs("2026-10-19"),
      closeMs: sessionCloseMs("2026-10-19", 16, 0),
      nowMs: (parsed.dataTime ?? 0) * 1000,
      dataTime: parsed.dataTime,
    });
    expect(selected.closed.some((bar) => bar.slot === 19)).toBe(false);
    expect(selected.closed[selected.closed.length - 1]?.slot).toBe(35);
    expect(result.forming?.barStart).toBe("10:06");
  });
});

describe("calendar", () => {
  it("handles DST on both sides", () => {
    for (const [day, edt] of [["2026-12-07", false], ["2026-11-02", false], ["2026-10-30", true], ["2026-03-09", true]] as const) {
      const moved = shiftTo(doc(), day, edt);
      const result = evaluateTraderEntry(chart(moved), parseNow(`${day} 10:15`));
      expect(result.status, day).toBe("triggered");
      expect(result.trigger?.time).toBe("10:15 AM");
      expect(result.trigger?.barIndex).toBe(8);
      expect(evaluateTraderEntry(chart(moved), parseNow(`${day} 10:12`)).status).toBe("waiting");
    }
  });

  it("moves the cutoff up on an early close", () => {
    const quiet = shiftTo(noBreakout(), "2026-11-27", false);
    const waiting = evaluateTraderEntry(chart(quiet), parseNow("2026-11-27 12:29"));
    expect(waiting.status).toBe("waiting");
    expect(waiting.closes).toBe("13:00");
    expect(waiting.noEntriesAfter).toBe("12:30");
    const expired = evaluateTraderEntry(chart(quiet), parseNow("2026-11-27 12:30"));
    expect(expired.status).toBe("expired");
    expect(expired.reason).toContain("early close");
    const triggered = evaluateTraderEntry(chart(shiftTo(doc(), "2026-11-27", false)), parseNow("2026-11-27 10:15"));
    expect(triggered.trigger?.time).toBe("10:15 AM");
    expect(describeTraderEntry(triggered).join("\n")).toContain("Early close today");
    const kept = evaluateTraderEntry(chart(quiet), parseNow("2026-11-27 11:00"), { cfg: { noEntriesBefore: "09:45", noEntriesAfter: "12:00" } });
    expect(kept.noEntriesAfter).toBe("12:00");
  });

  it("closes weekends and holidays and reports empty data", () => {
    const weekend = at("2026-10-17 10:30");
    expect(weekend).toMatchObject({ status: "no-data", phase: "closed", displayStatus: "MARKET_CLOSED" });
    expect(weekend.nextOpen).toBe("2026-10-19 09:30");
    expect(at("2026-11-26 10:30").reason).toContain("Thanksgiving");
    expect(tradingDay("2026-10-17").open).toBe(false);
    expect(sessionTimes("2026-11-27")?.closeHour).toBe(13);
    const empty = JSON.parse(JSON.stringify(doc())) as { chart: { result: Array<Record<string, unknown>> } };
    const row = empty.chart.result[0];
    if (row === undefined) throw new Error("missing");
    delete row.timestamp;
    row.indicators = { quote: [{}] };
    expect(at("2026-10-19 10:15", empty)).toMatchObject({ status: "no-data", phase: "open" });
    expect(at("2026-10-20 10:15").status).toBe("no-data");
  });
});

describe("providers", () => {
  it("parses Yahoo errors and retries 429", async () => {
    expect(() => parseYahooChart(JSON.stringify({ chart: { result: null, error: { description: "No data found, symbol may be delisted" } } }), "ZZZZ")).toThrow(/No data found/);
    expect(() => parseYahooChart("<html>", "TSLA")).toThrow(TraderEntryError);
    const body = readFileSync(TSLA, "utf8");
    const calls: string[] = [];
    const sleeps: number[] = [];
    const codes = [429, 200];
    const text = await yahooGet("/v8/finance/chart/TSLA?range=1d&interval=5m", async (url) => {
      calls.push(url);
      const code = codes.shift() ?? 500;
      return { status: code, body: code === 200 ? body : "{}" };
    }, async (ms) => {
      sleeps.push(ms);
    });
    expect(parseYahooChart(text, "TSLA").bars.length).toBe(17);
    expect(calls).toEqual([
      "https://query2.finance.yahoo.com/v8/finance/chart/TSLA?range=1d&interval=5m",
      "https://query2.finance.yahoo.com/v8/finance/chart/TSLA?range=1d&interval=5m",
    ]);
    expect(sleeps).toEqual([5000]);
  });

  it("falls back from query2 to query1 after repeated 429", async () => {
    const body = readFileSync(TSLA, "utf8");
    const calls: string[] = [];
    const codes = [429, 429, 200];
    await yahooGet("/v8/finance/chart/TSLA?range=1d&interval=5m", async (url) => {
      calls.push(url);
      const code = codes.shift() ?? 500;
      return { status: code, body: code === 200 ? body : "{}" };
    }, async () => undefined);
    expect(calls.map((url) => new URL(url).host)).toEqual([
      "query2.finance.yahoo.com",
      "query2.finance.yahoo.com",
      "query1.finance.yahoo.com",
    ]);
  });

  it("rejects mixed Alpaca hosts and retries rate limits", async () => {
    expect(traderEntryAlpacaUrlAllowed("https://data.alpaca.markets/v2/stocks/bars?symbols=TSLA&timeframe=5Min&feed=iex")).toBe(true);
    expect(traderEntryAlpacaUrlAllowed("https://api.alpaca.markets/v2/stocks/bars?symbols=TSLA&timeframe=5Min&feed=iex")).toBe(false);
    let attempts = 0;
    const provider = createAlpacaTraderEntryProvider({
      env: {
        ALPACA_MARKET_DATA_ENABLED: "true",
        ALPACA_API_KEY_ID: "testkeyid",
        ALPACA_API_SECRET_KEY: "testsecret",
        ALPACA_DATA_FEED: "iex",
      },
      transport: async () => {
        attempts += 1;
        if (attempts === 1) return { status: 429, body: "{}" };
        return {
          status: 200,
          body: JSON.stringify({
            bars: { TSLA: [{ t: "2026-10-19T13:30:00Z", o: 1, h: 2, l: 1, c: 1.5, v: 10 }] },
            next_page_token: null,
          }),
        };
      },
      sleep: async () => undefined,
    });
    const loaded = await provider.getChart("TSLA", "5m", parseNow("2026-10-19 10:15"));
    expect(loaded.feed).toBe("iex");
    expect(loaded.bars).toHaveLength(1);
    expect(attempts).toBe(2);
  });

  it("replays offline files and rejects a symbol mismatch", async () => {
    const loaded = readOfflineChart(TSLA, "TSLA", "5m");
    expect(loaded.symbol).toBe("TSLA");
    expect(() => readOfflineChart(TSLA, "NVDA", "5m")).toThrow(/holds TSLA, not NVDA/);
    expect(() => readOfflineChart(DEMO, "DEMO", "5m")).toThrow(/1m bars, not 5m/);
    const checked = await checkTraderEntry({
      symbol: "TSLA",
      provider: createOfflineTraderEntryProvider(TSLA),
      nowText: "2026-10-19 10:15",
      write: false,
    });
    expect(checked.result.status).toBe("triggered");
  });
});

describe("watch, persistence, watchlist, dashboard", () => {
  it("fires on the first closed bar, not the in-progress spike", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trader-entry-"));
    const clock = new SimClock(parseNow("2026-10-19 10:07"));
    const calls: number[] = [];
    const provider = liveProvider(doc());
    const watched = await watchTraderEntry({
      symbol: "TSLA",
      options: { setup: "orb", orMinutes: 15, interval: "5m", level: null, minVolumeX: null, cfg: DEFAULT_ENTRY_CONFIG },
      provider: async (nowMs) => {
        calls.push(nowMs);
        return provider(nowMs);
      },
      clock,
      emit: () => undefined,
      every: 60,
      writePath: join(dir, "entry.json"),
    });
    expect(watched.code).toBe(0);
    expect(watched.result?.trigger?.time).toBe("10:15 AM");
    expect(watched.result?.trigger?.price).toBe(364.18);
    expect(calls.map((value) => {
      const stamp = new Date(value);
      return stamp.toISOString();
    }).length).toBe(3);
    expect(watched.lines.join("\n")).toContain("10:05 bar  closed $361.68  $0.50 under $362.18");
    expect(watched.lines.join("\n")).toContain("TRIGGERED");
    expect(watched.lines.join("\n").split("TRIGGERED").length - 1).toBe(1);
  });

  it("waits for the provider to catch up and recovers without a duplicate trigger", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trader-entry-"));
    const path = join(dir, "entry.json");
    const lag = parseNow("2026-10-19 10:15:30");
    const clock = new SimClock(parseNow("2026-10-19 10:12"));
    const watched = await watchTraderEntry({
      symbol: "TSLA",
      options: { setup: "orb", orMinutes: 15, interval: "5m", level: null, minVolumeX: null, cfg: DEFAULT_ENTRY_CONFIG },
      provider: liveProvider(doc(), lag),
      clock,
      emit: () => undefined,
      every: 30,
      writePath: path,
    });
    expect(watched.code).toBe(0);
    expect(watched.result?.trigger?.time).toBe("10:15 AM");
    const again = await watchTraderEntry({
      symbol: "TSLA",
      options: { setup: "orb", orMinutes: 15, interval: "5m", level: null, minVolumeX: null, cfg: DEFAULT_ENTRY_CONFIG },
      provider: liveProvider(doc()),
      clock: new SimClock(parseNow("2026-10-19 10:20")),
      emit: () => undefined,
      writePath: path,
    });
    expect(again.lines.join("\n")).toContain("already recorded");
    const saved = readEntryDocument(path);
    expect(saved?.status).toBe("triggered");
    const waiting = at("2026-10-19 10:12");
    const kept = writeEntryDocument(path, entryDocument(waiting, parseNow("2026-10-19 10:12")));
    expect(kept.written).toBe(false);
    expect(kept.kept.status).toBe("triggered");
    expect(alreadyTriggered({ path, symbol: "TSLA", setup: "orb", date: "2026-10-19" })?.bar_index).toBe(8);
  });

  it("expires, stops on a closed day, and stops after repeated errors", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trader-entry-"));
    const expired = await watchTraderEntry({
      symbol: "TSLA",
      options: { setup: "orb", orMinutes: 15, interval: "5m", level: null, minVolumeX: null, cfg: DEFAULT_ENTRY_CONFIG },
      provider: liveProvider(noBreakout()),
      clock: new SimClock(parseNow("2026-10-19 15:00")),
      emit: () => undefined,
      every: 300,
      writePath: join(dir, "entry.json"),
    });
    expect(expired.code).toBe(1);
    expect(expired.result?.status).toBe("expired");
    const closed = await watchTraderEntry({
      symbol: "TSLA",
      options: { setup: "orb", orMinutes: 15, interval: "5m", level: null, minVolumeX: null, cfg: DEFAULT_ENTRY_CONFIG },
      provider: liveProvider(doc()),
      clock: new SimClock(parseNow("2026-10-17 10:00")),
      emit: () => undefined,
      writePath: join(dir, "closed.json"),
    });
    expect(closed.lines[0]).toContain("weekend");
    const broken = await watchTraderEntry({
      symbol: "TSLA",
      options: { setup: "orb", orMinutes: 15, interval: "5m", level: null, minVolumeX: null, cfg: DEFAULT_ENTRY_CONFIG },
      provider: async () => {
        throw new TraderEntryError("provider did not answer");
      },
      clock: new SimClock(parseNow("2026-10-19 10:00")),
      emit: () => undefined,
      every: 30,
      writePath: join(dir, "broken.json"),
    });
    expect(broken.lines[broken.lines.length - 1]).toContain("Stopping after 5 failed reads");
  });

  it("checks a watchlist and the dashboard without placing orders", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trader-entry-"));
    const watchlistPath = join(dir, "watchlist.json");
    writeFileSync(watchlistPath, JSON.stringify({
      created_by: "trader-scanner",
      hits: [{ symbol: "TSLA" }, { symbol: "ZZZZ" }],
    }));
    const provider = createFixtureTraderEntryProvider({ charts: { TSLA: chart() } });
    const listed = await checkTraderEntryWatchlist({
      provider,
      nowText: "2026-10-19 10:15",
      watchlistPath,
    });
    expect(listed.triggered).toBe(1);
    expect(listed.rows[1]?.error).toBeTruthy();
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-entry",
      search: new URLSearchParams("symbol=TSLA&now=2026-10-19 10:15&write=0"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow("2026-10-19 10:15"),
      token: null,
      traderEntryProvider: provider,
      traderEntryAllowNetwork: false,
      traderEntryWritePath: join(dir, "dash.json"),
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { result: { status: string; ordersEnabled: boolean }; ordersEnabled: boolean };
    expect(body.result.status).toBe("triggered");
    expect(body.ordersEnabled).toBe(false);
    expect(body.result.ordersEnabled).toBe(false);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-entry",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow("2026-10-19 10:15"),
      token: null,
    });
    expect(blocked.status).toBe(405);
  });
});
