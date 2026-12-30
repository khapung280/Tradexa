import type { PaperBrokerClient } from "./client.js";
import { ledgerFromOrder } from "./submit.js";
import type {
  PaperBrokerDiscrepancy,
  PaperBrokerIntent,
  PaperBrokerLedgerEntry,
  PaperBrokerOrder,
  PaperBrokerPosition,
  PaperBrokerState,
} from "./types.js";

export async function reconcilePaperBroker(input: {
  readonly client: PaperBrokerClient;
  readonly state: PaperBrokerState;
  readonly openOrders: readonly PaperBrokerOrder[];
  readonly recentOrders: readonly PaperBrokerOrder[];
  readonly positions: readonly PaperBrokerPosition[];
}): Promise<{
  readonly ledger: PaperBrokerLedgerEntry[];
  readonly intents: PaperBrokerIntent[];
  readonly unknown: PaperBrokerIntent[];
  readonly discrepancies: PaperBrokerDiscrepancy[];
}> {
  const brokerOrders = [...input.openOrders, ...input.recentOrders];
  const ledger: PaperBrokerLedgerEntry[] = [];
  const intents: PaperBrokerIntent[] = [];
  const unknown: PaperBrokerIntent[] = [];
  const discrepancies: PaperBrokerDiscrepancy[] = [];

  for (const intent of input.state.intents) {
    let order = brokerOrders.find((item) => item.client_order_id === intent.client_order_id) ?? null;
    if (order === null && (intent.status === "UNKNOWN" || intent.status === "SUBMITTED" || intent.status === "INTENT")) {
      order = await input.client.getOrderByClientId(intent.client_order_id);
    }
    if (order === null) {
      if (intent.status === "UNKNOWN" || intent.status === "SUBMITTED") {
        unknown.push(intent);
        discrepancies.push({
          kind: "missing_broker_order",
          detail: `no broker order found for client_order_id ${intent.client_order_id}`,
          client_order_id: intent.client_order_id,
          broker_order_id: intent.broker_order_id,
        });
      }
      intents.push(intent);
      continue;
    }
    const entry = ledgerFromOrder(order, intent.request_id);
    ledger.push(entry);
    intents.push({
      ...intent,
      status: "RECONCILED",
      broker_order_id: order.broker_order_id,
      detail: null,
    });
    if (intent.qty !== null && order.qty !== null && Number(intent.qty) !== order.qty) {
      discrepancies.push({
        kind: "quantity_mismatch",
        detail: `submitted qty ${intent.qty} does not match broker qty ${order.qty}`,
        client_order_id: intent.client_order_id,
        broker_order_id: order.broker_order_id,
      });
    }
    if ((order.status === "FILLED" || order.status === "PARTIALLY_FILLED") && !order.protection_confirmed) {
      discrepancies.push({
        kind: "protection_unconfirmed",
        detail: `bracket protection for ${order.symbol} is not confirmed by broker child orders`,
        client_order_id: intent.client_order_id,
        broker_order_id: order.broker_order_id,
      });
    }
    if (order.status === "FILLED") {
      const position = input.positions.find((item) => item.symbol === order.symbol);
      if (position === undefined) {
        discrepancies.push({
          kind: "missing_position",
          detail: `filled ${order.symbol} order has no matching paper position`,
          client_order_id: intent.client_order_id,
          broker_order_id: order.broker_order_id,
        });
      }
    }
  }

  for (const existing of input.state.ledger) {
    if (!ledger.some((item) => item.client_order_id === existing.client_order_id)) {
      const refreshed = brokerOrders.find((item) => item.client_order_id === existing.client_order_id);
      ledger.push(refreshed === undefined ? existing : ledgerFromOrder(refreshed, existing.request_id));
    }
  }

  return { ledger, intents, unknown, discrepancies };
}
