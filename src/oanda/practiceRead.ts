import type { OandaTransport } from "./client.js";
import { DEMO_RISK_POLICY } from "../jforex/demoRiskPolicy.js";
import { DEFAULT_MAX_DAILY_LOSS, DEFAULT_MAX_LOTS, DEFAULT_MAX_RISK_PERCENT } from "../risk/limits.js";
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

export type Unavailable = { readonly available: false; readonly reason: "unavailable" };
export type Available<T> = { readonly available: true; readonly value: T } | Unavailable;

export type PracticeAccountSummary = {
  readonly currency: string;
  readonly balance: number;
  readonly nav: number;
  readonly unrealizedPL: number;
  readonly marginUsed: number;
  readonly marginAvailable: number;
  readonly openTradeCount: Available<number>;
};

export type EurUsdInstrumentMetadata = {
  readonly name: typeof OANDA_INSTRUMENT;
  readonly displayPrecision: number;
  readonly pipLocation: number;
  readonly minimumTradeSize: number;
  readonly tradeUnitsPrecision: number;
  readonly maximumOrderUnits: Available<number>;
  readonly marginRate: Available<number>;
};

type ReadResult<T> =
  | (typeof CLOSED & { readonly ok: true; readonly value: T; readonly attempts: number })
  | (typeof CLOSED & { readonly ok: false; readonly reason: string; readonly attempts: number });

export type PracticeReadInput = {
  env: NodeJS.ProcessEnv;
  transport: OandaTransport;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * GET account summary and EUR_USD instrument metadata only.
 * This file has no order, trade, or position submission method.
 * The candle allowlist in `oandaEndpointAllowed` is not changed.
 */
export function oandaPracticeReadEndpointAllowed(method: string, url: URL): boolean {
  if (method !== "GET" || url.origin !== PRACTICE_REST_ORIGIN || url.username.length > 0 || url.password.length > 0 || url.hash.length > 0) {
    return false;
  }
  if (/\/(orders|trades|positions|transactions)(?:\/|$)/.test(url.pathname)) {
    return false;
  }
  if (/^\/v3\/accounts\/[^/]+\/summary$/.test(url.pathname)) {
    return url.search.length === 0;
  }
  if (/^\/v3\/accounts\/[^/]+\/instruments$/.test(url.pathname)) {
    return url.searchParams.get("instruments") === OANDA_INSTRUMENT && [...url.searchParams.keys()].length === 1;
  }
  return false;
}

export async function readPracticeAccountSummary(input: PracticeReadInput): Promise<ReadResult<PracticeAccountSummary>> {
  const loaded = await readPracticeJson(input, (accountId) => new URL(`/v3/accounts/${encodeURIComponent(accountId)}/summary`, PRACTICE_REST_ORIGIN));
  if (!loaded.ok) return loaded;
  const summary = parseAccountSummary(loaded.body);
  return summary.ok
    ? { ...CLOSED, ok: true, value: summary.value, attempts: loaded.attempts }
    : { ...CLOSED, ok: false, reason: summary.reason, attempts: loaded.attempts };
}

export async function readEurUsdInstrument(input: PracticeReadInput): Promise<ReadResult<EurUsdInstrumentMetadata>> {
  const loaded = await readPracticeJson(input, (accountId) => {
    const url = new URL(`/v3/accounts/${encodeURIComponent(accountId)}/instruments`, PRACTICE_REST_ORIGIN);
    url.searchParams.set("instruments", OANDA_INSTRUMENT);
    return url;
  });
  if (!loaded.ok) return loaded;
  const instrument = parseEurUsdInstrument(loaded.body);
  return instrument.ok
    ? { ...CLOSED, ok: true, value: instrument.value, attempts: loaded.attempts }
    : { ...CLOSED, ok: false, reason: instrument.reason, attempts: loaded.attempts };
}

/**
 * Names which OANDA summary fields can later replace Dukascopy CHF inputs.
 * It does not size a position or authorize an order.
 */
export function describePracticeRiskBoundary(summary: PracticeAccountSummary): {
  readonly accountCurrency: string;
  readonly balance: number;
  readonly nav: number;
  readonly marginUsed: number;
  readonly marginAvailable: number;
  readonly openTradeCount: Available<number>;
  readonly maxRiskPercent: typeof DEFAULT_MAX_RISK_PERCENT;
  readonly maxLots: typeof DEFAULT_MAX_LOTS;
  readonly maxDailyLoss: typeof DEFAULT_MAX_DAILY_LOSS;
  readonly maxProjectedMarginUtilizationPercent: typeof DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent;
  readonly marginSafetyFactor: typeof DEMO_RISK_POLICY.marginSafetyFactor;
  readonly fieldMap: {
    readonly currency: "summary.currency replaces the Dukascopy CHF assumption";
    readonly balance: "summary.balance is the sizing base, in that currency";
    readonly nav: "summary.nav is the equity figure for the margin check";
    readonly marginUsed: "summary.marginUsed replaces used margin";
    readonly marginAvailable: "summary.marginAvailable is reported and is not an order";
    readonly openTradeCount: "summary.openTradeCount is reported and does not authorize another position";
    readonly dailyLoss: "the 100-unit daily-loss cap is denominated in summary.currency";
  };
  readonly ordersEnabled: false;
  readonly orderAuthorized: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly signalEligible: false;
  readonly executableOrder: false;
} {
  return {
    accountCurrency: summary.currency,
    balance: summary.balance,
    nav: summary.nav,
    marginUsed: summary.marginUsed,
    marginAvailable: summary.marginAvailable,
    openTradeCount: summary.openTradeCount,
    maxRiskPercent: DEFAULT_MAX_RISK_PERCENT,
    maxLots: DEFAULT_MAX_LOTS,
    maxDailyLoss: DEFAULT_MAX_DAILY_LOSS,
    maxProjectedMarginUtilizationPercent: DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent,
    marginSafetyFactor: DEMO_RISK_POLICY.marginSafetyFactor,
    fieldMap: {
      currency: "summary.currency replaces the Dukascopy CHF assumption",
      balance: "summary.balance is the sizing base, in that currency",
      nav: "summary.nav is the equity figure for the margin check",
      marginUsed: "summary.marginUsed replaces used margin",
      marginAvailable: "summary.marginAvailable is reported and is not an order",
      openTradeCount: "summary.openTradeCount is reported and does not authorize another position",
      dailyLoss: "the 100-unit daily-loss cap is denominated in summary.currency",
    },
    ordersEnabled: false,
    orderAuthorized: false,
    executionAvailable: false,
    liveTrading: false,
    signalEligible: false,
    executableOrder: false,
  };
}

async function readPracticeJson(
  input: PracticeReadInput,
  build: (accountId: string) => URL,
): Promise<(typeof CLOSED & { ok: true; body: unknown; attempts: number }) | (typeof CLOSED & { ok: false; reason: string; attempts: number })> {
  const config = readOandaConfig(input.env);
  if (!config.ok) return { ...CLOSED, ok: false, reason: config.reason, attempts: 0 };
  const url = build(config.accountId);
  if (!oandaPracticeReadEndpointAllowed("GET", url)) {
    return { ...CLOSED, ok: false, reason: "endpoint_rejected", attempts: 0 };
  }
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
          headers: {
            Authorization: `Bearer ${config.token}`,
            Accept: "application/json",
          },
          signal: controller.signal,
        });
        if (response.status === 200) {
          if (redactOandaSecrets(response.body, [config.token]) !== response.body) {
            return { ...CLOSED, ok: false, reason: "secret_in_response", attempts };
          }
          try {
            return { ...CLOSED, ok: true, body: JSON.parse(response.body) as unknown, attempts };
          } catch {
            return { ...CLOSED, ok: false, reason: "invalid_response", attempts };
          }
        }
        const reason = httpReason(response.status);
        if (!retryable(response.status) || attempts === MAX_ATTEMPTS) {
          return { ...CLOSED, ok: false, reason, attempts };
        }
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

export function parseAccountSummary(body: unknown): { ok: true; value: PracticeAccountSummary } | { ok: false; reason: string } {
  const account = objectField(body, "account");
  if (account === null) return { ok: false, reason: "invalid_account_response" };
  const currency = account.currency;
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return { ok: false, reason: "invalid_currency" };
  const balance = decimalField(account.balance, "non_negative");
  const nav = decimalField(account.NAV, "finite");
  const unrealizedPL = decimalField(account.unrealizedPL, "finite");
  const marginUsed = decimalField(account.marginUsed, "non_negative");
  const marginAvailable = decimalField(account.marginAvailable, "finite");
  if (!balance.ok) return { ok: false, reason: "invalid_balance" };
  if (!nav.ok) return { ok: false, reason: "invalid_nav" };
  if (!unrealizedPL.ok) return { ok: false, reason: "invalid_unrealized_pl" };
  if (!marginUsed.ok) return { ok: false, reason: "invalid_margin_used" };
  if (!marginAvailable.ok) return { ok: false, reason: "invalid_margin_available" };
  const openTradeCount = countField(account.openTradeCount);
  if (!openTradeCount.ok) return { ok: false, reason: "invalid_open_trade_count" };
  return {
    ok: true,
    value: {
      currency,
      balance: balance.value,
      nav: nav.value,
      unrealizedPL: unrealizedPL.value,
      marginUsed: marginUsed.value,
      marginAvailable: marginAvailable.value,
      openTradeCount: openTradeCount.value,
    },
  };
}

export function parseEurUsdInstrument(body: unknown): { ok: true; value: EurUsdInstrumentMetadata } | { ok: false; reason: string } {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { ok: false, reason: "invalid_instrument_response" };
  const instruments = (body as Record<string, unknown>).instruments;
  if (!Array.isArray(instruments) || instruments.length !== 1) return { ok: false, reason: "invalid_instrument_response" };
  const instrument = instruments[0];
  if (instrument === null || typeof instrument !== "object" || Array.isArray(instrument)) return { ok: false, reason: "invalid_instrument_response" };
  const record = instrument as Record<string, unknown>;
  if (record.name !== OANDA_INSTRUMENT) return { ok: false, reason: "unexpected_instrument" };
  const displayPrecision = integerField(record.displayPrecision, "non_negative");
  const pipLocation = integerField(record.pipLocation, "any");
  const minimumTradeSize = decimalField(record.minimumTradeSize, "positive");
  const tradeUnitsPrecision = integerField(record.tradeUnitsPrecision, "non_negative");
  if (!displayPrecision.ok) return { ok: false, reason: "invalid_display_precision" };
  if (!pipLocation.ok) return { ok: false, reason: "invalid_pip_location" };
  if (!minimumTradeSize.ok) return { ok: false, reason: "invalid_minimum_trade_size" };
  if (!tradeUnitsPrecision.ok) return { ok: false, reason: "invalid_trade_units_precision" };
  const maximumOrderUnits = optionalPositive(record, "maximumOrderUnits");
  const marginRate = optionalPositive(record, "marginRate");
  if (!maximumOrderUnits.ok) return { ok: false, reason: "invalid_maximum_order_units" };
  if (!marginRate.ok) return { ok: false, reason: "invalid_margin_rate" };
  return {
    ok: true,
    value: {
      name: OANDA_INSTRUMENT,
      displayPrecision: displayPrecision.value,
      pipLocation: pipLocation.value,
      minimumTradeSize: minimumTradeSize.value,
      tradeUnitsPrecision: tradeUnitsPrecision.value,
      maximumOrderUnits: maximumOrderUnits.value,
      marginRate: marginRate.value,
    },
  };
}

function objectField(body: unknown, key: string): Record<string, unknown> | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const value = (body as Record<string, unknown>)[key];
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function decimalField(value: unknown, mode: "finite" | "non_negative" | "positive"): { ok: true; value: number } | { ok: false } {
  if (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value)) return { ok: false };
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return { ok: false };
  if (mode === "non_negative" && parsed < 0) return { ok: false };
  if (mode === "positive" && parsed <= 0) return { ok: false };
  return { ok: true, value: parsed };
}

function integerField(value: unknown, mode: "non_negative" | "any"): { ok: true; value: number } | { ok: false } {
  if (typeof value !== "number" || !Number.isInteger(value)) return { ok: false };
  if (mode === "non_negative" && value < 0) return { ok: false };
  return { ok: true, value };
}

function countField(value: unknown): { ok: true; value: Available<number> } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: { available: false, reason: "unavailable" } };
  const parsed = integerField(value, "non_negative");
  return parsed.ok ? { ok: true, value: { available: true, value: parsed.value } } : { ok: false };
}

function optionalPositive(record: Record<string, unknown>, key: string): { ok: true; value: Available<number> } | { ok: false } {
  if (!Object.prototype.hasOwnProperty.call(record, key) || record[key] === null) {
    return { ok: true, value: { available: false, reason: "unavailable" } };
  }
  const parsed = decimalField(record[key], "positive");
  return parsed.ok ? { ok: true, value: { available: true, value: parsed.value } } : { ok: false };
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
