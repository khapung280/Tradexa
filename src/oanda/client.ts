import { acceptOandaCandleList, durationMs, inspectOandaContinuity, retainCandlesInsideWindow, type OandaAcceptedCandle, type OandaGranularity } from "./candles.js";
import {
  OANDA_CANDLE_ORIGIN,
  OANDA_DEFAULT_PAGE_CANDLES,
  OANDA_INSTRUMENT,
  OANDA_MAX_CANDLES_PER_RESPONSE,
  PRACTICE_REST_ORIGIN,
  oandaEndpointAllowed,
  readOandaConfig,
  redactOandaSecrets,
} from "./marketData.js";

const MAX_ATTEMPTS = 3;
const RETRY_CAP_MS = 2_000;

export type OandaTransportRequest = {
  method: "GET";
  url: string;
  headers: Readonly<Record<string, string>>;
  signal: AbortSignal;
};

export type OandaTransportResponse = {
  status: number;
  body: string;
  headers: Readonly<Record<string, string>>;
};

export type OandaTransport = (request: OandaTransportRequest) => Promise<OandaTransportResponse>;

export type PracticeFetch = (
  url: string,
  init: { method: "GET"; headers: Record<string, string>; signal: AbortSignal },
) => Promise<{
  status: number;
  text: () => Promise<string>;
  headers: { forEach: (fn: (value: string, key: string) => void) => void };
}>;

type ClosedFlags = {
  source: typeof OANDA_CANDLE_ORIGIN;
  priceComponent: "bid";
  signalEligible: false;
  ledgerWritePermitted: false;
  activeCollectionProvider: "jforex";
  ordersEnabled: false;
  liveTradingEnabled: false;
};

const CLOSED: ClosedFlags = {
  source: OANDA_CANDLE_ORIGIN,
  priceComponent: "bid",
  signalEligible: false,
  ledgerWritePermitted: false,
  activeCollectionProvider: "jforex",
  ordersEnabled: false,
  liveTradingEnabled: false,
};

export type OandaFetchResult =
  | (ClosedFlags & {
      ok: true;
      candles: readonly OandaAcceptedCandle[];
      continuity: "contiguous" | "weekend_closure";
      attempts: number;
    })
  | (ClosedFlags & {
      ok: false;
      reason: string;
      attempts: number;
    });

export type FetchPracticeCandlesInput = {
  env: NodeJS.ProcessEnv;
  granularity: OandaGranularity;
  fromMs: number;
  toMs: number;
  nowMs: number;
  transport: OandaTransport;
  timeoutMs?: number;
  maxCandlesPerRequest?: number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Reads finalized practice candles through an injected transport.
 * This module does not call the network unless that transport does.
 * Order routes are not built. The returned candles are not signal-eligible and cannot be written to the JForex ledger.
 */
export async function fetchPracticeCandles(input: FetchPracticeCandlesInput): Promise<OandaFetchResult> {
  const config = readOandaConfig(input.env);
  if (!config.ok) {
    return failure(config.reason, 0);
  }
  const pageSize = input.maxCandlesPerRequest ?? OANDA_DEFAULT_PAGE_CANDLES;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > OANDA_MAX_CANDLES_PER_RESPONSE) {
    return failure("invalid_page_size", 0);
  }
  const duration = durationMs(input.granularity);
  if (!alignedRange(input.fromMs, input.toMs, duration)) {
    return failure("misaligned_range", 0);
  }
  const wait = input.sleep ?? (async () => undefined);
  const timeoutMs = input.timeoutMs ?? 10_000;
  const secrets = [config.token, config.accountId];
  let attempts = 0;
  const accepted: OandaAcceptedCandle[] = [];
  try {
    for (let cursor = input.fromMs; cursor < input.toMs; cursor += pageSize * duration) {
      const end = Math.min(input.toMs, cursor + pageSize * duration);
      const url = candleUrl(config.accountId, input.granularity, cursor, end);
      const parsedUrl = new URL(url);
      if (parsedUrl.origin !== PRACTICE_REST_ORIGIN || !oandaEndpointAllowed("GET", parsedUrl.pathname)) {
        return failure("endpoint_rejected", attempts);
      }
      const page = await requestPage(url, input.granularity, config.token, input.transport, timeoutMs, wait, secrets);
      attempts += page.attempts;
      if (!page.ok) {
        return failure(page.reason, attempts);
      }
      if (page.candles.length === 0) {
        continue;
      }
      const windowed = retainCandlesInsideWindow(page.candles, cursor, end);
      if (!windowed.ok) {
        return failure(windowed.reason, attempts);
      }
      if (windowed.candles.length === 0) {
        continue;
      }
      const parsed = acceptOandaCandleList(windowed.candles, input.granularity, input.nowMs);
      if (!parsed.ok) {
        return failure(parsed.reason, attempts);
      }
      for (const candle of parsed.candles) {
        if (candle.timeMs < cursor || candle.timeMs >= end) {
          return failure("candle_outside_window", attempts);
        }
        accepted.push(candle);
      }
    }
  } catch {
    return failure("transport_failed", attempts);
  }
  if (accepted.length === 0) {
    return failure("empty", attempts);
  }
  const continuity = inspectOandaContinuity(accepted, input.granularity);
  if (!continuity.ok) {
    return failure(continuity.reason, attempts);
  }
  return { ...CLOSED, ok: true, candles: accepted, continuity: continuity.continuity, attempts };
}

/** Practice candle GET only. A live host, or any order path, is rejected before fetch runs. */
export function createPracticeFetchTransport(fetchImpl: PracticeFetch): OandaTransport {
  return async (request) => {
    const url = new URL(request.url);
    if (url.origin !== PRACTICE_REST_ORIGIN || !oandaEndpointAllowed(request.method, url.pathname)) {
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

function candleUrl(accountId: string, granularity: OandaGranularity, fromMs: number, toMs: number): string {
  const url = new URL(`/v3/accounts/${encodeURIComponent(accountId)}/instruments/${OANDA_INSTRUMENT}/candles`, PRACTICE_REST_ORIGIN);
  url.searchParams.set("price", "B");
  url.searchParams.set("granularity", granularity);
  url.searchParams.set("from", new Date(fromMs).toISOString());
  url.searchParams.set("to", new Date(toMs).toISOString());
  url.searchParams.set("smooth", "false");
  url.searchParams.set("includeFirst", "true");
  url.searchParams.set("dailyAlignment", "0");
  url.searchParams.set("alignmentTimezone", "UTC");
  return url.toString();
}

async function requestPage(
  url: string,
  granularity: OandaGranularity,
  token: string,
  transport: OandaTransport,
  timeoutMs: number,
  sleep: (ms: number) => Promise<void>,
  secrets: readonly string[],
): Promise<{ ok: true; candles: unknown[]; attempts: number } | { ok: false; reason: string; attempts: number }> {
  let attempts = 0;
  while (attempts < MAX_ATTEMPTS) {
    attempts += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await transport({
        method: "GET",
        url,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          "Accept-Datetime-Format": "RFC3339",
        },
        signal: controller.signal,
      });
      if (response.status === 200) {
        const parsed = parseCandleBody(response.body, granularity, secrets);
        return parsed.ok ? { ok: true, candles: parsed.candles, attempts } : { ok: false, reason: parsed.reason, attempts };
      }
      const reason = httpReason(response.status);
      if (!retryable(response.status) || attempts === MAX_ATTEMPTS) {
        return { ok: false, reason, attempts };
      }
      await sleep(retryDelayMs(attempts, response.headers));
    } catch (error) {
      const reason = aborted(error) ? "timeout" : "transport_failed";
      if (reason === "timeout" && attempts < MAX_ATTEMPTS) {
        await sleep(retryDelayMs(attempts, {}));
        continue;
      }
      return { ok: false, reason, attempts };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, reason: "transport_failed", attempts };
}

function parseCandleBody(
  body: string,
  granularity: OandaGranularity,
  secrets: readonly string[],
): { ok: true; candles: unknown[] } | { ok: false; reason: string } {
  if (redactOandaSecrets(body, secrets) !== body) {
    return { ok: false, reason: "secret_in_response" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch {
    return { ok: false, reason: "invalid_response" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "invalid_response" };
  }
  const record = parsed as Record<string, unknown>;
  if (record.instrument !== OANDA_INSTRUMENT || record.granularity !== granularity || !Array.isArray(record.candles)) {
    return { ok: false, reason: "invalid_response" };
  }
  return { ok: true, candles: record.candles };
}

function httpReason(status: number): string {
  if (status === 401) return "http_401";
  if (status === 403) return "http_403";
  if (status === 429) return "http_429";
  if (status >= 500 && status <= 599) return "http_5xx";
  return "http_rejected";
}

function retryable(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function retryDelayMs(attempt: number, headers: Readonly<Record<string, string>>): number {
  const header = Object.entries(headers).find(([key]) => key.toLowerCase() === "retry-after")?.[1];
  const seconds = header === undefined ? Number.NaN : Number(header);
  const requested = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1_000 : 50 * attempt;
  return Math.min(RETRY_CAP_MS, Math.max(0, requested));
}

function aborted(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.message === "timeout");
}

function alignedRange(fromMs: number, toMs: number, duration: number): boolean {
  return Number.isInteger(fromMs) && Number.isInteger(toMs) && fromMs > 0 && toMs > fromMs && fromMs % duration === 0 && toMs % duration === 0;
}

function failure(reason: string, attempts: number): OandaFetchResult {
  return { ...CLOSED, ok: false, reason, attempts };
}
