import { atomicWriteJson } from "../trader-entry/persist.js";
import { isoUtc } from "../trader-entry/time.js";
import type { BracketOrder, BudgetConfig, OrdersDocument, WeightOrder } from "./types.js";
import { ORDERS_NOTE } from "./types.js";

export function writeOrders(path: string, orders: Array<BracketOrder | WeightOrder>, cfg: BudgetConfig, source: string, nowMs: number): OrdersDocument {
  const doc: OrdersDocument = {
    created_by: "trader-budget",
    created_at: isoUtc(nowMs),
    status: "proposed",
    paper: cfg.paper !== false,
    note: ORDERS_NOTE,
    source,
    orders,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
  };
  atomicWriteJson(path, doc);
  return doc;
}
