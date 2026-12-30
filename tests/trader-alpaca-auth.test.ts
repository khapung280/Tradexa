import { describe, expect, it } from "vitest";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";
import { readPaperBrokerCredentials } from "../src/trader-paperbroker/config.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/trader-paperbroker/types.ts";
import { diagnoseAlpacaIexAuth } from "../src/trader-alpaca-auth/diagnose.ts";
import { reportAlpacaAuth } from "../src/trader-alpaca-auth/report.ts";
import { runTraderAlpacaAuth } from "../src/trader-alpaca-auth/run.ts";
import { readTraderScannerLiveGate, selectTraderScannerProvider } from "../src/trader-scanner/provider/select.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";
import type { AlpacaAuthHttpRequest } from "../src/trader-alpaca-auth/types.ts";

const NOW = Date.parse("2026-12-18T22:00:00.000Z");
const MARKET_KEY = "marketkey01";
const MARKET_SECRET = "marketsecret01";
const PAPER_KEY = "paperkeyid01";
const PAPER_SECRET = "papersecret01";

function env(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ALPACA_MARKET_DATA_ENABLED: "true",
    ALPACA_API_KEY_ID: MARKET_KEY,
    ALPACA_API_SECRET_KEY: MARKET_SECRET,
    ALPACA_PAPER_API_KEY_ID: PAPER_KEY,
    ALPACA_PAPER_SECRET_KEY: PAPER_SECRET,
    ALPACA_DATA_FEED: "iex",
    ...extra,
  };
}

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

function barsFor(symbols: readonly string[], count = 30) {
  const rows = weekdayKeys("2026-12-18", count).map((dateKey) => ({
    t: `${dateKey}T05:00:00.000Z`,
    o: 100,
    h: 100.2,
    l: 99.8,
    c: 100,
    v: 1_000,
  }));
  return Object.fromEntries(symbols.map((symbol) => [symbol, rows]));
}

function mockTransport(handler: (request: AlpacaAuthHttpRequest) => { status: number; body: unknown }): {
  transport: (request: AlpacaAuthHttpRequest) => Promise<{ status: number; body: string }>;
  calls: AlpacaAuthHttpRequest[];
} {
  const calls: AlpacaAuthHttpRequest[] = [];
  return {
    calls,
    transport: async (request) => {
      calls.push(request);
      if (request.method !== "GET") throw new Error("non-GET request");
      const result = handler(request);
      return { status: result.status, body: typeof result.body === "string" ? result.body : JSON.stringify(result.body) };
    },
  };
}

describe("trader-alpaca-auth credential selection", () => {
  it("defaults to market-data keys", () => {
    const config = readStockMarketDataConfig(env());
    expect(config.ok).toBe(true);
    if (!config.ok) return;
    expect(config.credentialSource).toBe("market_data");
    expect(config.keyId).toBe(MARKET_KEY);
  });

  it("uses paper keys only when explicitly selected", () => {
    const config = readStockMarketDataConfig(env({ ALPACA_MARKET_DATA_CREDENTIAL_SOURCE: "paper" }));
    expect(config.ok).toBe(true);
    if (!config.ok) return;
    expect(config.credentialSource).toBe("paper");
    expect(config.keyId).toBe(PAPER_KEY);
  });

  it("does not fall back to paper keys when market-data keys are missing", () => {
    const config = readStockMarketDataConfig(env({ ALPACA_API_KEY_ID: "", ALPACA_API_SECRET_KEY: "" }));
    expect(config.ok).toBe(false);
    if (config.ok) return;
    expect(config.reason).toBe("missing_credentials");
  });

  it("does not fall back to market-data keys when paper source is selected and paper keys are missing", () => {
    const config = readStockMarketDataConfig(env({
      ALPACA_MARKET_DATA_CREDENTIAL_SOURCE: "paper",
      ALPACA_PAPER_API_KEY_ID: "",
      ALPACA_PAPER_SECRET_KEY: "",
    }));
    expect(config.ok).toBe(false);
    if (config.ok) return;
    expect(config.reason).toBe("missing_credentials");
  });

  it("rejects an unknown credential source", () => {
    const config = readStockMarketDataConfig(env({ ALPACA_MARKET_DATA_CREDENTIAL_SOURCE: "yahoo" }));
    expect(config.ok).toBe(false);
    if (config.ok) return;
    expect(config.reason).toBe("credential_source_rejected");
  });

  it("keeps PaperBroker on its own credential source", () => {
    const paper = readPaperBrokerCredentials(env({ ALPACA_MARKET_DATA_CREDENTIAL_SOURCE: "paper" }));
    expect(paper.ok).toBe(true);
    if (!paper.ok) return;
    expect(paper.keyId).toBe(PAPER_KEY);
    const marketOnly = readPaperBrokerCredentials({
      ALPACA_API_KEY_ID: MARKET_KEY,
      ALPACA_API_SECRET_KEY: MARKET_SECRET,
    });
    expect(marketOnly.ok).toBe(false);
  });
});

describe("trader-alpaca-auth diagnosis", () => {
  it("reports a successful IEX GET with the default market-data source", async () => {
    const mocked = mockTransport(() => ({ status: 200, body: { bars: { TSLA: barsFor(["TSLA"], 5).TSLA } } }));
    const diagnostic = await diagnoseAlpacaIexAuth({ env: env(), nowMs: NOW, transport: mocked.transport });
    expect(diagnostic.ok).toBe(true);
    expect(diagnostic.httpStatus).toBe(200);
    expect(diagnostic.credentialSource).toBe("market_data");
    expect(diagnostic.candleCount).toBe(5);
    expect(mocked.calls[0]?.headers["APCA-API-KEY-ID"]).toBe(MARKET_KEY);
    expect(mocked.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("uses paper keys for IEX GET only after explicit selection", async () => {
    const mocked = mockTransport(() => ({ status: 200, body: { bars: { TSLA: barsFor(["TSLA"], 5).TSLA } } }));
    const report = await runTraderAlpacaAuth({
      env: env(),
      nowMs: NOW,
      credentialSource: "paper",
      transport: mocked.transport,
    });
    expect(report.diagnostic.ok).toBe(true);
    expect(report.diagnostic.credentialSource).toBe("paper");
    expect(mocked.calls[0]?.headers["APCA-API-KEY-ID"]).toBe(PAPER_KEY);
    expect(mocked.calls[0]?.headers["APCA-API-KEY-ID"]).not.toBe(MARKET_KEY);
  });

  it("fails closed on HTTP 401 without substituting the other key pair", async () => {
    const mocked = mockTransport((request) => {
      expect(request.headers["APCA-API-KEY-ID"]).toBe(MARKET_KEY);
      return { status: 401, body: "unauthorized" };
    });
    const diagnostic = await diagnoseAlpacaIexAuth({ env: env(), nowMs: NOW, transport: mocked.transport });
    expect(diagnostic.ok).toBe(false);
    expect(diagnostic.httpStatus).toBe(401);
    expect(diagnostic.errorCode).toBe("auth_rejected");
    expect(mocked.calls).toHaveLength(1);
  });

  it("fails closed on other API errors", async () => {
    const mocked = mockTransport(() => ({ status: 500, body: "error" }));
    const diagnostic = await diagnoseAlpacaIexAuth({ env: env(), nowMs: NOW, transport: mocked.transport });
    expect(diagnostic.ok).toBe(false);
    expect(diagnostic.errorCode).toBe("provider_error");
  });

  it("does not leak credentials or headers in the report", async () => {
    const mocked = mockTransport(() => ({ status: 401, body: "unauthorized" }));
    const report = await runTraderAlpacaAuth({ env: env(), nowMs: NOW, transport: mocked.transport });
    const text = reportAlpacaAuth(report).join("\n");
    expect(text).not.toContain(MARKET_KEY);
    expect(text).not.toContain(MARKET_SECRET);
    expect(text).not.toContain(PAPER_KEY);
    expect(text).not.toContain(PAPER_SECRET);
    expect(text).not.toContain("APCA-API-KEY-ID");
    expect(text).not.toContain("APCA-API-SECRET-KEY");
  });
});

describe("trader-alpaca-auth scanner", () => {
  it("retrieves genuine completed candles for the watchlist after authentication", async () => {
    const symbols = DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol);
    const diagnose = mockTransport(() => ({ status: 200, body: { bars: { TSLA: barsFor(["TSLA"], 5).TSLA } } }));
    const scanner = mockTransport((request) => {
      const url = new URL(request.url);
      if (url.pathname.includes("/quotes/latest")) {
        return { status: 200, body: { quotes: Object.fromEntries(symbols.map((symbol) => [symbol, { t: "2026-12-18T21:59:50Z", bp: 100, ap: 100.1 }])) } };
      }
      return { status: 200, body: { bars: barsFor(symbols), next_page_token: null } };
    });
    const report = await runTraderAlpacaAuth({
      env: env({ ALPACA_MARKET_DATA_CREDENTIAL_SOURCE: "paper" }),
      nowMs: NOW,
      scan: true,
      transport: diagnose.transport,
      scannerTransport: scanner.transport,
    });
    expect(report.diagnostic.ok).toBe(true);
    expect(report.scan?.symbolsScanned).toBe(20);
    expect(report.symbols.every((item) => item.ok && item.candleCount >= 30)).toBe(true);
    expect(report.scanStatus === "NO_SETUP_FOUND" || report.scanStatus === "SETUPS_FOUND").toBe(true);
    expect(scanner.calls.every((call) => call.method === "GET")).toBe(true);
    expect(scanner.calls.every((call) => call.url.includes("feed=iex"))).toBe(true);
  });

  it("reports NO_SETUP_FOUND rather than an authentication failure when candles are valid", async () => {
    const symbols = DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol);
    const diagnose = mockTransport(() => ({ status: 200, body: { bars: { TSLA: barsFor(["TSLA"], 5).TSLA } } }));
    const scanner = mockTransport((request) => {
      const url = new URL(request.url);
      if (url.pathname.includes("/quotes/latest")) return { status: 200, body: { quotes: {} } };
      return { status: 200, body: { bars: barsFor(symbols), next_page_token: null } };
    });
    const report = await runTraderAlpacaAuth({
      env: env(),
      nowMs: NOW,
      scan: true,
      transport: diagnose.transport,
      scannerTransport: scanner.transport,
    });
    expect(report.scanStatus).toBe("NO_SETUP_FOUND");
    expect(report.diagnostic.errorCode).toBeNull();
  });

  it("reports individual symbol failures", async () => {
    const symbols = DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol).filter((symbol) => symbol !== "TSLA");
    const diagnose = mockTransport(() => ({ status: 200, body: { bars: { TSLA: barsFor(["TSLA"], 5).TSLA } } }));
    const scanner = mockTransport((request) => {
      const url = new URL(request.url);
      if (url.pathname.includes("/quotes/latest")) return { status: 200, body: { quotes: {} } };
      return { status: 200, body: { bars: barsFor(symbols), next_page_token: null } };
    });
    const report = await runTraderAlpacaAuth({
      env: env(),
      nowMs: NOW,
      scan: true,
      transport: diagnose.transport,
      scannerTransport: scanner.transport,
    });
    expect(report.symbols.find((item) => item.symbol === "TSLA")?.ok).toBe(false);
    expect(report.symbols.find((item) => item.symbol === "AAPL")?.ok).toBe(true);
  });

  it("does not submit orders and keeps authorization flags false", async () => {
    const mocked = mockTransport(() => ({ status: 200, body: { bars: { TSLA: barsFor(["TSLA"], 5).TSLA } } }));
    const report = await runTraderAlpacaAuth({ env: env(), nowMs: NOW, transport: mocked.transport });
    expect(report.orderAuthorized).toBe(false);
    expect(report.submissionEnabled).toBe(false);
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
    expect(mocked.calls.some((call) => call.method !== "GET")).toBe(false);
  });

  it("treats paper-source scanner credentials as configured", () => {
    const gate = readTraderScannerLiveGate(env({
      ALPACA_MARKET_DATA_CREDENTIAL_SOURCE: "paper",
      ALPACA_API_KEY_ID: "",
      ALPACA_API_SECRET_KEY: "",
    }));
    expect(gate.credentialsConfigured).toBe(true);
    expect(gate.liveDataEnabled).toBe(true);
    const selected = selectTraderScannerProvider({
      env: env({ ALPACA_MARKET_DATA_CREDENTIAL_SOURCE: "paper" }),
      allowNetwork: true,
    });
    expect(selected.describe().available).toBe(true);
  });
});
