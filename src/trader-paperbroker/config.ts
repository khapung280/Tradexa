import { existsSync, readFileSync } from "node:fs";
import { TraderPaperBrokerError } from "./errors.js";
import {
  ALPACA_LIVE_HOST,
  ALPACA_LIVE_ORIGIN,
  ALPACA_PAPER_HOST,
  ALPACA_PAPER_ORIGIN,
  PAPERBROKER_GET_RETRY_LIMIT,
  PAPERBROKER_REQUEST_TIMEOUT_MS,
  type PaperBrokerConfig,
  type PaperBrokerCredentials,
} from "./types.js";

const KEY_PATTERN = /^[A-Za-z0-9]{8,128}$/;

function trimmed(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text.length > 0 ? text : undefined;
}

function originOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return "invalid";
  }
}

function hostnameOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return "invalid";
  }
}

export function rejectTradingHost(urlText: string | undefined): Extract<PaperBrokerCredentials, { ok: false }> | null {
  if (urlText === undefined) return null;
  const origin = originOf(urlText);
  const host = hostnameOf(urlText);
  if (origin === ALPACA_LIVE_ORIGIN || host === ALPACA_LIVE_HOST) {
    return { ok: false, reason: "live_endpoint_rejected" };
  }
  if (origin !== ALPACA_PAPER_ORIGIN || host !== ALPACA_PAPER_HOST) {
    return { ok: false, reason: "unexpected_host_rejected" };
  }
  return null;
}

/**
 * PaperBroker credentials are separate from market-data keys.
 * ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY are never read here.
 */
export function readPaperBrokerCredentials(env: NodeJS.ProcessEnv): PaperBrokerCredentials {
  if (trimmed(env.STOCK_LIVE_TRADING) === "true" || trimmed(env.ALPACA_LIVE_TRADING) === "true") {
    return { ok: false, reason: "live_trading_rejected" };
  }
  const rejected = rejectTradingHost(trimmed(env.ALPACA_TRADING_BASE_URL))
    ?? rejectTradingHost(trimmed(env.ALPACA_PAPER_BASE_URL));
  if (rejected !== null) return rejected;
  const keyId = env.ALPACA_PAPER_API_KEY_ID;
  const secretKey = env.ALPACA_PAPER_SECRET_KEY;
  if (typeof keyId !== "string" || typeof secretKey !== "string" || keyId.trim() === "" || secretKey.trim() === "") {
    return { ok: false, reason: "missing_credentials" };
  }
  if (keyId !== keyId.trim() || secretKey !== secretKey.trim() || !KEY_PATTERN.test(keyId) || !KEY_PATTERN.test(secretKey)) {
    return { ok: false, reason: "invalid_credentials" };
  }
  return {
    ok: true,
    paperOrigin: ALPACA_PAPER_ORIGIN,
    keyId,
    secretKey,
  };
}

export function redactPaperBrokerSecrets(text: string, credentials: PaperBrokerCredentials): string {
  if (!credentials.ok) return text;
  let redacted = text;
  for (const secret of [credentials.keyId, credentials.secretKey]) {
    if (secret.length < 8) continue;
    redacted = redacted.split(secret).join("[redacted]");
  }
  return redacted;
}

export function loadPaperBrokerConfig(path: string): PaperBrokerConfig {
  if (!existsSync(path)) {
    throw new TraderPaperBrokerError(`no PaperBroker config at ${path}: paper_only must be set explicitly. Live trading stays inaccessible.`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderPaperBrokerError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderPaperBrokerError(`${path} is not a PaperBroker config object`);
  }
  const doc = raw as Record<string, unknown>;
  if (doc.paper_only !== true) {
    throw new TraderPaperBrokerError("PaperBroker requires paper_only: true. Live trading is not available.");
  }
  const endpoint = typeof doc.endpoint === "string" && doc.endpoint.trim() !== ""
    ? doc.endpoint.trim()
    : ALPACA_PAPER_ORIGIN;
  const rejected = rejectTradingHost(endpoint);
  if (rejected !== null) {
    throw new TraderPaperBrokerError(
      rejected.reason === "live_endpoint_rejected"
        ? "live Alpaca endpoint rejected. PaperBroker uses https://paper-api.alpaca.markets only."
        : "unexpected trading host rejected. PaperBroker uses https://paper-api.alpaca.markets only.",
    );
  }
  const timeout = numberOr(doc.request_timeout_ms, PAPERBROKER_REQUEST_TIMEOUT_MS, "request_timeout_ms");
  const retries = integerOr(doc.get_retry_limit, PAPERBROKER_GET_RETRY_LIMIT, "get_retry_limit");
  if (timeout < 1000 || timeout > 30_000) {
    throw new TraderPaperBrokerError("request_timeout_ms must be between 1000 and 30000");
  }
  if (retries < 0 || retries > 2) {
    throw new TraderPaperBrokerError("get_retry_limit must be between 0 and 2");
  }
  return {
    paper_only: true,
    submission_enabled: doc.submission_enabled === true,
    endpoint: ALPACA_PAPER_ORIGIN,
    request_timeout_ms: timeout,
    get_retry_limit: retries,
  };
}

function numberOr(value: unknown, fallback: number, name: string): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || !(parsed > 0)) {
    throw new TraderPaperBrokerError(`${name} must be greater than 0`);
  }
  return parsed;
}

function integerOr(value: unknown, fallback: number, name: string): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed)) throw new TraderPaperBrokerError(`${name} must be an integer`);
  return parsed;
}
