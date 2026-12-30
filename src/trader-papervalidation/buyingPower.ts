import { existsSync } from "node:fs";
import { inspectPaperBudgetConfig } from "../trader-budget/paperConfig.js";
import type { PaperBrokerAccount, PaperBrokerOrder, PaperBrokerPosition } from "../trader-paperbroker/types.js";
import type { PaperValidationBuyingPower } from "./types.js";

export function validateBuyingPower(input: {
  readonly account: PaperBrokerAccount;
  readonly positions: readonly PaperBrokerPosition[];
  readonly openOrders: readonly PaperBrokerOrder[];
  readonly configPath: string;
  readonly qty: number | null;
  readonly entry: number | null;
  readonly symbol: string | null;
}): PaperValidationBuyingPower {
  const existingPositionValue = input.positions.reduce((sum, row) => sum + Math.abs(row.market_value), 0);
  const openOrderNotional = input.openOrders.reduce((sum, row) => {
    const qty = row.remaining_qty ?? row.qty ?? 0;
    const price = row.limit_price ?? row.filled_avg_price ?? 0;
    return sum + Math.abs(qty * price);
  }, 0);
  let maxOrder: number | null = null;
  let maxPositionPct: number | null = null;
  let budget: number | null = null;
  if (existsSync(input.configPath)) {
    const paper = inspectPaperBudgetConfig(input.configPath);
    if (paper.config === null) {
      return {
        buying_power: input.account.buying_power,
        cash: input.account.cash,
        equity: input.account.equity,
        proposed_notional: input.qty !== null && input.entry !== null ? input.qty * input.entry : null,
        existing_position_value: existingPositionValue,
        open_order_notional: openOrderNotional,
        max_order_usd: null,
        max_position_pct: null,
        configured_budget: null,
        ok: false,
        reason: paper.blockers[0] ?? "paper budget configuration is missing or invalid",
      };
    }
    maxOrder = paper.config.max_order_usd;
    maxPositionPct = paper.config.max_position_pct;
    budget = paper.config.budget;
  }
  const base = {
    buying_power: input.account.buying_power,
    cash: input.account.cash,
    equity: input.account.equity,
    proposed_notional: input.qty !== null && input.entry !== null ? input.qty * input.entry : null,
    existing_position_value: existingPositionValue,
    open_order_notional: openOrderNotional,
    max_order_usd: maxOrder,
    max_position_pct: maxPositionPct,
    configured_budget: budget,
  };
  if (input.qty === null || input.entry === null) {
    return { ...base, ok: false, reason: "no proposed order notional is available" };
  }
  const notional = input.qty * input.entry;
  if (!(input.account.buying_power >= notional)) {
    return { ...base, ok: false, reason: `insufficient buying power: need ${notional}, available ${input.account.buying_power}` };
  }
  if (maxOrder !== null && notional > maxOrder) {
    return { ...base, ok: false, reason: `proposed notional ${notional} exceeds the existing max order limit ${maxOrder}` };
  }
  if (budget !== null && maxPositionPct !== null) {
    const cap = budget * (maxPositionPct / 100);
    const existing = input.symbol === null ? 0 : input.positions.filter((row) => row.symbol === input.symbol).reduce((sum, row) => sum + Math.abs(row.market_value), 0);
    if (existing + notional > cap) {
      return { ...base, ok: false, reason: `proposed exposure exceeds the existing concentration limit ${cap}` };
    }
  }
  if (input.account.cash + 0.005 < 0 || input.account.equity + 0.005 < existingPositionValue - Math.abs(input.account.cash)) {
    return { ...base, ok: false, reason: "cash and exposure are inconsistent with the fresh paper account" };
  }
  return { ...base, ok: true, reason: null };
}
