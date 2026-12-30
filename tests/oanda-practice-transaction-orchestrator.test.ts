import { describe, expect, it } from "vitest";
import type { OandaTransport } from "../src/oanda/client.ts";
import { PRACTICE_REST_ORIGIN } from "../src/oanda/marketData.ts";
import { practiceUtcDayWindow } from "../src/oanda/practiceDailyLoss.ts";
import { oandaPracticeTransactionTimeListAllowed, retrievePracticeUtcDayTransactions } from "../src/oanda/practiceTransactionOrchestrator.ts";

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const DAY = practiceUtcDayWindow(NOW);
const TOKEN = "practice-token-value";

function env(): NodeJS.ProcessEnv {
  return { OANDA_ENVIRONMENT: "practice", OANDA_MARKET_DATA_ENABLED: "true", OANDA_API_TOKEN: TOKEN, OANDA_ACCOUNT_ID: "practice-test-account" };
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function fill(id: string, pl: string, timeMs: number, extra: Record<string, string> = {}) {
  return { id, time: iso(timeMs), type: "ORDER_FILL", pl, ...extra };
}

function discovery(pages: string[], count: number, last = "4") {
  return JSON.stringify({
    from: iso(DAY.dayStartMs),
    to: iso(DAY.dayEndMs),
    pageSize: 500,
    count,
    lastTransactionID: last,
    pages,
  });
}

function pageBody(ids: { id: string; time: number; type?: string; pl?: string; amount?: string; commission?: string; financing?: string; guaranteedExecutionFee?: string }[], last: string) {
  return JSON.stringify({
    lastTransactionID: last,
    transactions: ids.map((item) => ({
      id: item.id,
      time: iso(item.time),
      type: item.type ?? "ORDER_FILL",
      ...(item.pl !== undefined ? { pl: item.pl } : {}),
      ...(item.amount !== undefined ? { amount: item.amount } : {}),
      ...(item.commission !== undefined ? { commission: item.commission } : {}),
      ...(item.financing !== undefined ? { financing: item.financing } : {}),
      ...(item.guaranteedExecutionFee !== undefined ? { guaranteedExecutionFee: item.guaranteedExecutionFee } : {}),
    })),
  });
}

function scripted(responses: readonly { match: string; status?: number; body: string }[]): { transport: OandaTransport; urls: string[] } {
  const urls: string[] = [];
  const transport: OandaTransport = async (request) => {
    urls.push(new URL(request.url).pathname + new URL(request.url).search);
    const found = responses.find((item) => request.url.includes(item.match));
    return { status: found === undefined ? 404 : found.status ?? 200, body: found?.body ?? "{}", headers: {} };
  };
  return { transport, urls };
}

describe("OANDA practice transaction retrieval orchestrator", () => {
  it("retrieves one page, excludes the next midnight, and keeps execution disabled", async () => {
    const { transport, urls } = scripted([
      { match: "/transactions?", body: discovery(["https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=2"], 2, "9") },
      { match: "idrange?from=1&to=2", body: pageBody([
        { id: "1", time: DAY.dayStartMs, pl: "-10.00000", commission: "-1.00000", financing: "-0.50000", guaranteedExecutionFee: "-0.25000" },
        { id: "2", time: DAY.dayEndMs, pl: "-100.00000" },
      ], "9") },
    ]);
    const result = await retrievePracticeUtcDayTransactions({ env: env(), transport, nowMs: NOW, accountCurrency: "USD" });
    expect(result).toMatchObject({
      ok: true,
      requests: 2,
      discoveryRequests: 1,
      pageRequests: 1,
      pagesDiscovered: 1,
      pagesRetrieved: 1,
      expectedCount: 2,
      uniqueTransactions: 2,
      netRealized: -11.75,
      loss: 11.75,
      rangeComplete: true,
      ordersEnabled: false,
      orderAuthorized: false,
      executionAvailable: false,
      liveTrading: false,
      signalEligible: false,
      executableOrder: false,
    });
    expect(urls).toHaveLength(2);
    expect(oandaPracticeTransactionTimeListAllowed("GET", new URL("/v3/accounts/practice-test/transactions?from=2026-12-16T00:00:00.000Z&to=2026-12-17T00:00:00.000Z&pageSize=500", PRACTICE_REST_ORIGIN))).toBe(true);
    expect(oandaPracticeTransactionTimeListAllowed("GET", new URL("/v3/accounts/practice-test/transactions?from=a&to=b&pageSize=500&type=ORDER_FILL", PRACTICE_REST_ORIGIN))).toBe(false);
    expect(oandaPracticeTransactionTimeListAllowed("GET", new URL("/v3/accounts/practice-test/transactions/sinceid?id=1", PRACTICE_REST_ORIGIN))).toBe(false);
    expect(oandaPracticeTransactionTimeListAllowed("GET", new URL("https://api-fxtrade.oanda.com/v3/accounts/practice-test/transactions?from=a&to=b&pageSize=500"))).toBe(false);
  });

  it("retrieves pages one after another and stops when a later page fails", async () => {
    const { transport, urls } = scripted([
      { match: "/transactions?", body: discovery([
        "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1",
        "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=2&to=2",
        "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=3&to=3",
      ], 3, "3") },
      { match: "from=1&to=1", body: pageBody([{ id: "1", time: DAY.dayStartMs + 1_000, pl: "-2.00000" }], "3") },
      { match: "from=2&to=2", status: 503, body: "{}" },
      { match: "from=3&to=3", body: pageBody([{ id: "3", time: DAY.dayStartMs + 2_000, pl: "-2.00000" }], "3") },
    ]);
    const result = await retrievePracticeUtcDayTransactions({ env: env(), transport, nowMs: NOW, accountCurrency: "USD" });
    expect(result).toMatchObject({ ok: false, reason: "http_5xx", requests: 3, pageRequests: 2, pagesRetrieved: 1, loss: null, netRealized: null, rangeComplete: false });
    expect(urls.some((url) => url.includes("from=3"))).toBe(false);
  });

  it("accepts a validated empty day and rejects an empty page list that still claims transactions", async () => {
    const empty = scripted([{ match: "/transactions?", body: discovery([], 0, "8") }]);
    const emptyResult = await retrievePracticeUtcDayTransactions({ env: env(), transport: empty.transport, nowMs: NOW, accountCurrency: "USD" });
    expect(emptyResult).toMatchObject({ ok: true, requests: 1, pageRequests: 0, loss: 0, netRealized: 0, uniqueTransactions: 0, rangeComplete: true, executableOrder: false });
    expect(empty.urls).toHaveLength(1);
    const invalid = scripted([{ match: "/transactions?", body: discovery(["https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1"], 0, "8") }]);
    const invalidResult = await retrievePracticeUtcDayTransactions({ env: env(), transport: invalid.transport, nowMs: NOW, accountCurrency: "USD" });
    expect(invalidResult).toMatchObject({ ok: false, requests: 1, pageRequests: 0, loss: null });
    expect(invalid.urls).toHaveLength(1);
  });

  it("rejects a bad discovery response, a mismatched tail, and a non-contiguous page without further requests", async () => {
    const failed = scripted([{ match: "/transactions?", status: 500, body: "{}" }]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: failed.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({ ok: false, reason: "http_5xx", requests: 1, loss: null });
    const malformed = scripted([{ match: "/transactions?", body: discovery(["https://api-fxtrade.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1"], 1, "1") }]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: malformed.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({ ok: false, requests: 1, pageRequests: 0, loss: null });
    const gap = scripted([{ match: "/transactions?", body: discovery([
      "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1",
      "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=3&to=3",
    ], 2, "3") }]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: gap.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({ ok: false, reason: "transaction_page_boundary", requests: 1, loss: null });
    const mismatch = scripted([
      { match: "/transactions?", body: discovery(["https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1"], 1, "4") },
      { match: "idrange", body: pageBody([{ id: "1", time: DAY.dayStartMs, pl: "-1.00000" }], "9") },
    ]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: mismatch.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({ ok: false, reason: "last_transaction_id_mismatch", requests: 2, loss: null, executableOrder: false });
  });

  it("blocks a one-hundred-dollar loss and a missing id without authorizing an order", async () => {
    const capped = scripted([
      { match: "/transactions?", body: discovery(["https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1"], 1, "1") },
      { match: "idrange", body: pageBody([{ id: "1", time: DAY.dayStartMs, pl: "-100.00000" }], "1") },
    ]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: capped.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({ ok: false, reason: "daily_loss_limit", loss: 100, requests: 2, orderAuthorized: false });
    const missing = scripted([
      { match: "/transactions?", body: discovery(["https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=2"], 2, "2") },
      { match: "idrange", body: pageBody([{ id: "1", time: DAY.dayStartMs, pl: "-1.00000" }], "2") },
    ]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: missing.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({ ok: false, reason: "missing_transaction_id", loss: null, requests: 2 });
  });

  it("retrieves two pages in order and accounts for every request once", async () => {
    const { transport, urls } = scripted([
      { match: "/transactions?", body: discovery([
        "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=2&to=2",
        "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1",
      ], 2, "2") },
      { match: "from=1&to=1", body: pageBody([{ id: "1", time: DAY.dayStartMs + 1_000, pl: "-1.00000" }], "2") },
      { match: "from=2&to=2", body: pageBody([{ id: "2", time: DAY.dayStartMs + 2_000, pl: "-2.00000" }], "2") },
    ]);
    const result = await retrievePracticeUtcDayTransactions({ env: env(), transport, nowMs: NOW, accountCurrency: "USD" });
    expect(result).toMatchObject({
      ok: true,
      requests: 3,
      discoveryRequests: 1,
      pageRequests: 2,
      pagesDiscovered: 2,
      pagesRetrieved: 2,
      expectedCount: 2,
      uniqueTransactions: 2,
      netRealized: -3,
      loss: 3,
      rangeComplete: true,
      ordersEnabled: false,
      orderAuthorized: false,
      executableOrder: false,
    });
    expect(urls).toHaveLength(3);
    expect(urls[0]).toContain("pageSize=500");
    expect(urls[0]).not.toContain("type=");
    expect(urls[1]).toContain("from=1&to=1");
    expect(urls[2]).toContain("from=2&to=2");
  });

  it("stops on an oversized page, a conflicting duplicate, a failed first page, and a single rejected attempt", async () => {
    const oversized = scripted([{
      match: "/transactions?",
      body: discovery(["https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=501"], 501, "501"),
    }]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: oversized.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({
      ok: false, reason: "transaction_range_too_large", requests: 1, pageRequests: 0, loss: null,
    });
    expect(oversized.urls).toHaveLength(1);
    const hugePageSize = scripted([{
      match: "/transactions?",
      body: JSON.stringify({ from: iso(DAY.dayStartMs), to: iso(DAY.dayEndMs), pageSize: 1000, count: 0, lastTransactionID: "4", pages: [] }),
    }]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: hugePageSize.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({
      ok: false, reason: "transaction_range_too_large", requests: 1, pageRequests: 0, loss: null,
    });
    const conflict = scripted([
      { match: "/transactions?", body: discovery(["https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1"], 1, "1") },
      { match: "idrange", body: JSON.stringify({ lastTransactionID: "1", transactions: [
        { id: "1", time: iso(DAY.dayStartMs), type: "ORDER_FILL", pl: "-1.00000" },
        { id: "1", time: iso(DAY.dayStartMs), type: "ORDER_FILL", pl: "-2.00000" },
      ] }) },
    ]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: conflict.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({
      ok: false, reason: "duplicate_transaction_conflict", requests: 2, pageRequests: 1, loss: null, netRealized: null,
    });
    const firstPage = scripted([
      { match: "/transactions?", body: discovery([
        "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1",
        "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=2&to=2",
      ], 2, "2") },
      { match: "from=1&to=1", status: 500, body: "{}" },
      { match: "from=2&to=2", body: pageBody([{ id: "2", time: DAY.dayStartMs, pl: "-1.00000" }], "2") },
    ]);
    const firstResult = await retrievePracticeUtcDayTransactions({ env: env(), transport: firstPage.transport, nowMs: NOW, accountCurrency: "USD" });
    expect(firstResult).toMatchObject({
      ok: false, reason: "http_5xx", requests: 2, discoveryRequests: 1, pageRequests: 1, pagesRetrieved: 0, loss: null,
      ordersEnabled: false, executionAvailable: false, liveTrading: false, signalEligible: false,
    });
    expect(firstPage.urls.some((url) => url.includes("from=2&to=2"))).toBe(false);
    let attempts = 0;
    const once: OandaTransport = async (request) => {
      attempts += 1;
      if (request.url.includes("idrange")) return { status: 503, body: "{}", headers: {} };
      return { status: 200, body: discovery(["https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1"], 1, "1"), headers: {} };
    };
    const rejected = await retrievePracticeUtcDayTransactions({ env: env(), transport: once, nowMs: NOW, accountCurrency: "USD" });
    expect(rejected).toMatchObject({ ok: false, reason: "http_5xx", requests: 2, loss: null });
    expect(attempts).toBe(2);
    const wrongEndpoint = scripted([{
      match: "/transactions?",
      body: discovery(["https://api-fxpractice.oanda.com/v3/accounts/practice-test/orders?from=1&to=1"], 1, "1"),
    }]);
    expect(await retrievePracticeUtcDayTransactions({ env: env(), transport: wrongEndpoint.transport, nowMs: NOW, accountCurrency: "USD" })).toMatchObject({
      ok: false, reason: "unexpected_transaction_page", requests: 1, pageRequests: 0, loss: null,
    });
    expect(wrongEndpoint.urls).toHaveLength(1);
  });
});
