import type { OandaTransport } from "./client.js";
import { PRACTICE_REST_ORIGIN, readOandaConfig, redactOandaSecrets } from "./marketData.js";
import { classifyTransactionSpan, MAX_PRACTICE_TRANSACTION_SPAN, transactionSpan, type PracticeLedgerTransaction, type PracticeTransactionRange } from "./practiceDailyLoss.js";

const CLOSED = {
  ordersEnabled: false as const,
  orderAuthorized: false as const,
  executionAvailable: false as const,
  liveTrading: false as const,
  signalEligible: false as const,
  signalAuthorized: false as const,
  activeProvider: "jforex" as const,
  cutover: "not_approved" as const,
  executableOrder: false as const,
};

type ReadResult<T> =
  | (typeof CLOSED & { readonly ok: true; readonly value: T; readonly attempts: number })
  | (typeof CLOSED & { readonly ok: false; readonly reason: string; readonly attempts: number });

/**
 * GET /v3/accounts/{id}/transactions/idrange on the practice host only.
 * One attempt. HTTP 200 does not prove the range is complete.
 * Completeness also requires lastTransactionID equal to `to`, and every id from `from` through `to`.
 */
export function oandaPracticeTransactionEndpointAllowed(method: string, url: URL): boolean {
  if (method !== "GET" || url.origin !== PRACTICE_REST_ORIGIN || url.username.length > 0 || url.password.length > 0 || url.hash.length > 0) return false;
  if (!/^\/v3\/accounts\/[^/]+\/transactions\/idrange$/.test(url.pathname)) return false;
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (from === null || to === null || [...url.searchParams.keys()].length !== 2) return false;
  return transactionSpan(Number(from), Number(to)) !== null && from === String(Number(from)) && to === String(Number(to));
}

export async function readPracticeTransactionIdRange(input: {
  env: NodeJS.ProcessEnv;
  transport: OandaTransport;
  fromId: number;
  toId: number;
  timeoutMs?: number;
}): Promise<ReadResult<PracticeTransactionRange & { readonly rangeComplete: true; readonly uniqueTransactions: number }>> {
  if (transactionSpan(input.fromId, input.toId) === null) {
    return { ...CLOSED, ok: false, reason: classifyTransactionSpan(input.fromId, input.toId), attempts: 0 };
  }
  const config = readOandaConfig(input.env);
  if (!config.ok) return { ...CLOSED, ok: false, reason: config.reason, attempts: 0 };
  const url = new URL(`/v3/accounts/${encodeURIComponent(config.accountId)}/transactions/idrange`, PRACTICE_REST_ORIGIN);
  url.searchParams.set("from", String(input.fromId));
  url.searchParams.set("to", String(input.toId));
  if (!oandaPracticeTransactionEndpointAllowed("GET", url)) return { ...CLOSED, ok: false, reason: "endpoint_rejected", attempts: 0 };
  const timeoutMs = input.timeoutMs ?? 10_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await input.transport({
      method: "GET",
      url: url.toString(),
      headers: { Authorization: `Bearer ${config.token}`, Accept: "application/json" },
      signal: controller.signal,
    });
    if (response.status !== 200) return { ...CLOSED, ok: false, reason: httpReason(response.status), attempts: 1 };
    if (redactOandaSecrets(response.body, [config.token, config.accountId]) !== response.body) {
      return { ...CLOSED, ok: false, reason: "secret_in_response", attempts: 1 };
    }
    let body: unknown;
    try {
      body = JSON.parse(response.body) as unknown;
    } catch {
      return { ...CLOSED, ok: false, reason: "invalid_response", attempts: 1 };
    }
    const parsed = parseTransactionIdRange(body, input.fromId, input.toId);
    return parsed.ok
      ? { ...CLOSED, ok: true, value: parsed.value, attempts: 1 }
      : { ...CLOSED, ok: false, reason: parsed.reason, attempts: 1 };
  } catch (error) {
    return { ...CLOSED, ok: false, reason: aborted(error) ? "timeout" : "transport_failed", attempts: 1 };
  } finally {
    clearTimeout(timer);
  }
}

export function parseTransactionIdRange(
  body: unknown,
  fromId: number,
  toId: number,
): { ok: true; value: PracticeTransactionRange & { readonly rangeComplete: true; readonly uniqueTransactions: number } } | { ok: false; reason: string } {
  if (transactionSpan(fromId, toId) === null) return { ok: false, reason: classifyTransactionSpan(fromId, toId) };
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { ok: false, reason: "invalid_response" };
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.transactions)) return { ok: false, reason: "invalid_response" };
  const lastTransactionId = integerId(record.lastTransactionID);
  if (lastTransactionId === null || lastTransactionId !== toId) return { ok: false, reason: "transaction_range_unproven" };
  const byId = new Map<string, PracticeLedgerTransaction>();
  for (const item of record.transactions) {
    const parsed = parseTransaction(item);
    if (!parsed.ok) return parsed;
    const numeric = Number(parsed.value.id);
    if (numeric < fromId || numeric > toId) return { ok: false, reason: "unexpected_transaction_id" };
    const previous = byId.get(parsed.value.id);
    if (previous === undefined) byId.set(parsed.value.id, parsed.value);
    else if (JSON.stringify(previous) !== JSON.stringify(parsed.value)) return { ok: false, reason: "duplicate_transaction_conflict" };
  }
  for (let id = fromId; id <= toId; id += 1) {
    if (!byId.has(String(id))) return { ok: false, reason: "missing_transaction_id" };
  }
  const transactions: PracticeLedgerTransaction[] = [];
  for (let id = fromId; id <= toId; id += 1) {
    const transaction = byId.get(String(id));
    if (transaction === undefined) return { ok: false, reason: "missing_transaction_id" };
    transactions.push(transaction);
  }
  return {
    ok: true,
    value: { fromId, toId, lastTransactionId, transactions, rangeComplete: true, uniqueTransactions: transactions.length },
  };
}

function parseTransaction(item: unknown): { ok: true; value: PracticeLedgerTransaction } | { ok: false; reason: string } {
  if (item === null || typeof item !== "object" || Array.isArray(item)) return { ok: false, reason: "invalid_response" };
  const record = item as Record<string, unknown>;
  if (typeof record.id !== "string" || !/^[0-9]+$/.test(record.id)) return { ok: false, reason: "invalid_transaction_id" };
  if (typeof record.time !== "string" || typeof record.type !== "string" || record.type.length === 0) return { ok: false, reason: "invalid_response" };
  const money = ["pl", "financing", "commission", "guaranteedExecutionFee", "amount"] as const;
  const fields: Partial<Record<(typeof money)[number], string | null>> = {};
  for (const key of money) {
    if (!Object.prototype.hasOwnProperty.call(record, key) || record[key] === null) continue;
    if (typeof record[key] !== "string" || !/^-?\d+(?:\.\d+)?$/.test(record[key])) return { ok: false, reason: "invalid_transaction_amount" };
    fields[key] = record[key];
  }
  return { ok: true, value: { id: record.id, time: record.time, type: record.type, ...fields } };
}

function integerId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function httpReason(status: number): string {
  if (status === 401) return "http_401";
  if (status === 403) return "http_403";
  if (status === 429) return "http_429";
  if (status >= 500 && status <= 599) return "http_5xx";
  return "http_rejected";
}

function aborted(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.message === "timeout");
}

/** A bounded page is id-complete for its own from/to. It does not have to end at the account's latest id. */
export function parsePracticeTransactionPage(
  body: unknown,
  fromId: number,
  toId: number,
): { ok: true; value: PracticeTransactionRange & { readonly pageComplete: true } } | { ok: false; reason: string } {
  const span = classifyTransactionSpan(fromId, toId);
  if (span !== "ok") return { ok: false, reason: span };
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { ok: false, reason: "invalid_response" };
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.transactions)) return { ok: false, reason: "invalid_response" };
  const lastTransactionId = integerId(record.lastTransactionID);
  if (lastTransactionId === null || lastTransactionId < toId) return { ok: false, reason: "transaction_range_unproven" };
  const parsed = collectPage(record.transactions, fromId, toId);
  if (!parsed.ok) return parsed;
  return { ok: true, value: { fromId, toId, lastTransactionId, transactions: parsed.transactions, pageComplete: true } };
}

/**
 * Joins sequential pages of at most 500 ids. The last page must end at the account's latest id.
 * A gap, a conflict, or a short tail leaves the daily loss unproven. This function does not call OANDA.
 */
export function joinPracticeTransactionPages(
  pages: readonly (PracticeTransactionRange & { readonly pageComplete: true })[],
  accountLastTransactionId: number,
): { ok: true; range: PracticeTransactionRange } | { ok: false; reason: string } {
  if (pages.length === 0 || !Number.isInteger(accountLastTransactionId) || accountLastTransactionId < 1) {
    return { ok: false, reason: "transaction_range_not_discovered" };
  }
  const ordered = [...pages].sort((left, right) => left.fromId - right.fromId);
  let expectedFrom = ordered[0]?.fromId ?? 0;
  const byId = new Map<string, string>();
  const transactions: PracticeLedgerTransaction[] = [];
  for (const page of ordered) {
    if (page.pageComplete !== true || classifyTransactionSpan(page.fromId, page.toId) !== "ok") {
      return { ok: false, reason: classifyTransactionSpan(page.fromId, page.toId) === "transaction_range_too_large" ? "transaction_range_too_large" : "incomplete_transaction_range" };
    }
    if (page.fromId !== expectedFrom || page.lastTransactionId !== accountLastTransactionId) {
      return { ok: false, reason: "transaction_page_boundary" };
    }
    for (const transaction of page.transactions) {
      const signature = JSON.stringify(transaction);
      const previous = byId.get(transaction.id);
      if (previous === undefined) byId.set(transaction.id, signature);
      else if (previous !== signature) return { ok: false, reason: "duplicate_transaction_conflict" };
      else continue;
      transactions.push(transaction);
    }
    expectedFrom = page.toId + 1;
  }
  const fromId = ordered[0]?.fromId ?? 0;
  const toId = ordered[ordered.length - 1]?.toId ?? 0;
  if (toId !== accountLastTransactionId || expectedFrom !== accountLastTransactionId + 1) {
    return { ok: false, reason: "incomplete_transaction_range" };
  }
  for (let id = fromId; id <= toId; id += 1) {
    if (!byId.has(String(id))) return { ok: false, reason: "missing_transaction_id" };
  }
  return { ok: true, range: { fromId, toId, lastTransactionId: accountLastTransactionId, transactions } };
}

/** The account summary names only the latest id. The UTC day's first id comes from the documented time-filtered page list. */
export function describePracticeTransactionDiscovery(): {
  readonly latestIdField: "account.lastTransactionID";
  readonly latestIdEndpoint: "GET /v3/accounts/{accountID}/summary";
  readonly timeListEndpoint: "GET /v3/accounts/{accountID}/transactions";
  readonly timeListParameters: "from and to are inclusive DateTime values; pageSize default 100, maximum 1000; type must be omitted";
  readonly timeListReturnsPages: true;
  readonly summaryObjectRetainsLatestId: false;
  readonly dayStartIdOnSummary: false;
  readonly dayStartRule: "the first from id on the time-filtered page list, after every returned idrange page is complete";
  readonly outsideWindow: "ids inside a returned page but outside the UTC day remain in the range and are excluded from the sum";
  readonly timezone: "UTC; Asia/Kathmandu is not applied";
  readonly maxIdsPerRequest: typeof MAX_PRACTICE_TRANSACTION_SPAN;
  readonly minimumRequests: "1 time-list GET when count is 0; otherwise 1 time-list GET plus one idrange GET per returned page";
  readonly worstCaseRequests: "1 + ceil(transaction count in the UTC day / 500); a failed page stops the sequence";
} {
  return {
    latestIdField: "account.lastTransactionID",
    latestIdEndpoint: "GET /v3/accounts/{accountID}/summary",
    timeListEndpoint: "GET /v3/accounts/{accountID}/transactions",
    timeListParameters: "from and to are inclusive DateTime values; pageSize default 100, maximum 1000; type must be omitted",
    timeListReturnsPages: true,
    summaryObjectRetainsLatestId: false,
    dayStartIdOnSummary: false,
    dayStartRule: "the first from id on the time-filtered page list, after every returned idrange page is complete",
    outsideWindow: "ids inside a returned page but outside the UTC day remain in the range and are excluded from the sum",
    timezone: "UTC; Asia/Kathmandu is not applied",
    maxIdsPerRequest: MAX_PRACTICE_TRANSACTION_SPAN,
    minimumRequests: "1 time-list GET when count is 0; otherwise 1 time-list GET plus one idrange GET per returned page",
    worstCaseRequests: "1 + ceil(transaction count in the UTC day / 500); a failed page stops the sequence",
  };
}

/**
 * Parses the documented time-filtered transaction page list.
 * That response contains idrange URLs and a count. It does not contain the transactions.
 * HTTP 200 is not completeness. The id spans must equal count, stay within 500 ids, and be contiguous.
 */
export function parsePracticeTransactionTimePages(
  body: unknown,
  expectedFromMs: number,
  expectedToMs: number,
): { ok: true; count: number; lastTransactionId: number; pages: readonly { readonly fromId: number; readonly toId: number }[] } | { ok: false; reason: string } {
  if (!Number.isInteger(expectedFromMs) || !Number.isInteger(expectedToMs) || expectedToMs <= expectedFromMs) return { ok: false, reason: "invalid_time_window" };
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { ok: false, reason: "invalid_response" };
  const record = body as Record<string, unknown>;
  if (record.count !== 0 && (typeof record.count !== "number" || !Number.isInteger(record.count) || record.count < 0)) return { ok: false, reason: "invalid_response" };
  const count = record.count as number;
  const lastTransactionId = integerId(record.lastTransactionID);
  if (lastTransactionId === null) return { ok: false, reason: "transaction_range_unproven" };
  if (typeof record.pageSize === "number" && record.pageSize > MAX_PRACTICE_TRANSACTION_SPAN) return { ok: false, reason: "transaction_range_too_large" };
  if (!Array.isArray(record.pages)) return { ok: false, reason: "invalid_response" };
  const echoedFrom = transactionTimeMs(record.from);
  const echoedTo = transactionTimeMs(record.to);
  if (echoedFrom !== expectedFromMs || echoedTo !== expectedToMs) return { ok: false, reason: "transaction_time_window_mismatch" };
  if (count === 0) {
    if (record.pages.length !== 0) return { ok: false, reason: "incomplete_transaction_range" };
    return { ok: true, count: 0, lastTransactionId, pages: [] };
  }
  const pages: { fromId: number; toId: number }[] = [];
  for (const page of record.pages) {
    if (typeof page !== "string") return { ok: false, reason: "invalid_response" };
    let url: URL;
    try {
      url = new URL(page);
    } catch {
      return { ok: false, reason: "invalid_response" };
    }
    if (!oandaPracticeTransactionEndpointAllowed("GET", url)) {
      return { ok: false, reason: classifyTransactionSpan(Number(url.searchParams.get("from")), Number(url.searchParams.get("to"))) === "transaction_range_too_large" ? "transaction_range_too_large" : "unexpected_transaction_page" };
    }
    pages.push({ fromId: Number(url.searchParams.get("from")), toId: Number(url.searchParams.get("to")) });
  }
  pages.sort((left, right) => left.fromId - right.fromId);
  let covered = 0;
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    if (page === undefined) return { ok: false, reason: "invalid_response" };
    covered += page.toId - page.fromId + 1;
    const next = pages[index + 1];
    if (next !== undefined && next.fromId !== page.toId + 1) return { ok: false, reason: "transaction_page_boundary" };
  }
  if (covered !== count) return { ok: false, reason: "incomplete_transaction_range" };
  return { ok: true, count, lastTransactionId, pages };
}

function transactionTimeMs(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)) return null;
  const normalized = value.replace(/\.(\d{1,9})Z$/, (_match, fraction: string) => `.${fraction.slice(0, 3).padEnd(3, "0")}Z`);
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function collectPage(items: readonly unknown[], fromId: number, toId: number): { ok: true; transactions: PracticeLedgerTransaction[] } | { ok: false; reason: string } {
  const byId = new Map<string, PracticeLedgerTransaction>();
  for (const item of items) {
    const parsed = parseTransaction(item);
    if (!parsed.ok) return parsed;
    const numeric = Number(parsed.value.id);
    if (numeric < fromId || numeric > toId) return { ok: false, reason: "unexpected_transaction_id" };
    const previous = byId.get(parsed.value.id);
    if (previous === undefined) byId.set(parsed.value.id, parsed.value);
    else if (JSON.stringify(previous) !== JSON.stringify(parsed.value)) return { ok: false, reason: "duplicate_transaction_conflict" };
  }
  const transactions: PracticeLedgerTransaction[] = [];
  for (let id = fromId; id <= toId; id += 1) {
    const transaction = byId.get(String(id));
    if (transaction === undefined) return { ok: false, reason: "missing_transaction_id" };
    transactions.push(transaction);
  }
  return { ok: true, transactions };
}
