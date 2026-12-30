import type { PaperBrokerAccount, PaperBrokerOrder, PaperBrokerPosition } from "../trader-paperbroker/types.js";
import type { PaperBudgetConfig } from "./paperConfig.js";

export type PaperBudgetAccountSnapshot = {
  readonly cash: number;
  readonly equity: number;
  readonly buying_power: number;
  readonly positions: readonly PaperBrokerPosition[];
  readonly open_orders: readonly PaperBrokerOrder[];
  readonly retrieved_at: string;
};

export type PaperBudgetReconciliation = {
  readonly ok: boolean;
  readonly allocation: number | null;
  readonly remaining_allocation: number | null;
  readonly cash_buffer: number | null;
  readonly existing_exposure: number;
  readonly buying_power: number | null;
  readonly cash: number | null;
  readonly equity: number | null;
  readonly blockers: readonly string[];
};

export function reconcilePaperBudget(input: {
  readonly config: PaperBudgetConfig | null;
  readonly account: PaperBudgetAccountSnapshot | null;
}): PaperBudgetReconciliation {
  const exposure = existingExposure(input.account);
  if (input.config === null) {
    return {
      ok: false,
      allocation: null,
      remaining_allocation: null,
      cash_buffer: null,
      existing_exposure: exposure,
      buying_power: input.account?.buying_power ?? null,
      cash: input.account?.cash ?? null,
      equity: input.account?.equity ?? null,
      blockers: ["paper budget configuration is missing or invalid"],
    };
  }
  const blockers: string[] = [];
  const cashBuffer = round2(input.config.budget * input.config.cash_buffer_pct / 100);
  if (input.account === null) {
    blockers.push("fresh Alpaca Paper account snapshot is required before allocation can be reconciled");
  } else {
    if (input.config.budget > input.account.cash) {
      blockers.push(`configured allocation ${input.config.budget} exceeds paper cash ${input.account.cash}`);
    }
    if (input.config.budget > input.account.equity) {
      blockers.push(`configured allocation ${input.config.budget} exceeds paper equity ${input.account.equity}`);
    }
    if (input.config.max_order_usd > input.account.buying_power) {
      blockers.push(`max order ${input.config.max_order_usd} exceeds paper buying power ${input.account.buying_power}`);
    }
    if (exposure > input.config.budget) {
      blockers.push(`existing exposure ${exposure} exceeds the configured paper allocation`);
    }
    if (input.account.positions.length > input.config.max_concurrent_positions) {
      blockers.push(`open positions ${input.account.positions.length} exceed max_concurrent_positions ${input.config.max_concurrent_positions}`);
    }
  }
  const remaining = Math.max(0, round2(input.config.budget - cashBuffer - exposure));
  return {
    ok: blockers.length === 0,
    allocation: input.config.budget,
    remaining_allocation: remaining,
    cash_buffer: cashBuffer,
    existing_exposure: exposure,
    buying_power: input.account?.buying_power ?? null,
    cash: input.account?.cash ?? null,
    equity: input.account?.equity ?? null,
    blockers,
  };
}

export function orderExceedsPaperBudget(input: {
  readonly config: PaperBudgetConfig;
  readonly symbol: string;
  readonly qty: number;
  readonly entry: number;
  readonly stop: number;
  readonly buyingPower: number | null;
  readonly remainingAllocation?: number | null;
  readonly openPositions?: number | null;
}): string | null {
  if (!input.config.allowed_symbols.includes(input.symbol.toUpperCase())) {
    return `${input.symbol} is not in allowed_symbols`;
  }
  if (!Number.isInteger(input.qty) || input.qty < 1) {
    return "quantity must be a whole number of at least 1";
  }
  const notional = round2(input.qty * input.entry);
  const maxLoss = round2(input.qty * (input.entry - input.stop));
  if (notional > input.config.max_order_usd) return `proposed order ${notional} exceeds max_order_usd ${input.config.max_order_usd}`;
  if (notional > input.config.budget * input.config.max_position_pct / 100) {
    return `proposed order ${notional} exceeds the maximum position allocation`;
  }
  if (maxLoss > input.config.max_loss_per_trade_usd) {
    return `proposed max loss ${maxLoss} exceeds max_loss_per_trade_usd ${input.config.max_loss_per_trade_usd}`;
  }
  if (maxLoss > input.config.max_daily_loss_usd) {
    return `proposed max loss ${maxLoss} exceeds max_daily_loss_usd ${input.config.max_daily_loss_usd}`;
  }
  if (input.remainingAllocation !== undefined && input.remainingAllocation !== null && notional > input.remainingAllocation) {
    return `proposed order ${notional} exceeds remaining paper allocation ${input.remainingAllocation}`;
  }
  if (input.openPositions !== undefined && input.openPositions !== null && input.openPositions >= input.config.max_concurrent_positions) {
    return `open positions ${input.openPositions} already meet max_concurrent_positions ${input.config.max_concurrent_positions}`;
  }
  if (input.buyingPower !== null && notional > input.buyingPower) {
    return `proposed order ${notional} exceeds paper buying power ${input.buyingPower}`;
  }
  return null;
}

function existingExposure(account: PaperBudgetAccountSnapshot | null): number {
  if (account === null) return 0;
  const positions = account.positions.reduce((sum, row) => sum + Math.abs(row.market_value), 0);
  const orders = account.open_orders.reduce((sum, row) => {
    const qty = row.remaining_qty ?? row.qty ?? 0;
    const price = row.limit_price ?? row.filled_avg_price ?? 0;
    return sum + Math.abs(qty * price);
  }, 0);
  return round2(positions + orders);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function snapshotFromAccount(input: {
  readonly account: PaperBrokerAccount;
  readonly positions: readonly PaperBrokerPosition[];
  readonly openOrders: readonly PaperBrokerOrder[];
  readonly retrievedAt: string;
}): PaperBudgetAccountSnapshot {
  return {
    cash: input.account.cash,
    equity: input.account.equity,
    buying_power: input.account.buying_power,
    positions: input.positions,
    open_orders: input.openOrders,
    retrieved_at: input.retrievedAt,
  };
}
