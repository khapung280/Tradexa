import type { PreparedPaperOrder } from "./types.js";
import { clientOrderIdFor, type ValidatedPaperOrder } from "./validate.js";

export function preparePaperOrder(order: ValidatedPaperOrder): PreparedPaperOrder {
  const clientOrderId = clientOrderIdFor(order.date, order.fingerprint);
  const payload: Record<string, unknown> = {
    symbol: order.symbol,
    qty: order.qtyText,
    side: "buy",
    type: order.type,
    time_in_force: "day",
    order_class: "bracket",
    take_profit: { limit_price: order.targetText },
    stop_loss: { stop_price: order.stopText },
    client_order_id: clientOrderId,
  };
  if (order.type === "limit" && order.limitText !== null) {
    payload.limit_price = order.limitText;
  }
  return {
    symbol: order.symbol,
    side: "buy",
    qty: order.qtyText,
    type: order.type,
    time_in_force: "day",
    order_class: "bracket",
    limit_price: order.limitText,
    take_profit_limit_price: order.targetText,
    stop_loss_stop_price: order.stopText,
    entry: order.entry,
    stop: order.stop,
    target: order.target,
    order_fingerprint: order.fingerprint,
    risk_fingerprint: order.riskFingerprint,
    plan_fingerprint: order.planFingerprint,
    client_order_id: clientOrderId,
    date: order.date,
    payload,
  };
}
