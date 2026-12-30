import { ALPACA_PAPER_ORIGIN } from "../../config/alpaca.js";
import { ALPACA_PAPER_REQUEST_TIMEOUT_MS, type AlpacaPaperHttpTransport } from "./types.js";

const ALLOWED_GET = [
  /^\/v2\/account$/,
  /^\/v2\/positions$/,
  /^\/v2\/positions\/TSLA$/,
  /^\/v2\/orders$/,
  /^\/v2\/orders\/[A-Za-z0-9-]{8,64}$/,
  /^\/v2\/assets\/TSLA$/,
  /^\/v2\/account\/activities\/FILL$/,
];

export function alpacaPaperUrlAllowed(urlText: string, method: string): boolean {
  if (method !== "GET") {
    return false;
  }
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.origin !== ALPACA_PAPER_ORIGIN || url.hostname !== "paper-api.alpaca.markets") {
    return false;
  }
  if (url.pathname === "/v2/orders" && url.searchParams.get("status") !== "open") {
    return false;
  }
  return ALLOWED_GET.some((pattern) => pattern.test(url.pathname));
}

export function createAlpacaPaperFetchTransport(timeoutMs = ALPACA_PAPER_REQUEST_TIMEOUT_MS): AlpacaPaperHttpTransport {
  return async (request) => {
    if (!alpacaPaperUrlAllowed(request.url, request.method)) {
      throw new Error("endpoint_rejected");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(request.url, {
        method: "GET",
        headers: request.headers,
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
