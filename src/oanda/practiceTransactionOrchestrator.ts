import type { OandaTransport } from "./client.js";
import { PRACTICE_REST_ORIGIN, readOandaConfig, redactOandaSecrets } from "./marketData.js";
import { assessPracticeDailyRealizedLoss, practiceUtcDayWindow, type PracticeLedgerTransaction } from "./practiceDailyLoss.js";
import {
  oandaPracticeTransactionEndpointAllowed,
  parsePracticeTransactionPage,
  parsePracticeTransactionTimePages,
} from "./practiceTransactions.js";

const CLOSED = {
  ordersEnabled: false as const,
  orderAuthorized: false as const,
  executionAvailable: false as const,
  liveTrading: false as const,
  signalEligible: false as const,
  executableOrder: false as const,
};

export type PracticeTransactionRetrieval = typeof CLOSED & {
  readonly ok: boolean;
  readonly reason: string | null;
  readonly requests: number;
  readonly discoveryRequests: number;
  readonly pageRequests: number;
  readonly pagesDiscovered: number;
  readonly pagesRetrieved: number;
  readonly expectedCount: number | null;
  readonly uniqueTransactions: number | null;
  readonly rangeComplete: boolean;
  readonly dayStartMs: number | null;
  readonly dayEndMs: number | null;
  readonly netRealized: number | null;
  readonly loss: number | null;
  readonly currency: string | null;
};

/**
 * One time-list GET, then one id-range GET per returned page.
 * A failed step stops the sequence. The loss stays null unless the day is fully proven.
 * This function calls the network only through the injected transport.
 */
export async function retrievePracticeUtcDayTransactions(input: {
  env: NodeJS.ProcessEnv;
  transport: OandaTransport;
  nowMs: number;
  accountCurrency: string;
  timeoutMs?: number;
}): Promise<PracticeTransactionRetrieval> {
  const window = practiceUtcDayWindow(input.nowMs);
  if (!/^[A-Z]{3}$/.test(input.accountCurrency)) return stopped("invalid_currency", window, 0, 0, 0, 0, null);
  const config = readOandaConfig(input.env);
  if (!config.ok) return stopped(config.reason, window, 0, 0, 0, 0, null);
  const discoveryUrl = new URL(`/v3/accounts/${encodeURIComponent(config.accountId)}/transactions`, PRACTICE_REST_ORIGIN);
  discoveryUrl.searchParams.set("from", new Date(window.dayStartMs).toISOString());
  discoveryUrl.searchParams.set("to", new Date(window.dayEndMs).toISOString());
  discoveryUrl.searchParams.set("pageSize", "500");
  if (!oandaPracticeTransactionTimeListAllowed("GET", discoveryUrl)) return stopped("endpoint_rejected", window, 0, 0, 0, 0, null);
  const discovered = await requestOnce(input.transport, discoveryUrl, config.token, input.timeoutMs ?? 10_000);
  if (!discovered.ok) return stopped(discovered.reason, window, 1, 1, 0, 0, null);
  const pages = parsePracticeTransactionTimePages(discovered.body, window.dayStartMs, window.dayEndMs);
  if (!pages.ok) return stopped(pages.reason, window, 1, 1, 0, 0, null);
  if (pages.count === 0) {
    return {
      ...CLOSED,
      ok: true,
      reason: null,
      requests: 1,
      discoveryRequests: 1,
      pageRequests: 0,
      pagesDiscovered: 0,
      pagesRetrieved: 0,
      expectedCount: 0,
      uniqueTransactions: 0,
      rangeComplete: true,
      dayStartMs: window.dayStartMs,
      dayEndMs: window.dayEndMs,
      netRealized: 0,
      loss: 0,
      currency: input.accountCurrency,
    };
  }
  const collected: PracticeLedgerTransaction[] = [];
  let retrieved = 0;
  for (const page of pages.pages) {
    const pageUrl = new URL(`/v3/accounts/${encodeURIComponent(config.accountId)}/transactions/idrange`, PRACTICE_REST_ORIGIN);
    pageUrl.searchParams.set("from", String(page.fromId));
    pageUrl.searchParams.set("to", String(page.toId));
    if (!oandaPracticeTransactionEndpointAllowed("GET", pageUrl)) {
      return stopped("unexpected_transaction_page", window, 1 + retrieved, 1, retrieved, pages.pages.length, pages.count);
    }
    const response = await requestOnce(input.transport, pageUrl, config.token, input.timeoutMs ?? 10_000);
    if (!response.ok) return stopped(response.reason, window, 1 + retrieved + 1, 1, retrieved, pages.pages.length, pages.count);
    const parsed = parsePracticeTransactionPage(response.body, page.fromId, page.toId);
    if (!parsed.ok) return stopped(parsed.reason, window, 1 + retrieved + 1, 1, retrieved, pages.pages.length, pages.count);
    if (parsed.value.lastTransactionId !== pages.lastTransactionId) {
      return stopped("last_transaction_id_mismatch", window, 1 + retrieved + 1, 1, retrieved, pages.pages.length, pages.count);
    }
    collected.push(...parsed.value.transactions);
    retrieved += 1;
  }
  const fromId = pages.pages[0]?.fromId ?? 0;
  const toId = pages.pages[pages.pages.length - 1]?.toId ?? 0;
  const calculated = assessPracticeDailyRealizedLoss({
    accountCurrency: input.accountCurrency,
    nowMs: input.nowMs,
    coverage: "verified_time_window",
    range: { fromId, toId, lastTransactionId: pages.lastTransactionId, transactions: collected },
  });
  return {
    ...CLOSED,
    ok: calculated.ok,
    reason: calculated.reason,
    requests: 1 + retrieved,
    discoveryRequests: 1,
    pageRequests: retrieved,
    pagesDiscovered: pages.pages.length,
    pagesRetrieved: retrieved,
    expectedCount: pages.count,
    uniqueTransactions: calculated.uniqueTransactions,
    rangeComplete: calculated.rangeComplete,
    dayStartMs: calculated.dayStartMs,
    dayEndMs: calculated.dayEndMs,
    netRealized: calculated.ok || calculated.reason === "daily_loss_limit" ? calculated.netRealized : null,
    loss: calculated.ok || calculated.reason === "daily_loss_limit" ? calculated.loss : null,
    currency: calculated.currency ?? input.accountCurrency,
  };
}

export function oandaPracticeTransactionTimeListAllowed(method: string, url: URL): boolean {
  if (method !== "GET" || url.origin !== PRACTICE_REST_ORIGIN || url.username.length > 0 || url.password.length > 0 || url.hash.length > 0) return false;
  if (!/^\/v3\/accounts\/[^/]+\/transactions$/.test(url.pathname)) return false;
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 3 || url.searchParams.get("pageSize") !== "500" || url.searchParams.has("type")) return false;
  return url.searchParams.get("from") !== null && url.searchParams.get("to") !== null;
}

async function requestOnce(transport: OandaTransport, url: URL, token: string, timeoutMs: number): Promise<{ ok: true; body: unknown } | { ok: false; reason: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await transport({
      method: "GET",
      url: url.toString(),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: controller.signal,
    });
    if (response.status !== 200) return { ok: false, reason: httpReason(response.status) };
    if (redactOandaSecrets(response.body, [token]) !== response.body) return { ok: false, reason: "secret_in_response" };
    try {
      return { ok: true, body: JSON.parse(response.body) as unknown };
    } catch {
      return { ok: false, reason: "invalid_response" };
    }
  } catch (error) {
    return { ok: false, reason: error instanceof Error && error.name === "AbortError" ? "timeout" : "transport_failed" };
  } finally {
    clearTimeout(timer);
  }
}

function stopped(
  reason: string,
  window: { dayStartMs: number; dayEndMs: number },
  requests: number,
  discoveryRequests: number,
  pagesRetrieved: number,
  pagesDiscovered: number,
  expectedCount: number | null,
): PracticeTransactionRetrieval {
  return {
    ...CLOSED,
    ok: false,
    reason,
    requests,
    discoveryRequests,
    pageRequests: requests - discoveryRequests,
    pagesDiscovered,
    pagesRetrieved,
    expectedCount,
    uniqueTransactions: null,
    rangeComplete: false,
    dayStartMs: window.dayStartMs,
    dayEndMs: window.dayEndMs,
    netRealized: null,
    loss: null,
    currency: null,
  };
}

function httpReason(status: number): string {
  if (status === 401) return "http_401";
  if (status === 403) return "http_403";
  if (status === 429) return "http_429";
  if (status >= 500 && status <= 599) return "http_5xx";
  return "http_rejected";
}
