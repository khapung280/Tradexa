import { selectTraderScannerProvider } from "../trader-scanner/provider/select.js";
import type { TraderScannerHttpTransport } from "../trader-scanner/provider/alpaca.js";
import { runTraderScanner } from "../trader-scanner/scan.js";
import type { AlpacaAuthSymbolCoverage } from "./types.js";
import type { TraderScannerScan } from "../trader-scanner/types.js";

export async function verifyScannerWatchlist(input: {
  readonly env: NodeJS.ProcessEnv;
  readonly nowMs: number;
  readonly transport?: TraderScannerHttpTransport;
}): Promise<{ readonly scan: TraderScannerScan; readonly symbols: readonly AlpacaAuthSymbolCoverage[] }> {
  const provider = selectTraderScannerProvider({
    env: input.env,
    allowNetwork: true,
    ...(input.transport !== undefined ? { transport: input.transport } : {}),
  });
  const scan = await runTraderScanner({ provider, nowMs: input.nowMs });
  const symbols: AlpacaAuthSymbolCoverage[] = [];
  for (const instrument of provider.listUniverse()) {
    const issue = scan.issues.find((item) => item.symbol === instrument.symbol && item.code !== "missing_volume" && item.code !== "stale_quote");
    if (issue !== undefined) {
      symbols.push({ symbol: instrument.symbol, ok: false, candleCount: 0, errorCode: issue.code });
      continue;
    }
    const batch = await provider.getDailyCandles(instrument.symbol, input.nowMs);
    if ("error" in batch) {
      symbols.push({ symbol: instrument.symbol, ok: false, candleCount: 0, errorCode: batch.error });
      continue;
    }
    symbols.push({ symbol: instrument.symbol, ok: batch.candles.length > 0, candleCount: batch.candles.length, errorCode: batch.candles.length > 0 ? null : "missing_history" });
  }
  return { scan, symbols };
}
