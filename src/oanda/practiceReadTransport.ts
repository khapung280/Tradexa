import type { OandaTransport, PracticeFetch } from "./client.js";
import { PRACTICE_REST_ORIGIN } from "./marketData.js";
import { oandaPracticePriceEndpointAllowed } from "./practicePricing.js";
import { oandaPracticeReadEndpointAllowed } from "./practiceRead.js";
import { oandaPracticeTransactionEndpointAllowed } from "./practiceTransactions.js";
import { oandaPracticeTransactionTimeListAllowed } from "./practiceTransactionOrchestrator.js";

/**
 * Practice GET allowlist for dashboard readiness reads.
 * Candle collection keeps its own allowlist. Order, trade, position, and live-host paths stay rejected.
 */
export function oandaPracticeDashboardGetAllowed(method: string, url: URL): boolean {
  if (method !== "GET" || url.origin !== PRACTICE_REST_ORIGIN || url.username.length > 0 || url.password.length > 0 || url.hash.length > 0) {
    return false;
  }
  if (/\/(orders|trades|positions)(?:\/|$)/.test(url.pathname)) return false;
  return oandaPracticeReadEndpointAllowed(method, url)
    || oandaPracticePriceEndpointAllowed(method, url)
    || oandaPracticeTransactionTimeListAllowed(method, url)
    || oandaPracticeTransactionEndpointAllowed(method, url);
}

/** Practice readiness GET only. A live host, or any order path, is rejected before fetch runs. */
export function createPracticeReadFetchTransport(fetchImpl: PracticeFetch): OandaTransport {
  return async (request) => {
    const url = new URL(request.url);
    if (request.method !== "GET" || !oandaPracticeDashboardGetAllowed(request.method, url)) {
      throw new Error("practice_host_rejected");
    }
    const response = await fetchImpl(request.url, {
      method: "GET",
      headers: { ...request.headers },
      signal: request.signal,
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    return { status: response.status, body: await response.text(), headers };
  };
}

export function createDefaultPracticeReadTransport(): OandaTransport {
  return createPracticeReadFetchTransport(async (url, init) => {
    const response = await fetch(url, init);
    return response;
  });
}
