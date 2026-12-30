import { PRACTICE_REST_ORIGIN } from "./marketData.js";
import { consumePracticeAuthorization, interpretEmergencyHalt, type PracticeAuthorizationLedger } from "./practiceAuthorization.js";
import { buildPracticeMarketOrder, classifyPracticeExecutionOutcome, reconcilePracticeBrokerState, type PracticeExecutionStatus } from "./practiceOrder.js";
import type { PracticeOrderReadiness } from "./orderReadiness.js";
import type { EurUsdInstrumentMetadata } from "./practiceRead.js";
import type { PracticeRiskAssessment } from "./practiceRisk.js";

/** Runtime order submission stays off. Tests pass an injected transport instead of the network. */
export const PRACTICE_ORDER_NETWORK_ENABLED = false;

const CLOSED = {
  ordersEnabled: false as const,
  orderAuthorized: false as const,
  executionAvailable: false as const,
  liveTrading: false as const,
  signalEligible: false as const,
  signalAuthorized: false as const,
  activeProvider: "jforex" as const,
  cutover: "not_approved" as const,
  executableOrder: false as const,
  orderSubmitted: false as const,
  orderFilled: false as const,
  retryAllowed: false as const,
};

export type PracticeExecutionTransport = (request: {
  readonly method: "POST" | "GET";
  readonly url: string;
  readonly body?: string;
  readonly signal: AbortSignal;
}) => Promise<{ readonly status: number; readonly body: string } | { readonly failure: "timeout" | "connection" }>;

export type PracticeExecutionResult = typeof CLOSED & {
  readonly status: PracticeExecutionStatus | "EXECUTION_DISABLED" | "BLOCKED";
  readonly reason: string;
  readonly transportCalls: number;
};

/** POST /v3/accounts/{id}/orders on the practice host only. GET reconciliation is separate. */
export function practiceExecutionEndpointAllowed(method: string, url: URL): boolean {
  if (url.origin !== PRACTICE_REST_ORIGIN || url.username.length > 0 || url.password.length > 0 || url.search.length > 0 || url.hash.length > 0) return false;
  return method === "POST" && /^\/v3\/accounts\/[^/]+\/orders$/.test(url.pathname);
}

/** Read-only practice lookups used after an unknown or filled attempt. */
export function practiceReconcileEndpointAllowed(method: string, url: URL): boolean {
  if (method !== "GET" || url.origin !== PRACTICE_REST_ORIGIN || url.username.length > 0 || url.password.length > 0 || url.search.length > 0 || url.hash.length > 0) return false;
  return /^\/v3\/accounts\/[^/]+\/transactions\/[^/]+$/.test(url.pathname)
    || /^\/v3\/accounts\/[^/]+\/orders\/[^/]+$/.test(url.pathname)
    || /^\/v3\/accounts\/[^/]+\/trades\/[^/]+$/.test(url.pathname)
    || /^\/v3\/accounts\/[^/]+\/positions\/EUR_USD$/.test(url.pathname);
}

/** The runtime entry. It cannot call a transport while network execution is disabled. */
export async function submitPracticeOrder(): Promise<PracticeExecutionResult> {
  void PRACTICE_ORDER_NETWORK_ENABLED;
  return { ...CLOSED, status: "EXECUTION_DISABLED", reason: "execution_disabled", transportCalls: 0 };
}

/**
 * Test seam for one practice order attempt. It uses only the injected transport.
 * A timeout or 5xx is unknown and is not retried.
 */
export async function attemptPracticeOrder(input: {
  transport: PracticeExecutionTransport;
  host: string;
  accountId: string;
  submittedKeys: string[];
  authorizationLedger: PracticeAuthorizationLedger;
  halt: unknown;
  nowMs: number;
  readiness: PracticeOrderReadiness;
  risk: PracticeRiskAssessment;
  instrument: EurUsdInstrumentMetadata;
  bid: number;
  ask: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  clientOrderId: string;
}): Promise<PracticeExecutionResult> {
  if (interpretEmergencyHalt(input.halt) !== "separately_cleared") return blocked("emergency_halt");
  if (input.host !== PRACTICE_REST_ORIGIN) return blocked("host_rejected");
  const url = new URL(`/v3/accounts/${encodeURIComponent(input.accountId)}/orders`, input.host);
  if (!practiceExecutionEndpointAllowed("POST", url)) return blocked("endpoint_rejected");
  const built = buildPracticeMarketOrder({
    readiness: input.readiness,
    risk: input.risk,
    instrument: input.instrument,
    bid: input.bid,
    ask: input.ask,
    stopLossPrice: input.stopLossPrice,
    takeProfitPrice: input.takeProfitPrice,
    clientOrderId: input.clientOrderId,
    existingIntentKeys: input.submittedKeys,
  });
  if (!built.ok) return blocked(built.reason);
  const consumed = consumePracticeAuthorization(input.authorizationLedger, {
    nowMs: input.nowMs,
    halt: input.halt,
    binding: {
      idempotencyKey: input.clientOrderId,
      environment: "practice",
      instrument: "EUR_USD",
      direction: input.readiness.direction === "SELL" ? "SELL" : "BUY",
      units: built.payload.order.units,
      stopLossPrice: built.payload.order.stopLossOnFill.price,
      takeProfitPrice: built.payload.order.takeProfitOnFill.price,
      riskStatus: "checks_passed",
      tradeUnits: input.risk.tradeUnits ?? 0,
      riskAmount: input.risk.riskAmount ?? 0,
      estimatedMargin: input.risk.estimatedMargin ?? 0,
    },
  });
  if (consumed.reason !== "consumed_once") return blocked(consumed.reason);
  if (input.submittedKeys.includes(input.clientOrderId)) return blocked("duplicate_intent");
  input.submittedKeys.push(input.clientOrderId);
  const expectedUnits = Math.abs(input.risk.tradeUnits ?? 0);
  let response: { status: number; body: string } | { failure: "timeout" | "connection" };
  try {
    response = await input.transport({ method: "POST", url: url.toString(), body: JSON.stringify(built.payload), signal: new AbortController().signal });
  } catch {
    return { ...classifyPracticeExecutionOutcome({ httpStatus: null, body: null, failure: "connection", expectedUnits, expectedClientOrderId: input.clientOrderId }), transportCalls: 1 };
  }
  if ("failure" in response) {
    return { ...classifyPracticeExecutionOutcome({ httpStatus: null, body: null, failure: response.failure, expectedUnits, expectedClientOrderId: input.clientOrderId }), transportCalls: 1 };
  }
  let body: unknown = null;
  try {
    body = JSON.parse(response.body) as unknown;
  } catch {
    body = null;
  }
  return {
    ...classifyPracticeExecutionOutcome({ httpStatus: response.status, body, failure: "none", expectedUnits, expectedClientOrderId: input.clientOrderId }),
    transportCalls: 1,
  };
}

export async function readPracticeBrokerVerification(input: {
  transport: PracticeExecutionTransport;
  host: string;
  accountId: string;
  transactionId: string;
  orderId: string;
  tradeId: string;
  clientOrderId: string;
  expectedUnits: number;
  expectedDirection: "BUY" | "SELL";
  expectedStop: string;
  expectedTarget: string;
}): Promise<PracticeExecutionResult> {
  if (input.host !== PRACTICE_REST_ORIGIN) return blocked("host_rejected");
  const urls = [
    new URL(`/v3/accounts/${encodeURIComponent(input.accountId)}/transactions/${encodeURIComponent(input.transactionId)}`, input.host),
    new URL(`/v3/accounts/${encodeURIComponent(input.accountId)}/orders/${encodeURIComponent(input.orderId)}`, input.host),
    new URL(`/v3/accounts/${encodeURIComponent(input.accountId)}/trades/${encodeURIComponent(input.tradeId)}`, input.host),
    new URL(`/v3/accounts/${encodeURIComponent(input.accountId)}/positions/EUR_USD`, input.host),
  ];
  if (urls.some((url) => !practiceReconcileEndpointAllowed("GET", url))) return blocked("endpoint_rejected");
  const bodies: unknown[] = [];
  for (const url of urls) {
    let response: { status: number; body: string } | { failure: "timeout" | "connection" };
    try {
      response = await input.transport({ method: "GET", url: url.toString(), signal: new AbortController().signal });
    } catch {
      return { ...CLOSED, status: "EXECUTION_STATUS_UNKNOWN", reason: "connection", transportCalls: bodies.length + 1 };
    }
    if ("failure" in response || response.status !== 200) {
      return { ...CLOSED, status: "EXECUTION_STATUS_UNKNOWN", reason: "failure" in response ? response.failure : "http_rejected", transportCalls: bodies.length + 1 };
    }
    try {
      bodies.push(JSON.parse(response.body) as unknown);
    } catch {
      return { ...CLOSED, status: "EXECUTION_STATUS_UNKNOWN", reason: "invalid_response", transportCalls: bodies.length + 1 };
    }
  }
  const [transaction, order, trade, position] = bodies;
  const reconciled = reconcilePracticeBrokerState({
    clientOrderId: input.clientOrderId,
    expectedUnits: input.expectedUnits,
    expectedDirection: input.expectedDirection,
    expectedStop: input.expectedStop,
    expectedTarget: input.expectedTarget,
    transactionClientOrderId: textAt(transaction, ["transaction", "clientOrderID"]),
    orderState: textAt(order, ["order", "state"]),
    tradeUnits: numberAt(trade, ["trade", "currentUnits"]),
    tradePrice: textAt(trade, ["trade", "price"]),
    stopPrice: textAt(trade, ["trade", "stopLossOrder", "price"]),
    targetPrice: textAt(trade, ["trade", "takeProfitOrder", "price"]),
    positionUnits: numberAt(position, ["position", input.expectedDirection === "SELL" ? "short" : "long", "units"]),
    marginUsed: numberAt(position, ["position", "marginUsed"]),
  });
  return { ...CLOSED, status: reconciled.status, reason: reconciled.reason, transportCalls: 4 };
}

function blocked(reason: string): PracticeExecutionResult {
  return { ...CLOSED, status: "BLOCKED", reason, transportCalls: 0 };
}

function textAt(body: unknown, path: readonly string[]): string | null {
  let current: unknown = body;
  for (const key of path) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) return null;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === "string" ? current : null;
}

function numberAt(body: unknown, path: readonly string[]): number | null {
  let current: unknown = body;
  for (const key of path) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) return null;
    current = (current as Record<string, unknown>)[key];
  }
  if (typeof current === "number" && Number.isFinite(current)) return current;
  if (typeof current !== "string" || !/^-?\d+(?:\.\d+)?$/.test(current)) return null;
  const parsed = Number(current);
  return Number.isFinite(parsed) ? parsed : null;
}
