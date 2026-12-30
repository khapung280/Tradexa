import { describe, expect, it } from "vitest";
import { createAlpacaTraderScannerProvider } from "../src/trader-scanner/provider/alpaca.ts";
import { normalizeAlpacaDailyBars } from "../src/trader-scanner/provider/normalize.ts";
import { readTraderScannerLiveGate, selectTraderScannerProvider } from "../src/trader-scanner/provider/select.ts";
import { runTraderScanner } from "../src/trader-scanner/scan.ts";
import { handleDashboardRequest } from "../src/web/api.ts";

const NOW = Date.parse("2026-12-18T22:00:00.000Z");
const SESSION_OPEN = Date.parse("2026-12-18T18:00:00.000Z");
const KEYS = {
  ALPACA_API_KEY_ID: "testkeyid1",
  ALPACA_API_SECRET_KEY: "testsecret1",
  ALPACA_DATA_FEED: "iex",
};
const ENABLED = { ...KEYS, ALPACA_MARKET_DATA_ENABLED: "true" };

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

function bar(dateKey: string, close: number, extras: { high?: number; volume?: number } = {}) {
  return {
    t: `${dateKey}T05:00:00.000Z`,
    o: close,
    h: extras.high ?? close + 0.2,
    l: close - 0.2,
    c: close,
    v: extras.volume ?? 1_000,
  };
}

function flatBars(count: number, endDate = "2026-12-18") {
  return weekdayKeys(endDate, count).map((dateKey) => bar(dateKey, 100, { high: 100 }));
}

function provider(transport: (request: { url: string }) => Promise<{ status: number; body: string }>, env: NodeJS.ProcessEnv = ENABLED) {
  return createAlpacaTraderScannerProvider({
    env,
    transport: async (request) => transport(request),
    sleep: async () => {},
  });
}

describe("trader scanner Alpaca IEX activation", () => {
  it("keeps live data disabled when credentials are missing", async () => {
    const gate = readTraderScannerLiveGate({ ALPACA_MARKET_DATA_ENABLED: "true" });
    expect(gate.credentialsConfigured).toBe(false);
    expect(gate.enableFlagExactTrue).toBe(true);
    expect(gate.liveDataEnabled).toBe(false);
    expect(gate.reason).toBe("missing_credentials");
    const selected = selectTraderScannerProvider({ env: { ALPACA_MARKET_DATA_ENABLED: "true" }, allowNetwork: true });
    expect(selected.describe().available).toBe(false);
    expect(selected.describe().reason).toBe("missing_credentials");
    const scan = await runTraderScanner({ provider: selected, nowMs: NOW });
    expect(scan.liveDataEnabled).toBe(false);
    expect(scan.scanStatus).toBe("DATA_UNAVAILABLE");
    expect(scan.results).toEqual([]);
    expect(scan.providerName).toBe("Alpaca");
    expect(scan.intendedFeed).toBe("iex");
    expect(scan.feed).toBeNull();
  });

  it("keeps live data disabled when the enable flag is not exactly true", async () => {
    const gate = readTraderScannerLiveGate({ ...KEYS, ALPACA_MARKET_DATA_ENABLED: "TRUE" });
    expect(gate.credentialsConfigured).toBe(true);
    expect(gate.enableFlagExactTrue).toBe(false);
    expect(gate.liveDataEnabled).toBe(false);
    expect(gate.reason).toBe("stock_data_disabled");
    const selected = selectTraderScannerProvider({ env: KEYS, allowNetwork: true });
    expect(selected.describe().reason).toBe("stock_data_disabled");
    const scan = await runTraderScanner({ provider: selected, nowMs: NOW });
    expect(scan.symbolsFetched).toBe(0);
    expect(scan.scanStatus).toBe("DATA_UNAVAILABLE");
  });

  it("selects Alpaca IEX only when credentials exist and the enable flag is exactly true", () => {
    const gate = readTraderScannerLiveGate(ENABLED);
    expect(gate.liveDataEnabled).toBe(true);
    expect(gate.reason).toBeNull();
    const selected = selectTraderScannerProvider({
      env: ENABLED,
      allowNetwork: true,
      transport: async () => ({ status: 200, body: "{}" }),
    });
    expect(selected.describe().providerId).toBe("alpaca_iex");
    expect(selected.describe().available).toBe(true);
    expect(selected.describe().feed).toBe("iex");
  });

  it("maps authentication failure and does not fall back to fixture data", async () => {
    const live = provider(async () => ({ status: 401, body: "{\"message\":\"unauthorized\"}" }));
    const scan = await runTraderScanner({
      provider: live,
      nowMs: NOW,
      symbol: "AAPL",
    });
    expect(scan.liveDataEnabled).toBe(true);
    expect(scan.scanStatus).toBe("DATA_UNAVAILABLE");
    expect(scan.results).toEqual([]);
    expect(scan.issues.map((item) => item.code)).toContain("auth_rejected");
    expect(scan.results.every((item) => item.dataSource !== "fixture")).toBe(true);
  });

  it("maps IEX feed or subscription failure without inventing candles", async () => {
    const live = provider(async () => ({ status: 403, body: "{\"message\":\"forbidden\"}" }));
    const batch = await live.getDailyCandles("AAPL", NOW);
    expect(batch).toEqual({ error: "auth_or_subscription_rejected" });
    const scan = await runTraderScanner({ provider: live, nowMs: NOW, symbol: "JPM" });
    expect(scan.scanStatus).toBe("DATA_UNAVAILABLE");
    expect(scan.issues.map((item) => `${item.symbol}:${item.code}`)).toContain("JPM:auth_or_subscription_rejected");
    expect(scan.results).toEqual([]);
  });

  it("normalizes a successful IEX daily response and scans multiple symbols", async () => {
    const live = provider(async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      expect(url.searchParams.get("feed")).toBe("iex");
      const symbols = (url.searchParams.get("symbols") ?? "").split(",");
      const bars: Record<string, unknown[]> = {};
      for (const symbol of symbols) bars[symbol] = flatBars(30);
      return { status: 200, body: JSON.stringify({ bars, next_page_token: null }) };
    }, { ...ENABLED, TRADER_SCANNER_UNIVERSE: "AAPL,JPM,TSLA" });
    const parsed = normalizeAlpacaDailyBars(flatBars(2), "AAPL", NOW);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.candles[0]?.timestampUtc).toBe(`${weekdayKeys("2026-12-18", 2)[0]}T05:00:00.000Z`);
      expect(parsed.candles.every((candle) => candle.completion === "complete")).toBe(true);
    }
    const scan = await runTraderScanner({ provider: live, nowMs: NOW });
    expect(scan.providerName).toBe("Alpaca");
    expect(scan.feed).toBe("iex");
    expect(scan.liveDataEnabled).toBe(true);
    expect(scan.symbolsFetched).toBe(3);
    expect(scan.symbolsScanned).toBe(3);
    expect(scan.scanStatus).toBe("NO_SETUP_FOUND");
    expect(scan.results).toEqual([]);
    expect(scan.lastSuccessfulRefreshUtc).toBe(scan.scannedAtUtc);
  });

  it("rejects incomplete daily candles and stale data", async () => {
    const incomplete = provider(async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      return {
        status: 200,
        body: JSON.stringify({
          bars: { AAPL: [...flatBars(30, "2026-12-17"), bar("2026-12-18", 101)] },
          next_page_token: null,
        }),
      };
    });
    const dropped = await incomplete.getDailyCandles("AAPL", SESSION_OPEN);
    expect("error" in dropped).toBe(false);
    if (!("error" in dropped)) {
      expect(dropped.candles.some((candle) => candle.timestampUtc.startsWith("2026-12-18"))).toBe(false);
      expect(dropped.candles.every((candle) => candle.completion === "complete")).toBe(true);
    }

    const stale = provider(async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/quotes/latest")) return { status: 404, body: "{}" };
      return { status: 200, body: JSON.stringify({ bars: { MSFT: flatBars(30, "2026-12-01") }, next_page_token: null }) };
    });
    const scan = await runTraderScanner({ provider: stale, nowMs: NOW, symbol: "MSFT" });
    expect(scan.issues.map((item) => item.code)).toContain("stale_data");
    expect(scan.scanStatus).toBe("DATA_UNAVAILABLE");
    expect(scan.results).toEqual([]);
  });

  it("reports provider failure on the dashboard without a fake live fallback", async () => {
    const live = provider(async () => ({ status: 500, body: "{\"message\":\"unavailable\"}" }));
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-scanner",
      search: new URLSearchParams("symbol=AAPL"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
      traderScannerProvider: live,
      traderScannerAllowNetwork: false,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as {
      providerName: string;
      liveDataEnabled: boolean;
      scanStatus: string;
      results: unknown[];
      issues: Array<{ code: string }>;
    };
    expect(body.providerName).toBe("Alpaca");
    expect(body.liveDataEnabled).toBe(true);
    expect(body.scanStatus).toBe("DATA_UNAVAILABLE");
    expect(body.results).toEqual([]);
    expect(body.issues.map((item) => item.code)).toContain("provider_error");
  });
});
