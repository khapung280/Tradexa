import { createHash } from "node:crypto";
import type { PaperBrokerApproval, PreparedPaperOrder } from "./types.js";

export function approvalFingerprint(order: PreparedPaperOrder): string {
  const core = {
    symbol: order.symbol,
    side: order.side,
    quantity: order.qty,
    order_type: order.type,
    entry: order.entry,
    limit_price: order.limit_price,
    stop: order.stop,
    target: order.target,
    risk_fingerprint: order.risk_fingerprint,
    order_fingerprint: order.order_fingerprint,
    date: order.date,
  };
  return createHash("sha256").update(canonical(core), "utf8").digest("hex").slice(0, 16);
}

export function createPendingApproval(order: PreparedPaperOrder): PaperBrokerApproval {
  return {
    approval_id: `txpb-approval-${order.client_order_id}`,
    symbol: order.symbol,
    side: "buy",
    quantity: order.qty,
    order_type: order.type,
    entry: order.entry,
    limit_price: order.limit_price === null ? null : Number(order.limit_price),
    stop: order.stop,
    target: order.target,
    risk_fingerprint: order.risk_fingerprint,
    order_fingerprint: order.order_fingerprint,
    date: order.date,
    fingerprint: approvalFingerprint(order),
    state: "pending",
    human_approved: false,
    approved_at: null,
    orderAuthorized: false,
  };
}

export function recordHumanApproval(input: {
  readonly approval: PaperBrokerApproval;
  readonly order: PreparedPaperOrder;
  readonly explicitHumanApproval: boolean;
  readonly nowIso: string;
}): PaperBrokerApproval {
  const current = refreshApproval(input.approval, input.order);
  if (current.state !== "pending" || input.explicitHumanApproval !== true) return current;
  return {
    ...current,
    state: "approved",
    human_approved: true,
    approved_at: input.nowIso,
    orderAuthorized: false,
  };
}

export function refreshApproval(approval: PaperBrokerApproval, order: PreparedPaperOrder): PaperBrokerApproval {
  if (approval.state === "consumed" || approval.state === "invalidated") return approval;
  if (
    approval.fingerprint !== approvalFingerprint(order)
    || approval.symbol !== order.symbol
    || approval.side !== order.side
    || approval.quantity !== order.qty
    || approval.order_type !== order.type
    || approval.entry !== order.entry
    || approval.stop !== order.stop
    || approval.target !== order.target
    || approval.risk_fingerprint !== order.risk_fingerprint
    || approval.order_fingerprint !== order.order_fingerprint
    || approval.date !== order.date
  ) {
    return { ...approval, state: "invalidated", human_approved: false };
  }
  return approval;
}

export function approvalMatches(approval: PaperBrokerApproval | undefined, order: PreparedPaperOrder): boolean {
  if (approval === undefined) return false;
  const current = refreshApproval(approval, order);
  return current.state === "approved" && current.human_approved === true && current.fingerprint === approvalFingerprint(order);
}

function canonical(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return "null";
}
