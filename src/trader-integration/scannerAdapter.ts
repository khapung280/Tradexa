import type { TraderScannerResult } from "../trader-scanner/types.js";

/**
 * Explicit adapter. Scanner setup types are daily research labels.
 * Trader-Entry only accepts orb or level, so a bullish scanner match is handed
 * to Entry as setup orb. Bearish matches stop because later stages are long-only.
 */
export function entrySetupFromScanner(result: TraderScannerResult): "orb" | null {
  if (result.direction !== "bullish") return null;
  return "orb";
}

export const SCANNER_ADAPTER_NOTE =
  "Bullish scanner matches are handed to Trader-Entry as setup orb. Bearish matches stop. No scanner price is copied into the entry trigger.";
