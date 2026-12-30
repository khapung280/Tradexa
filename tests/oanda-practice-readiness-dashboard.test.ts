import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { QUOTE_MAX_AGE_MS } from "../src/jforex/conversion.ts";
import type { OandaTransport } from "../src/oanda/client.ts";
import { PRACTICE_REST_ORIGIN } from "../src/oanda/marketData.ts";
import { PRACTICE_ORDER_NETWORK_ENABLED } from "../src/oanda/practiceExecution.ts";
import type { PracticeReadinessReport } from "../src/oanda/practiceReadinessReport.ts";
import { createPracticeReadFetchTransport, oandaPracticeDashboardGetAllowed } from "../src/oanda/practiceReadTransport.ts";
import { handleDashboardRequest } from "../src/web/api.ts";

const NOW = Date.UTC(2026, 11, 16, 10, 52, 30);
const TOKEN = "practice-token-value";
const ACCOUNT = "practice-test-account";
const DAY_START = Date.UTC(2026, 11, 16);
const DAY_END = Date.UTC(2026, 11, 17);

function practiceEnv(): NodeJS.ProcessEnv {
  return {
    OANDA_ENVIRONMENT: "practice",
    OANDA_MARKET_DATA_ENABLED: "true",
    OANDA_API_TOKEN: TOKEN,
    OANDA_ACCOUNT_ID: ACCOUNT,
  };
}

function accountBody(): string {
  return JSON.stringify({
    account: {
      currency: "USD",
      balance: "100000.0000",
      NAV: "100000.0000",
      unrealizedPL: "0.0000",
      marginUsed: "0.0000",
      marginAvailable: "100000.0000",
      openTradeCount: 0,
    },
  });
}

function instrumentBody(): string {
  return JSON.stringify({
    instruments: [{
      name: "EUR_USD",
      displayPrecision: 5,
      pipLocation: -4,
      minimumTradeSize: "1",
      tradeUnitsPrecision: 0,
      maximumOrderUnits: "100000000",
      marginRate: "0.02",
    }],
  });
}

function priceBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    prices: [{
      instrument: "EUR_USD",
      time: new Date(NOW).toISOString(),
      tradeable: true,
      bids: [{ price: "1.09990", liquidity: 1000000 }],
      asks: [{ price: "1.10035", liquidity: 1000000 }],
      ...overrides,
    }],
  });
}

function emptyDayBody(): string {
  return JSON.stringify({
    from: new Date(DAY_START).toISOString(),
    to: new Date(DAY_END).toISOString(),
    pageSize: 500,
    count: 0,
    lastTransactionID: "4",
    pages: [],
  });
}

function routedTransport(options: {
  account?: string | "fail";
  instrument?: string | "fail";
  price?: string | "fail";
  transactions?: string | "fail";
} = {}): { transport: OandaTransport; urls: string[] } {
  const urls: string[] = [];
  const transport: OandaTransport = async (request) => {
    urls.push(request.url);
    const url = new URL(request.url);
    expect(request.method).toBe("GET");
    expect(url.origin).toBe(PRACTICE_REST_ORIGIN);
    expect(url.pathname.includes("/orders")).toBe(false);
    expect(request.url.includes(TOKEN)).toBe(false);
    if (url.pathname.endsWith("/summary")) {
      if (options.account === "fail") return { status: 503, body: "{}", headers: {} };
      return { status: 200, body: options.account ?? accountBody(), headers: {} };
    }
    if (url.pathname.endsWith("/instruments")) {
      if (options.instrument === "fail") return { status: 503, body: "{}", headers: {} };
      return { status: 200, body: options.instrument ?? instrumentBody(), headers: {} };
    }
    if (url.pathname.endsWith("/pricing")) {
      if (options.price === "fail") return { status: 503, body: "{}", headers: {} };
      return { status: 200, body: options.price ?? priceBody(), headers: {} };
    }
    if (url.pathname.endsWith("/transactions")) {
      if (options.transactions === "fail") return { status: 503, body: "{}", headers: {} };
      return { status: 200, body: options.transactions ?? emptyDayBody(), headers: {} };
    }
    throw new Error(`unexpected ${url.pathname}`);
  };
  return { transport, urls };
}

async function readiness(transport: OandaTransport, extras: Record<string, unknown> = {}): Promise<PracticeReadinessReport> {
  const response = await handleDashboardRequest({
    method: "GET",
    path: "/api/oanda-readiness",
    search: new URLSearchParams(),
    peer: "127.0.0.1",
    authorization: null,
    nowMs: NOW,
    token: null,
    oandaLedgerPath: "C:/missing-oanda-readiness.jsonl",
    practiceHalt: "fail_closed",
    practiceEnv: practiceEnv(),
    practiceTransport: transport,
    practiceSleep: async () => undefined,
    practiceClock: () => NOW,
    ...extras,
  });
  expect(response.status).toBe(200);
  return JSON.parse(response.body) as PracticeReadinessReport;
}

describe("OANDA practice readiness dashboard integration", () => {
  it("wires actual account and quote reader results into the readiness report", async () => {
    const { transport, urls } = routedTransport();
    const body = await readiness(transport);
    expect(body.account.currency).toBe("USD");
    expect(body.account.nav).toBe(100000);
    expect(body.account.openTradeCount).toBe(0);
    expect(body.account.balance).toBe(100000);
    expect(body.instrument.displayPrecision).toBe(5);
    expect(body.instrument.pipLocation).toBe(-4);
    expect(body.instrument.tradeable).toBe(true);
    expect(body.market.bid).toBe(1.0999);
    expect(body.market.ask).toBe(1.10035);
    expect(body.market.spreadPips).toBe(4.5);
    expect(body.market.quoteAgeMs).toBe(0);
    expect(body.market.quoteQuality).toBe("fresh");
    expect(body.dailyRealized.loss).toBe(0);
    expect(body.environment.selected).toBe("practice");
    expect(urls.some((url) => url.includes("/summary"))).toBe(true);
    expect(urls.some((url) => url.includes("/pricing"))).toBe(true);
    expect(urls.some((url) => url.includes("/orders"))).toBe(false);
    expect(body.tradeReady).toBe(false);
    expect(body.overallReadiness).toBe("BLOCKED");
  });

  it("never treats empty or unavailable inputs as valid data", async () => {
    const { transport } = routedTransport({ account: "fail", instrument: "fail", price: "fail", transactions: "fail" });
    const body = await readiness(transport);
    expect(body.account.nav).toBeNull();
    expect(body.account.currency).toBeNull();
    expect(body.market.bid).toBeNull();
    expect(body.market.ask).toBeNull();
    expect(body.market.quoteQuality).toBe("unavailable");
    expect(body.readers.account.ok).toBe(false);
    expect(body.readers.quote.ok).toBe(false);
    expect(body.components.marketData).not.toBe("PASS");
    expect(body.tradeReady).toBe(false);
    expect(body.overallReadiness).toBe("BLOCKED");
  });

  it("does not treat a quote that arrives after request start as a future quote", async () => {
    const later = NOW + 800;
    const { transport } = routedTransport({ price: priceBody({ time: new Date(NOW + 400).toISOString() }) });
    const body = await readiness(transport, { practiceClock: () => later });
    expect(body.market.quoteAgeMs).toBe(400);
    expect(body.market.quoteFresh).toBe(true);
    expect(body.market.quoteQuality).toBe("fresh");
    expect(body.blockers.map((item) => item.code)).not.toContain("future_quote");
    expect(body.tradeReady).toBe(false);
  });

  it("classifies quote freshness from the clock after the pricing response", async () => {
    let nowMs = NOW;
    const { transport } = routedTransport({ price: priceBody({ time: new Date(NOW + 400).toISOString() }) });
    const delayed: OandaTransport = async (request) => {
      const response = await transport(request);
      if (new URL(request.url).pathname.endsWith("/pricing")) nowMs = NOW + 800;
      return response;
    };
    const body = await readiness(delayed, { practiceClock: () => nowMs });
    expect(body.readers.quote).toMatchObject({ attempted: true, ok: true, reason: null, quality: "valid" });
    expect(body.market.quoteAgeMs).toBe(400);
    expect(body.market.quoteFresh).toBe(true);
    expect(body.market.quoteQuality).toBe("fresh");
    expect(body.blockers.map((item) => item.code)).not.toContain("stale_quote");
    expect(body.tradeReady).toBe(false);
  });

  it("keeps a stale quote blocked and still reports the observed age", async () => {
    const staleTime = new Date(NOW - QUOTE_MAX_AGE_MS - 1).toISOString();
    const { transport } = routedTransport({ price: priceBody({ time: staleTime }) });
    const body = await readiness(transport);
    expect(body.market.bid).toBe(1.0999);
    expect(body.market.ask).toBe(1.10035);
    expect(body.market.quoteAgeMs).toBe(QUOTE_MAX_AGE_MS + 1);
    expect(body.market.quoteFresh).toBe(false);
    expect(body.market.quoteQuality).toBe("stale");
    expect(body.blockers.map((item) => item.code)).toContain("stale_quote");
    expect(body.components.marketData).toBe("BLOCKED");
    expect(body.tradeReady).toBe(false);
  });

  it("keeps a missing signal blocked", async () => {
    const { transport } = routedTransport();
    const body = await readiness(transport);
    expect(body.strategy.finalStatus).not.toBe("CONFIRMED_BUY");
    expect(body.strategy.finalStatus).not.toBe("CONFIRMED_SELL");
    expect(body.market.h1LatestCandleUtc).toBeNull();
    expect(body.market.h4LatestCandleUtc).toBeNull();
    expect(body.components.signalEligibility).toBe("BLOCKED");
    expect(body.signalEligible).toBe(false);
    expect(body.tradeReady).toBe(false);
  });

  it("keeps emergency halt fail_closed blocked", async () => {
    const { transport } = routedTransport();
    const body = await readiness(transport, { practiceHalt: "fail_closed" });
    expect(body.risk.emergencyHalt).toBe("fail_closed");
    expect(body.components.emergencyHalt).toBe("BLOCKED");
    expect(body.blockers.map((item) => item.code)).toContain("emergency_halt");
    expect(body.tradeReady).toBe(false);
  });

  it("reports the execution-disabled state accurately", async () => {
    const { transport } = routedTransport();
    const body = await readiness(transport);
    expect(body.ordersEnabled).toBe(false);
    expect(body.orderAuthorized).toBe(false);
    expect(body.executionAvailable).toBe(false);
    expect(body.liveTrading).toBe(false);
    expect(body.liveTradingEnabled).toBe(false);
    expect(body.signalEligible).toBe(false);
    expect(body.executableOrder).toBe(false);
    expect(body.practiceOrderNetworkEnabled).toBe(false);
    expect(PRACTICE_ORDER_NETWORK_ENABLED).toBe(false);
    expect(body.components.execution).toBe("BLOCKED");
    expect(body.components.providerCutover).toBe("BLOCKED");
    expect(body.activeProvider).toBe("jforex");
    expect(body.cutover).toBe("not_approved");
  });

  it("does not claim trade readiness when account and quote reads succeed", async () => {
    const { transport } = routedTransport();
    const body = await readiness(transport);
    expect(body.account.status).toBe("valid");
    expect(body.market.quoteFresh).toBe(true);
    expect(body.tradeReady).toBe(false);
    expect(body.overallReadiness).toBe("BLOCKED");
    expect(body.components.marketData).not.toBe("PASS");
    const page = readFileSync("src/web/public/app.js", "utf8");
    expect(page).toContain("data.tradeReady === true && data.overallReadiness === \"PASS\"");
    expect(page).toContain("Trade ready");
    expect(page).not.toContain("Trade ready true");
  });

  it("does not expose credentials or account identifiers", async () => {
    const { transport } = routedTransport();
    const body = await readiness(transport);
    const serialized = JSON.stringify(body);
    expect(serialized.includes(TOKEN)).toBe(false);
    expect(serialized.includes(ACCOUNT)).toBe(false);
    expect(serialized.toLowerCase().includes("bearer")).toBe(false);
    expect(serialized.includes("OANDA_API_TOKEN")).toBe(false);
  });

  it("rejects order paths on the readiness GET transport", async () => {
    const orders = new URL(`/v3/accounts/${ACCOUNT}/orders`, PRACTICE_REST_ORIGIN);
    const live = new URL(`/v3/accounts/${ACCOUNT}/summary`, "https://api-fxtrade.oanda.com");
    const summary = new URL(`/v3/accounts/${ACCOUNT}/summary`, PRACTICE_REST_ORIGIN);
    expect(oandaPracticeDashboardGetAllowed("GET", orders)).toBe(false);
    expect(oandaPracticeDashboardGetAllowed("POST", summary)).toBe(false);
    expect(oandaPracticeDashboardGetAllowed("GET", live)).toBe(false);
    expect(oandaPracticeDashboardGetAllowed("GET", summary)).toBe(true);
    const transport = createPracticeReadFetchTransport(async () => {
      throw new Error("fetch should not run");
    });
    await expect(transport({
      method: "GET",
      url: orders.toString(),
      headers: {},
      signal: new AbortController().signal,
    })).rejects.toThrow("practice_host_rejected");
  });
});
