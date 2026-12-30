import type { StockTradePlanConfig } from "../config/tradePlan.js";
import type { StockMarketStore } from "../storage/store.js";
import type { StockPositionSizeProposal } from "./types.js";

export function persistRiskConfiguration(
  store: StockMarketStore,
  input: { configId: string; storedAtUtc: string; methodologyVersion: string; config: StockTradePlanConfig },
): "inserted" | "duplicate" {
  return store.insertRiskConfiguration(input);
}

export function persistSizeProposal(store: StockMarketStore, proposal: StockPositionSizeProposal): "inserted" | "duplicate" {
  return store.insertSizeProposal(proposal);
}
