import { createHash } from "node:crypto";
import { isoUtc, newYorkLocalToUtcMs, parseHhmm } from "../trader-entry/time.js";
import { TraderPaperSimError } from "./errors.js";
import { feeFor, roundCent, slippageCost, slipPrice } from "./money.js";
import type { ValidatedOrder } from "./validate.js";
import type {
  PaperSimBar,
  PaperSimConfig,
  PaperSimFill,
  PaperSimPosition,
  PaperSimState,
  PaperSimTrade,
} from "./types.js";

const STEP = 300;

export function emptyState(config: PaperSimConfig, nowMs: number): Omit<PaperSimState, "checksum"> {
  return {
    schema: 1,
    created_by: "trader-papersim",
    simulated: true,
    initial_cash: config.initial_cash,
    cash: config.initial_cash,
    buying_power: config.initial_cash,
    positions: [],
    closed: [],
    pending: [],
    ledger: [],
    realized_pnl: 0,
    unrealized_pnl: 0,
    equity: config.initial_cash,
    last_processed_bar: {},
    processed_orders: [],
    processed_candles: [],
    equity_curve: [{ at: isoUtc(nowMs), equity: config.initial_cash }],
    provider: null,
    feed: null,
    updated_at: isoUtc(nowMs),
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
  };
}

export function simulateOrders(input: {
  readonly state: PaperSimState;
  readonly orders: readonly ValidatedOrder[];
  readonly barsBySymbol: Readonly<Record<string, readonly PaperSimBar[]>>;
  readonly config: PaperSimConfig;
  readonly nowMs: number;
  readonly provider: string;
  readonly feed: string;
}): Omit<PaperSimState, "checksum"> {
  if (input.state.initial_cash !== input.config.initial_cash) {
    throw new TraderPaperSimError("PaperSim config initial_cash does not match the persisted simulated portfolio. The portfolio was not reset.");
  }
  let cash = input.state.cash;
  const ledger = [...input.state.ledger];
  const processedOrders = new Set(input.state.processed_orders);
  const processedCandles = new Set(input.state.processed_candles);
  const lastProcessed = { ...input.state.last_processed_bar };
  const equityCurve = [...input.state.equity_curve];

  for (const order of input.orders) {
    const bars = input.barsBySymbol[order.symbol];
    if (bars === undefined) throw new TraderPaperSimError(`no market data for ${order.symbol}. No OHLCV was invented.`);
    const existingIndex = ledger.findIndex((trade) => trade.order_fingerprint === order.fingerprint);
    const existing = existingIndex >= 0 ? ledger[existingIndex] : undefined;
    if (existing !== undefined && (existing.status === "CLOSED" || existing.status === "REJECTED" || existing.status === "EXPIRED")) {
      processedOrders.add(order.fingerprint);
      continue;
    }
    const trade = existing === undefined
      ? simulateOne({
        order,
        bars,
        config: input.config,
        cash,
        nowMs: input.nowMs,
        provider: input.provider,
        feed: input.feed,
        processedCandles,
      })
      : continueTrade({
        existing,
        order,
        bars,
        config: input.config,
        cash,
        nowMs: input.nowMs,
        processedCandles,
      });
    if (existing === undefined) {
      cash = roundCent(cash + cashDelta(trade));
      ledger.push(trade);
    } else {
      cash = roundCent(cash + cashDelta(trade) - cashDelta(existing));
      ledger[existingIndex] = trade;
    }
    processedOrders.add(order.fingerprint);
    for (const fill of trade.fills) processedCandles.add(candleKey(order.symbol, fill.bar_start, fill.kind));
    const last = lastCompletedStart(bars);
    if (last !== null) lastProcessed[order.symbol] = last;
  }

  for (const [symbol, bars] of Object.entries(input.barsBySymbol)) {
    for (const bar of bars) {
      if (!bar.complete) continue;
      const key = candleKey(symbol, bar.t, "mark");
      if (processedCandles.has(key)) continue;
      processedCandles.add(key);
      lastProcessed[symbol] = bar.t;
    }
  }

  const marks = markPrices(input.barsBySymbol);
  const positions = openPositions(ledger, marks);
  const closed = ledger.filter((trade) => trade.status === "CLOSED" || trade.status === "REJECTED" || trade.status === "EXPIRED");
  const pending = ledger.filter((trade) => trade.status === "PENDING" || trade.status === "PARTIALLY_FILLED" || trade.status === "OPEN");
  const realized = roundCent(ledger.filter((trade) => trade.status === "CLOSED").reduce((sum, trade) => sum + (trade.net_pnl ?? 0), 0));
  const unrealized = roundCent(positions.reduce((sum, pos) => sum + (pos.unrealized_pnl ?? 0), 0));
  const equity = roundCent(cash + positions.reduce((sum, pos) => sum + pos.qty * (pos.mark ?? pos.avg_price), 0));
  const lastAt = isoUtc(input.nowMs);
  if (equityCurve[equityCurve.length - 1]?.equity !== equity) equityCurve.push({ at: lastAt, equity });

  return {
    schema: 1,
    created_by: "trader-papersim",
    simulated: true,
    initial_cash: input.state.initial_cash,
    cash,
    buying_power: cash,
    positions,
    closed,
    pending,
    ledger,
    realized_pnl: realized,
    unrealized_pnl: unrealized,
    equity,
    last_processed_bar: lastProcessed,
    processed_orders: [...processedOrders],
    processed_candles: [...processedCandles],
    equity_curve: equityCurve,
    provider: input.provider,
    feed: input.feed,
    updated_at: lastAt,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
  };
}

function continueTrade(input: {
  readonly existing: PaperSimTrade;
  readonly order: ValidatedOrder;
  readonly bars: readonly PaperSimBar[];
  readonly config: PaperSimConfig;
  readonly cash: number;
  readonly nowMs: number;
  readonly processedCandles: Set<string>;
}): PaperSimTrade {
  if (input.existing.status === "PENDING") {
    return simulateOne({
      order: input.order,
      bars: input.bars,
      config: input.config,
      cash: input.cash,
      nowMs: input.nowMs,
      provider: input.existing.provider,
      feed: input.existing.feed,
      processedCandles: input.processedCandles,
    });
  }
  const entryBar = input.existing.fills.find((fill) => fill.kind === "entry")?.bar_start;
  if (entryBar === undefined || input.existing.entry_fill_price === null) return input.existing;
  const after = input.bars.filter((bar) => bar.complete && bar.t >= entryBar);
  const exit = findExit(input.order, after, input.config, input.existing.qty_filled, input.existing.entry_fill_price);
  if (exit === null) return input.existing;
  const fills = [...input.existing.fills, exit.fill];
  const fees = roundCent(input.existing.fees + exit.fill.fees);
  const slippage = roundCent(input.existing.slippage + exit.fill.slippage);
  const gross = roundCent((exit.fill.price - input.existing.entry_fill_price) * input.existing.qty_filled);
  return {
    ...input.existing,
    status: "CLOSED",
    fills,
    exit_fill_price: exit.fill.price,
    exit_at: exit.fill.at,
    slippage,
    fees,
    gross_pnl: gross,
    net_pnl: roundCent(gross - fees),
    exit_reason: exit.reason,
    reject_reason: null,
  };
}

function simulateOne(input: {
  readonly order: ValidatedOrder;
  readonly bars: readonly PaperSimBar[];
  readonly config: PaperSimConfig;
  readonly cash: number;
  readonly nowMs: number;
  readonly provider: string;
  readonly feed: string;
  readonly processedCandles: Set<string>;
}): PaperSimTrade {
  const id = tradeId(input.order.fingerprint, input.config.seed);
  if (input.order.qty > input.config.max_position_shares) {
    return rejected(input, id, `quantity ${input.order.qty} exceeds max_position_shares ${input.config.max_position_shares}`);
  }
  const eligible = eligibleMs(input.order);
  const completed = input.bars.filter((bar) => bar.complete && bar.t * 1000 >= eligible);
  if (completed.length === 0) {
    return pendingTrade(input, id, "waiting for a completed candle at or after the eligible timestamp");
  }

  let remaining = input.order.qty;
  let filled = 0;
  let cost = 0;
  const fills: PaperSimFill[] = [];
  let entryBar: PaperSimBar | null = null;

  for (const bar of completed) {
    if (remaining <= 0) break;
    const attempt = tryEntryFill(input.order, bar, input.config, remaining);
    if (attempt === null) continue;
    const fees = feeFor(attempt.qty, attempt.price, input.config.commission_per_share, input.config.fee_bps);
    const need = roundCent(attempt.price * attempt.qty + fees);
    if (need > input.cash - cost) {
      if (filled === 0) return rejected(input, id, "insufficient simulated cash");
      break;
    }
    if (roundCent(attempt.price * (filled + attempt.qty)) > input.config.max_position_usd) {
      if (filled === 0) return rejected(input, id, "simulated position would exceed max_position_usd");
      break;
    }
    fills.push({
      kind: "entry",
      price: attempt.price,
      market_price: attempt.market,
      qty: attempt.qty,
      at: isoUtc((bar.t + (input.order.type === "market" ? 0 : STEP)) * 1000),
      bar_start: bar.t,
      slippage: slippageCost(attempt.market, attempt.price, attempt.qty),
      fees,
      simulated: true,
    });
    filled += attempt.qty;
    remaining -= attempt.qty;
    cost = roundCent(cost + need);
    entryBar = bar;
    if (input.config.fill_model !== "volume_partial") break;
  }

  if (filled === 0) {
    if (sessionExpired(input.order, input.nowMs, completed)) {
      return expired(input, id, "unfilled at the end of the simulated session");
    }
    return pendingTrade(input, id, "no eligible completed candle filled the entry");
  }

  const avg = roundCent(fills.reduce((sum, fill) => sum + fill.price * fill.qty, 0) / filled);
  const after = input.bars.filter((bar) => bar.complete && entryBar !== null && bar.t >= entryBar.t);
  const exit = findExit(input.order, after, input.config, filled, avg);
  const fees = roundCent(fills.reduce((sum, fill) => sum + fill.fees, 0) + (exit?.fill.fees ?? 0));
  const slippage = roundCent(fills.reduce((sum, fill) => sum + fill.slippage, 0) + (exit?.fill.slippage ?? 0));
  if (exit === null) {
    return {
      ...baseTrade(input, id),
      qty_filled: filled,
      status: remaining > 0 ? "PARTIALLY_FILLED" : "OPEN",
      fills,
      entry_fill_price: avg,
      exit_fill_price: null,
      entry_at: fills[0]?.at ?? null,
      exit_at: null,
      slippage,
      fees,
      gross_pnl: null,
      net_pnl: null,
      exit_reason: null,
      reject_reason: remaining > 0 ? "remainder still pending" : null,
    };
  }
  const allFills = [...fills, exit.fill];
  const gross = roundCent((exit.fill.price - avg) * filled);
  const net = roundCent(gross - fees);
  return {
    ...baseTrade(input, id),
    qty_filled: filled,
    status: "CLOSED",
    fills: allFills,
    entry_fill_price: avg,
    exit_fill_price: exit.fill.price,
    entry_at: fills[0]?.at ?? null,
    exit_at: exit.fill.at,
    slippage,
    fees,
    gross_pnl: gross,
    net_pnl: net,
    exit_reason: exit.reason,
    reject_reason: null,
  };
}

function tryEntryFill(
  order: ValidatedOrder,
  bar: PaperSimBar,
  config: PaperSimConfig,
  remaining: number,
): { price: number; market: number; qty: number } | null {
  const qty = fillQty(bar, config, remaining);
  if (qty <= 0) return null;
  if (order.type === "limit") {
    const limit = order.limit ?? order.entry;
    if (!(bar.l < limit)) return null;
    const market = bar.o < limit ? bar.o : limit;
    return { price: market, market, qty };
  }
  if (config.fill_model === "touch_through" && !(bar.l < order.entry || bar.h > order.entry)) {
    return null;
  }
  const market = bar.o;
  return { price: slipPrice(market, config.slippage_bps, "buy"), market, qty };
}

function fillQty(bar: PaperSimBar, config: PaperSimConfig, remaining: number): number {
  if (config.fill_model !== "volume_partial") return remaining;
  if (bar.v === null || !(bar.v > 0)) return 0;
  return Math.max(0, Math.min(remaining, Math.floor(bar.v * config.volume_participation)));
}

function findExit(
  order: ValidatedOrder,
  bars: readonly PaperSimBar[],
  config: PaperSimConfig,
  qty: number,
  entryPrice: number,
): { fill: PaperSimFill; reason: string } | null {
  const flatMs = order.flatBy === null ? null : clockMs(order.date, order.flatBy);
  for (const bar of bars) {
    const stopHit = bar.l <= order.stop;
    const targetHit = bar.h > order.target;
    if (bar.o <= order.stop) {
      return exitFill("stop", bar, bar.o, qty, config, "opening gap through stop");
    }
    if (stopHit && targetHit) {
      return exitFill("stop", bar, order.stop, qty, config, "stop and target touched in the same candle; stop filled first");
    }
    if (stopHit) {
      return exitFill("stop", bar, order.stop, qty, config, "stop");
    }
    if (bar.o >= order.target) {
      return exitFill("target", bar, order.target, qty, config, "opening gap through target; filled at the planned target");
    }
    if (targetHit) {
      return exitFill("target", bar, order.target, qty, config, "target");
    }
    if (flatMs !== null && (bar.t + STEP) * 1000 >= flatMs) {
      return exitFill("flat", bar, bar.c, qty, config, "flat_by");
    }
  }
  void entryPrice;
  return null;
}

function exitFill(
  kind: "stop" | "target" | "flat",
  bar: PaperSimBar,
  market: number,
  qty: number,
  config: PaperSimConfig,
  reason: string,
): { fill: PaperSimFill; reason: string } {
  const price = kind === "target" ? market : slipPrice(market, config.slippage_bps, "sell");
  const fees = feeFor(qty, price, config.commission_per_share, config.fee_bps);
  return {
    reason,
    fill: {
      kind,
      price,
      market_price: market,
      qty,
      at: isoUtc((bar.t + STEP) * 1000),
      bar_start: bar.t,
      slippage: kind === "target" ? 0 : slippageCost(market, price, qty),
      fees,
      simulated: true,
    },
  };
}

function eligibleMs(order: ValidatedOrder): number {
  if (order.entryTime === null) return newYorkLocalToUtcMs(order.date, 9, 30, 0);
  const clock = parseEntryClock(order.entryTime);
  return newYorkLocalToUtcMs(order.date, clock.hour, clock.minute, 0);
}

function parseEntryClock(text: string): { hour: number; minute: number } {
  const match = /^\s*(\d{1,2}):(\d{2})\s*(?:([AaPp])\.?\s*[Mm]\.?)?\s*$/.exec(text);
  if (match === null) {
    const hhmm = parseHhmm(text, "entry_time");
    return hhmm;
  }
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const ap = match[3]?.toUpperCase();
  if (ap === "P" && hour < 12) hour += 12;
  if (ap === "A" && hour === 12) hour = 0;
  return { hour, minute };
}

function clockMs(date: string, text: string): number {
  const clock = parseHhmm(text, "flat_by");
  return newYorkLocalToUtcMs(date, clock.hour, clock.minute, 0);
}

function sessionExpired(order: ValidatedOrder, nowMs: number, completed: readonly PaperSimBar[]): boolean {
  const flat = order.flatBy ?? "15:55";
  return nowMs >= clockMs(order.date, flat) && completed.length > 0;
}

function cashDelta(trade: PaperSimTrade): number {
  let delta = 0;
  for (const fill of trade.fills) {
    if (fill.kind === "entry") delta -= fill.price * fill.qty + fill.fees;
    else delta += fill.price * fill.qty - fill.fees;
  }
  return roundCent(delta);
}

function openPositions(ledger: readonly PaperSimTrade[], marks: Record<string, number>): PaperSimPosition[] {
  return ledger.filter((trade) => trade.status === "OPEN" || trade.status === "PARTIALLY_FILLED").map((trade) => {
    const mark = marks[trade.symbol] ?? trade.entry_fill_price;
    const unrealized = mark === null || trade.entry_fill_price === null
      ? null
      : roundCent((mark - trade.entry_fill_price) * trade.qty_filled);
    return {
      trade_id: trade.id,
      symbol: trade.symbol,
      qty: trade.qty_filled,
      avg_price: trade.entry_fill_price ?? trade.planned_entry,
      stop: trade.planned_stop,
      target: trade.planned_target,
      opened_at: trade.entry_at ?? "",
      mark,
      unrealized_pnl: unrealized,
    };
  });
}

function markPrices(barsBySymbol: Readonly<Record<string, readonly PaperSimBar[]>>): Record<string, number> {
  const marks: Record<string, number> = {};
  for (const [symbol, bars] of Object.entries(barsBySymbol)) {
    for (let i = bars.length - 1; i >= 0; i -= 1) {
      const bar = bars[i];
      if (bar?.complete) {
        marks[symbol] = bar.c;
        break;
      }
    }
  }
  return marks;
}

function lastCompletedStart(bars: readonly PaperSimBar[]): number | null {
  for (let i = bars.length - 1; i >= 0; i -= 1) {
    if (bars[i]?.complete) return bars[i]!.t;
  }
  return null;
}

function tradeId(fingerprint: string, seed: number): string {
  return `sim-${createHash("sha256").update(`${seed}|${fingerprint}`, "utf8").digest("hex").slice(0, 12)}`;
}

function candleKey(symbol: string, barStart: number, kind: string): string {
  return `${symbol}|${barStart}|${kind}`;
}

function baseTrade(input: {
  readonly order: ValidatedOrder;
  readonly provider: string;
  readonly feed: string;
}, id: string): Omit<PaperSimTrade, "qty_filled" | "status" | "fills" | "entry_fill_price" | "exit_fill_price" | "entry_at" | "exit_at" | "slippage" | "fees" | "gross_pnl" | "net_pnl" | "exit_reason" | "reject_reason"> {
  return {
    id,
    symbol: input.order.symbol,
    side: "buy",
    order_fingerprint: input.order.fingerprint,
    risk_fingerprint: input.order.riskFingerprint,
    planned_entry: input.order.entry,
    planned_stop: input.order.stop,
    planned_target: input.order.target,
    qty_ordered: input.order.qty,
    provider: input.provider,
    feed: input.feed,
    simulated: true,
    broker_order_id: null,
  };
}

function rejected(input: Parameters<typeof simulateOne>[0], id: string, reason: string): PaperSimTrade {
  return {
    ...baseTrade(input, id),
    qty_filled: 0,
    status: "REJECTED",
    fills: [],
    entry_fill_price: null,
    exit_fill_price: null,
    entry_at: null,
    exit_at: null,
    slippage: 0,
    fees: 0,
    gross_pnl: null,
    net_pnl: null,
    exit_reason: null,
    reject_reason: reason,
  };
}

function expired(input: Parameters<typeof simulateOne>[0], id: string, reason: string): PaperSimTrade {
  return { ...rejected(input, id, reason), status: "EXPIRED", reject_reason: reason };
}

function pendingTrade(input: Parameters<typeof simulateOne>[0], id: string, reason: string): PaperSimTrade {
  return { ...rejected(input, id, reason), status: "PENDING", reject_reason: reason };
}
