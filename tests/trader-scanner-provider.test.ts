import { describe, expect, it } from "vitest";
import { createAlpacaTraderScannerProvider, fetchAlpacaLatestMinuteBars, traderScannerAlpacaUrlAllowed } from "../src/trader-scanner/provider/alpaca.ts";
import { normalizeAlpacaDailyBars, traderScannerDailyCompletion } from "../src/trader-scanner/provider/normalize.ts";
import { selectTraderScannerProvider } from "../src/trader-scanner/provider/select.ts";
import { runTraderScanner } from "../src/trader-scanner/scan.ts";
import { readTraderScannerUniverse } from "../src/trader-scanner/universe.ts";

const NOW = Date.parse("2026-12-18T22:00:00.000Z");
const SESSION_OPEN = Date.parse("2026-12-18T18:00:00.000Z");
const ENV = {
  ALPACA_MARKET_DATA_ENABLED: "true",
  ALPACA_API_KEY_ID: "testkeyid1",
  ALPACA_API_SECRET_KEY: "testsecret1",
  ALPACA_DATA_FEED: "iex",
};

function weekdayKeys(endDate: string, count: number): string[] {
  const keys: string[] = [];
  const cursor = new Date(`${endDate}T12:00:00.000Z`);
  while (keys.length < count) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) keys.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return keys.reverse();
}

function alpacaStamp(dateKey: string): string {
  return `${dateKey}T05:00:00.000Z`;
}

function bar(dateKey: string, close: number, extras: { high?: number; volume?: number | null } = {}) {
  const high = extras.high ?? close + 0.2;
  const row: Record<string, unknown> = {
    t: alpacaStamp(dateKey),
    o: close,
    h: high,
    l: close - 0.2,
    c: close,
  };
  if (extras.volume !== null) row.v = extras.volume ?? 1_000;
  return row;
}

function flatBars(count: number, close = 100, endDate = "2026-12-18") {
  return weekdayKeys(endDate, count).map((dateKey) => bar(dateKey, close, { high: 100 }));
}

function breakoutBars() {
  const dates = weekdayKeys("2026-12-18", 30);
  return dates.map((dateKey, index) => bar(dateKey, index === 29 ? 103 : 99, index === 29 ? { high: 103.4, volume: 2_000 } : { high: 100 }));
}

function enabledProvider(transport: (request: { url: string }) => Promise<{ status: number; body: string; headers?: Record<string, string> }>, env: NodeJS.ProcessEnv = ENV) {
  return createAlpacaTraderScannerProvider({
    env,
    transport: async (request) => transport(request),
    sleep: async () => {},
  });
}

describe("trader scanner alpaca provider", () => {
  it("normalizes OHLCV, preserves timestamps, and marks missing volume", () => {
    const parsed = normalizeAlpacaDailyBars([
      { t: "2026-12-17T05:00:00Z", o: 10, h: 11, l: 9, c: 10.5, v: 1500 },
      { t: "2026-12-18T05:00:00Z", o: 10.5, h: 12, l: 10, c: 11.5 },
    ], "AAPL", NOW);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.candles[0]?.timestampUtc).toBe("2026-12-17T05:00:00.000Z");
    expect(parsed.candles[0]?.volume).toBe(1500);
    expect(parsed.candles[1]?.volume).toBeNull();
    expect(parsed.candles[1]?.completion).toBe("complete");
    expect(traderScannerDailyCompletion("2026-12-18T05:00:00.000Z", SESSION_OPEN)).toBe("incomplete");
  });

  it("fetches NASDAQ and NYSE symbols together and keeps TSLA compatible", async () => {
    const seen: string[] = [];
    const provider = enabledProvider(async (request) => {
      seen.push(request.url);
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      const symbols = (url.searchParams.get("symbols") ?? "").split(",");
      const bars: Record<string, unknown[]> = {};
      for (const symbol of symbols) bars[symbol] = flatBars(30);
      return { status: 200, body: JSON.stringify({ bars, next_page_token: null }) };
    });
    await provider.prefetchDailyCandles?.(["AAPL", "JPM", "TSLA"], NOW);
    const aapl = await provider.getDailyCandles("AAPL", NOW);
    const jpm = await provider.getDailyCandles("JPM", NOW);
    const tsla = await provider.getDailyCandles("TSLA", NOW);
    expect("error" in aapl).toBe(false);
    expect("error" in jpm).toBe(false);
    expect("error" in tsla).toBe(false);
    if ("error" in aapl || "error" in jpm || "error" in tsla) return;
    expect(aapl.candles).toHaveLength(30);
    expect(jpm.candles[0]?.symbol).toBe("JPM");
    expect(tsla.source).toBe("alpaca_iex");
    expect(seen.some((url) => url.includes("symbols=AAPL%2CJPM%2CTSLA") || url.includes("symbols=AAPL,JPM,TSLA"))).toBe(true);
    expect(provider.listUniverse().find((item) => item.symbol === "AAPL")?.exchange).toBe("NASDAQ");
    expect(provider.listUniverse().find((item) => item.symbol === "JPM")?.exchange).toBe("NYSE");
  });

  it("follows pagination and retries a rate limit", async () => {
    let calls = 0;
    const provider = enabledProvider(async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      calls += 1;
      if (calls === 1) return { status: 429, body: "{}", headers: { "retry-after": "0" } };
      if (url.searchParams.get("page_token") === null) {
        return { status: 200, body: JSON.stringify({ bars: { AAPL: flatBars(30).slice(0, 10) }, next_page_token: "page-2" }) };
      }
      return { status: 200, body: JSON.stringify({ bars: { AAPL: flatBars(30).slice(10) }, next_page_token: null }) };
    });
    const batch = await provider.getDailyCandles("AAPL", NOW);
    expect("error" in batch).toBe(false);
    if ("error" in batch) return;
    expect(batch.candles).toHaveLength(30);
    expect(calls).toBe(3);
  });

  it("maps authentication errors and does not invent candles", async () => {
    const provider = enabledProvider(async () => ({ status: 401, body: "{\"message\":\"unauthorized\"}" }));
    const batch = await provider.getDailyCandles("AAPL", NOW);
    expect(batch).toEqual({ error: "auth_rejected" });
  });

  it("drops incomplete daily candles and rejects duplicates", async () => {
    const incompleteProvider = enabledProvider(async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      return { status: 200, body: JSON.stringify({ bars: { AAPL: [...flatBars(30, 100, "2026-12-17"), bar("2026-12-18", 101)] }, next_page_token: null }) };
    });
    const incomplete = await incompleteProvider.getDailyCandles("AAPL", SESSION_OPEN);
    expect("error" in incomplete).toBe(false);
    if ("error" in incomplete) return;
    expect(incomplete.candles.every((candle) => candle.completion === "complete")).toBe(true);
    expect(incomplete.candles.some((candle) => candle.timestampUtc.startsWith("2026-12-18"))).toBe(false);

    const duplicateProvider = enabledProvider(async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      const rows = flatBars(30);
      const last = rows[rows.length - 1];
      return { status: 200, body: JSON.stringify({ bars: { AAPL: last === undefined ? rows : [...rows, last] }, next_page_token: null }) };
    });
    expect(await duplicateProvider.getDailyCandles("AAPL", NOW)).toEqual({ error: "duplicate_candles" });
  });

  it("records stale data, missing volume, and scanner detections from normalized bars", async () => {
    const provider = enabledProvider(async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      const symbols = (url.searchParams.get("symbols") ?? "AAPL").split(",");
      const bars: Record<string, unknown[]> = {};
      for (const symbol of symbols) {
        if (symbol === "AAPL") bars[symbol] = breakoutBars();
        else if (symbol === "MSFT") bars[symbol] = weekdayKeys("2026-12-01", 30).map((dateKey) => bar(dateKey, 100, { high: 100 }));
        else if (symbol === "NVDA") bars[symbol] = breakoutBars().map((row, index, all) => index === all.length - 1 ? { ...row, v: undefined } : row);
        else bars[symbol] = flatBars(30);
      }
      return { status: 200, body: JSON.stringify({ bars, next_page_token: null }) };
    }, { ...ENV, TRADER_SCANNER_UNIVERSE: "AAPL,MSFT,NVDA,JPM" });
    const scan = await runTraderScanner({ provider, nowMs: NOW });
    expect(scan.provider).toBe("alpaca_iex");
    expect(scan.feed).toBe("iex");
    expect(scan.results.some((item) => item.symbol === "AAPL" && item.setupType === "breakout" && item.exchange === "NASDAQ")).toBe(true);
    expect(scan.issues.map((item) => `${item.symbol}:${item.code}`)).toEqual(expect.arrayContaining(["MSFT:stale_data", "NVDA:missing_volume"]));
    expect(scan.symbolsScanned).toBeGreaterThan(0);
    expect(scan.validSetups).toBe(scan.results.length);
    expect(scan.lastSuccessfulRefreshUtc).toBe(scan.scannedAtUtc);
    expect(scan.ordersEnabled).toBe(false);
    const latest = await provider.getLatestCompletedDailyBar?.("AAPL", NOW);
    expect(latest !== null && latest !== undefined && !("error" in latest) && latest.completion === "complete").toBe(true);
  });

  it("keeps the provider disabled without credentials and rejects fixture live use", async () => {
    const disabled = selectTraderScannerProvider({ env: {}, allowNetwork: true });
    expect(disabled.describe().available).toBe(false);
    expect(disabled.describe().reason).toBe("stock_data_disabled");
    const scan = await runTraderScanner({ provider: disabled, nowMs: NOW });
    expect(scan.results).toEqual([]);
    expect(scan.providerReason).toBe("stock_data_disabled");
    expect(scan.freshness).toBe("unavailable");
    expect(scan.lastSuccessfulRefreshUtc).toBeNull();
    expect(readTraderScannerUniverse({ TRADER_SCANNER_UNIVERSE: "AAPL,JPM,SPY" }).map((item) => item.symbol)).toEqual(["AAPL", "JPM"]);
    expect(traderScannerAlpacaUrlAllowed("https://data.alpaca.markets/v2/stocks/bars/latest?symbols=AAPL,JPM&feed=iex")).toBe(true);
    const latest = await fetchAlpacaLatestMinuteBars({
      env: {},
      transport: async () => ({ status: 200, body: "{}" }),
      symbols: ["AAPL"],
    });
    expect(latest).toEqual({ ok: false, reason: "stock_data_disabled" });
  });
});
