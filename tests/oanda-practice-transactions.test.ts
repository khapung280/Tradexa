import { describe, expect, it } from "vitest";
import type { OandaTransport } from "../src/oanda/client.ts";
import { assessPracticeDailyRealizedLoss, practiceUtcDayWindow, type PracticeLedgerTransaction } from "../src/oanda/practiceDailyLoss.ts";
import { describePracticeTransactionDiscovery, joinPracticeTransactionPages, parsePracticeTransactionTimePages } from "../src/oanda/practiceTransactions.ts";
import { parseAccountSummary } from "../src/oanda/practiceRead.ts";
import { PRACTICE_REST_ORIGIN } from "../src/oanda/marketData.ts";
import { validatePracticeDailyLoss } from "../src/oanda/practicePricing.ts";
import { oandaPracticeTransactionEndpointAllowed, readPracticeTransactionIdRange } from "../src/oanda/practiceTransactions.ts";

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const DAY = practiceUtcDayWindow(NOW);
const TOKEN = "practice-token-value";

function env(): NodeJS.ProcessEnv {
  return { OANDA_ENVIRONMENT: "practice", OANDA_MARKET_DATA_ENABLED: "true", OANDA_API_TOKEN: TOKEN, OANDA_ACCOUNT_ID: "practice-test-account" };
}

function row(id: string, type: string, fields: Record<string, string> = {}, timeMs = DAY.dayStartMs + 60_000) {
  return { id, time: new Date(timeMs).toISOString(), type, ...fields };
}

function payload(transactions: readonly Record<string, string>[], last = String(transactions.length)) {
  return JSON.stringify({ transactions, lastTransactionID: last });
}

function transportFor(body: string, status = 200): { transport: OandaTransport; state: { calls: number } } {
  const state = { calls: 0 };
  const transport: OandaTransport = async (request) => {
    state.calls += 1;
    const url = new URL(request.url);
    expect(url.origin).toBe(PRACTICE_REST_ORIGIN);
    expect(url.pathname.endsWith("/transactions/idrange")).toBe(true);
    expect(request.url.includes(TOKEN)).toBe(false);
    return { status, body, headers: {} };
  };
  return { transport, state };
}

function ledger(id: string, type: string, fields: Partial<PracticeLedgerTransaction> = {}, timeMs = DAY.dayStartMs + 60_000): PracticeLedgerTransaction {
  return { id, type, time: new Date(timeMs).toISOString(), ...fields };
}

function complete(transactions: PracticeLedgerTransaction[]) {
  const last = Number(transactions[transactions.length - 1]?.id ?? 1);
  return { fromId: 1, toId: last, lastTransactionId: last, transactions };
}

describe("OANDA practice transaction reader and daily realized loss", () => {
  it("reads one complete practice id range and does not retry", async () => {
    const { transport, state } = transportFor(payload([
      row("1", "ORDER_FILL", { pl: "-10.00000", commission: "-1.00000" }),
      row("2", "DAILY_FINANCING", { financing: "-0.50000" }),
    ]));
    const result = await readPracticeTransactionIdRange({ env: env(), transport, fromId: 1, toId: 2 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.attempts).toBe(1);
    expect(result.value.rangeComplete).toBe(true);
    expect(result.value.uniqueTransactions).toBe(2);
    expect(result.executableOrder).toBe(false);
    expect(result.ordersEnabled).toBe(false);
    expect(state.calls).toBe(1);
    const unavailable = transportFor("{}", 503);
    const rejected = await readPracticeTransactionIdRange({ env: env(), transport: unavailable.transport, fromId: 1, toId: 1 });
    expect(rejected).toMatchObject({ ok: false, attempts: 1 });
    expect(unavailable.state.calls).toBe(1);
  });

  it("rejects the live host, the wrong endpoint, and an invalid id range", async () => {
    const live = new URL("/v3/accounts/practice-test/transactions/idrange?from=1&to=2", "https://api-fxtrade.oanda.com");
    const practice = new URL("/v3/accounts/practice-test/transactions/idrange?from=1&to=2", PRACTICE_REST_ORIGIN);
    expect(oandaPracticeTransactionEndpointAllowed("GET", practice)).toBe(true);
    expect(oandaPracticeTransactionEndpointAllowed("GET", live)).toBe(false);
    expect(oandaPracticeTransactionEndpointAllowed("POST", practice)).toBe(false);
    expect(oandaPracticeTransactionEndpointAllowed("GET", new URL("/v3/accounts/practice-test/summary", PRACTICE_REST_ORIGIN))).toBe(false);
    expect(oandaPracticeTransactionEndpointAllowed("GET", new URL("/v3/accounts/practice-test/transactions/stream", PRACTICE_REST_ORIGIN))).toBe(false);
    const { transport, state } = transportFor(payload([row("1", "CREATE")]));
    const reversed = await readPracticeTransactionIdRange({ env: env(), transport, fromId: 5, toId: 1 });
    const huge = await readPracticeTransactionIdRange({ env: env(), transport, fromId: 1, toId: 501 });
    expect(reversed).toMatchObject({ ok: false, reason: "invalid_transaction_id_range", attempts: 0 });
    expect(huge).toMatchObject({ ok: false, reason: "transaction_range_too_large", attempts: 0 });
    expect(state.calls).toBe(0);
  });

  it("rejects a malformed body, a missing id, an outside id, and an unproven range", async () => {
    const malformed = await readPracticeTransactionIdRange({ env: env(), transport: transportFor(JSON.stringify({ transactions: {} })).transport, fromId: 1, toId: 1 });
    expect(malformed).toMatchObject({ ok: false, reason: "invalid_response" });
    const missing = await readPracticeTransactionIdRange({
      env: env(),
      transport: transportFor(payload([row("1", "CREATE")], "3")).transport,
      fromId: 1,
      toId: 3,
    });
    expect(missing).toMatchObject({ ok: false, reason: "missing_transaction_id" });
    const outside = await readPracticeTransactionIdRange({
      env: env(),
      transport: transportFor(payload([row("1", "CREATE"), row("9", "CREATE")], "1")).transport,
      fromId: 1,
      toId: 1,
    });
    expect(outside).toMatchObject({ ok: false, reason: "unexpected_transaction_id" });
    const unproven = await readPracticeTransactionIdRange({
      env: env(),
      transport: transportFor(JSON.stringify({ transactions: [row("1", "CREATE")] })).transport,
      fromId: 1,
      toId: 1,
    });
    expect(unproven).toMatchObject({ ok: false, reason: "transaction_range_unproven" });
  });

  it("counts an identical duplicate once and rejects a conflicting duplicate", async () => {
    const same = row("1", "ORDER_FILL", { pl: "-5.00000" });
    const accepted = await readPracticeTransactionIdRange({
      env: env(),
      transport: transportFor(payload([same, same], "1")).transport,
      fromId: 1,
      toId: 1,
    });
    expect(accepted.ok).toBe(true);
    const conflict = await readPracticeTransactionIdRange({
      env: env(),
      transport: transportFor(payload([row("1", "ORDER_FILL", { pl: "-5.00000" }), row("1", "ORDER_FILL", { pl: "-8.00000" })], "1")).transport,
      fromId: 1,
      toId: 1,
    });
    expect(conflict).toMatchObject({ ok: false, reason: "duplicate_transaction_conflict" });
  });

  it("calculates realized components inside the UTC day and excludes non-trading cash movements", () => {
    const result = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: complete([
        ledger("1", "ORDER_FILL", { pl: "-10.00000", commission: "-1.25000", financing: "-0.50000", guaranteedExecutionFee: "-0.25000" }, DAY.dayStartMs),
        ledger("2", "DAILY_FINANCING", { financing: "-2.00000" }, DAY.dayEndMs - 1),
        ledger("3", "ORDER_FILL", { pl: "-100.00000" }, DAY.dayEndMs),
        ledger("4", "ORDER_FILL", { pl: "-7.00000" }, DAY.dayStartMs - 1),
        ledger("5", "TRANSFER_FUNDS", { amount: "50000.00000" }),
        ledger("6", "TRANSFER_FUNDS", { amount: "-80.00000" }),
      ]),
    });
    expect(result).toMatchObject({
      ok: true,
      netRealized: -14,
      loss: 14,
      uniqueTransactions: 6,
      includedIds: ["1", "2"],
      ordersEnabled: false,
      orderAuthorized: false,
      executionAvailable: false,
      liveTrading: false,
      executableOrder: false,
    });
    const profit = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: complete([ledger("1", "ORDER_FILL", { pl: "12.50000" })]),
    });
    expect(profit).toMatchObject({ ok: true, netRealized: 12.5, loss: 0 });
    const flat = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: complete([ledger("1", "ORDER_FILL", { pl: "0.00000" })]),
    });
    expect(flat).toMatchObject({ ok: true, netRealized: 0, loss: 0 });
    expect(validatePracticeDailyLoss("USD", { currency: "USD", loss: flat.loss ?? 0 })).toMatchObject({ ok: true, executableOrder: false });
  });

  it("blocks an incomplete range, a missing id, a bad amount, a bad currency, and the 100 USD cap", () => {
    const incomplete = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: { fromId: 1, toId: 2, lastTransactionId: 9, transactions: [ledger("1", "ORDER_FILL", { pl: "-1.00000" }), ledger("2", "ORDER_FILL", { pl: "-1.00000" })] },
    });
    expect(incomplete).toMatchObject({ ok: false, reason: "transaction_range_unproven", loss: null });
    const gap = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: { fromId: 1, toId: 2, lastTransactionId: 2, transactions: [ledger("1", "ORDER_FILL", { pl: "-1.00000" })] },
    });
    expect(gap).toMatchObject({ ok: false, reason: "missing_transaction_id", loss: null });
    const absent = assessPracticeDailyRealizedLoss({ accountCurrency: "USD", nowMs: NOW, range: null });
    expect(absent).toMatchObject({ ok: false, reason: "transaction_range_not_executed", loss: null, executableOrder: false });
    const badAmount = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: complete([ledger("1", "ORDER_FILL", { pl: "not-a-number" })]),
    });
    expect(badAmount).toMatchObject({ ok: false, reason: "invalid_transaction_amount", loss: null });
    expect(assessPracticeDailyRealizedLoss({ accountCurrency: "", nowMs: NOW, range: complete([ledger("1", "ORDER_FILL", { pl: "-1.00000" })]) }).reason).toBe("invalid_currency");
    const capped = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: complete([ledger("1", "ORDER_FILL", { pl: "-100.00000" })]),
    });
    const above = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: complete([ledger("1", "ORDER_FILL", { pl: "-100.01000" })]),
    });
    const under = assessPracticeDailyRealizedLoss({
      accountCurrency: "USD",
      nowMs: NOW,
      range: complete([ledger("1", "ORDER_FILL", { pl: "-99.99000" })]),
    });
    expect(capped).toMatchObject({ ok: false, reason: "daily_loss_limit", loss: 100, orderAuthorized: false });
    expect(above).toMatchObject({ ok: false, reason: "daily_loss_limit", loss: 100.01 });
    expect(under).toMatchObject({ ok: true, loss: 99.99, executableOrder: false, ordersEnabled: false });
  });

  it("keeps the UTC day independent of Nepal local time and joins only a proven tail", () => {
    const nepalMidnightUtc = Date.parse("2026-12-15T18:15:00.000Z");
    expect(practiceUtcDayWindow(nepalMidnightUtc).dayStartMs).toBe(Date.UTC(2026, 11, 15));
    const discovery = describePracticeTransactionDiscovery();
    expect(discovery.dayStartIdOnSummary).toBe(false);
    expect(discovery.timezone.startsWith("UTC")).toBe(true);
    expect(discovery.maxIdsPerRequest).toBe(500);
    const parsed = parseAccountSummary({
      account: { currency: "USD", balance: "1.00", NAV: "1.00", unrealizedPL: "0.00", marginUsed: "0.00", marginAvailable: "1.00", openTradeCount: 0, lastTransactionID: "4" },
    });
    expect(parsed.ok && "lastTransactionId" in parsed.value).toBe(false);
    const page = (fromId: number, toId: number, lastTransactionId: number) => ({
      fromId,
      toId,
      lastTransactionId,
      pageComplete: true as const,
      transactions: Array.from({ length: toId - fromId + 1 }, (_unused, index) => ledger(String(fromId + index), "CREATE")),
    });
    const joined = joinPracticeTransactionPages([page(1, 2, 4), page(3, 4, 4)], 4);
    expect(joined.ok).toBe(true);
    const gapped = joinPracticeTransactionPages([page(1, 2, 4), page(4, 4, 4)], 4);
    expect(gapped).toMatchObject({ ok: false, reason: "transaction_page_boundary" });
    const shortTail = joinPracticeTransactionPages([page(1, 2, 4)], 4);
    expect(shortTail).toMatchObject({ ok: false, reason: "incomplete_transaction_range" });
  });

  it("parses a documented time-filtered page list and rejects an incomplete or oversized page", () => {
    const fromMs = DAY.dayStartMs;
    const toMs = DAY.dayEndMs;
    const from = new Date(fromMs).toISOString();
    const to = new Date(toMs).toISOString();
    const listed = parsePracticeTransactionTimePages({
      from,
      to,
      pageSize: 500,
      count: 4,
      lastTransactionID: "4",
      pages: [
        "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=2",
        "https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=3&to=4",
      ],
    }, fromMs, toMs);
    expect(listed).toMatchObject({ ok: true, count: 4, lastTransactionId: 4, pages: [{ fromId: 1, toId: 2 }, { fromId: 3, toId: 4 }] });
    const emptyDay = parsePracticeTransactionTimePages({ from, to, pageSize: 100, count: 0, lastTransactionID: "4", pages: [] }, fromMs, toMs);
    expect(emptyDay).toMatchObject({ ok: true, count: 0, pages: [] });
    const mismatch = parsePracticeTransactionTimePages({
      from,
      to,
      count: 1,
      lastTransactionID: "2",
      pages: ["https://api-fxpractice.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=2"],
    }, fromMs, toMs);
    expect(mismatch).toMatchObject({ ok: false, reason: "incomplete_transaction_range" });
    const oversized = parsePracticeTransactionTimePages({
      from,
      to,
      pageSize: 1000,
      count: 0,
      lastTransactionID: "1",
      pages: [],
    }, fromMs, toMs);
    expect(oversized).toMatchObject({ ok: false, reason: "transaction_range_too_large" });
    const livePage = parsePracticeTransactionTimePages({
      from,
      to,
      count: 1,
      lastTransactionID: "1",
      pages: ["https://api-fxtrade.oanda.com/v3/accounts/practice-test/transactions/idrange?from=1&to=1"],
    }, fromMs, toMs);
    expect(livePage.ok).toBe(false);
  });
});
