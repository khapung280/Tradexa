import { TraderPaperBrokerError } from "./errors.js";
import type {
  PaperBrokerAccount,
  PaperBrokerChildOrder,
  PaperBrokerOrder,
  PaperBrokerOrderStatus,
  PaperBrokerPosition,
} from "./types.js";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function mapBrokerStatus(status: string): PaperBrokerOrderStatus {
  switch (status.trim().toLowerCase()) {
    case "new": return "NEW";
    case "accepted": return "ACCEPTED";
    case "pending_new": return "PENDING_NEW";
    case "partially_filled": return "PARTIALLY_FILLED";
    case "filled": return "FILLED";
    case "pending_cancel": return "PENDING_CANCEL";
    case "canceled":
    case "cancelled": return "CANCELED";
    case "rejected": return "REJECTED";
    case "expired":
    case "done_for_day": return "EXPIRED";
    default: return "UNKNOWN";
  }
}

export function parsePaperAccount(value: unknown, retrievedAt: string): PaperBrokerAccount {
  const row = asRecord(value);
  if (row === null) {
    throw new TraderPaperBrokerError("Alpaca paper account payload is missing. Missing account data is not treated as a zero balance.");
  }
  const accountId = text(row.id);
  const accountNumber = text(row.account_number);
  const status = text(row.status);
  const currency = text(row.currency);
  const cash = numeric(row.cash);
  const buyingPower = numeric(row.buying_power);
  const equity = numeric(row.equity);
  const lastEquity = numeric(row.last_equity);
  if (
    accountId === null
    || accountNumber === null
    || status === null
    || currency === null
    || cash === null
    || buyingPower === null
    || equity === null
    || lastEquity === null
    || typeof row.trading_blocked !== "boolean"
    || typeof row.account_blocked !== "boolean"
  ) {
    throw new TraderPaperBrokerError("Alpaca paper account snapshot is incomplete. Missing account data is not treated as a zero balance.");
  }
  if (!accountNumber.toUpperCase().startsWith("PA")) {
    throw new TraderPaperBrokerError("connected account environment could not be verified as ALPACA PAPER. PaperBroker failed closed.");
  }
  if (status.toUpperCase() !== "ACTIVE") {
    throw new TraderPaperBrokerError(`Alpaca paper account status is ${status}, not ACTIVE.`);
  }
  return {
    account_id: accountId,
    account_number: accountNumber,
    status,
    currency,
    cash,
    buying_power: buyingPower,
    equity,
    last_equity: lastEquity,
    trading_blocked: row.trading_blocked,
    account_blocked: row.account_blocked,
    pattern_day_trader: typeof row.pattern_day_trader === "boolean" ? row.pattern_day_trader : null,
    environment: "ALPACA PAPER",
    paper_verified: true,
    retrieved_at: retrievedAt,
  };
}

export function parsePaperPositions(value: unknown): PaperBrokerPosition[] {
  if (!Array.isArray(value)) {
    throw new TraderPaperBrokerError("Alpaca paper positions payload is missing. Missing positions are not treated as an empty book.");
  }
  const positions: PaperBrokerPosition[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (row === null) throw new TraderPaperBrokerError("Alpaca paper position row is invalid.");
    const symbol = text(row.symbol);
    const qty = numeric(row.qty);
    const marketValue = numeric(row.market_value);
    if (symbol === null || qty === null || marketValue === null) {
      throw new TraderPaperBrokerError("Alpaca paper position is incomplete. Missing position data is not treated as zero.");
    }
    positions.push({
      symbol: symbol.toUpperCase(),
      qty,
      market_value: marketValue,
      avg_entry_price: numeric(row.avg_entry_price),
      current_price: numeric(row.current_price),
      unrealized_pnl: numeric(row.unrealized_pl),
      side: text(row.side),
    });
  }
  return positions;
}

export function parsePaperOrders(value: unknown): PaperBrokerOrder[] {
  if (!Array.isArray(value)) {
    throw new TraderPaperBrokerError("Alpaca paper orders payload is missing. Missing orders are not treated as none.");
  }
  return value.map((item) => parsePaperOrder(item));
}

export function parsePaperOrder(value: unknown): PaperBrokerOrder {
  const row = asRecord(value);
  if (row === null) throw new TraderPaperBrokerError("Alpaca paper order payload is invalid.");
  const orderId = text(row.id);
  const symbol = text(row.symbol);
  const side = text(row.side);
  const type = text(row.type) ?? text(row.order_type);
  const status = text(row.status);
  if (orderId === null || symbol === null || (side !== "buy" && side !== "sell") || type === null || status === null) {
    throw new TraderPaperBrokerError("Alpaca paper order is incomplete.");
  }
  const qty = numeric(row.qty);
  const filledQty = numeric(row.filled_qty);
  const remaining = qty !== null && filledQty !== null ? Math.max(0, qty - filledQty) : null;
  const legs = Array.isArray(row.legs) ? row.legs.map((leg) => parseChildOrder(leg)) : [];
  const mapped = mapBrokerStatus(status);
  return {
    broker_order_id: orderId,
    client_order_id: text(row.client_order_id),
    symbol: symbol.toUpperCase(),
    side,
    type,
    order_class: text(row.order_class),
    status: mapped,
    broker_status: status,
    qty,
    filled_qty: filledQty,
    remaining_qty: remaining,
    filled_avg_price: numeric(row.filled_avg_price),
    limit_price: numeric(row.limit_price),
    stop_price: numeric(row.stop_price),
    submitted_at: text(row.submitted_at),
    updated_at: text(row.updated_at),
    filled_at: text(row.filled_at),
    legs,
    protection_confirmed: protectionConfirmed(mapped, legs),
  };
}

function parseChildOrder(value: unknown): PaperBrokerChildOrder {
  const row = asRecord(value);
  if (row === null) throw new TraderPaperBrokerError("Alpaca paper child order is invalid.");
  const orderId = text(row.id);
  const symbol = text(row.symbol);
  const side = text(row.side);
  const type = text(row.type) ?? text(row.order_type);
  const status = text(row.status);
  if (orderId === null || symbol === null || (side !== "buy" && side !== "sell") || type === null || status === null) {
    throw new TraderPaperBrokerError("Alpaca paper child order is incomplete.");
  }
  return {
    broker_order_id: orderId,
    client_order_id: text(row.client_order_id),
    symbol: symbol.toUpperCase(),
    side,
    type,
    status: mapBrokerStatus(status),
    qty: numeric(row.qty),
    filled_qty: numeric(row.filled_qty),
    stop_price: numeric(row.stop_price),
    limit_price: numeric(row.limit_price),
  };
}

function protectionConfirmed(parent: PaperBrokerOrderStatus, legs: readonly PaperBrokerChildOrder[]): boolean {
  if (parent !== "FILLED" && parent !== "PARTIALLY_FILLED") return false;
  const active = new Set(["NEW", "ACCEPTED", "PENDING_NEW", "PARTIALLY_FILLED"]);
  const hasStop = legs.some((leg) => (leg.type === "stop" || leg.type === "stop_limit" || leg.stop_price !== null) && active.has(leg.status));
  const hasTarget = legs.some((leg) => (leg.type === "limit" || leg.limit_price !== null) && active.has(leg.status));
  return hasStop && hasTarget;
}
