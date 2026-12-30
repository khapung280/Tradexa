export const ALPACA_DATA_ORIGIN = "https://data.alpaca.markets";
export const ALPACA_PAPER_ORIGIN = "https://paper-api.alpaca.markets";
export const ALPACA_LIVE_ORIGIN = "https://api.alpaca.markets";
export const ALPACA_IEX_STREAM_URL = "wss://stream.data.alpaca.markets/v2/iex";
export const STOCK_QUOTE_MAX_AGE_MS = 15_000;

const KEY_PATTERN = /^[A-Za-z0-9]{8,128}$/;

export type MarketDataCredentialSource = "market_data" | "paper";

export type StockMarketDataConfig =
  | {
      readonly ok: true;
      readonly enabled: true;
      readonly feed: "iex";
      readonly dataOrigin: typeof ALPACA_DATA_ORIGIN;
      readonly credentialSource: MarketDataCredentialSource;
      readonly keyId: string;
      readonly secretKey: string;
    }
  | {
      readonly ok: false;
      readonly enabled: false;
      readonly reason:
        | "stock_data_disabled"
        | "missing_credentials"
        | "invalid_credentials"
        | "credential_source_rejected"
        | "live_endpoint_rejected"
        | "data_origin_rejected"
        | "paper_origin_rejected"
        | "feed_rejected"
        | "live_trading_rejected";
    };

function trimmed(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.trim();
  return text.length > 0 ? text : undefined;
}

function originOf(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    return new URL(value).origin;
  } catch {
    return "invalid";
  }
}

function hostnameOf(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return "invalid";
  }
}

/**
 * Stock market-data configuration. Live trading hosts and live-trading flags are rejected.
 * This reader never returns credentials when the configuration is unsafe.
 */
export function readStockMarketDataConfig(env: NodeJS.ProcessEnv): StockMarketDataConfig {
  if (trimmed(env.STOCK_LIVE_TRADING) === "true" || trimmed(env.ALPACA_LIVE_TRADING) === "true") {
    return { ok: false, enabled: false, reason: "live_trading_rejected" };
  }
  const tradingUrl = trimmed(env.ALPACA_TRADING_BASE_URL);
  const tradingOrigin = originOf(tradingUrl);
  const tradingHost = hostnameOf(tradingUrl);
  if (tradingOrigin === ALPACA_LIVE_ORIGIN || tradingHost === "api.alpaca.markets") {
    return { ok: false, enabled: false, reason: "live_endpoint_rejected" };
  }
  if (tradingOrigin !== undefined && tradingOrigin !== ALPACA_PAPER_ORIGIN) {
    return { ok: false, enabled: false, reason: "paper_origin_rejected" };
  }
  const dataOrigin = originOf(trimmed(env.ALPACA_DATA_BASE_URL));
  if (dataOrigin !== undefined && dataOrigin !== ALPACA_DATA_ORIGIN) {
    return { ok: false, enabled: false, reason: "data_origin_rejected" };
  }
  const feed = trimmed(env.ALPACA_DATA_FEED) ?? "iex";
  if (feed !== "iex") {
    return { ok: false, enabled: false, reason: "feed_rejected" };
  }
  if (trimmed(env.ALPACA_MARKET_DATA_ENABLED) !== "true") {
    return { ok: false, enabled: false, reason: "stock_data_disabled" };
  }
  const source = readMarketDataCredentialSource(env);
  if (!source.ok) {
    return { ok: false, enabled: false, reason: source.reason };
  }
  const keyId = source.source === "paper" ? env.ALPACA_PAPER_API_KEY_ID : env.ALPACA_API_KEY_ID;
  const secretKey = source.source === "paper" ? env.ALPACA_PAPER_SECRET_KEY : env.ALPACA_API_SECRET_KEY;
  if (typeof keyId !== "string" || typeof secretKey !== "string" || keyId.trim() === "" || secretKey.trim() === "") {
    return { ok: false, enabled: false, reason: "missing_credentials" };
  }
  if (keyId !== keyId.trim() || secretKey !== secretKey.trim() || !KEY_PATTERN.test(keyId) || !KEY_PATTERN.test(secretKey)) {
    return { ok: false, enabled: false, reason: "invalid_credentials" };
  }
  return {
    ok: true,
    enabled: true,
    feed: "iex",
    dataOrigin: ALPACA_DATA_ORIGIN,
    credentialSource: source.source,
    keyId,
    secretKey,
  };
}

/**
 * Default remains the dedicated market-data key pair.
 * Paper keys are used for IEX GET only when explicitly selected.
 * The two pairs are never substituted for each other.
 */
export function readMarketDataCredentialSource(env: NodeJS.ProcessEnv):
  | { readonly ok: true; readonly source: MarketDataCredentialSource }
  | { readonly ok: false; readonly reason: "credential_source_rejected" } {
  const raw = trimmed(env.ALPACA_MARKET_DATA_CREDENTIAL_SOURCE);
  if (raw === undefined || raw === "market_data") {
    return { ok: true, source: "market_data" };
  }
  if (raw === "paper") {
    return { ok: true, source: "paper" };
  }
  return { ok: false, reason: "credential_source_rejected" };
}

export function assertStockModuleSafe(env: NodeJS.ProcessEnv): void {
  const config = readStockMarketDataConfig(env);
  if (!config.ok && (config.reason === "live_endpoint_rejected" || config.reason === "live_trading_rejected" || config.reason === "paper_origin_rejected")) {
    throw new Error(config.reason);
  }
}

export function redactStockSecrets(text: string, secrets: readonly string[]): string {
  let redacted = text;
  for (const secret of secrets) {
    if (secret.length < 8) {
      continue;
    }
    redacted = redacted.split(secret).join("[redacted]");
  }
  return redacted;
}
