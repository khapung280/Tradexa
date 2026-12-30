/**
 * OANDA practice market data stays beside the JForex collector.
 * Nothing here selects OANDA as the active collection provider.
 * Official practice REST host: https://developer.oanda.com/rest-live-v20/development-guide/
 */

export const PRACTICE_REST_ORIGIN = "https://api-fxpractice.oanda.com";
export const OANDA_CANDLE_ORIGIN = "oanda_rest_candle" as const;
export const OANDA_INSTRUMENT = "EUR_USD" as const;
export const OANDA_SIGNAL_BLOCK = "oanda_provenance_not_approved" as const;

/** Official REST limit is 120 requests per second per IP. This client sends one request at a time. */
export const OANDA_DOCUMENTED_REST_LIMIT_PER_SECOND = 120;
export const OANDA_MAX_CANDLES_PER_RESPONSE = 5_000;
export const OANDA_DEFAULT_PAGE_CANDLES = 4_500;

const TOKEN_PATTERN = /^[A-Za-z0-9._~+/-]{8,256}$/;
const ACCOUNT_PATTERN = /^[A-Za-z0-9-]{3,64}$/;

export type OandaConfig =
  | { ok: true; environment: "practice"; accountId: string; token: string }
  | { ok: false; reason: "oanda_disabled" | "environment_rejected" | "missing_credentials" | "invalid_token" | "invalid_account_id" };

export type CollectionProviderDecision = {
  activeProvider: "jforex";
  requestedProvider: "jforex" | "oanda" | "unset";
  cutover: "not_approved";
  oanda: "disabled" | "configured_not_active" | "rejected";
  reason: string;
  ordersEnabled: false;
  liveTradingEnabled: false;
};

export function readOandaConfig(env: NodeJS.ProcessEnv): OandaConfig {
  const environment = trimmed(env.OANDA_ENVIRONMENT);
  if (environment !== "practice") {
    return { ok: false, reason: "environment_rejected" };
  }
  if (trimmed(env.OANDA_MARKET_DATA_ENABLED) !== "true") {
    return { ok: false, reason: "oanda_disabled" };
  }
  const token = env.OANDA_API_TOKEN;
  const accountId = env.OANDA_ACCOUNT_ID;
  if (typeof token !== "string" || token.trim().length === 0 || typeof accountId !== "string" || accountId.trim().length === 0) {
    return { ok: false, reason: "missing_credentials" };
  }
  if (token !== token.trim() || !TOKEN_PATTERN.test(token)) {
    return { ok: false, reason: "invalid_token" };
  }
  if (accountId !== accountId.trim() || !ACCOUNT_PATTERN.test(accountId)) {
    return { ok: false, reason: "invalid_account_id" };
  }
  return { ok: true, environment: "practice", accountId, token };
}

/**
 * The active collector stays on JForex. A request for OANDA is reported and not applied.
 * Credential presence does not approve a cutover.
 */
export function resolveCollectionProvider(env: NodeJS.ProcessEnv): CollectionProviderDecision {
  const requestedRaw = trimmed(env.MARKET_DATA_PROVIDER);
  const requestedProvider = requestedRaw === "oanda" || requestedRaw === "jforex" ? requestedRaw : "unset";
  const config = readOandaConfig(env);
  const oanda = config.ok ? "configured_not_active" : config.reason === "oanda_disabled" ? "disabled" : "rejected";
  const reason = requestedProvider === "oanda"
    ? "oanda_cutover_not_approved"
    : oanda === "configured_not_active"
      ? "oanda_configured_not_active"
      : oanda === "disabled"
        ? "jforex_active_oanda_disabled"
        : config.ok
          ? "jforex_active"
          : config.reason;
  return {
    activeProvider: "jforex",
    requestedProvider,
    cutover: "not_approved",
    oanda,
    reason,
    ordersEnabled: false,
    liveTradingEnabled: false,
  };
}

export function oandaGenuineSignalStatus(hourlyCount: number, fourHourCount: number, warmupRequired: number): {
  eligible: false;
  reason: typeof OANDA_SIGNAL_BLOCK;
  hourlyCount: number;
  fourHourCount: number;
  warmupRequired: number;
} {
  return {
    eligible: false,
    reason: OANDA_SIGNAL_BLOCK,
    hourlyCount,
    fourHourCount,
    warmupRequired,
  };
}

/** GET practice candle history only. Order, trade, position, and live-host paths are rejected. */
export function oandaEndpointAllowed(method: string, pathname: string): boolean {
  if (method !== "GET") {
    return false;
  }
  return /^\/v3\/accounts\/[^/]+\/instruments\/EUR_USD\/candles$/.test(pathname);
}

export function redactOandaSecrets(text: string, secrets: readonly string[]): string {
  let redacted = text.replace(/authorization\s*:\s*bearer\s+\S+/gi, "Authorization: Bearer [redacted]");
  redacted = redacted.replace(/bearer\s+\S+/gi, "Bearer [redacted]");
  for (const secret of secrets) {
    if (secret.length < 8) {
      continue;
    }
    redacted = redacted.split(secret).join("[redacted]");
  }
  return redacted;
}

function trimmed(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}
