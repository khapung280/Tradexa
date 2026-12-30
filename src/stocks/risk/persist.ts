import type { StockMarketStore } from "../storage/store.js";
import type { StockRiskDecision } from "./types.js";

export function persistRiskDecision(store: StockMarketStore, decision: StockRiskDecision): "inserted" | "duplicate" {
  return store.insertRiskDecision(decision);
}
