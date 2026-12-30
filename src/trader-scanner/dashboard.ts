import { calibrateTraderScanner, type TraderScannerCalibration } from "./calibration.js";
import { runTraderScanner } from "./scan.js";
import { selectTraderScannerProvider } from "./provider/select.js";
import type { TraderScannerDataProvider } from "./provider/contract.js";
import type { TraderScannerHttpTransport } from "./provider/alpaca.js";
import type { TraderScannerExchange, TraderScannerScan, TraderScannerSetupType } from "./types.js";
import { TRADER_SCANNER_EXCHANGES, TRADER_SCANNER_SETUPS } from "./types.js";

export type TraderScannerDashboard = TraderScannerScan & {
  readonly filters: {
    readonly market: "US";
    readonly exchange: TraderScannerExchange | "ALL";
    readonly setupType: TraderScannerSetupType | "ALL";
    readonly symbol: string | null;
  };
  readonly calibration: TraderScannerCalibration;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
};

export async function loadTraderScannerDashboard(input: {
  readonly nowMs: number;
  readonly env: NodeJS.ProcessEnv;
  readonly search: URLSearchParams;
  readonly allowNetwork: boolean;
  readonly provider?: TraderScannerDataProvider;
  readonly transport?: TraderScannerHttpTransport;
}): Promise<TraderScannerDashboard> {
  const exchange = readExchange(input.search.get("exchange"));
  const setupType = readSetup(input.search.get("setup"));
  const symbol = input.search.get("symbol");
  const provider = input.provider ?? selectTraderScannerProvider({
    env: input.env,
    allowNetwork: input.allowNetwork,
    ...(input.transport !== undefined ? { transport: input.transport } : {}),
  });
  const scan = await runTraderScanner({
    provider,
    nowMs: input.nowMs,
    market: "US",
    exchange,
    setupType,
    symbol,
  });
  const calibration = await calibrateTraderScanner({
    provider,
    nowMs: input.nowMs,
    exchange,
    symbol,
  });
  return {
    ...scan,
    filters: {
      market: "US",
      exchange,
      setupType,
      symbol: symbol === null || symbol.trim() === "" ? null : symbol.trim().toUpperCase(),
    },
    calibration,
    liveTrading: false,
    orderAuthorized: false,
  };
}

function readExchange(value: string | null): TraderScannerExchange | "ALL" {
  if (value === "NASDAQ" || value === "NYSE") return value;
  return "ALL";
}

function readSetup(value: string | null): TraderScannerSetupType | "ALL" {
  return TRADER_SCANNER_SETUPS.includes(value as TraderScannerSetupType) ? value as TraderScannerSetupType : "ALL";
}

export { TRADER_SCANNER_EXCHANGES };
