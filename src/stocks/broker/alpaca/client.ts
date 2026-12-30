import { ALPACA_PAPER_ORIGIN } from "../../config/alpaca.js";
import { stockInstrument } from "../../instruments/catalog.js";
import type { StockMarketDataProvider } from "../../providers/contract.js";
import type { StockQuote } from "../../types/market.js";
import { quoteFreshness } from "../../validation/records.js";
import { readAlpacaPaperBrokerConfig, redactPaperBrokerSecrets } from "./config.js";
import { normalizeAlpacaBrokerError } from "./errors.js";
import {
  parseAlpacaFillActivities,
  parseAlpacaPaperAccount,
  parseAlpacaPaperAsset,
  parseAlpacaPaperOrder,
  parseAlpacaPaperOrders,
  parseAlpacaPaperPositions,
} from "./parse.js";
import { alpacaPaperUrlAllowed } from "./transport.js";
import type {
  AlpacaBrokerResult,
  AlpacaPaperAccount,
  AlpacaPaperAsset,
  AlpacaPaperHttpTransport,
  AlpacaPaperOrder,
  AlpacaPaperPosition,
} from "./types.js";

export type AlpacaPaperBrokerClient = {
  getAccount(nowMs: number): Promise<AlpacaBrokerResult<AlpacaPaperAccount>>;
  getPositions(): Promise<AlpacaBrokerResult<readonly AlpacaPaperPosition[]>>;
  getOpenOrders(): Promise<AlpacaBrokerResult<readonly AlpacaPaperOrder[]>>;
  getOrder(orderId: string): Promise<AlpacaBrokerResult<AlpacaPaperOrder>>;
  getFills(): Promise<AlpacaBrokerResult<readonly AlpacaPaperOrder[]>>;
  validateInstrument(symbol: string): Promise<AlpacaBrokerResult<AlpacaPaperAsset>>;
  getLatestExecutableQuote(symbol: string, nowMs: number): Promise<AlpacaBrokerResult<StockQuote>>;
};

export function createAlpacaPaperBrokerClient(input: {
  env: NodeJS.ProcessEnv;
  tradingTransport: AlpacaPaperHttpTransport;
  marketData: StockMarketDataProvider;
}): AlpacaPaperBrokerClient {
  const config = readAlpacaPaperBrokerConfig(input.env);

  async function getJson(url: string): Promise<AlpacaBrokerResult<unknown>> {
    if (!config.ok) {
      return {
        ok: false,
        reason: config.reason === "PAPER_BROKER_NOT_CONFIGURED" ? "PAPER_BROKER_NOT_CONFIGURED" : config.reason === "invalid_credentials" ? "invalid_credentials" : "endpoint_rejected",
        detail: config.reason === "PAPER_BROKER_NOT_CONFIGURED"
          ? "PAPER_BROKER_NOT_CONFIGURED"
          : "Alpaca paper broker configuration was rejected.",
      };
    }
    if (!alpacaPaperUrlAllowed(url, "GET")) {
      return { ok: false, reason: "endpoint_rejected", detail: "Only allowlisted Alpaca paper GET URLs are permitted." };
    }
    let lastTimeout = false;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await input.tradingTransport({
          method: "GET",
          url,
          headers: {
            "APCA-API-KEY-ID": config.keyId,
            "APCA-API-SECRET-KEY": config.secretKey,
          },
        });
        if (response.status === 429 || response.status === 401 || response.status === 403) {
          const error = normalizeAlpacaBrokerError({ status: response.status });
          return { ok: false, reason: error.reason, detail: error.detail };
        }
        if (response.status >= 500 && attempt === 0) {
          continue;
        }
        if (response.status < 200 || response.status >= 300) {
          const error = normalizeAlpacaBrokerError({ status: response.status });
          return { ok: false, reason: error.reason, detail: error.detail };
        }
        try {
          return { ok: true, value: JSON.parse(response.body) as unknown };
        } catch {
          const error = normalizeAlpacaBrokerError({ invalidJson: true });
          return { ok: false, reason: error.reason, detail: error.detail };
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "transport_failed";
        lastTimeout = message === "timeout";
        if (attempt === 0 && (lastTimeout || message === "transport_failed")) {
          continue;
        }
        const normalized = normalizeAlpacaBrokerError({
          timedOut: lastTimeout,
          transportMessage: redactPaperBrokerSecrets(message, config),
        });
        return { ok: false, reason: normalized.reason, detail: normalized.detail };
      }
    }
    const error = normalizeAlpacaBrokerError({ timedOut: lastTimeout, status: 500 });
    return { ok: false, reason: error.reason, detail: error.detail };
  }

  return {
    async getAccount(nowMs) {
      const body = await getJson(`${ALPACA_PAPER_ORIGIN}/v2/account`);
      if (!body.ok) {
        return body;
      }
      const account = parseAlpacaPaperAccount(body.value, new Date(nowMs).toISOString());
      if (account === null) {
        return { ok: false, reason: "invalid_payload", detail: "Alpaca paper account payload could not be parsed." };
      }
      return { ok: true, value: account };
    },
    async getPositions() {
      const body = await getJson(`${ALPACA_PAPER_ORIGIN}/v2/positions`);
      if (!body.ok) {
        return body;
      }
      const positions = parseAlpacaPaperPositions(body.value);
      if (positions === null) {
        return { ok: false, reason: "invalid_payload", detail: "Alpaca paper positions payload could not be parsed." };
      }
      return { ok: true, value: positions };
    },
    async getOpenOrders() {
      const body = await getJson(`${ALPACA_PAPER_ORIGIN}/v2/orders?status=open`);
      if (!body.ok) {
        return body;
      }
      const orders = parseAlpacaPaperOrders(body.value);
      if (orders === null) {
        return { ok: false, reason: "invalid_payload", detail: "Alpaca paper orders payload could not be parsed." };
      }
      return { ok: true, value: orders };
    },
    async getOrder(orderId) {
      const body = await getJson(`${ALPACA_PAPER_ORIGIN}/v2/orders/${orderId}`);
      if (!body.ok) {
        return body;
      }
      const order = parseAlpacaPaperOrder(body.value);
      if (order === null) {
        return { ok: false, reason: "invalid_payload", detail: "Alpaca paper order payload could not be parsed." };
      }
      return { ok: true, value: order };
    },
    async getFills() {
      const body = await getJson(`${ALPACA_PAPER_ORIGIN}/v2/account/activities/FILL`);
      if (!body.ok) {
        return body;
      }
      const fills = parseAlpacaFillActivities(body.value);
      if (fills === null) {
        return { ok: false, reason: "invalid_payload", detail: "Alpaca paper fill payload could not be parsed." };
      }
      return { ok: true, value: fills };
    },
    async validateInstrument(symbol) {
      const normalized = symbol.trim().toUpperCase();
      if (stockInstrument(normalized)?.symbol !== "TSLA") {
        return { ok: false, reason: "invalid_payload", detail: "Phase 7 validates TSLA only." };
      }
      const body = await getJson(`${ALPACA_PAPER_ORIGIN}/v2/assets/TSLA`);
      if (!body.ok) {
        return body;
      }
      const asset = parseAlpacaPaperAsset(body.value);
      if (asset === null || asset.symbol !== "TSLA" || asset.tradable !== true || asset.status !== "active") {
        return { ok: false, reason: "invalid_payload", detail: "TSLA is not a tradable active Alpaca paper asset." };
      }
      return { ok: true, value: asset };
    },
    async getLatestExecutableQuote(symbol, nowMs) {
      const quote = await input.marketData.getLatestQuote(symbol, nowMs);
      if (!quote.ok) {
        return { ok: false, reason: "provider_error", detail: quote.detail };
      }
      if (quote.value.timeliness === "historical" || quoteFreshness(quote.value.providerTimestampUtc, nowMs) !== "fresh") {
        return { ok: false, reason: "invalid_payload", detail: "The latest quote is stale or historical. No executable price was assumed." };
      }
      return { ok: true, value: quote.value };
    },
  };
}
