import type { StockMarketAnalysis } from "../analyst/types.js";
import type { StockMarketStore } from "../storage/store.js";
import type { StockEntryResult } from "./types.js";

export function persistAnalysis(store: StockMarketStore, analysis: StockMarketAnalysis): "inserted" | "duplicate" {
  return store.insertMarketAnalysis(analysis);
}

export function persistEntryResult(store: StockMarketStore, result: StockEntryResult): {
  triggersInserted: number;
  triggersDuplicate: number;
  signalsInserted: number;
  signalsDuplicate: number;
  signalsUpdated: number;
} {
  let triggersInserted = 0;
  let triggersDuplicate = 0;
  let signalsInserted = 0;
  let signalsDuplicate = 0;
  let signalsUpdated = 0;
  for (const trigger of result.triggers) {
    const written = store.insertEntryTrigger(trigger);
    if (written === "inserted") {
      triggersInserted += 1;
    } else {
      triggersDuplicate += 1;
    }
  }
  for (const signal of result.signals) {
    const written = store.insertSignal(signal);
    if (written === "inserted") {
      signalsInserted += 1;
    } else if (written === "duplicate") {
      signalsDuplicate += 1;
    } else {
      signalsUpdated += 1;
    }
  }
  return { triggersInserted, triggersDuplicate, signalsInserted, signalsDuplicate, signalsUpdated };
}
