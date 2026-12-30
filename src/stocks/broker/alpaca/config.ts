import {
  ALPACA_LIVE_ORIGIN,
  ALPACA_PAPER_ORIGIN,
  redactStockSecrets,
} from "../../config/alpaca.js";
import type { AlpacaPaperBrokerConfig } from "./types.js";

const KEY_PATTERN = /^[A-Za-z0-9]{8,128}$/;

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

export function readAlpacaPaperBrokerConfig(env: NodeJS.ProcessEnv): AlpacaPaperBrokerConfig {
  if (trimmed(env.STOCK_LIVE_TRADING) === "true" || trimmed(env.ALPACA_LIVE_TRADING) === "true") {
    return { ok: false, reason: "live_trading_rejected" };
  }
  const tradingUrl = trimmed(env.ALPACA_TRADING_BASE_URL);
  const tradingOrigin = originOf(tradingUrl);
  const tradingHost = hostnameOf(tradingUrl);
  if (tradingOrigin === ALPACA_LIVE_ORIGIN || tradingHost === "api.alpaca.markets") {
    return { ok: false, reason: "live_endpoint_rejected" };
  }
  if (tradingUrl === undefined) {
    return { ok: false, reason: "PAPER_BROKER_NOT_CONFIGURED" };
  }
  if (tradingOrigin !== ALPACA_PAPER_ORIGIN || tradingHost !== "paper-api.alpaca.markets") {
    return { ok: false, reason: "paper_origin_rejected" };
  }
  if (trimmed(env.ALPACA_PAPER_BROKER_ENABLED) !== "true") {
    return { ok: false, reason: "PAPER_BROKER_NOT_CONFIGURED" };
  }
  const keyId = env.ALPACA_API_KEY_ID;
  const secretKey = env.ALPACA_API_SECRET_KEY;
  if (typeof keyId !== "string" || typeof secretKey !== "string" || keyId.trim() === "" || secretKey.trim() === "") {
    return { ok: false, reason: "PAPER_BROKER_NOT_CONFIGURED" };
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

export function redactPaperBrokerSecrets(text: string, config: AlpacaPaperBrokerConfig): string {
  if (!config.ok) {
    return text;
  }
  return redactStockSecrets(text, [config.keyId, config.secretKey]);
}
