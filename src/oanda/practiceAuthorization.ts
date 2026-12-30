import type { PracticeOrderReadiness } from "./orderReadiness.js";
import type { PracticeRiskAssessment } from "./practiceRisk.js";

const MAX_TTL_MS = 15 * 60_000;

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
  transportInvoked: false as const,
};

export type PracticeAuthorizationState =
  | "AWAITING_EXPLICIT_AUTHORIZATION"
  | "AUTHORIZED_ONCE"
  | "AUTHORIZATION_EXPIRED"
  | "AUTHORIZATION_CONSUMED"
  | "AUTHORIZATION_REJECTED";

export type PracticeIntentBinding = {
  readonly idempotencyKey: string;
  readonly environment: "practice";
  readonly instrument: "EUR_USD";
  readonly direction: "BUY" | "SELL";
  readonly units: string;
  readonly stopLossPrice: string;
  readonly takeProfitPrice: string;
  readonly riskStatus: "checks_passed";
  readonly tradeUnits: number;
  readonly riskAmount: number;
  readonly estimatedMargin: number;
};

export type PracticeAuthorizationRecord = {
  state: "AUTHORIZED_ONCE" | "AUTHORIZATION_CONSUMED";
  readonly binding: PracticeIntentBinding;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
};

export type PracticeAuthorizationLedger = {
  records: PracticeAuthorizationRecord[];
};

type AuthorizationResult = typeof CLOSED & {
  readonly state: PracticeAuthorizationState;
  readonly reason: string;
};

/** Missing or unrecognized halt state stays closed. A clear halt does not approve an order. */
export function interpretEmergencyHalt(value: unknown): "fail_closed" | "separately_cleared" {
  if (value === "separately_cleared" || value === "separately_authorized_clear") return "separately_cleared";
  return "fail_closed";
}

export function approvePracticeIntent(
  ledger: PracticeAuthorizationLedger,
  input: {
    humanApproved: boolean;
    nowMs: number;
    ttlMs: number;
    readiness: PracticeOrderReadiness;
    risk: PracticeRiskAssessment;
    environment: string;
    instrument: string;
    units: string;
    stopLossPrice: string;
    takeProfitPrice: string;
    idempotencyKey: string;
  },
): AuthorizationResult {
  if (isJforexAuthorization(input)) return rejected("jforex_authorization_rejected");
  if (input.humanApproved !== true) return rejected("human_approval_required");
  if (!Number.isInteger(input.ttlMs) || input.ttlMs <= 0 || input.ttlMs > MAX_TTL_MS) return rejected("invalid_expiry");
  if (input.readiness.intentStatus !== "READY_FOR_MANUAL_REVIEW" || input.readiness.evidenceStatus !== "EVIDENCE_VALID") return rejected("intent_not_ready");
  if (input.readiness.direction !== "BUY" && input.readiness.direction !== "SELL") return rejected("invalid_direction");
  if (input.risk.status !== "checks_passed" || input.risk.tradeUnits === null || input.risk.riskAmount === null || input.risk.estimatedMargin === null) {
    return rejected("risk_not_passed");
  }
  if (input.environment !== "practice") return rejected("wrong_environment");
  if (input.instrument !== "EUR_USD") return rejected("wrong_instrument");
  if (input.idempotencyKey.trim().length === 0) return rejected("invalid_intent_key");
  const binding: PracticeIntentBinding = {
    idempotencyKey: input.idempotencyKey,
    environment: "practice",
    instrument: "EUR_USD",
    direction: input.readiness.direction,
    units: input.units,
    stopLossPrice: input.stopLossPrice,
    takeProfitPrice: input.takeProfitPrice,
    riskStatus: "checks_passed",
    tradeUnits: input.risk.tradeUnits,
    riskAmount: input.risk.riskAmount,
    estimatedMargin: input.risk.estimatedMargin,
  };
  if (!bindingMatchesReadiness(binding, input.readiness, input.risk)) return rejected("binding_mismatch");
  const existing = ledger.records.find((record) => record.binding.idempotencyKey === binding.idempotencyKey);
  if (existing !== undefined) return rejected(existing.state === "AUTHORIZATION_CONSUMED" ? "authorization_consumed" : "repeated_approval");
  ledger.records.push({
    state: "AUTHORIZED_ONCE",
    binding,
    createdAtMs: input.nowMs,
    expiresAtMs: input.nowMs + input.ttlMs,
  });
  return { ...CLOSED, state: "AUTHORIZED_ONCE", reason: "authorized_once" };
}

export function consumePracticeAuthorization(
  ledger: PracticeAuthorizationLedger,
  input: {
    nowMs: number;
    halt: unknown;
    binding: PracticeIntentBinding;
  },
): AuthorizationResult {
  if (isJforexAuthorization(input) || isJforexAuthorization(input.binding)) return rejected("jforex_authorization_rejected");
  if (interpretEmergencyHalt(input.halt) !== "separately_cleared") return rejected("emergency_halt");
  const record = ledger.records.find((item) => item.binding.idempotencyKey === input.binding.idempotencyKey);
  if (record === undefined) return rejected("authorization_missing");
  if (record.state === "AUTHORIZATION_CONSUMED") return { ...CLOSED, state: "AUTHORIZATION_CONSUMED", reason: "duplicate_consumption" };
  if (input.nowMs >= record.expiresAtMs) return { ...CLOSED, state: "AUTHORIZATION_EXPIRED", reason: "authorization_expired" };
  if (!sameBinding(record.binding, input.binding)) return rejected("binding_mismatch");
  record.state = "AUTHORIZATION_CONSUMED";
  return { ...CLOSED, state: "AUTHORIZATION_CONSUMED", reason: "consumed_once" };
}

function bindingMatchesReadiness(binding: PracticeIntentBinding, readiness: PracticeOrderReadiness, risk: PracticeRiskAssessment): boolean {
  return binding.direction === readiness.direction
    && binding.tradeUnits === risk.tradeUnits
    && binding.riskAmount === risk.riskAmount
    && binding.estimatedMargin === risk.estimatedMargin
    && binding.units === signedUnits(binding.tradeUnits, binding.direction);
}

function sameBinding(left: PracticeIntentBinding, right: PracticeIntentBinding): boolean {
  return left.idempotencyKey === right.idempotencyKey
    && left.environment === right.environment
    && left.instrument === right.instrument
    && left.direction === right.direction
    && left.units === right.units
    && left.stopLossPrice === right.stopLossPrice
    && left.takeProfitPrice === right.takeProfitPrice
    && left.riskStatus === right.riskStatus
    && left.tradeUnits === right.tradeUnits
    && left.riskAmount === right.riskAmount
    && left.estimatedMargin === right.estimatedMargin;
}

function signedUnits(units: number, direction: "BUY" | "SELL"): string {
  const absolute = Math.abs(units).toFixed(0);
  return direction === "SELL" ? `-${absolute}` : absolute;
}

function rejected(reason: string): AuthorizationResult {
  return { ...CLOSED, state: "AUTHORIZATION_REJECTED", reason };
}

function isJforexAuthorization(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return "nonceHash" in record || record.mode === "manual" || record.jforex === true;
}
