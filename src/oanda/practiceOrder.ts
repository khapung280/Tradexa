import { PRACTICE_REST_ORIGIN } from "./marketData.js";
import type { PracticeOrderReadiness } from "./orderReadiness.js";
import type { EurUsdInstrumentMetadata } from "./practiceRead.js";
import type { PracticeRiskAssessment } from "./practiceRisk.js";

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

export type PracticeMarketOrderPayload = {
  readonly order: {
    readonly type: "MARKET";
    readonly instrument: "EUR_USD";
    readonly units: string;
    readonly timeInForce: "FOK";
    readonly positionFill: "DEFAULT";
    readonly stopLossOnFill: { readonly price: string; readonly timeInForce: "GTC" };
    readonly takeProfitOnFill: { readonly price: string; readonly timeInForce: "GTC" };
    readonly clientExtensions: { readonly id: string };
  };
};

export type PracticeExecutionStatus =
  | "ORDER_REJECTED"
  | "ORDER_CREATED_NOT_FILLED"
  | "PARTIAL_FILL_REQUIRES_RECONCILIATION"
  | "FULL_FILL_REQUIRES_VERIFICATION"
  | "BROKER_FIELDS_MATCH"
  | "EXECUTION_STATUS_UNKNOWN";

/** True only for the practice REST host. This does not allow an order POST. */
export function practiceOrderHostAllowed(origin: string): boolean {
  return origin === PRACTICE_REST_ORIGIN;
}

/**
 * Builds a practice market-order body. It does not send the body.
 * Direction comes from the confirmed readiness result, not from market intelligence.
 */
export function buildPracticeMarketOrder(input: {
  readiness: PracticeOrderReadiness;
  risk: PracticeRiskAssessment;
  instrument: EurUsdInstrumentMetadata;
  bid: number;
  ask: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  clientOrderId: string;
  existingIntentKeys: readonly string[];
}): typeof CLOSED & ({ readonly ok: true; readonly payload: PracticeMarketOrderPayload } | { readonly ok: false; readonly reason: string }) {
  if (!practiceOrderHostAllowed(PRACTICE_REST_ORIGIN)) return refused("host_rejected");
  if (input.readiness.intentStatus !== "READY_FOR_MANUAL_REVIEW") return refused(input.readiness.intentStatus === "NO_CANDIDATE" ? "no_candidate" : "candidate_rejected");
  if (input.readiness.evidenceStatus !== "EVIDENCE_VALID") return refused("invalid_evidence");
  if (input.readiness.direction !== "BUY" && input.readiness.direction !== "SELL") return refused("invalid_direction");
  if (input.risk.status !== "checks_passed" || input.risk.tradeUnits === null || !(input.risk.tradeUnits > 0)) return refused("risk_not_passed");
  if (!clientIdAllowed(input.clientOrderId)) return refused("invalid_client_order_id");
  if (input.existingIntentKeys.includes(input.clientOrderId)) return refused("duplicate_intent");
  if (input.instrument.name !== "EUR_USD") return refused("unexpected_instrument");
  if (!onGrid(input.bid, input.instrument.displayPrecision) || !onGrid(input.ask, input.instrument.displayPrecision) || !(input.ask >= input.bid)) return refused("invalid_quote");
  if (!onGrid(input.stopLossPrice, input.instrument.displayPrecision) || !onGrid(input.takeProfitPrice, input.instrument.displayPrecision)) return refused("missing_stop_or_target");
  if (input.readiness.direction === "BUY" && !(input.stopLossPrice < input.ask && input.takeProfitPrice > input.ask)) return refused("stop_or_target_direction");
  if (input.readiness.direction === "SELL" && !(input.stopLossPrice > input.bid && input.takeProfitPrice < input.bid)) return refused("stop_or_target_direction");
  const units = formatUnits(input.risk.tradeUnits, input.instrument.tradeUnitsPrecision, input.readiness.direction);
  if (units === null || Math.abs(input.risk.tradeUnits) < input.instrument.minimumTradeSize) return refused("invalid_units");
  if (input.instrument.maximumOrderUnits.available && Math.abs(input.risk.tradeUnits) > input.instrument.maximumOrderUnits.value) return refused("invalid_units");
  return {
    ...CLOSED,
    ok: true,
    payload: {
      order: {
        type: "MARKET",
        instrument: "EUR_USD",
        units,
        timeInForce: "FOK",
        positionFill: "DEFAULT",
        stopLossOnFill: { price: input.stopLossPrice.toFixed(input.instrument.displayPrecision), timeInForce: "GTC" },
        takeProfitOnFill: { price: input.takeProfitPrice.toFixed(input.instrument.displayPrecision), timeInForce: "GTC" },
        clientExtensions: { id: input.clientOrderId },
      },
    },
  };
}

/** Classifies a broker result. HTTP success is not a completed fill, and an unknown result is not retried. */
export function classifyPracticeExecutionOutcome(input: {
  httpStatus: number | null;
  body: unknown;
  failure: "none" | "timeout" | "connection";
  expectedUnits: number;
  expectedClientOrderId: string;
}): typeof CLOSED & { readonly status: PracticeExecutionStatus; readonly reason: string } {
  if (input.failure === "timeout" || input.failure === "connection") {
    return outcome("EXECUTION_STATUS_UNKNOWN", input.failure);
  }
  if (input.httpStatus === null) return outcome("EXECUTION_STATUS_UNKNOWN", "missing_http_status");
  if (input.httpStatus >= 400 && input.httpStatus < 500) return outcome("ORDER_REJECTED", safeErrorCode(input.body) ?? "http_4xx");
  if (input.httpStatus >= 500) return outcome("EXECUTION_STATUS_UNKNOWN", "http_5xx");
  if (input.httpStatus < 200 || input.httpStatus >= 300) return outcome("EXECUTION_STATUS_UNKNOWN", "unexpected_http_status");
  const fill = fillView(input.body);
  if (fill === null) return outcome("EXECUTION_STATUS_UNKNOWN", "missing_fill");
  if (fill.clientOrderId !== input.expectedClientOrderId) return outcome("EXECUTION_STATUS_UNKNOWN", "client_order_mismatch");
  if (!fill.stopAttached || !fill.targetAttached) return outcome("EXECUTION_STATUS_UNKNOWN", "protection_missing");
  if (fill.filledUnits <= 0) return outcome("ORDER_CREATED_NOT_FILLED", "not_filled");
  if (fill.filledUnits < input.expectedUnits) return outcome("PARTIAL_FILL_REQUIRES_RECONCILIATION", "partial_fill");
  if (fill.filledUnits === input.expectedUnits && fill.tradeOpened) return outcome("FULL_FILL_REQUIRES_VERIFICATION", "awaiting_broker_verification");
  return outcome("EXECUTION_STATUS_UNKNOWN", "fill_conflict");
}

/** Compares later practice GET payloads with the original intent. Conflicts stay unknown. */
export function reconcilePracticeBrokerState(input: {
  clientOrderId: string;
  expectedUnits: number;
  expectedDirection: "BUY" | "SELL";
  expectedStop: string;
  expectedTarget: string;
  transactionClientOrderId: string | null;
  orderState: string | null;
  tradeUnits: number | null;
  tradePrice: string | null;
  stopPrice: string | null;
  targetPrice: string | null;
  positionUnits: number | null;
  marginUsed: number | null;
}): typeof CLOSED & { readonly status: "BROKER_FIELDS_MATCH" | "EXECUTION_STATUS_UNKNOWN"; readonly reason: string } {
  const signed = input.expectedDirection === "SELL" ? -input.expectedUnits : input.expectedUnits;
  const conflicts = [
    input.transactionClientOrderId !== input.clientOrderId,
    input.orderState !== "FILLED",
    input.tradeUnits !== signed,
    input.tradePrice === null,
    input.stopPrice !== input.expectedStop,
    input.targetPrice !== input.expectedTarget,
    input.positionUnits !== signed,
    input.marginUsed === null || !Number.isFinite(input.marginUsed) || input.marginUsed < 0,
  ];
  if (conflicts.some(Boolean)) return { ...CLOSED, status: "EXECUTION_STATUS_UNKNOWN", reason: "broker_verification_incomplete" };
  return { ...CLOSED, status: "BROKER_FIELDS_MATCH", reason: "broker_fields_match" };
}

function refused(reason: string): typeof CLOSED & { ok: false; reason: string } {
  return { ...CLOSED, ok: false, reason };
}

function outcome(status: PracticeExecutionStatus, reason: string): typeof CLOSED & { status: PracticeExecutionStatus; reason: string } {
  return { ...CLOSED, status, reason };
}

function clientIdAllowed(value: string): boolean {
  return /^[A-Za-z0-9_-]{8,64}$/.test(value);
}

function onGrid(price: number, displayPrecision: number): boolean {
  if (!Number.isFinite(price) || !Number.isInteger(displayPrecision) || displayPrecision < 0 || displayPrecision > 8) return false;
  const factor = 10 ** displayPrecision;
  return Math.abs(price * factor - Math.round(price * factor)) < 1e-6;
}

function formatUnits(units: number, precision: number, direction: "BUY" | "SELL"): string | null {
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) return null;
  const factor = 10 ** precision;
  const scaled = Math.abs(units) * factor;
  if (!Number.isFinite(scaled) || Math.abs(scaled - Math.round(scaled)) > 1e-6) return null;
  const absolute = Math.round(scaled) / factor;
  const signed = direction === "SELL" ? -absolute : absolute;
  return signed.toFixed(precision);
}

function fillView(body: unknown): { clientOrderId: string | null; filledUnits: number; tradeOpened: boolean; stopAttached: boolean; targetAttached: boolean } | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const fill = record.orderFillTransaction;
  if (fill === null || fill === undefined) {
    return record.orderCreateTransaction !== undefined
      ? { clientOrderId: clientId(record.orderCreateTransaction), filledUnits: 0, tradeOpened: false, stopAttached: false, targetAttached: false }
      : null;
  }
  if (typeof fill !== "object" || Array.isArray(fill)) return null;
  const filled = fill as Record<string, unknown>;
  const opened = filled.tradeOpened;
  const openedUnits = opened !== null && typeof opened === "object" && !Array.isArray(opened) ? numberField((opened as Record<string, unknown>).units) : null;
  const units = numberField(filled.units);
  return {
    clientOrderId: clientId(filled),
    filledUnits: Math.abs(openedUnits ?? units ?? 0),
    tradeOpened: openedUnits !== null,
    stopAttached: priceAttached(filled.stopLossOnFill) || priceAttached(record.stopLossOnFill),
    targetAttached: priceAttached(filled.takeProfitOnFill) || priceAttached(record.takeProfitOnFill),
  };
}

function clientId(value: unknown): string | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const id = (value as Record<string, unknown>).clientOrderID;
  return typeof id === "string" ? id : null;
}

function numberField(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function priceAttached(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value) && typeof (value as Record<string, unknown>).price === "string";
}

function safeErrorCode(body: unknown): string | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const code = (body as Record<string, unknown>).errorCode;
  return typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code) ? code : null;
}
