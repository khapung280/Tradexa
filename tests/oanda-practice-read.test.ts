import { describe, expect, it } from "vitest";
import type { OandaTransport } from "../src/oanda/client.ts";
import { oandaEndpointAllowed } from "../src/oanda/marketData.ts";
import {
  describePracticeRiskBoundary,
  oandaPracticeReadEndpointAllowed,
  readEurUsdInstrument,
  readPracticeAccountSummary,
} from "../src/oanda/practiceRead.ts";

const TOKEN = "practice-token-value";
const ACCOUNT = "101-001-1234567-001";

function practiceEnv(): NodeJS.ProcessEnv {
  return {
    OANDA_ENVIRONMENT: "practice",
    OANDA_MARKET_DATA_ENABLED: "true",
    OANDA_API_TOKEN: TOKEN,
    OANDA_ACCOUNT_ID: ACCOUNT,
  };
}

function summaryBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    account: {
      currency: "USD",
      balance: "1000.50",
      NAV: "1001.25",
      unrealizedPL: "0.75",
      marginUsed: "10.00",
      marginAvailable: "991.25",
      openTradeCount: 1,
      id: ACCOUNT,
      ...overrides,
    },
  });
}

function instrumentBody(overrides: Record<string, unknown> = {}, omit: readonly string[] = []): string {
  const instrument: Record<string, unknown> = {
    name: "EUR_USD",
    displayPrecision: 5,
    pipLocation: -4,
    minimumTradeSize: "1",
    tradeUnitsPrecision: 0,
    maximumOrderUnits: "100000000",
    marginRate: "0.02",
    ...overrides,
  };
  for (const key of omit) delete instrument[key];
  return JSON.stringify({ instruments: [instrument] });
}

function mockTransport(body: string, status = 200): { transport: OandaTransport; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    transport: async (request) => {
      calls.push(`${request.method} ${request.url}`);
      expect(request.method).toBe("GET");
      expect(request.url.includes(TOKEN)).toBe(false);
      return { status, body, headers: {} };
    },
  };
}

describe("OANDA practice read-only account and instrument", () => {
  it("reads a valid practice account summary without keeping the account id", async () => {
    const { transport, calls } = mockTransport(summaryBody());
    const result = await readPracticeAccountSummary({ env: practiceEnv(), transport, sleep: async () => undefined });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      currency: "USD",
      balance: 1000.5,
      nav: 1001.25,
      unrealizedPL: 0.75,
      marginUsed: 10,
      marginAvailable: 991.25,
      openTradeCount: { available: true, value: 1 },
    });
    expect(calls[0]).toContain("https://api-fxpractice.oanda.com/v3/accounts/");
    expect(calls[0]).toContain("/summary");
    expect(JSON.stringify(result).includes(ACCOUNT)).toBe(false);
    expect(JSON.stringify(result).includes(TOKEN)).toBe(false);
    expect(result.ordersEnabled).toBe(false);
    expect(result.executableOrder).toBe(false);
    const boundary = describePracticeRiskBoundary(result.value);
    expect(boundary.maxRiskPercent).toBe(2);
    expect(boundary.maxLots).toBe(2);
    expect(boundary.maxDailyLoss).toBe(100);
    expect(boundary.maxProjectedMarginUtilizationPercent).toBe(25);
    expect(boundary.marginSafetyFactor).toBe(2);
    expect(boundary.executableOrder).toBe(false);
    expect(boundary.accountCurrency).toBe("USD");
  });

  it("rejects missing and invalid account financial fields", async () => {
    const missing = await readPracticeAccountSummary({
      env: practiceEnv(),
      transport: mockTransport(summaryBody({ balance: undefined })).transport,
      sleep: async () => undefined,
    });
    expect(missing).toMatchObject({ ok: false, reason: "invalid_balance" });
    const negative = await readPracticeAccountSummary({
      env: practiceEnv(),
      transport: mockTransport(summaryBody({ marginUsed: "-1.00" })).transport,
      sleep: async () => undefined,
    });
    expect(negative).toMatchObject({ ok: false, reason: "invalid_margin_used" });
    const omittedCount = await readPracticeAccountSummary({
      env: practiceEnv(),
      transport: mockTransport(JSON.stringify({
        account: {
          currency: "USD",
          balance: "1.00",
          NAV: "1.00",
          unrealizedPL: "0.00",
          marginUsed: "0.00",
          marginAvailable: "1.00",
        },
      })).transport,
      sleep: async () => undefined,
    });
    expect(omittedCount.ok).toBe(true);
    if (!omittedCount.ok) return;
    expect(omittedCount.value.openTradeCount).toEqual({ available: false, reason: "unavailable" });
  });

  it("reads EUR_USD metadata and reports omitted optional fields as unavailable", async () => {
    const full = await readEurUsdInstrument({
      env: practiceEnv(),
      transport: mockTransport(instrumentBody()).transport,
      sleep: async () => undefined,
    });
    expect(full.ok).toBe(true);
    if (!full.ok) return;
    expect(full.value).toEqual({
      name: "EUR_USD",
      displayPrecision: 5,
      pipLocation: -4,
      minimumTradeSize: 1,
      tradeUnitsPrecision: 0,
      maximumOrderUnits: { available: true, value: 100000000 },
      marginRate: { available: true, value: 0.02 },
    });
    const partial = await readEurUsdInstrument({
      env: practiceEnv(),
      transport: mockTransport(instrumentBody({}, ["maximumOrderUnits", "marginRate"])).transport,
      sleep: async () => undefined,
    });
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;
    expect(partial.value.maximumOrderUnits).toEqual({ available: false, reason: "unavailable" });
    expect(partial.value.marginRate).toEqual({ available: false, reason: "unavailable" });
    expect(partial.value.displayPrecision).toBe(5);
  });

  it("rejects an invalid instrument response", async () => {
    const wrong = await readEurUsdInstrument({
      env: practiceEnv(),
      transport: mockTransport(instrumentBody({ name: "GBP_USD" })).transport,
      sleep: async () => undefined,
    });
    expect(wrong).toMatchObject({ ok: false, reason: "unexpected_instrument" });
    const broken = await readEurUsdInstrument({
      env: practiceEnv(),
      transport: mockTransport("{\"instruments\":[]}").transport,
      sleep: async () => undefined,
    });
    expect(broken).toMatchObject({ ok: false, reason: "invalid_instrument_response" });
  });

  it("rejects a non-practice host, non-GET methods, and order endpoints", () => {
    const summary = new URL(`https://api-fxpractice.oanda.com/v3/accounts/${ACCOUNT}/summary`);
    const instrument = new URL(`https://api-fxpractice.oanda.com/v3/accounts/${ACCOUNT}/instruments?instruments=EUR_USD`);
    const live = new URL("https://api-fxtrade.oanda.com/v3/accounts/x/summary");
    const orders = new URL("https://api-fxpractice.oanda.com/v3/accounts/x/orders");
    expect(oandaPracticeReadEndpointAllowed("GET", summary)).toBe(true);
    expect(oandaPracticeReadEndpointAllowed("GET", instrument)).toBe(true);
    expect(oandaPracticeReadEndpointAllowed("GET", live)).toBe(false);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(oandaPracticeReadEndpointAllowed(method, summary)).toBe(false);
      expect(oandaPracticeReadEndpointAllowed(method, orders)).toBe(false);
    }
    expect(oandaPracticeReadEndpointAllowed("GET", orders)).toBe(false);
    expect(oandaPracticeReadEndpointAllowed("GET", new URL("https://api-fxpractice.oanda.com/v3/accounts/x/trades"))).toBe(false);
    expect(oandaPracticeReadEndpointAllowed("GET", new URL("https://api-fxpractice.oanda.com/v3/accounts/x/positions"))).toBe(false);
    expect(oandaPracticeReadEndpointAllowed("GET", new URL("https://api-fxpractice.oanda.com/v3/accounts/x/transactions"))).toBe(false);
    expect(oandaEndpointAllowed("GET", "/v3/accounts/x/summary")).toBe(false);
    expect(oandaEndpointAllowed("GET", "/v3/accounts/x/instruments")).toBe(false);
    expect(oandaEndpointAllowed("POST", "/v3/accounts/x/orders")).toBe(false);
    expect(oandaEndpointAllowed("GET", "/v3/accounts/x/instruments/EUR_USD/candles")).toBe(true);
  });

  it("redacts a token in the body and does not return a submit method", async () => {
    const leaked = await readPracticeAccountSummary({
      env: practiceEnv(),
      transport: mockTransport(summaryBody({ alias: TOKEN })).transport,
      sleep: async () => undefined,
    });
    expect(leaked.ok).toBe(false);
    expect(JSON.stringify(leaked).includes(TOKEN)).toBe(false);
    expect(JSON.stringify(leaked).includes(ACCOUNT)).toBe(false);
    const exported = await import("../src/oanda/practiceRead.ts");
    expect(Object.keys(exported).some((name) => /submit|order|post/i.test(name))).toBe(false);
  });

  it("reports transport failure and timeout without retrying forever", async () => {
    let failures = 0;
    const failed = await readPracticeAccountSummary({
      env: practiceEnv(),
      transport: async () => {
        failures += 1;
        throw new Error("socket down");
      },
      sleep: async () => undefined,
    });
    expect(failed).toMatchObject({ ok: false, reason: "transport_failed", attempts: 1 });
    expect(failures).toBe(1);
    const timedOut = await readPracticeAccountSummary({
      env: practiceEnv(),
      timeoutMs: 5,
      transport: (request) => new Promise((_, reject) => {
        request.signal.addEventListener("abort", () => {
          const error = new Error("timeout");
          error.name = "AbortError";
          reject(error);
        });
      }),
      sleep: async () => undefined,
    });
    expect(timedOut).toMatchObject({ ok: false, reason: "timeout" });
    expect(timedOut.attempts).toBeLessThanOrEqual(3);
  });
});
