import type { StockMarketStore } from "../storage/store.js";
import type { StockScanResult } from "./types.js";

export function persistScan(store: StockMarketStore, result: StockScanResult): {
  inserted: number;
  duplicates: number;
  updated: number;
} {
  store.insertScanRun({
    symbol: result.symbol,
    startedAtUtc: result.scannedAtUtc,
    finishedAtUtc: result.scannedAtUtc,
    provider: result.provider,
    feed: result.feed,
    status: result.observations.length > 0 ? "matched" : "no_match",
    detail: result.issues.map((issue) => issue.detail).join(" ") || result.note,
  });
  let inserted = 0;
  let duplicates = 0;
  let updated = 0;
  for (const observation of result.observations) {
    const written = store.insertSetupObservation(observation);
    if (written === "inserted") {
      inserted += 1;
    } else if (written === "duplicate") {
      duplicates += 1;
    } else {
      updated += 1;
    }
  }
  return { inserted, duplicates, updated };
}
