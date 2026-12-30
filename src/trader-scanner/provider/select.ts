import { readStockMarketDataConfig } from "../../stocks/config/alpaca.js";
import { createAlpacaFetchTransport, createAlpacaTraderScannerProvider, type TraderScannerHttpTransport } from "./alpaca.js";
import type { TraderScannerDataProvider } from "./contract.js";
import { createUnavailableTraderScannerProvider } from "./unavailable.js";

export function readTraderScannerLiveGate(env: NodeJS.ProcessEnv): {
  readonly liveDataEnabled: boolean;
  readonly credentialsConfigured: boolean;
  readonly enableFlagExactTrue: boolean;
  readonly reason: string | null;
} {
  const enableFlagExactTrue = env.ALPACA_MARKET_DATA_ENABLED?.trim() === "true";
  const source = env.ALPACA_MARKET_DATA_CREDENTIAL_SOURCE?.trim();
  const keyId = source === "paper" ? env.ALPACA_PAPER_API_KEY_ID : env.ALPACA_API_KEY_ID;
  const secretKey = source === "paper" ? env.ALPACA_PAPER_SECRET_KEY : env.ALPACA_API_SECRET_KEY;
  const credentialsConfigured =
    typeof keyId === "string"
    && keyId.trim() !== ""
    && typeof secretKey === "string"
    && secretKey.trim() !== "";
  const config = readStockMarketDataConfig(env);
  return {
    liveDataEnabled: config.ok,
    credentialsConfigured,
    enableFlagExactTrue,
    reason: config.ok ? null : config.reason,
  };
}

export function selectTraderScannerProvider(input: {
  env: NodeJS.ProcessEnv;
  allowNetwork: boolean;
  transport?: TraderScannerHttpTransport;
}): TraderScannerDataProvider {
  const config = readStockMarketDataConfig(input.env);
  if (!config.ok) {
    return createUnavailableTraderScannerProvider(config.reason);
  }
  if (!input.allowNetwork) {
    return createUnavailableTraderScannerProvider("network_disabled");
  }
  return createAlpacaTraderScannerProvider({
    env: input.env,
    transport: input.transport ?? createAlpacaFetchTransport(),
  });
}
