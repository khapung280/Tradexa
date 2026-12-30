import type { OandaTransport } from "./client.js";
import { QUOTE_MAX_AGE_MS } from "../jforex/conversion.js";
import { DEFAULT_MAX_DAILY_LOSS } from "../risk/limits.js";
import { OANDA_INSTRUMENT, PRACTICE_REST_ORIGIN, readOandaConfig, redactOandaSecrets } from "./marketData.js";

const MAX_ATTEMPTS = 3;
const RETRY_CAP_MS = 2_000;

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

export type PracticeEurUsdPrice = {
  readonly instrument: typeof OANDA_INSTRUMENT;
  readonly bid: number;
  readonly ask: number;
  readonly quoteObservedAtMs: number;
  readonly ageMs: number;
};

export type PracticeQuoteValidity = "valid" | "stale" | "invalid" | "missing";

export type PracticeEurUsdQuoteObservation = {
  readonly bid: number | null;
  readonly ask: number | null;
  readonly tradeable: boolean | null;
  readonly quoteObservedAtMs: number | null;
  readonly ageMs: number | null;
  readonly validity: PracticeQuoteValidity;
  readonly reason: string | null;
};

export type PracticeDailyLoss = { readonly currency: string; readonly loss: number };

/**
 * Daily loss is not present on the account summary or the pricing payload.
 * It is not read from unrealizedPL and it is not the chat-store kill switch.
 * The caller supplies the realized loss for the current day in the account currency.
 */
export const PRACTICE_DAILY_LOSS_SOURCE = "supplied_in_account_currency" as const;

type ReadResult<T> =
  | (typeof CLOSED & { readonly ok: true; readonly value: T; readonly attempts: number })
  | (typeof CLOSED & { readonly ok: false; readonly reason: string; readonly attempts: number });

/** GET /v3/accounts/{id}/pricing?instruments=EUR_USD on the practice host only. */
export function oandaPracticePriceEndpointAllowed(method: string, url: URL): boolean {
  if (method !== "GET" || url.origin !== PRACTICE_REST_ORIGIN || url.username.length > 0 || url.password.length > 0 || url.hash.length > 0) return false;
  if (!/^\/v3\/accounts\/[^/]+\/pricing$/.test(url.pathname)) return false;
  return url.searchParams.get("instruments") === OANDA_INSTRUMENT && [...url.searchParams.keys()].length === 1;
}

/**
 * Reads one practice EUR_USD top-of-book quote through an injected transport.
 * A quote older than 15 seconds is rejected. This does not submit an order.
 */
export async function readPracticeEurUsdPrice(input: {
  env: NodeJS.ProcessEnv;
  transport: OandaTransport;
  nowMs: number;
  displayPrecision: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<ReadResult<PracticeEurUsdPrice>> {
  const loaded = await fetchPracticePricingBody(input);
  if (!loaded.ok) return loaded;
  const price = parsePracticeEurUsdPrice(loaded.body, input.nowMs, input.displayPrecision);
  return price.ok
    ? { ...CLOSED, ok: true, value: price.value, attempts: loaded.attempts }
    : { ...CLOSED, ok: false, reason: price.reason, attempts: loaded.attempts };
}

/**
 * Same practice pricing GET as `readPracticeEurUsdPrice`.
 * Stale or untradeable quotes keep their observed bid, ask, and timestamp for display.
 * Validity still comes from the fail-closed parser. This does not submit an order.
 */
export async function readPracticeEurUsdQuoteObservation(input: {
  env: NodeJS.ProcessEnv;
  transport: OandaTransport;
  nowMs: number;
  displayPrecision: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
}): Promise<ReadResult<PracticeEurUsdQuoteObservation>> {
  const loaded = await fetchPracticePricingBody(input);
  if (!loaded.ok) return loaded;
  const observedAtMs = input.clock === undefined ? input.nowMs : input.clock();
  return { ...CLOSED, ok: true, value: observePracticeEurUsdPrice(loaded.body, observedAtMs, input.displayPrecision), attempts: loaded.attempts };
}

export function observePracticeEurUsdPrice(
  body: unknown,
  nowMs: number,
  displayPrecision: number,
): PracticeEurUsdQuoteObservation {
  const official = parsePracticeEurUsdPrice(body, nowMs, displayPrecision);
  const extracted = extractPracticeQuoteFields(body, displayPrecision);
  const ageMs = extracted.quoteObservedAtMs === null || !Number.isInteger(nowMs) ? null : nowMs - extracted.quoteObservedAtMs;
  if (official.ok) {
    return {
      bid: official.value.bid,
      ask: official.value.ask,
      tradeable: true,
      quoteObservedAtMs: official.value.quoteObservedAtMs,
      ageMs: official.value.ageMs,
      validity: "valid",
      reason: null,
    };
  }
  const validity: PracticeQuoteValidity = official.reason === "stale_quote"
    ? "stale"
    : official.reason === "missing_bid" || official.reason === "missing_ask" || official.reason === "invalid_price_response"
      ? "missing"
      : "invalid";
  return {
    bid: extracted.bid,
    ask: extracted.ask,
    tradeable: extracted.tradeable,
    quoteObservedAtMs: extracted.quoteObservedAtMs,
    ageMs,
    validity,
    reason: official.reason,
  };
}

export function parsePracticeEurUsdPrice(
  body: unknown,
  nowMs: number,
  displayPrecision: number,
): { ok: true; value: PracticeEurUsdPrice } | { ok: false; reason: string } {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { ok: false, reason: "invalid_price_response" };
  const prices = (body as { prices?: unknown }).prices;
  if (!Array.isArray(prices) || prices.length !== 1) return { ok: false, reason: "invalid_price_response" };
  const price = prices[0];
  if (price === null || typeof price !== "object" || Array.isArray(price)) return { ok: false, reason: "invalid_price_response" };
  const record = price as Record<string, unknown>;
  if (record.instrument !== OANDA_INSTRUMENT) return { ok: false, reason: "unexpected_instrument" };
  if (record.tradeable !== true) return { ok: false, reason: "not_tradeable" };
  const bid = bookPrice(record.bids, displayPrecision);
  if (bid === "missing") return { ok: false, reason: "missing_bid" };
  if (bid === "precision") return { ok: false, reason: "invalid_price_precision" };
  const ask = bookPrice(record.asks, displayPrecision);
  if (ask === "missing") return { ok: false, reason: "missing_ask" };
  if (ask === "precision") return { ok: false, reason: "invalid_price_precision" };
  if (ask < bid) return { ok: false, reason: "invalid_quote" };
  const quoteObservedAtMs = quoteTimeMs(record.time);
  if (quoteObservedAtMs === null) return { ok: false, reason: "invalid_quote_time" };
  if (!Number.isInteger(nowMs) || quoteObservedAtMs > nowMs || nowMs - quoteObservedAtMs > QUOTE_MAX_AGE_MS) {
    return { ok: false, reason: "stale_quote" };
  }
  return {
    ok: true,
    value: { instrument: OANDA_INSTRUMENT, bid, ask, quoteObservedAtMs, ageMs: nowMs - quoteObservedAtMs },
  };
}

/** USD accounts use a rate of 1. Any other currency needs a separate positive rate. The EUR_USD quote is not that rate. */
export function practiceAccountConversion(
  accountCurrency: string,
  quoteToAccountRate: number | null,
): { readonly required: false; readonly quoteToAccountRate: 1 } | { readonly required: true; readonly quoteToAccountRate: number | null; readonly reason: "conversion_required" | "conversion_supplied" } {
  if (accountCurrency === "USD") return { required: false, quoteToAccountRate: 1 };
  if (quoteToAccountRate !== null && Number.isFinite(quoteToAccountRate) && quoteToAccountRate > 0) {
    return { required: true, quoteToAccountRate, reason: "conversion_supplied" };
  }
  return { required: true, quoteToAccountRate: null, reason: "conversion_required" };
}

export function validatePracticeDailyLoss(
  accountCurrency: string,
  dailyLoss: PracticeDailyLoss | null,
): { readonly ok: true; readonly source: typeof PRACTICE_DAILY_LOSS_SOURCE; readonly dailyLoss: PracticeDailyLoss; readonly orderAuthorized: false; readonly executableOrder: false } | { readonly ok: false; readonly source: typeof PRACTICE_DAILY_LOSS_SOURCE; readonly reason: string; readonly orderAuthorized: false; readonly executableOrder: false } {
  if (dailyLoss === null) return { ok: false, source: PRACTICE_DAILY_LOSS_SOURCE, reason: "daily_loss_unvalidated", orderAuthorized: false, executableOrder: false };
  if (dailyLoss.currency !== accountCurrency) return { ok: false, source: PRACTICE_DAILY_LOSS_SOURCE, reason: "daily_loss_currency_mismatch", orderAuthorized: false, executableOrder: false };
  if (!Number.isFinite(dailyLoss.loss) || dailyLoss.loss < 0) return { ok: false, source: PRACTICE_DAILY_LOSS_SOURCE, reason: "invalid_daily_loss", orderAuthorized: false, executableOrder: false };
  if (dailyLoss.loss >= DEFAULT_MAX_DAILY_LOSS) return { ok: false, source: PRACTICE_DAILY_LOSS_SOURCE, reason: "daily_loss_limit", orderAuthorized: false, executableOrder: false };
  return { ok: true, source: PRACTICE_DAILY_LOSS_SOURCE, dailyLoss, orderAuthorized: false, executableOrder: false };
}

/** Fields `assessPracticeTradeRisk` still needs after the summary, instrument, and quote reads. */
export function describePracticeRiskInputs(): {
  readonly summary: "readPracticeAccountSummary";
  readonly instrument: "readEurUsdInstrument";
  readonly bid: "readPracticeEurUsdPrice";
  readonly ask: "readPracticeEurUsdPrice";
  readonly quoteObservedAtMs: "readPracticeEurUsdPrice";
  readonly accountObservedAtMs: "clock when the summary response was accepted";
  readonly quoteToAccountRate: "1 for USD; a supplied positive rate for every other account currency";
  readonly dailyLoss: typeof PRACTICE_DAILY_LOSS_SOURCE;
  readonly quoteMaxAgeMs: typeof QUOTE_MAX_AGE_MS;
  readonly maxDailyLoss: typeof DEFAULT_MAX_DAILY_LOSS;
  readonly executableOrder: false;
} {
  return {
    summary: "readPracticeAccountSummary",
    instrument: "readEurUsdInstrument",
    bid: "readPracticeEurUsdPrice",
    ask: "readPracticeEurUsdPrice",
    quoteObservedAtMs: "readPracticeEurUsdPrice",
    accountObservedAtMs: "clock when the summary response was accepted",
    quoteToAccountRate: "1 for USD; a supplied positive rate for every other account currency",
    dailyLoss: PRACTICE_DAILY_LOSS_SOURCE,
    quoteMaxAgeMs: QUOTE_MAX_AGE_MS,
    maxDailyLoss: DEFAULT_MAX_DAILY_LOSS,
    executableOrder: false,
  };
}

async function fetchPracticePricingBody(input: {
  env: NodeJS.ProcessEnv;
  transport: OandaTransport;
  displayPrecision: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<(typeof CLOSED & { ok: true; body: unknown; attempts: number }) | (typeof CLOSED & { ok: false; reason: string; attempts: number })> {
  if (!Number.isInteger(input.displayPrecision) || input.displayPrecision < 0 || input.displayPrecision > 8) {
    return { ...CLOSED, ok: false, reason: "invalid_display_precision", attempts: 0 };
  }
  const config = readOandaConfig(input.env);
  if (!config.ok) return { ...CLOSED, ok: false, reason: config.reason, attempts: 0 };
  const url = new URL(`/v3/accounts/${encodeURIComponent(config.accountId)}/pricing`, PRACTICE_REST_ORIGIN);
  url.searchParams.set("instruments", OANDA_INSTRUMENT);
  if (!oandaPracticePriceEndpointAllowed("GET", url)) return { ...CLOSED, ok: false, reason: "endpoint_rejected", attempts: 0 };
  const wait = input.sleep ?? (async () => undefined);
  const timeoutMs = input.timeoutMs ?? 10_000;
  let attempts = 0;
  try {
    while (attempts < MAX_ATTEMPTS) {
      attempts += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await input.transport({
          method: "GET",
          url: url.toString(),
          headers: { Authorization: `Bearer ${config.token}`, Accept: "application/json" },
          signal: controller.signal,
        });
        if (response.status === 200) {
          if (redactOandaSecrets(response.body, [config.token, config.accountId]) !== response.body) {
            return { ...CLOSED, ok: false, reason: "secret_in_response", attempts };
          }
          try {
            return { ...CLOSED, ok: true, body: JSON.parse(response.body) as unknown, attempts };
          } catch {
            return { ...CLOSED, ok: false, reason: "invalid_response", attempts };
          }
        }
        const reason = httpReason(response.status);
        if (!retryable(response.status) || attempts === MAX_ATTEMPTS) return { ...CLOSED, ok: false, reason, attempts };
        await wait(retryDelayMs(attempts, response.headers));
      } catch (error) {
        const reason = aborted(error) ? "timeout" : "transport_failed";
        if (reason === "timeout" && attempts < MAX_ATTEMPTS) {
          await wait(retryDelayMs(attempts, {}));
          continue;
        }
        return { ...CLOSED, ok: false, reason, attempts };
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    return { ...CLOSED, ok: false, reason: "transport_failed", attempts };
  }
  return { ...CLOSED, ok: false, reason: "transport_failed", attempts };
}

function extractPracticeQuoteFields(body: unknown, displayPrecision: number): {
  bid: number | null;
  ask: number | null;
  tradeable: boolean | null;
  quoteObservedAtMs: number | null;
} {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { bid: null, ask: null, tradeable: null, quoteObservedAtMs: null };
  }
  const prices = (body as { prices?: unknown }).prices;
  if (!Array.isArray(prices) || prices.length !== 1) {
    return { bid: null, ask: null, tradeable: null, quoteObservedAtMs: null };
  }
  const price = prices[0];
  if (price === null || typeof price !== "object" || Array.isArray(price)) {
    return { bid: null, ask: null, tradeable: null, quoteObservedAtMs: null };
  }
  const record = price as Record<string, unknown>;
  const bid = bookPrice(record.bids, displayPrecision);
  const ask = bookPrice(record.asks, displayPrecision);
  return {
    bid: typeof bid === "number" ? bid : null,
    ask: typeof ask === "number" ? ask : null,
    tradeable: typeof record.tradeable === "boolean" ? record.tradeable : null,
    quoteObservedAtMs: quoteTimeMs(record.time),
  };
}

function bookPrice(value: unknown, displayPrecision: number): number | "missing" | "precision" {
  if (!Array.isArray(value) || value.length === 0) return "missing";
  const level = value[0];
  if (level === null || typeof level !== "object" || Array.isArray(level)) return "missing";
  const text = (level as { price?: unknown }).price;
  if (typeof text !== "string") return "missing";
  const scale = displayPrecision === 0 ? /^(?:0|[1-9]\d*)$/ : new RegExp(`^(?:0|[1-9]\\d*)\\.\\d{${displayPrecision}}$`);
  if (!scale.test(text)) return "precision";
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0) return "precision";
  return parsed;
}

function quoteTimeMs(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)) return null;
  const normalized = value.replace(/\.(\d{1,9})Z$/, (_match, fraction: string) => `.${fraction.slice(0, 3).padEnd(3, "0")}Z`);
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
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
