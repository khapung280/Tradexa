import type { AlpacaPaperAccount, AlpacaPaperAsset, AlpacaPaperOrder, AlpacaPaperPosition } from "./types.js";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function parseAlpacaPaperAccount(value: unknown, retrievedAtUtc: string): AlpacaPaperAccount | null {
  const row = asRecord(value);
  if (row === null) {
    return null;
  }
  const accountId = text(row.id);
  const status = text(row.status);
  const currency = text(row.currency);
  const cash = numeric(row.cash);
  const buyingPower = numeric(row.buying_power);
  const equity = numeric(row.equity);
  const lastEquity = numeric(row.last_equity);
  if (
    accountId === null ||
    status === null ||
    currency === null ||
    cash === null ||
    buyingPower === null ||
    equity === null ||
    lastEquity === null ||
    typeof row.trading_blocked !== "boolean" ||
    typeof row.account_blocked !== "boolean"
  ) {
    return null;
  }
  return {
    accountId,
    status,
    currency,
    cash,
    buyingPower,
    equity,
    lastEquity,
    tradingBlocked: row.trading_blocked,
    accountBlocked: row.account_blocked,
    retrievedAtUtc,
  };
}

export function parseAlpacaPaperPositions(value: unknown): AlpacaPaperPosition[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const positions: AlpacaPaperPosition[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (row === null) {
      return null;
    }
    const symbol = text(row.symbol);
    const shares = numeric(row.qty);
    const marketValue = numeric(row.market_value);
    if (symbol === null || shares === null || marketValue === null) {
      return null;
    }
    positions.push({
      symbol: symbol.toUpperCase(),
      shares,
      marketValue,
      unrealizedPnl: numeric(row.unrealized_pl),
      currentPrice: numeric(row.current_price),
    });
  }
  return positions;
}

export function parseAlpacaPaperOrders(value: unknown): AlpacaPaperOrder[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const orders: AlpacaPaperOrder[] = [];
  for (const item of value) {
    const order = parseAlpacaPaperOrder(item);
    if (order === null) {
      return null;
    }
    orders.push(order);
  }
  return orders;
}

export function parseAlpacaPaperOrder(value: unknown): AlpacaPaperOrder | null {
  const row = asRecord(value);
  if (row === null) {
    return null;
  }
  const orderId = text(row.id);
  const symbol = text(row.symbol);
  const side = text(row.side);
  const type = text(row.type) ?? text(row.order_type);
  const status = text(row.status);
  if (orderId === null || symbol === null || (side !== "buy" && side !== "sell") || type === null || status === null) {
    return null;
  }
  return {
    orderId,
    clientOrderId: text(row.client_order_id),
    symbol: symbol.toUpperCase(),
    side,
    type,
    status,
    qty: numeric(row.qty),
    filledQty: numeric(row.filled_qty),
    filledAvgPrice: numeric(row.filled_avg_price),
    limitPrice: numeric(row.limit_price),
    submittedAtUtc: text(row.submitted_at),
    filledAtUtc: text(row.filled_at),
  };
}

export function parseAlpacaPaperAsset(value: unknown): AlpacaPaperAsset | null {
  const row = asRecord(value);
  if (row === null) {
    return null;
  }
  const symbol = text(row.symbol);
  const status = text(row.status);
  const assetClass = text(row.class) ?? text(row.asset_class);
  const exchange = text(row.exchange);
  if (symbol === null || status === null || assetClass === null || exchange === null || typeof row.tradable !== "boolean") {
    return null;
  }
  return {
    symbol: symbol.toUpperCase(),
    status,
    tradable: row.tradable,
    assetClass,
    exchange,
  };
}

export function parseAlpacaFillActivities(value: unknown): AlpacaPaperOrder[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const fills: AlpacaPaperOrder[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (row === null) {
      return null;
    }
    const orderId = text(row.order_id) ?? text(row.id);
    const symbol = text(row.symbol);
    const side = text(row.side);
    if (orderId === null || symbol === null || (side !== "buy" && side !== "sell")) {
      return null;
    }
    fills.push({
      orderId,
      clientOrderId: null,
      symbol: symbol.toUpperCase(),
      side,
      type: "fill",
      status: "filled",
      qty: numeric(row.qty),
      filledQty: numeric(row.qty),
      filledAvgPrice: numeric(row.price),
      limitPrice: null,
      submittedAtUtc: text(row.transaction_time),
      filledAtUtc: text(row.transaction_time),
    });
  }
  return fills;
}
