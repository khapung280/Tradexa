import type { StockMarketStore } from "../storage/store.js";
import type { StockTradePlan } from "./types.js";

export function persistTradePlan(store: StockMarketStore, plan: StockTradePlan): "inserted" | "duplicate" {
  return store.insertTradePlan(plan);
}
