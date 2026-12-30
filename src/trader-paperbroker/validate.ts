import { fingerprint } from "../trader-risk/fingerprint.js";
import { newYorkStamp } from "../trader-entry/time.js";
import { planFingerprint } from "../trader-integration/fingerprint.js";
import { TraderPaperBrokerError } from "./errors.js";
import { readJsonStrict } from "./persist.js";
import type { PaperBrokerPaths } from "./paths.js";
import type { PaperBrokerAccount, PaperBrokerOrder, PaperBrokerState } from "./types.js";

export type ValidatedPaperOrder = {
  readonly order: Record<string, unknown>;
  readonly fingerprint: string;
  readonly riskFingerprint: string;
  readonly symbol: string;
  readonly side: "buy";
  readonly qty: number;
  readonly qtyText: string;
  readonly type: "market" | "limit";
  readonly limit: number | null;
  readonly limitText: string | null;
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly stopText: string;
  readonly targetText: string;
  readonly date: string;
  readonly planFingerprint: string;
};

export function validatePaperBrokerInputs(input: {
  readonly paths: PaperBrokerPaths;
  readonly nowMs: number;
  readonly account: PaperBrokerAccount;
  readonly openOrders: readonly PaperBrokerOrder[];
  readonly recentOrders: readonly PaperBrokerOrder[];
  readonly state: PaperBrokerState | null;
}): { readonly orders: readonly ValidatedPaperOrder[]; readonly date: string } {
  const stamp = newYorkStamp(input.nowMs);
  if (stamp === null) throw new TraderPaperBrokerError("Could not read the New York clock.");
  if (input.account.paper_verified !== true || input.account.environment !== "ALPACA PAPER") {
    throw new TraderPaperBrokerError("account environment is not verified as ALPACA PAPER.");
  }
  if (input.account.account_blocked || input.account.trading_blocked) {
    throw new TraderPaperBrokerError("Alpaca paper account is blocked. No order was prepared.");
  }
  const ordersDoc = readJsonStrict(input.paths.orders, "orders file (run trader-budget first)");
  const riskDoc = readJsonStrict(input.paths.risk, "risk file (run trader-risk first)");
  const planDoc = readJsonStrict(input.paths.plan, "plan file (run trader-exit first)");
  if (ordersDoc === null || typeof ordersDoc !== "object" || Array.isArray(ordersDoc)) {
    throw new TraderPaperBrokerError(`${input.paths.orders} is not an orders object`);
  }
  if (riskDoc === null || typeof riskDoc !== "object" || Array.isArray(riskDoc)) {
    throw new TraderPaperBrokerError(`${input.paths.risk} is not a risk assessment`);
  }
  if (planDoc === null || typeof planDoc !== "object" || Array.isArray(planDoc)) {
    throw new TraderPaperBrokerError(`${input.paths.plan} is not a plan object`);
  }
  const orders = (ordersDoc as { orders?: unknown }).orders;
  if (!Array.isArray(orders) || orders.length === 0) {
    throw new TraderPaperBrokerError(`no orders in ${input.paths.orders}`);
  }
  const risk = riskDoc as { date?: unknown; results?: unknown };
  if (typeof risk.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(risk.date)) {
    throw new TraderPaperBrokerError("the Risk verdict has no New York trading date");
  }
  if (risk.date !== stamp.dateKey) {
    throw new TraderPaperBrokerError(`stale Risk verdict: assessment date ${risk.date} is not the current New York trading date ${stamp.dateKey}`);
  }
  if (!Array.isArray(risk.results)) throw new TraderPaperBrokerError("the Risk assessment has no results");
  const plan = planDoc as Record<string, unknown>;
  const planFp = planFingerprint(plan);
  const validated: ValidatedPaperOrder[] = [];
  for (let i = 0; i < orders.length; i += 1) {
    const raw = orders[i];
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      throw new TraderPaperBrokerError(`order ${i + 1} is not an object`);
    }
    const order = raw as Record<string, unknown>;
    const fp = fingerprint(order);
    const row = (risk.results as Array<Record<string, unknown>>).find((item) => item.fingerprint === fp)
      ?? (risk.results as Array<Record<string, unknown>>)[i];
    if (row === undefined) {
      throw new TraderPaperBrokerError(`no Risk verdict for order ${i + 1}. Missing verdicts are not treated as PASS.`);
    }
    if (row.verdict !== "PASS") {
      throw new TraderPaperBrokerError(`order ${i + 1} Risk verdict is ${String(row.verdict ?? "missing")}, not PASS. BLOCK orders are not prepared.`);
    }
    if (row.fingerprint !== fp) {
      throw new TraderPaperBrokerError(`order ${i + 1} fingerprint ${fp} does not match the Risk verdict ${String(row.fingerprint)}. A changed order cannot reuse an old PASS.`);
    }
    const symbol = String(order.symbol ?? "").trim().toUpperCase();
    const side = String(order.side ?? "").trim().toLowerCase();
    const qtyText = String(order.qty ?? "").trim();
    const qty = Number(qtyText);
    const type = String(order.type ?? "market").trim().toLowerCase();
    const orderClass = String(order.order_class ?? "").trim().toLowerCase();
    const planFields = order.plan !== null && typeof order.plan === "object" ? order.plan as Record<string, unknown> : {};
    const entry = Number(planFields.entry ?? plan.entry);
    const stopText = String(order.stop_loss_stop_price ?? "").trim();
    const targetText = String(order.take_profit_limit_price ?? "").trim();
    const stop = Number(stopText || planFields.stop || plan.stop);
    const target = Number(targetText || planFields.target || plan.target);
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(symbol)) throw new TraderPaperBrokerError(`order ${i + 1} has an invalid symbol`);
    if (side !== "buy") throw new TraderPaperBrokerError(`order ${i + 1} is not a buy. PaperBroker prepares long brackets only.`);
    if (!Number.isInteger(qty) || qty <= 0) throw new TraderPaperBrokerError(`order ${i + 1} quantity must be a positive whole number`);
    if (type !== "market" && type !== "limit") throw new TraderPaperBrokerError(`order ${i + 1} type must be market or limit`);
    if (orderClass !== "bracket") throw new TraderPaperBrokerError(`order ${i + 1} is not a bracket order`);
    if (stopText === "" || !(stop > 0)) throw new TraderPaperBrokerError(`order ${i + 1} is missing a stop`);
    if (targetText === "" || !(target > 0)) throw new TraderPaperBrokerError(`order ${i + 1} is missing a take-profit`);
    if (!(entry > 0) || !(stop < entry && entry < target)) {
      throw new TraderPaperBrokerError(`order ${i + 1} needs a valid bracket with stop < entry < target`);
    }
    if (String(plan.date ?? "") !== stamp.dateKey) {
      throw new TraderPaperBrokerError(`plan date ${String(plan.date)} is not the current New York trading date ${stamp.dateKey}`);
    }
    if (String(plan.symbol ?? "").toUpperCase() === symbol) {
      if (Number(plan.entry) !== entry || Number(plan.stop) !== stop || Number(plan.target) !== target) {
        throw new TraderPaperBrokerError("the plan changed after Risk evaluation. The previous PASS cannot be reused.");
      }
    } else if (Number(planFields.entry) !== entry || Number(planFields.stop) !== stop || Number(planFields.target) !== target) {
      throw new TraderPaperBrokerError(`order ${i + 1} plan fields do not match the bracket prices`);
    }
    const limitText = type === "limit" ? String(order.limit_price ?? "").trim() : null;
    const limit = type === "limit" ? Number(limitText) : null;
    if (type === "limit" && !(limit !== null && limit > 0)) {
      throw new TraderPaperBrokerError(`limit order ${i + 1} needs a positive limit_price`);
    }
    const notional = qty * (limit ?? entry);
    if (!(input.account.buying_power >= notional)) {
      throw new TraderPaperBrokerError(`insufficient buying power for ${symbol}: need ${notional}, available ${input.account.buying_power}. Quantity was not changed.`);
    }
    const clientOrderId = clientOrderIdFor(stamp.dateKey, fp);
    if (hasClientOrder(clientOrderId, input.openOrders, input.recentOrders, input.state)) {
      throw new TraderPaperBrokerError(`duplicate client order ID ${clientOrderId} already exists. The order was not prepared again.`);
    }
    if (input.openOrders.some((item) => item.symbol === symbol && item.side === "buy" && item.status !== "FILLED" && item.status !== "CANCELED" && item.status !== "REJECTED" && item.status !== "EXPIRED")) {
      throw new TraderPaperBrokerError(`an existing broker order for ${symbol} is already open. Duplicate orders are not prepared.`);
    }
    validated.push({
      order,
      fingerprint: fp,
      riskFingerprint: String(row.fingerprint),
      symbol,
      side: "buy",
      qty,
      qtyText,
      type,
      limit,
      limitText,
      entry,
      stop,
      target,
      stopText: stopText || String(stop),
      targetText: targetText || String(target),
      date: stamp.dateKey,
      planFingerprint: planFp,
    });
  }
  return { orders: validated, date: stamp.dateKey };
}

export function clientOrderIdFor(date: string, orderFingerprint: string): string {
  return `txpb-${date.replaceAll("-", "")}-${orderFingerprint}`;
}

function hasClientOrder(
  clientOrderId: string,
  openOrders: readonly PaperBrokerOrder[],
  recentOrders: readonly PaperBrokerOrder[],
  state: PaperBrokerState | null,
): boolean {
  if (openOrders.some((item) => item.client_order_id === clientOrderId)) return true;
  if (recentOrders.some((item) => item.client_order_id === clientOrderId)) return true;
  if (state?.ledger.some((item) => item.client_order_id === clientOrderId)) return true;
  if (state?.intents.some((item) => item.client_order_id === clientOrderId && item.status !== "REJECTED")) return true;
  return false;
}
