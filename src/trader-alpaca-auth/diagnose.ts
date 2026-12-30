import {
  ALPACA_DATA_ORIGIN,
  readMarketDataCredentialSource,
  readStockMarketDataConfig,
  redactStockSecrets,
} from "../stocks/config/alpaca.js";
import { readAlpacaBarsBySymbol } from "../trader-scanner/provider/normalize.js";
import type { AlpacaAuthDiagnostic, AlpacaAuthHttpTransport } from "./types.js";

const DIAGNOSTIC_SYMBOL = "TSLA";
const LOOKBACK_MS = 20 * 24 * 60 * 60 * 1000;

export function createAlpacaAuthFetchTransport(): AlpacaAuthHttpTransport {
  return async (request) => {
    const response = await fetch(request.url, { method: "GET", headers: request.headers });
    return { status: response.status, body: await response.text() };
  };
}

export async function diagnoseAlpacaIexAuth(input: {
  readonly env: NodeJS.ProcessEnv;
  readonly nowMs: number;
  readonly transport?: AlpacaAuthHttpTransport;
}): Promise<AlpacaAuthDiagnostic> {
  const source = readMarketDataCredentialSource(input.env);
  if (!source.ok) {
    return failed(null, null, "credential_source_rejected", "ALPACA_MARKET_DATA_CREDENTIAL_SOURCE must be market_data or paper. No credential pair was substituted.");
  }
  const config = readStockMarketDataConfig(input.env);
  if (!config.ok) {
    return failed(source.source, null, config.reason, diagnosticConfigDetail(source.source, config.reason));
  }
  const url = diagnosticUrl(input.nowMs);
  if (!diagnosticUrlAllowed(url)) {
    return failed(config.credentialSource, null, "endpoint_rejected", "Diagnostic URL was rejected. Only Alpaca IEX GET is allowed.");
  }
  const transport = input.transport ?? createAlpacaAuthFetchTransport();
  try {
    const response = await transport({
      method: "GET",
      url,
      headers: {
        "APCA-API-KEY-ID": config.keyId,
        "APCA-API-SECRET-KEY": config.secretKey,
      },
    });
    if (response.status === 401) {
      return failed(config.credentialSource, 401, "auth_rejected", `Selected ${config.credentialSource} credentials were rejected by Alpaca IEX.`);
    }
    if (response.status === 403) {
      return failed(config.credentialSource, 403, "auth_or_subscription_rejected", `Selected ${config.credentialSource} credentials were not authorized for Alpaca IEX.`);
    }
    if (response.status === 429) {
      return failed(config.credentialSource, 429, "rate_limited", "Alpaca IEX rate-limited the diagnostic GET.");
    }
    if (response.status < 200 || response.status >= 300) {
      return failed(config.credentialSource, response.status, "provider_error", `Alpaca IEX diagnostic GET failed with HTTP ${response.status}.`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(response.body) as unknown;
    } catch {
      return failed(config.credentialSource, response.status, "invalid_json", "Alpaca IEX diagnostic response was not JSON.");
    }
    const bars = readAlpacaBarsBySymbol(parsed);
    const rows = bars?.bars[DIAGNOSTIC_SYMBOL] ?? [];
    if (rows.length === 0) {
      return failed(config.credentialSource, response.status, "missing_history", "Alpaca IEX returned no TSLA daily bars. No candle was invented.");
    }
    return {
      credentialSource: config.credentialSource,
      provider: "alpaca_iex",
      feed: "iex",
      symbol: DIAGNOSTIC_SYMBOL,
      timeframe: "1Day",
      httpStatus: response.status,
      candleCount: rows.length,
      errorCode: null,
      ok: true,
      detail: `Alpaca IEX GET succeeded with ${config.credentialSource} credentials.`,
    };
  } catch (error) {
    const message = redactStockSecrets(error instanceof Error ? error.message : "transport_failed", [config.keyId, config.secretKey]);
    return failed(config.credentialSource, null, "provider_error", message);
  }
}

export function diagnosticUrl(nowMs: number): string {
  const url = new URL(`${ALPACA_DATA_ORIGIN}/v2/stocks/bars`);
  url.searchParams.set("symbols", DIAGNOSTIC_SYMBOL);
  url.searchParams.set("timeframe", "1Day");
  url.searchParams.set("start", new Date(nowMs - LOOKBACK_MS).toISOString());
  url.searchParams.set("end", new Date(nowMs).toISOString());
  url.searchParams.set("feed", "iex");
  url.searchParams.set("adjustment", "raw");
  url.searchParams.set("limit", "20");
  url.searchParams.set("sort", "asc");
  return url.toString();
}

export function diagnosticUrlAllowed(urlText: string): boolean {
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    return false;
  }
  return url.origin === ALPACA_DATA_ORIGIN
    && url.protocol === "https:"
    && url.pathname === "/v2/stocks/bars"
    && url.searchParams.get("symbols") === DIAGNOSTIC_SYMBOL
    && url.searchParams.get("timeframe") === "1Day"
    && url.searchParams.get("feed") === "iex";
}

function failed(
  source: AlpacaAuthDiagnostic["credentialSource"],
  status: number | null,
  errorCode: string,
  detail: string,
): AlpacaAuthDiagnostic {
  return {
    credentialSource: source,
    provider: "alpaca_iex",
    feed: "iex",
    symbol: DIAGNOSTIC_SYMBOL,
    timeframe: "1Day",
    httpStatus: status,
    candleCount: 0,
    errorCode,
    ok: false,
    detail,
  };
}

function diagnosticConfigDetail(source: "market_data" | "paper", reason: string): string {
  if (reason === "missing_credentials") {
    return source === "paper"
      ? "Paper market-data GET requires ALPACA_PAPER_API_KEY_ID and ALPACA_PAPER_SECRET_KEY. Market-data keys were not substituted."
      : "Market-data GET requires ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY. Paper keys were not substituted.";
  }
  return `Market-data configuration failed: ${reason}.`;
}
