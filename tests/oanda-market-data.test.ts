import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listStrategies } from "../src/backtest/strategies.js";
import { EURUSD_SDK_DEFAULT_SPEC } from "../src/jforex/amount.js";
import { appendDemoCandle, custodyAcceptsClosedBar } from "../src/jforex/demoCandleStore.js";
import { classifyStrategyDecisions, MINIMUM_BARS } from "../src/jforex/liveCandles.js";
import { evaluateDemoRiskGate } from "../src/jforex/riskGate.js";
import { acceptOandaCandleList, parseOandaCandle, parseOandaTime, retainCandlesInsideWindow } from "../src/oanda/candles.js";
import { createPracticeFetchTransport, fetchPracticeCandles, type OandaTransport } from "../src/oanda/client.js";
import {
  oandaEndpointAllowed,
  oandaGenuineSignalStatus,
  redactOandaSecrets,
  resolveCollectionProvider,
} from "../src/oanda/marketData.js";
import { DEFAULT_MAX_DAILY_LOSS, DEFAULT_MAX_LOTS, DEFAULT_MAX_RISK_PERCENT } from "../src/risk/limits.js";

const HOUR = 3_600_000;
const FOUR_HOURS = 14_400_000;
const MONDAY_10 = Date.UTC(2026, 11, 7, 10, 0, 0);
const NOW = Date.UTC(2026, 11, 7, 18, 0, 0);
const TOKEN = "practice-token-value";
const ACCOUNT = "101-001-1234567-001";

function practiceEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    OANDA_ENVIRONMENT: "practice",
    OANDA_MARKET_DATA_ENABLED: "true",
    OANDA_API_TOKEN: TOKEN,
    OANDA_ACCOUNT_ID: ACCOUNT,
    ...overrides,
  };
}

function bidCandle(timeMs: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    complete: true,
    volume: 12,
    time: new Date(timeMs).toISOString(),
    bid: { o: "1.10000", h: "1.20000", l: "1.00000", c: "1.15000" },
    ask: { o: "1.90000", h: "1.91000", l: "1.89000", c: "1.90500" },
    mid: { o: "1.50000", h: "1.51000", l: "1.49000", c: "1.50500" },
    ...overrides,
  };
}

function responseBody(granularity: "H1" | "H4", candles: readonly unknown[]): string {
  return JSON.stringify({ instrument: "EUR_USD", granularity, candles });
}

function transportReturning(bodyFor: (url: URL) => string, status = 200): { transport: OandaTransport; calls: URL[] } {
  const calls: URL[] = [];
  const transport: OandaTransport = async (request) => {
    const url = new URL(request.url);
    calls.push(url);
    expect(request.method).toBe("GET");
    expect(request.url.includes(TOKEN)).toBe(false);
    expect(request.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    return { status, body: bodyFor(url), headers: {} };
  };
  return { transport, calls };
}

describe("OANDA practice candle client", () => {
  it("parses a completed H1 bid candle and ignores ask and mid", async () => {
    const { transport, calls } = transportReturning((url) => responseBody("H1", [bidCandle(MONDAY_10)]));
    const result = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport,
      sleep: async () => undefined,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candles).toHaveLength(1);
    expect(result.candles[0]).toMatchObject({
      source: "oanda_rest_candle",
      granularity: "H1",
      priceComponent: "bid",
      timeMs: MONDAY_10,
      open: 1.1,
      high: 1.2,
      low: 1,
      close: 1.15,
      complete: true,
      signalEligible: false,
      ledgerWritePermitted: false,
    });
    expect(result.activeCollectionProvider).toBe("jforex");
    expect(result.ordersEnabled).toBe(false);
    expect(calls[0]?.origin).toBe("https://api-fxpractice.oanda.com");
    expect(calls[0]?.pathname).toBe(`/v3/accounts/${ACCOUNT}/instruments/EUR_USD/candles`);
    expect(calls[0]?.searchParams.get("price")).toBe("B");
    expect(calls[0]?.searchParams.get("granularity")).toBe("H1");
    expect(calls[0]?.searchParams.get("smooth")).toBe("false");
    expect(calls[0]?.searchParams.get("dailyAlignment")).toBe("0");
    expect(calls[0]?.searchParams.get("alignmentTimezone")).toBe("UTC");
    expect(calls[0]?.searchParams.get("count")).toBeNull();
  });

  it("parses a completed H4 candle on the UTC four-hour boundary", async () => {
    const open = Date.UTC(2026, 11, 7, 12, 0, 0);
    const { transport } = transportReturning((url) => responseBody("H4", [bidCandle(open)]));
    const result = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H4",
      fromMs: open,
      toMs: open + FOUR_HOURS,
      nowMs: NOW,
      transport,
      sleep: async () => undefined,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candles[0]).toMatchObject({ granularity: "H4", timeMs: open, source: "oanda_rest_candle" });
  });

  it("rejects an incomplete candle and a later complete candle after one", () => {
    expect(parseOandaCandle(bidCandle(MONDAY_10, { complete: false }), "H1", NOW).ok).toBe(false);
    const trailing = acceptOandaCandleList([
      bidCandle(MONDAY_10),
      bidCandle(MONDAY_10 + HOUR, { complete: false }),
    ], "H1", NOW);
    expect(trailing.ok).toBe(true);
    if (trailing.ok) expect(trailing.candles).toHaveLength(1);
    expect(acceptOandaCandleList([
      bidCandle(MONDAY_10, { complete: false }),
      bidCandle(MONDAY_10 + HOUR),
    ], "H1", NOW)).toEqual({ ok: false, reason: "incomplete_before_complete" });
  });

  it("rejects invalid OHLC and a missing bid", () => {
    const broken = parseOandaCandle(bidCandle(MONDAY_10, {
      bid: { o: "1.10000", h: "0.90000", l: "1.00000", c: "1.15000" },
    }), "H1", NOW);
    expect(broken).toEqual({ ok: false, reason: "invalid_ohlc" });
    const midOnly = parseOandaCandle({ ...bidCandle(MONDAY_10), bid: undefined }, "H1", NOW);
    expect(midOnly).toEqual({ ok: false, reason: "missing_bid" });
  });

  it("keeps UTC timestamps and rejects offsets and misaligned opens", () => {
    expect(parseOandaTime("2026-12-07T10:00:00.123456789Z")).toBe(Date.parse("2026-12-07T10:00:00.123Z"));
    expect(parseOandaTime("2026-12-07T10:00:00Z")).toBe(MONDAY_10);
    expect(parseOandaTime("2026-12-07T10:00:00+00:00")).toBeNull();
    expect(parseOandaCandle(bidCandle(MONDAY_10 + 30 * 60_000), "H1", NOW)).toEqual({ ok: false, reason: "misaligned" });
    expect(parseOandaCandle(bidCandle(Date.UTC(2026, 11, 7, 10, 0, 0)), "H4", NOW)).toEqual({ ok: false, reason: "misaligned" });
  });

  it("rejects duplicates, conflicting prices, and out-of-order candles", () => {
    expect(acceptOandaCandleList([bidCandle(MONDAY_10), bidCandle(MONDAY_10)], "H1", NOW)).toEqual({ ok: false, reason: "duplicate" });
    expect(acceptOandaCandleList([
      bidCandle(MONDAY_10),
      bidCandle(MONDAY_10, { bid: { o: "1.20000", h: "1.30000", l: "1.10000", c: "1.25000" } }),
    ], "H1", NOW)).toEqual({ ok: false, reason: "conflicting_candle" });
    expect(acceptOandaCandleList([
      bidCandle(MONDAY_10 + HOUR),
      bidCandle(MONDAY_10),
    ], "H1", NOW)).toEqual({ ok: false, reason: "out_of_order" });
  });

  it("reports a missing weekday candle and accepts a weekend closure", () => {
    expect(acceptOandaCandleList([
      bidCandle(MONDAY_10),
      bidCandle(MONDAY_10 + 2 * HOUR),
    ], "H1", NOW)).toEqual({ ok: false, reason: "gap" });
    const friday = Date.UTC(2026, 11, 4, 20, 0, 0);
    const sunday = Date.UTC(2026, 11, 6, 22, 0, 0);
    expect(new Date(friday).getUTCDay()).toBe(5);
    expect(new Date(sunday).getUTCDay()).toBe(0);
    const closed = acceptOandaCandleList([bidCandle(friday), bidCandle(sunday)], "H1", NOW);
    expect(closed.ok).toBe(true);
  });

  it("does not retry 401, 403, or 400, and retries 429 and 5xx within a cap", async () => {
    const sleeps: number[] = [];
    const sleep = async (ms: number) => {
      sleeps.push(ms);
    };
    const unauthorized = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport: async () => ({ status: 401, body: TOKEN, headers: {} }),
      sleep,
    });
    expect(unauthorized).toMatchObject({ ok: false, reason: "http_401", attempts: 1 });
    expect(JSON.stringify(unauthorized).includes(TOKEN)).toBe(false);
    expect(sleeps).toEqual([]);

    const forbidden = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport: async () => ({ status: 403, body: "", headers: {} }),
      sleep,
    });
    expect(forbidden).toMatchObject({ ok: false, reason: "http_403", attempts: 1 });

    const rejected = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport: async () => ({ status: 400, body: "", headers: {} }),
      sleep,
    });
    expect(rejected).toMatchObject({ ok: false, reason: "http_rejected", attempts: 1 });

    const limited = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport: async () => ({ status: 429, body: "", headers: { "Retry-After": "9" } }),
      sleep,
    });
    expect(limited).toMatchObject({ ok: false, reason: "http_429", attempts: 3 });
    expect(sleeps).toEqual([2_000, 2_000]);

    sleeps.length = 0;
    let serverErrors = 0;
    const recovered = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport: async () => {
        serverErrors += 1;
        if (serverErrors === 1) return { status: 503, body: "", headers: {} };
        return { status: 200, body: responseBody("H1", [bidCandle(MONDAY_10)]), headers: {} };
      },
      sleep,
    });
    expect(recovered.ok).toBe(true);
    expect(recovered.attempts).toBe(2);
    expect(sleeps).toEqual([50]);
  });

  it("retries a timeout and stops after the attempt cap", async () => {
    let calls = 0;
    const recovered = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport: async () => {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error("timeout"), { name: "AbortError" });
        return { status: 200, body: responseBody("H1", [bidCandle(MONDAY_10)]), headers: {} };
      },
      sleep: async () => undefined,
    });
    expect(recovered.ok).toBe(true);
    expect(calls).toBe(2);

    const exhausted = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport: async () => {
        throw Object.assign(new Error("timeout"), { name: "AbortError" });
      },
      sleep: async () => undefined,
    });
    expect(exhausted).toMatchObject({ ok: false, reason: "timeout", attempts: 3 });
  });

  it("keeps candles before the exclusive end and rejects a malformed timestamp", async () => {
    const from = MONDAY_10;
    const to = MONDAY_10 + 2 * HOUR;
    const inside = bidCandle(from, { bid: { o: "1.10000", h: "1.20000", l: "1.00000", c: "1.11111" } });
    const beforeEnd = bidCandle(from + HOUR);
    const atEnd = bidCandle(to, { bid: { o: "1.10000", h: "1.20000", l: "1.00000", c: "1.22222" } });
    const afterEnd = bidCandle(to + HOUR);
    const filtered = retainCandlesInsideWindow([inside, beforeEnd, atEnd, afterEnd, bidCandle(from - HOUR)], from, to);
    expect(filtered).toEqual({ ok: true, candles: [inside, beforeEnd] });
    expect(filtered.ok && filtered.candles[0]).toBe(inside);

    const malformed = retainCandlesInsideWindow([inside, { ...bidCandle(from + HOUR), time: "2026-12-07 11:00:00" }], from, to);
    expect(malformed).toEqual({ ok: false, reason: "invalid_timestamp" });

    const { transport } = transportReturning(() => responseBody("H1", [inside, beforeEnd, atEnd, afterEnd]));
    const result = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: from,
      toMs: to,
      nowMs: NOW,
      transport,
      sleep: async () => undefined,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candles.map((candle) => candle.timeMs)).toEqual([from, from + HOUR]);
    expect(result.candles[0]?.close).toBe(1.11111);

    const rejected = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: from,
      toMs: from + HOUR,
      nowMs: NOW,
      transport: async () => ({ status: 200, body: responseBody("H1", [inside, { complete: true, time: "not-a-time" }]), headers: {} }),
      sleep: async () => undefined,
    });
    expect(rejected).toMatchObject({ ok: false, reason: "invalid_timestamp", attempts: 1 });
  });

  it("pages a longer H1 range without putting count on a bounded window", async () => {
    const from = MONDAY_10;
    const to = MONDAY_10 + 4 * HOUR;
    const { transport, calls } = transportReturning((url) => {
      const start = Date.parse(url.searchParams.get("from") ?? "");
      const end = Date.parse(url.searchParams.get("to") ?? "");
      const candles = [];
      for (let time = start; time < end; time += HOUR) candles.push(bidCandle(time));
      return responseBody("H1", candles);
    });
    const result = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: from,
      toMs: to,
      nowMs: NOW,
      maxCandlesPerRequest: 2,
      transport,
      sleep: async () => undefined,
    });
    expect(calls).toHaveLength(2);
    expect(calls.every((url) => url.searchParams.get("count") === null)).toBe(true);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.candles.map((candle) => candle.timeMs)).toEqual([from, from + HOUR, from + 2 * HOUR, from + 3 * HOUR]);
  });

  it("fails closed when credentials are missing or the client is disabled", async () => {
    let calls = 0;
    const transport: OandaTransport = async () => {
      calls += 1;
      throw new Error("network");
    };
    const missing = await fetchPracticeCandles({
      env: practiceEnv({ OANDA_API_TOKEN: undefined, OANDA_ACCOUNT_ID: "" }),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport,
    });
    expect(missing).toMatchObject({ ok: false, reason: "missing_credentials", attempts: 0 });
    const disabled = await fetchPracticeCandles({
      env: practiceEnv({ OANDA_MARKET_DATA_ENABLED: undefined }),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport,
    });
    expect(disabled).toMatchObject({ ok: false, reason: "oanda_disabled", attempts: 0 });
    expect(calls).toBe(0);
  });

  it("accepts only the practice environment", async () => {
    let calls = 0;
    const transport: OandaTransport = async () => {
      calls += 1;
      throw new Error("network");
    };
    for (const OANDA_ENVIRONMENT of [undefined, "live", "fxtrade"]) {
      const result = await fetchPracticeCandles({
        env: practiceEnv({ OANDA_ENVIRONMENT }),
        granularity: "H1",
        fromMs: MONDAY_10,
        toMs: MONDAY_10 + HOUR,
        nowMs: NOW,
        transport,
      });
      expect(result).toMatchObject({ ok: false, reason: "environment_rejected", attempts: 0 });
    }
    expect(calls).toBe(0);
    const decision = resolveCollectionProvider({
      ...practiceEnv(),
      MARKET_DATA_PROVIDER: "oanda",
    });
    expect(decision.activeProvider).toBe("jforex");
    expect(decision.requestedProvider).toBe("oanda");
    expect(decision.cutover).toBe("not_approved");
    expect(decision.oanda).toBe("configured_not_active");
    expect(decision.ordersEnabled).toBe(false);
  });

  it("redacts tokens and does not return a secret-bearing response", async () => {
    expect(redactOandaSecrets(`Authorization: Bearer ${TOKEN} ${ACCOUNT}`, [TOKEN, ACCOUNT]).includes(TOKEN)).toBe(false);
    expect(redactOandaSecrets(`Authorization: Bearer ${TOKEN} ${ACCOUNT}`, [TOKEN, ACCOUNT]).includes(ACCOUNT)).toBe(false);
    const result = await fetchPracticeCandles({
      env: practiceEnv(),
      granularity: "H1",
      fromMs: MONDAY_10,
      toMs: MONDAY_10 + HOUR,
      nowMs: NOW,
      transport: async () => ({ status: 500, body: TOKEN, headers: {} }),
      sleep: async () => undefined,
    });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result).includes(TOKEN)).toBe(false);
    expect(JSON.stringify(result).includes(ACCOUNT)).toBe(false);
  });

  it("cannot invoke an order endpoint or a live host", async () => {
    expect(oandaEndpointAllowed("POST", `/v3/accounts/${ACCOUNT}/orders`)).toBe(false);
    expect(oandaEndpointAllowed("GET", `/v3/accounts/${ACCOUNT}/orders`)).toBe(false);
    expect(oandaEndpointAllowed("GET", `/v3/accounts/${ACCOUNT}/instruments/EUR_USD/candles`)).toBe(true);
    let fetches = 0;
    const transport = createPracticeFetchTransport(async () => {
      fetches += 1;
      throw new Error("network_not_allowed");
    });
    const signal = new AbortController().signal;
    await expect(transport({
      method: "GET",
      url: "https://api-fxtrade.oanda.com/v3/accounts/x/orders",
      headers: {},
      signal,
    })).rejects.toThrow("practice_host_rejected");
    await expect(transport({
      method: "GET",
      url: `https://api-fxpractice.oanda.com/v3/accounts/${ACCOUNT}/orders`,
      headers: {},
      signal,
    })).rejects.toThrow("practice_host_rejected");
    expect(fetches).toBe(0);
  });

  it("leaves JForex provenance rules unchanged and keeps OANDA out of that custody", () => {
    expect(custodyAcceptsClosedBar("on_bar", "accepted", "H1")).toBe(true);
    expect(custodyAcceptsClosedBar("bar_feed", "accepted", "H4")).toBe(true);
    expect(custodyAcceptsClosedBar("on_bar", "accepted", "H4")).toBe(false);
    expect(custodyAcceptsClosedBar("bar_feed", "accepted", "H1")).toBe(false);
    expect(custodyAcceptsClosedBar("history_backfill", "accepted", "H1")).toBe(false);
    expect(custodyAcceptsClosedBar("oanda_rest_candle", "accepted", "H1")).toBe(false);
    expect(custodyAcceptsClosedBar("oanda_rest_candle", "accepted", "H4")).toBe(false);
    const path = join(tmpdir(), `tradexa-oanda-custody-${process.pid}.jsonl`);
    const rejected = appendDemoCandle(path, {
      period: "H1",
      timeMs: MONDAY_10,
      open: 1.1,
      high: 1.2,
      low: 1,
      close: 1.15,
      volume: 12,
      origin: "oanda_rest_candle" as "on_bar",
      accountFingerprint: "ab".repeat(32),
      acceptedAtMs: NOW,
    });
    expect(rejected).toEqual({ ok: false, reason: "forbidden_origin" });
    expect(existsSync(path)).toBe(false);
    expect(oandaGenuineSignalStatus(200, 200, MINIMUM_BARS)).toEqual({
      eligible: false,
      reason: "oanda_provenance_not_approved",
      hourlyCount: 200,
      fourHourCount: 200,
      warmupRequired: 200,
    });
  });

  it("leaves the five strategy rules, the 200-bar gate, and the risk gate unchanged", () => {
    expect(MINIMUM_BARS).toBe(200);
    expect(listStrategies().map((strategy) => `${strategy.id}:${strategy.name}`)).toEqual([
      "EMA_CROSSOVER:EMA 20/50 crossover",
      "EMA_TREND:EMA 20/50/200 trend",
      "RSI:RSI 14 reversal",
      "MACD:MACD 12/26/9 crossover",
      "EMA_RSI:EMA 20/50 plus RSI 14",
    ]);
    expect(listStrategies()[2]?.rules).toContain("30");
    expect(listStrategies()[2]?.rules).toContain("70");
    expect(classifyStrategyDecisions("insufficient_history", "valid", [])).toBe("INSUFFICIENT DATA");
    expect(classifyStrategyDecisions("valid", "insufficient_history", [])).toBe("INSUFFICIENT DATA");
    expect(DEFAULT_MAX_RISK_PERCENT).toBe(2);
    expect(DEFAULT_MAX_LOTS).toBe(2);
    expect(DEFAULT_MAX_DAILY_LOSS).toBe(100);
    const gate = evaluateDemoRiskGate({
      accountType: null,
      global: null,
      connected: null,
      accountState: null,
      currency: null,
      equity: null,
      equityObservedAt: null,
      usedMargin: null,
      equityMaxAgeMs: 10_000,
      nowMs: NOW,
      conversion: {
        rate: null,
        from: null,
        to: null,
        side: null,
        timestamp: null,
        nowMs: NOW,
        maxAgeMs: 15_000,
        pipPrice: null,
      },
      eurusdBid: null,
      eurusdAsk: null,
      eurusdTimestamp: null,
      quoteMaxAgeMs: 10_000,
      stopLossPips: null,
      riskPercent: null,
      lots: null,
      amountSpec: EURUSD_SDK_DEFAULT_SPEC,
      exposureKnown: false,
      instrumentLeverageUnitKnown: false,
    });
    expect(gate).toMatchObject({ ok: false, orderAuthorized: false, requiredMargin: "unknown" });
  });
});
