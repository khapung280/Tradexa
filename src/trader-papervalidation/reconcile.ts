import type { PaperBrokerOrder, PaperBrokerPosition, PaperBrokerState } from "../trader-paperbroker/types.js";
import type { PaperValidationDiscrepancy } from "./types.js";

const STALE_LOCAL_MS = 15 * 60_000;

export function reconcilePaperValidation(input: {
  readonly local: PaperBrokerState | null;
  readonly accountId: string;
  readonly positions: readonly PaperBrokerPosition[];
  readonly openOrders: readonly PaperBrokerOrder[];
  readonly recentOrders: readonly PaperBrokerOrder[];
  readonly nowMs: number;
}): {
  readonly status: "MATCHED" | "DISCREPANCY" | "MISSING_LOCAL";
  readonly discrepancies: PaperValidationDiscrepancy[];
} {
  const discrepancies: PaperValidationDiscrepancy[] = [];
  if (input.local === null) {
    discrepancies.push(item("missing_local_state", "no local PaperBroker state is available for reconciliation", null, null, null));
    return { status: "MISSING_LOCAL", discrepancies };
  }
  if (input.local.account !== null && input.local.account.account_id !== input.accountId) {
    discrepancies.push(item("account_identity_mismatch", "local PaperBroker account identity does not match the fresh paper account", null, null, null));
  }
  if (input.local.last_successful_sync !== null) {
    const synced = Date.parse(input.local.last_successful_sync);
    if (Number.isFinite(synced) && input.nowMs - synced > STALE_LOCAL_MS) {
      discrepancies.push(item("stale_local_records", "local PaperBroker records are older than 15 minutes", null, null, null));
    }
  }

  const brokerOrders = [...input.openOrders, ...input.recentOrders];
  const seen = new Map<string, number>();
  for (const order of brokerOrders) {
    if (order.client_order_id === null) continue;
    seen.set(order.client_order_id, (seen.get(order.client_order_id) ?? 0) + 1);
  }
  for (const [clientOrderId, count] of seen) {
    if (count > 1) {
      discrepancies.push(item("duplicate_client_order_id", `duplicate client order ID ${clientOrderId} on the paper account`, clientOrderId, null, null));
    }
  }

  const localIds = new Set<string>([
    ...input.local.ledger.map((row) => row.client_order_id),
    ...input.local.intents.map((row) => row.client_order_id),
  ]);
  for (const order of brokerOrders) {
    if (order.client_order_id !== null && order.client_order_id.startsWith("txpb-") && !localIds.has(order.client_order_id)) {
      discrepancies.push(item("unknown_broker_order", `paper account has Tradexa client order ${order.client_order_id} that is missing from local records`, order.client_order_id, order.broker_order_id, order.symbol));
    }
  }

  for (const intent of input.local.intents) {
    if (intent.status === "UNKNOWN") {
      discrepancies.push(item("unknown_submission_outcome", `local submission outcome is UNKNOWN for ${intent.client_order_id}`, intent.client_order_id, intent.broker_order_id, intent.symbol));
    }
    const broker = brokerOrders.find((order) => order.client_order_id === intent.client_order_id) ?? null;
    if (broker === null && (intent.status === "SUBMITTED" || intent.status === "UNKNOWN" || intent.status === "RECONCILED")) {
      discrepancies.push(item("missing_broker_order", `no broker order found for client_order_id ${intent.client_order_id}`, intent.client_order_id, intent.broker_order_id, intent.symbol));
    }
  }

  for (const local of input.local.ledger) {
    const broker = brokerOrders.find((order) => order.client_order_id === local.client_order_id) ?? null;
    if (broker === null) {
      if (!discrepancies.some((row) => row.kind === "missing_broker_order" && row.client_order_id === local.client_order_id)) {
        discrepancies.push(item("missing_broker_order", `local ledger order ${local.client_order_id} is missing from the paper account`, local.client_order_id, local.broker_order_id, local.symbol));
      }
      continue;
    }
    if (local.qty !== null && broker.qty !== null && local.qty !== broker.qty) {
      discrepancies.push(item("quantity_mismatch", `local qty ${local.qty} does not match broker qty ${broker.qty}`, local.client_order_id, broker.broker_order_id, broker.symbol));
    }
    if (local.filled_qty !== null && broker.filled_qty !== null && local.filled_qty !== broker.filled_qty) {
      discrepancies.push(item("fill_quantity_mismatch", `local filled qty ${local.filled_qty} does not match broker filled qty ${broker.filled_qty}`, local.client_order_id, broker.broker_order_id, broker.symbol));
    }
    if (local.filled_avg_price !== null && broker.filled_avg_price !== null && local.filled_avg_price !== broker.filled_avg_price) {
      discrepancies.push(item("fill_price_mismatch", `local fill price ${local.filled_avg_price} does not match broker fill price ${broker.filled_avg_price}`, local.client_order_id, broker.broker_order_id, broker.symbol));
    }
    if ((broker.status === "FILLED" || broker.status === "PARTIALLY_FILLED") && !broker.protection_confirmed) {
      discrepancies.push(item("protection_unconfirmed", `bracket protection for ${broker.symbol} is not confirmed by broker child orders`, local.client_order_id, broker.broker_order_id, broker.symbol));
    }
  }

  const localPositions = new Map(input.local.positions.map((row) => [row.symbol, row.qty]));
  const brokerPositions = new Map(input.positions.map((row) => [row.symbol, row.qty]));
  const symbols = new Set([...localPositions.keys(), ...brokerPositions.keys()]);
  for (const symbol of symbols) {
    const localQty = localPositions.get(symbol) ?? 0;
    const brokerQty = brokerPositions.get(symbol) ?? 0;
    if (localQty !== brokerQty) {
      discrepancies.push(item("position_mismatch", `local ${symbol} qty ${localQty} does not match broker qty ${brokerQty}`, null, null, symbol));
    }
  }

  return {
    status: discrepancies.length === 0 ? "MATCHED" : "DISCREPANCY",
    discrepancies,
  };
}

function item(
  kind: PaperValidationDiscrepancy["kind"],
  detail: string,
  clientOrderId: string | null,
  brokerOrderId: string | null,
  symbol: string | null,
): PaperValidationDiscrepancy {
  return { kind, detail, client_order_id: clientOrderId, broker_order_id: brokerOrderId, symbol };
}
