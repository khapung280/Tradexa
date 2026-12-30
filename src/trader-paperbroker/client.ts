import { isoUtc } from "../trader-entry/time.js";
import { redactPaperBrokerSecrets } from "./config.js";
import { TraderPaperBrokerError } from "./errors.js";
import { parsePaperAccount, parsePaperOrder, parsePaperOrders, parsePaperPositions } from "./parse.js";
import { paperBrokerUrlAllowed } from "./transport.js";
import {
  ALPACA_PAPER_ORIGIN,
  type PaperBrokerAccount,
  type PaperBrokerCredentials,
  type PaperBrokerHttpTransport,
  type PaperBrokerOrder,
  type PaperBrokerPosition,
} from "./types.js";

export type PaperBrokerClient = {
  getAccount(nowMs: number): Promise<PaperBrokerAccount>;
  getPositions(): Promise<PaperBrokerPosition[]>;
  getOpenOrders(): Promise<PaperBrokerOrder[]>;
  getRecentOrders(): Promise<PaperBrokerOrder[]>;
  getOrderByClientId(clientOrderId: string): Promise<PaperBrokerOrder | null>;
  submitOrder(payload: Readonly<Record<string, unknown>>): Promise<{
    readonly order: PaperBrokerOrder;
    readonly requestId: string | null;
  }>;
};

export function createPaperBrokerClient(input: {
  readonly credentials: PaperBrokerCredentials;
  readonly transport: PaperBrokerHttpTransport;
  readonly getRetryLimit: number;
  readonly allowSubmit: boolean;
}): PaperBrokerClient {
  const credentials = input.credentials;
  if (!credentials.ok) {
    throw new TraderPaperBrokerError(credentialMessage(credentials.reason));
  }
  const keyId = credentials.keyId;
  const secretKey = credentials.secretKey;

  async function request(method: "GET" | "POST", url: string, body?: string): Promise<{
    readonly status: number;
    readonly json: unknown;
    readonly requestId: string | null;
  }> {
    if (!paperBrokerUrlAllowed(url, method, input.allowSubmit)) {
      throw new TraderPaperBrokerError("trading URL rejected. PaperBroker uses https://paper-api.alpaca.markets only.");
    }
    const attempts = method === "GET" ? input.getRetryLimit + 1 : 1;
    let lastTimeout = false;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const response = await input.transport({
          method,
          url,
          headers: {
            "APCA-API-KEY-ID": keyId,
            "APCA-API-SECRET-KEY": secretKey,
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          ...(body !== undefined ? { body } : {}),
        });
        const requestId = response.headers["x-request-id"] ?? null;
        if (response.status === 401 || response.status === 403) {
          throw new TraderPaperBrokerError("Alpaca paper credentials were rejected.");
        }
        if (response.status === 429) {
          throw new TraderPaperBrokerError("Alpaca paper API rate limited the request.");
        }
        if (response.status >= 500 && method === "GET" && attempt + 1 < attempts) {
          continue;
        }
        if (response.status === 404 && method === "GET" && url.includes("by_client_order_id")) {
          return { status: 404, json: null, requestId };
        }
        if (response.status < 200 || response.status >= 300) {
          throw new TraderPaperBrokerError(`Alpaca paper request failed with HTTP ${response.status}.`);
        }
        try {
          return { status: response.status, json: JSON.parse(response.body) as unknown, requestId };
        } catch {
          throw new TraderPaperBrokerError("Alpaca paper response was not valid JSON.");
        }
      } catch (error) {
        if (error instanceof TraderPaperBrokerError) throw error;
        const message = error instanceof Error ? error.message : "transport_failed";
        lastTimeout = message === "timeout";
        if (method === "GET" && attempt + 1 < attempts && (lastTimeout || message === "transport_failed")) {
          continue;
        }
        if (method === "POST" && lastTimeout) {
          throw new TraderPaperBrokerError("UNKNOWN_SUBMISSION_TIMEOUT");
        }
        throw new TraderPaperBrokerError(redactPaperBrokerSecrets(
          lastTimeout ? "Alpaca paper request timed out." : `Alpaca paper transport failed: ${message}`,
          { ok: true, paperOrigin: "https://paper-api.alpaca.markets", keyId, secretKey },
        ));
      }
    }
    throw new TraderPaperBrokerError(lastTimeout ? "Alpaca paper request timed out." : "Alpaca paper request failed.");
  }

  return {
    async getAccount(nowMs) {
      const body = await request("GET", `${ALPACA_PAPER_ORIGIN}/v2/account`);
      return parsePaperAccount(body.json, isoUtc(nowMs));
    },
    async getPositions() {
      const body = await request("GET", `${ALPACA_PAPER_ORIGIN}/v2/positions`);
      return parsePaperPositions(body.json);
    },
    async getOpenOrders() {
      const body = await request("GET", `${ALPACA_PAPER_ORIGIN}/v2/orders?status=open&nested=true`);
      return parsePaperOrders(body.json);
    },
    async getRecentOrders() {
      const body = await request("GET", `${ALPACA_PAPER_ORIGIN}/v2/orders?status=closed&nested=true&limit=50`);
      return parsePaperOrders(body.json);
    },
    async getOrderByClientId(clientOrderId) {
      const url = `${ALPACA_PAPER_ORIGIN}/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}&nested=true`;
      const body = await request("GET", url);
      if (body.status === 404 || body.json === null) return null;
      return parsePaperOrder(body.json);
    },
    async submitOrder(payload) {
      if (!input.allowSubmit) {
        throw new TraderPaperBrokerError("Paper submission is disabled. The Alpaca order endpoint was not called.");
      }
      const body = await request("POST", `${ALPACA_PAPER_ORIGIN}/v2/orders`, JSON.stringify(payload));
      return { order: parsePaperOrder(body.json), requestId: body.requestId };
    },
  };
}

export function credentialMessage(reason: Exclude<PaperBrokerCredentials, { ok: true }>["reason"]): string {
  switch (reason) {
    case "missing_credentials":
      return "ALPACA_PAPER_API_KEY_ID and ALPACA_PAPER_SECRET_KEY are required. Market-data credentials are not reused.";
    case "invalid_credentials":
      return "Alpaca paper credentials are invalid.";
    case "live_endpoint_rejected":
      return "live Alpaca endpoint rejected. PaperBroker uses https://paper-api.alpaca.markets only.";
    case "unexpected_host_rejected":
      return "unexpected trading host rejected. PaperBroker uses https://paper-api.alpaca.markets only.";
    case "live_trading_rejected":
      return "live trading flags are rejected. PaperBroker is paper-only.";
  }
}
