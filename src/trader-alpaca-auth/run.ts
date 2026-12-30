import { readMarketDataCredentialSource } from "../stocks/config/alpaca.js";
import type { TraderScannerHttpTransport } from "../trader-scanner/provider/alpaca.js";
import { diagnoseAlpacaIexAuth } from "./diagnose.js";
import { verifyScannerWatchlist } from "./scan.js";
import type { AlpacaAuthHttpTransport, AlpacaAuthReport } from "./types.js";

export async function runTraderAlpacaAuth(input: {
  readonly env?: NodeJS.ProcessEnv;
  readonly nowMs?: number;
  readonly credentialSource?: "market_data" | "paper";
  readonly scan?: boolean;
  readonly transport?: AlpacaAuthHttpTransport;
  readonly scannerTransport?: TraderScannerHttpTransport;
} = {}): Promise<AlpacaAuthReport> {
  const env = overlayCredentialSource(input.env ?? process.env, input.credentialSource);
  const nowMs = input.nowMs ?? Date.now();
  const diagnostic = await diagnoseAlpacaIexAuth({
    env,
    nowMs,
    ...(input.transport !== undefined ? { transport: input.transport } : {}),
  });
  let scan = null;
  let symbols: AlpacaAuthReport["symbols"] = [];
  if (input.scan === true && diagnostic.ok) {
    const verified = await verifyScannerWatchlist({
      env,
      nowMs,
      ...(input.scannerTransport !== undefined ? { transport: input.scannerTransport } : {}),
    });
    scan = verified.scan;
    symbols = verified.symbols;
  }
  return {
    diagnostic,
    scan,
    symbols,
    scanStatus: scan?.scanStatus ?? null,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
  };
}

export function overlayCredentialSource(
  env: NodeJS.ProcessEnv,
  source: "market_data" | "paper" | undefined,
): NodeJS.ProcessEnv {
  if (source === undefined) return env;
  return { ...env, ALPACA_MARKET_DATA_CREDENTIAL_SOURCE: source };
}

/** Paper-trading IEX GET uses the paper key pair only. The market-data pair is never substituted. */
export function selectPaperIexEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return overlayCredentialSource(env, "paper");
}

export { readMarketDataCredentialSource };
