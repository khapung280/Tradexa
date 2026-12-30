import {
  ALPACA_LIVE_HOST,
  ALPACA_PAPER_HOST,
  ALPACA_PAPER_ORIGIN,
  PAPERBROKER_REQUEST_TIMEOUT_MS,
  type PaperBrokerHttpTransport,
} from "./types.js";

const ALLOWED_GET = [
  /^\/v2\/account$/,
  /^\/v2\/positions$/,
  /^\/v2\/orders$/,
  /^\/v2\/orders\/[A-Za-z0-9-]{8,64}$/,
  /^\/v2\/orders:by_client_order_id$/,
];

export function paperBrokerUrlAllowed(urlText: string, method: string, allowSubmit: boolean): boolean {
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.hostname === ALPACA_LIVE_HOST || url.origin !== ALPACA_PAPER_ORIGIN || url.hostname !== ALPACA_PAPER_HOST) {
    return false;
  }
  if (method === "GET") {
    if (url.pathname === "/v2/orders:by_client_order_id") {
      return (url.searchParams.get("client_order_id") ?? "").length > 0;
    }
    return ALLOWED_GET.some((pattern) => pattern.test(url.pathname));
  }
  if (method === "POST") {
    return allowSubmit && url.pathname === "/v2/orders" && url.search === "";
  }
  return false;
}

export function createPaperBrokerFetchTransport(input: {
  readonly timeoutMs?: number;
  readonly allowSubmit?: boolean;
} = {}): PaperBrokerHttpTransport {
  const timeoutMs = input.timeoutMs ?? PAPERBROKER_REQUEST_TIMEOUT_MS;
  const allowSubmit = input.allowSubmit === true;
  return async (request) => {
    if (!paperBrokerUrlAllowed(request.url, request.method, allowSubmit)) {
      throw new Error("endpoint_rejected");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        ...(request.body !== undefined ? { body: request.body } : {}),
        signal: controller.signal,
      });
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      return { status: response.status, body: await response.text(), headers };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("timeout");
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
}
