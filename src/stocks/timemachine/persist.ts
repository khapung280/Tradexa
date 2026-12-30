import type { StockMarketStore } from "../storage/store.js";
import type { StockTimeMachineRun } from "./types.js";

export function persistTimeMachineRun(store: StockMarketStore, run: StockTimeMachineRun): "inserted" | "duplicate" {
  return store.insertTimeMachineRun(run);
}
