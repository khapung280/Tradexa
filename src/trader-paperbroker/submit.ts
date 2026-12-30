import { isoUtc } from "../trader-entry/time.js";
import { approvalMatches } from "./approval.js";
import type { PaperBrokerClient } from "./client.js";
import { TraderPaperBrokerError } from "./errors.js";
import {
  TRADER_PAPER_ORDER_SUBMISSION_ENABLED,
  type PaperBrokerAccount,
  type PaperBrokerApproval,
  type PaperBrokerConfig,
  type PaperBrokerIntent,
  type PaperBrokerLedgerEntry,
  type PaperBrokerOrder,
  type PreparedPaperOrder,
} from "./types.js";

export type SubmitResult = {
  readonly submitted: boolean;
  readonly networkCalled: boolean;
  readonly status: "SUBMISSION_DISABLED" | "SUBMITTED" | "REJECTED" | "UNKNOWN";
  readonly intent: PaperBrokerIntent | null;
  readonly ledger: PaperBrokerLedgerEntry | null;
  readonly reason: string;
  readonly orderAuthorized: false;
};

export async function submitPreparedPaperOrder(input: {
  readonly order: PreparedPaperOrder;
  readonly approval: PaperBrokerApproval | undefined;
  readonly account: PaperBrokerAccount;
  readonly config: PaperBrokerConfig;
  readonly client: PaperBrokerClient;
  readonly existing: PaperBrokerOrder | null;
  readonly nowMs: number;
  readonly testEnableSubmission?: boolean;
}): Promise<SubmitResult> {
  const productionEnabled = TRADER_PAPER_ORDER_SUBMISSION_ENABLED && input.config.submission_enabled;
  const enabled = productionEnabled || input.testEnableSubmission === true;
  if (!enabled) {
    return disabled("Paper submission is disabled. The Alpaca order endpoint was not called.");
  }
  if (input.config.paper_only !== true || input.config.endpoint !== "https://paper-api.alpaca.markets") {
    return disabled("Paper-only configuration is required before submission.");
  }
  if (input.account.paper_verified !== true || input.account.environment !== "ALPACA PAPER") {
    return disabled("Paper account is not verified.");
  }
  if (input.account.account_blocked || input.account.trading_blocked) {
    return disabled("Alpaca paper account is blocked.");
  }
  if (!approvalMatches(input.approval, input.order)) {
    return disabled("Explicit per-order approval is required and must still match the current order.");
  }
  if (input.existing !== null) {
    return {
      submitted: false,
      networkCalled: false,
      status: "REJECTED",
      intent: intentOf(input.order, input.nowMs, "REJECTED", input.existing.broker_order_id, null, "existing broker order with this client order ID"),
      ledger: ledgerFromOrder(input.existing, null),
      reason: "existing broker order detected. The order was not submitted again.",
      orderAuthorized: false,
    };
  }
  const intent = intentOf(input.order, input.nowMs, "INTENT", null, null, null);
  try {
    const result = await input.client.submitOrder(input.order.payload);
    return {
      submitted: true,
      networkCalled: true,
      status: "SUBMITTED",
      intent: { ...intent, status: "SUBMITTED", request_id: result.requestId, broker_order_id: result.order.broker_order_id },
      ledger: ledgerFromOrder(result.order, result.requestId),
      reason: "mocked or authorized paper submission recorded. Fill is not assumed.",
      orderAuthorized: false,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "submit failed";
    if (message === "UNKNOWN_SUBMISSION_TIMEOUT") {
      return {
        submitted: false,
        networkCalled: true,
        status: "UNKNOWN",
        intent: { ...intent, status: "UNKNOWN", detail: "timeout after submission may have reached Alpaca" },
        ledger: {
          client_order_id: input.order.client_order_id,
          broker_order_id: null,
          symbol: input.order.symbol,
          side: "buy",
          status: "UNKNOWN",
          qty: Number(input.order.qty),
          filled_qty: null,
          remaining_qty: null,
          filled_avg_price: null,
          submitted_at: isoUtc(input.nowMs),
          updated_at: isoUtc(input.nowMs),
          request_id: null,
          protection_confirmed: false,
          legs: [],
        },
        reason: "submission outcome is UNKNOWN. Reconcile by client_order_id. The order was not resent.",
        orderAuthorized: false,
      };
    }
    if (error instanceof TraderPaperBrokerError && /HTTP 4/.test(error.message)) {
      return {
        submitted: false,
        networkCalled: true,
        status: "REJECTED",
        intent: { ...intent, status: "REJECTED", detail: error.message },
        ledger: {
          client_order_id: input.order.client_order_id,
          broker_order_id: null,
          symbol: input.order.symbol,
          side: "buy",
          status: "REJECTED",
          qty: Number(input.order.qty),
          filled_qty: 0,
          remaining_qty: Number(input.order.qty),
          filled_avg_price: null,
          submitted_at: isoUtc(input.nowMs),
          updated_at: isoUtc(input.nowMs),
          request_id: null,
          protection_confirmed: false,
          legs: [],
        },
        reason: error.message,
        orderAuthorized: false,
      };
    }
    throw error;
  }
}

function disabled(reason: string): SubmitResult {
  return {
    submitted: false,
    networkCalled: false,
    status: "SUBMISSION_DISABLED",
    intent: null,
    ledger: null,
    reason,
    orderAuthorized: false,
  };
}

function intentOf(
  order: PreparedPaperOrder,
  nowMs: number,
  status: PaperBrokerIntent["status"],
  brokerOrderId: string | null,
  requestId: string | null,
  detail: string | null,
): PaperBrokerIntent {
  return {
    client_order_id: order.client_order_id,
    order_fingerprint: order.order_fingerprint,
    risk_fingerprint: order.risk_fingerprint,
    symbol: order.symbol,
    qty: order.qty,
    created_at: isoUtc(nowMs),
    status,
    request_id: requestId,
    broker_order_id: brokerOrderId,
    detail,
  };
}

export function ledgerFromOrder(order: PaperBrokerOrder, requestId: string | null): PaperBrokerLedgerEntry {
  return {
    client_order_id: order.client_order_id ?? "",
    broker_order_id: order.broker_order_id,
    symbol: order.symbol,
    side: order.side,
    status: order.status,
    qty: order.qty,
    filled_qty: order.filled_qty,
    remaining_qty: order.remaining_qty,
    filled_avg_price: order.filled_avg_price,
    submitted_at: order.submitted_at,
    updated_at: order.updated_at,
    request_id: requestId,
    protection_confirmed: order.protection_confirmed,
    legs: order.legs,
  };
}
