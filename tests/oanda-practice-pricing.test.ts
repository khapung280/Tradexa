import { describe, expect, it } from "vitest";
import type { OandaTransport } from "../src/oanda/client.ts";
import { oandaEndpointAllowed, PRACTICE_REST_ORIGIN } from "../src/oanda/marketData.ts";
import { assessPracticeTradeRisk, type PracticeRiskInput } from "../src/oanda/practiceRisk.ts";
import { oandaPracticeReadEndpointAllowed } from "../src/oanda/practiceRead.ts";
import {
  describePracticeRiskInputs,
  oandaPracticePriceEndpointAllowed,
  practiceAccountConversion,
  readPracticeEurUsdPrice,
  readPracticeEurUsdQuoteObservation,
  validatePracticeDailyLoss,
} from "../src/oanda/practicePricing.ts";

const NOW = Date.UTC(2026, 11, 16, 10, 52, 30);
const TOKEN = "practice-token-value";
const ACCOUNT = "practice-test-account";

function practiceEnv(): NodeJS.ProcessEnv {
  return {
    OANDA_ENVIRONMENT: "practice",
    OANDA_MARKET_DATA_ENABLED: "true",
    OANDA_API_TOKEN: TOKEN,
    OANDA_ACCOUNT_ID: ACCOUNT,
  };
}

function priceBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    prices: [{
      instrument: "EUR_USD",
      time: new Date(NOW).toISOString().replace(".000Z", ".000456789Z"),
      tradeable: true,
      bids: [{ price: "1.09990", liquidity: 1000000 }],
      asks: [{ price: "1.10000", liquidity: 1000000 }],
      ...overrides,
    }],
  });
}

function transportFor(body: string, status = 200): { transport: OandaTransport; state: { calls: number } } {
  const state = { calls: 0 };
  const transport: OandaTransport = async (request) => {
    state.calls += 1;
    const url = new URL(request.url);
    expect(url.origin).toBe(PRACTICE_REST_ORIGIN);
    expect(url.pathname.endsWith("/pricing")).toBe(true);
    expect(url.searchParams.get("instruments")).toBe("EUR_USD");
    expect(request.url.includes(TOKEN)).toBe(false);
    expect(request.method).toBe("GET");
    return { status, body, headers: {} };
  };
  return { transport, state };
}

function riskInput(overrides: Partial<PracticeRiskInput> = {}): PracticeRiskInput {
  return {
    summary: { currency: "USD", balance: 10_000, nav: 100_000, unrealizedPL: 0, marginUsed: 0, marginAvailable: 50_000, openTradeCount: { available: true, value: 0 } },
    instrument: { name: "EUR_USD", displayPrecision: 5, pipLocation: -4, minimumTradeSize: 1, tradeUnitsPrecision: 0, maximumOrderUnits: { available: true, value: 200_000 }, marginRate: { available: true, value: 0.02 } },
    direction: "BUY",
    riskPercent: 2,
    bid: 1.09990,
    ask: 1.10000,
    stopLossPrice: 1.09500,
    takeProfitPrice: 1.10500,
    quoteToAccountRate: null,
    accountObservedAtMs: NOW,
    quoteObservedAtMs: NOW,
    nowMs: NOW,
    dailyLoss: { currency: "USD", loss: 0 },
    emergencyHalt: "separately_cleared",
    idempotencyKey: "practice-price-001",
    existingIntentKeys: [],
    ...overrides,
  };
}

describe("OANDA practice EUR_USD pricing", () => {
  it("accepts one fresh practice quote and keeps the existing allowlists closed", async () => {
    const { transport, state } = transportFor(priceBody());
    const result = await readPracticeEurUsdPrice({ env: practiceEnv(), transport, nowMs: NOW, displayPrecision: 5, sleep: async () => undefined });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({ instrument: "EUR_USD", bid: 1.09990, ask: 1.10000, quoteObservedAtMs: NOW, ageMs: 0 });
    expect(result.executableOrder).toBe(false);
    expect(result.ordersEnabled).toBe(false);
    expect(JSON.stringify(result).includes(ACCOUNT)).toBe(false);
    expect(state.calls).toBe(1);
    const pricing = new URL(`/v3/accounts/${ACCOUNT}/pricing?instruments=EUR_USD`, PRACTICE_REST_ORIGIN);
    const live = new URL(pricing.pathname + pricing.search, "https://api-fxtrade.oanda.com");
    expect(oandaPracticePriceEndpointAllowed("GET", pricing)).toBe(true);
    expect(oandaPracticePriceEndpointAllowed("GET", live)).toBe(false);
    expect(oandaPracticePriceEndpointAllowed("POST", pricing)).toBe(false);
    expect(oandaPracticePriceEndpointAllowed("GET", new URL(`/v3/accounts/${ACCOUNT}/pricing?instruments=GBP_USD`, PRACTICE_REST_ORIGIN))).toBe(false);
    expect(oandaPracticePriceEndpointAllowed("GET", new URL(`/v3/accounts/${ACCOUNT}/pricing/stream?instruments=EUR_USD`, PRACTICE_REST_ORIGIN))).toBe(false);
    expect(oandaEndpointAllowed("GET", pricing.pathname)).toBe(false);
    expect(oandaPracticeReadEndpointAllowed("GET", pricing)).toBe(false);
    expect(describePracticeRiskInputs().quoteMaxAgeMs).toBe(15_000);
  });

  it("rejects a missing side, an off-grid price, a stale time, and a non-tradeable quote", async () => {
    const missingBid = await readPracticeEurUsdPrice({ env: practiceEnv(), transport: transportFor(priceBody({ bids: [] })).transport, nowMs: NOW, displayPrecision: 5, sleep: async () => undefined });
    expect(missingBid).toMatchObject({ ok: false, reason: "missing_bid" });
    const missingAsk = await readPracticeEurUsdPrice({ env: practiceEnv(), transport: transportFor(priceBody({ asks: [] })).transport, nowMs: NOW, displayPrecision: 5, sleep: async () => undefined });
    expect(missingAsk).toMatchObject({ ok: false, reason: "missing_ask" });
    const coarse = await readPracticeEurUsdPrice({ env: practiceEnv(), transport: transportFor(priceBody({ bids: [{ price: "1.099901" }] })).transport, nowMs: NOW, displayPrecision: 5, sleep: async () => undefined });
    expect(coarse).toMatchObject({ ok: false, reason: "invalid_price_precision" });
    const stale = await readPracticeEurUsdPrice({ env: practiceEnv(), transport: transportFor(priceBody()).transport, nowMs: NOW + 15_001, displayPrecision: 5, sleep: async () => undefined });
    expect(stale).toMatchObject({ ok: false, reason: "stale_quote" });
    const closed = await readPracticeEurUsdPrice({ env: practiceEnv(), transport: transportFor(priceBody({ tradeable: false })).transport, nowMs: NOW, displayPrecision: 5, sleep: async () => undefined });
    expect(closed).toMatchObject({ ok: false, reason: "not_tradeable", executableOrder: false });
  });

  it("observes quote freshness after the pricing response when a clock is supplied", async () => {
    let nowMs = NOW;
    const { transport } = transportFor(priceBody({ time: new Date(NOW + 400).toISOString() }));
    const delayed: OandaTransport = async (request) => {
      const response = await transport(request);
      nowMs = NOW + 800;
      return response;
    };
    const observed = await readPracticeEurUsdQuoteObservation({
      env: practiceEnv(),
      transport: delayed,
      nowMs: NOW,
      displayPrecision: 5,
      sleep: async () => undefined,
      clock: () => nowMs,
    });
    expect(observed.ok).toBe(true);
    if (!observed.ok) return;
    expect(observed.value.validity).toBe("valid");
    expect(observed.value.ageMs).toBe(400);
    expect(observed.executableOrder).toBe(false);
    const stale = await readPracticeEurUsdQuoteObservation({
      env: practiceEnv(),
      transport: transportFor(priceBody()).transport,
      nowMs: NOW,
      displayPrecision: 5,
      sleep: async () => undefined,
      clock: () => NOW + 15_001,
    });
    expect(stale.ok).toBe(true);
    if (!stale.ok) return;
    expect(stale.value.validity).toBe("stale");
    expect(stale.value.reason).toBe("stale_quote");
  });

  it("requires a supplied daily loss in the account currency and a conversion rate outside USD", () => {
    expect(validatePracticeDailyLoss("USD", null)).toMatchObject({ ok: false, reason: "daily_loss_unvalidated" });
    expect(validatePracticeDailyLoss("USD", { currency: "USD", loss: -1 })).toMatchObject({ ok: false, reason: "invalid_daily_loss" });
    expect(validatePracticeDailyLoss("USD", { currency: "CHF", loss: 0 })).toMatchObject({ ok: false, reason: "daily_loss_currency_mismatch" });
    expect(validatePracticeDailyLoss("USD", { currency: "USD", loss: 100 })).toMatchObject({ ok: false, reason: "daily_loss_limit" });
    expect(validatePracticeDailyLoss("USD", { currency: "USD", loss: 0 })).toMatchObject({ ok: true, source: "supplied_in_account_currency" });
    expect(assessPracticeTradeRisk(riskInput({ dailyLoss: null })).reasons).toContain("daily_loss_unvalidated");
    expect(practiceAccountConversion("USD", null)).toEqual({ required: false, quoteToAccountRate: 1 });
    expect(practiceAccountConversion("CHF", null)).toMatchObject({ required: true, reason: "conversion_required" });
    expect(practiceAccountConversion("CHF", 0.91)).toMatchObject({ required: true, quoteToAccountRate: 0.91, reason: "conversion_supplied" });
    const usd = assessPracticeTradeRisk(riskInput({ quoteToAccountRate: practiceAccountConversion("USD", null).quoteToAccountRate }));
    expect(usd.status).toBe("checks_passed");
    expect(usd.executableOrder).toBe(false);
    const chf = assessPracticeTradeRisk(riskInput({
      summary: { ...riskInput().summary, currency: "CHF" },
      dailyLoss: { currency: "CHF", loss: 0 },
      quoteToAccountRate: practiceAccountConversion("CHF", null).quoteToAccountRate,
    }));
    expect(chf.reasons).toContain("conversion_required");
    expect(chf.status).toBe("blocked");
  });
});
