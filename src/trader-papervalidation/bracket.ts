import { parsePaperOrder } from "../trader-paperbroker/parse.js";
import type { PaperBrokerOrder, PreparedPaperOrder } from "../trader-paperbroker/types.js";
import type { PaperValidationBracket } from "./types.js";

export function validatePreparedBracket(order: PreparedPaperOrder | null): PaperValidationBracket {
  if (order === null) {
    return { ok: false, reason: "no bracket order was prepared", prepared: null, protection_confirmed: false };
  }
  const payload = order.payload;
  const takeProfit = payload.take_profit;
  const stopLoss = payload.stop_loss;
  if (takeProfit === null || typeof takeProfit !== "object" || !("limit_price" in takeProfit)) {
    return { ok: false, reason: "bracket is missing the take-profit leg", prepared: order, protection_confirmed: false };
  }
  if (stopLoss === null || typeof stopLoss !== "object" || !("stop_price" in stopLoss)) {
    return { ok: false, reason: "bracket is missing the stop-loss leg", prepared: order, protection_confirmed: false };
  }
  if (!(order.stop < order.entry && order.entry < order.target)) {
    return { ok: false, reason: "invalid stop/target relationship", prepared: order, protection_confirmed: false };
  }
  if (order.order_class !== "bracket" || order.side !== "buy") {
    return { ok: false, reason: "invalid bracket structure", prepared: order, protection_confirmed: false };
  }
  return { ok: true, reason: null, prepared: order, protection_confirmed: false };
}

export function inspectBrokerBracket(raw: unknown): {
  readonly order: PaperBrokerOrder;
  readonly protection_confirmed: boolean;
  readonly reason: string | null;
} {
  const order = parsePaperOrder(raw);
  if (order.order_class !== null && order.order_class !== "bracket") {
    return { order, protection_confirmed: false, reason: "broker order is not a bracket" };
  }
  const stop = order.legs.find((leg) => leg.type === "stop" || leg.type === "stop_limit" || leg.stop_price !== null);
  const target = order.legs.find((leg) => leg.type === "limit" || (leg.limit_price !== null && leg.side === "sell"));
  if (order.status === "FILLED" || order.status === "PARTIALLY_FILLED") {
    if (stop === undefined) return { order, protection_confirmed: false, reason: "missing stop-loss leg" };
    if (target === undefined) return { order, protection_confirmed: false, reason: "missing take-profit leg" };
    if (stop.qty !== null && order.qty !== null && stop.qty !== order.qty) {
      return { order, protection_confirmed: false, reason: "quantity mismatch between legs" };
    }
    if (target.qty !== null && order.qty !== null && target.qty !== order.qty) {
      return { order, protection_confirmed: false, reason: "quantity mismatch between legs" };
    }
  }
  return {
    order,
    protection_confirmed: order.protection_confirmed,
    reason: order.protection_confirmed ? null : "protection is not confirmed by broker state",
  };
}
