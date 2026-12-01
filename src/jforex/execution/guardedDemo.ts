import { createHash } from "node:crypto";
import { assessBoundAuthorization, orderParameterHash, requiredMarginScenario, type BoundOrderParameters } from "./authorization.js";
import { DEFAULT_EQUITY_MAX_AGE_MS } from "../demoProtocol.js";
import { validateDemoPreflight, type PreflightInput } from "../preflight.js";
import { applyMockScenario, rejectBlindRetry } from "./lifecycle.js";
import type { MockScenario } from "./mockBroker.js";
import { DemoExecutionStore } from "./store.js";
import { DEFAULT_MAX_RISK_PERCENT } from "../../risk/limits.js";

export const DEMO_EXECUTION_ENDPOINT = "http://platform.dukascopy.com/demo_3/jforex_3.jnlp";

export const GUARDED_EXECUTION_FLAGS = {
  executionAvailable: false,
  liveTradingEnabled: false,
  manualDemoExecutionEnabled: false,
} as const;

export type GuardedDemoRequest = PreflightInput & {
  endpoint: string;
  connectionState: string | null;
  emergencyHaltEnabled: boolean | null;
  unmatchedPosition: boolean | null;
  pendingOrderCount: number | null;
  filledOrderCount: number | null;
  parameters: BoundOrderParameters;
  authorizationId: string | null;
  clientOrderId: string;
  idempotencyKey: string;
  broker: "mock" | "dukascopy" | "live";
};

export type MockExecutionProvider = {
  kind: "mock";
  scenario: MockScenario;
  fillPrice: number | null;
  calls: number;
};

export type GuardedDemoResult = {
  ok: boolean;
  reason: string | null;
  authorizationId: string | null;
  state: string | null;
  executionAvailable: false;
  liveTradingEnabled: false;
  manualDemoExecutionEnabled: false;
  dukascopyCalled: false;
  clientSideProtection: false;
  mockCalls: number;
  resubmitted: false;
};

/** Translates a documented JForex message into an internal state. It does not submit. */
export function mapBrokerEvent(message: string, filledUnits: string | null, requestedUnits: string): { state: string; acceptance: boolean; clientSideProtection: false } {
  if (message === "CREATED") {
    return { state: "CREATED", acceptance: false, clientSideProtection: false };
  }
  if (message === "ORDER_SUBMIT_OK") {
    return { state: "ACKNOWLEDGED", acceptance: true, clientSideProtection: false };
  }
  if (message === "ORDER_SUBMIT_REJECTED" || message === "ORDER_FILL_REJECTED") {
    return { state: "REJECTED", acceptance: false, clientSideProtection: false };
  }
  if (message === "ORDER_FILL_OK") {
    const partial = filledUnits !== null && filledUnits !== requestedUnits;
    return { state: partial ? "PARTIALLY_FILLED" : "FILLED", acceptance: true, clientSideProtection: false };
  }
  if (message === "ORDER_CLOSE_OK") {
    return { state: "CLOSED", acceptance: true, clientSideProtection: false };
  }
  return { state: "RECONCILIATION_REQUIRED", acceptance: false, clientSideProtection: false };
}

export function bindingHash(request: GuardedDemoRequest): string {
  return createHash("sha256").update([
    orderParameterHash(request.parameters),
    request.endpoint,
    request.accountState ?? "",
    request.equity ?? "",
    request.equityObservedAt ?? "",
    request.usedMargin ?? "",
    String(request.global),
    String(request.emergencyHaltEnabled),
    request.connectionState ?? "",
    request.clientOrderId,
    request.idempotencyKey,
  ].join("|")).digest("hex");
}

export function assessGuardedDemo(request: GuardedDemoRequest): string | null {
  if (request.broker !== "mock") {
    return "real_broker_not_armed";
  }
  if (request.endpoint !== DEMO_EXECUTION_ENDPOINT) {
    return "endpoint_rejected";
  }
  if (request.accountType === "LIVE") {
    return "live_rejected";
  }
  if (request.accountType === "TEST") {
    return "test_rejected";
  }
  if (request.accountType !== "DEMO") {
    return "account_type_unverified";
  }
  if (request.global !== false) {
    return "global_account_rejected";
  }
  if (request.accountCurrency !== "CHF" || request.parameters.accountCurrency !== "CHF") {
    return "account_currency_mismatch";
  }
  if (request.accountState !== "OK") {
    return "account_state_rejected";
  }
  if (request.connected !== true || request.connectionState !== "connected") {
    return "broker_connection_unstable";
  }
  if (request.emergencyHaltEnabled !== false) {
    return "emergency_halt";
  }
  if (request.unmatchedPosition !== false || request.pendingOrderCount !== 0 || request.filledOrderCount !== 0) {
    return "unmatched_position";
  }
  if (request.clientOrderId.trim().length === 0 || request.idempotencyKey.trim().length === 0) {
    return "idempotency_key_missing";
  }
  if (
    request.requestedUnits !== "1000"
    || request.parameters.baseUnits !== "1000"
    || request.parameters.standardLots !== "0.01"
    || request.parameters.apiAmount !== "0.001"
    || request.parameters.symbol !== "EURUSD"
  ) {
    return "invalid_amount";
  }
  if (request.parameters.direction !== request.direction || request.direction === null) {
    return "direction_missing";
  }
  if (
    request.slippagePips === null
    || !Number.isFinite(request.slippagePips)
    || request.slippagePips < 0
    || request.parameters.slippagePips !== request.slippagePips
  ) {
    return "slippage_not_explicit";
  }
  if (
    request.commissionChfPerLotRoundTrip === null
    || !Number.isFinite(request.commissionChfPerLotRoundTrip)
    || request.commissionChfPerLotRoundTrip < 0
    || request.parameters.commissionChfPerLotRoundTrip !== request.commissionChfPerLotRoundTrip
  ) {
    return "commission_not_explicit";
  }
  if (request.riskPercent === null || !Number.isFinite(request.riskPercent) || request.riskPercent <= 0 || request.riskPercent > DEFAULT_MAX_RISK_PERCENT) {
    return "risk_percent_invalid";
  }
  const bound = assessBoundAuthorization(request.parameters, request.nowMs);
  if (!bound.ok) {
    return bound.reasons[0] ?? "authorization_rejected";
  }
  if (
    request.equity === null
    || !Number.isFinite(request.equity)
    || request.equity <= 0
    || request.equityObservedAt === null
    || !Number.isFinite(request.equityObservedAt)
    || request.equityObservedAt > request.nowMs
    || request.nowMs - request.equityObservedAt > DEFAULT_EQUITY_MAX_AGE_MS
  ) {
    return "stale_equity";
  }
  const preflight = validateDemoPreflight(request);
  if (preflight.orderAuthorized !== false || preflight.executionAvailable !== false || preflight.liveTrading !== false) {
    return "preflight_must_stay_unauthorized";
  }
  if (preflight.failedReasons.includes("utilization_above_policy")) {
    return "margin_above_policy";
  }
  if (preflight.policyStatus === "MARGIN_POLICY_NOT_APPROVED") {
    return "policy_not_approved";
  }
  if (preflight.policyStatus !== "MARGIN_POLICY_PASS" || preflight.failedReasons.length > 0) {
    return preflight.failedReasons[0] ?? "preflight_not_clear";
  }
  if (preflight.marginConfidence !== "estimated" || preflight.brokerVerifiedMargin !== false) {
    return "margin_not_estimated";
  }
  const required = requiredMarginScenario(request.parameters.holdingHorizon, request.parameters.weekendPermission);
  if (required === null || required !== request.parameters.marginScenario) {
    return "horizon_margin_inconsistent";
  }
  if (request.holdingHorizon === "intraday" && required !== "normal") {
    return "horizon_margin_inconsistent";
  }
  if ((request.holdingHorizon === "weekend" || request.holdingHorizon === "unknown") && required !== "weekend") {
    return "horizon_margin_inconsistent";
  }
  if (required === "weekend" && preflight.marginSource !== "ESTIMATED_WEEKEND_MARGIN") {
    return "weekend_margin_required";
  }
  if (required === "normal" && preflight.marginSource !== "ESTIMATED_NORMAL_MARGIN") {
    return "horizon_margin_inconsistent";
  }
  return null;
}

export function issueFirstOrderAuthorization(store: DemoExecutionStore, request: GuardedDemoRequest): GuardedDemoResult {
  if (store.emergencyHaltState() !== "separately_cleared") {
    return closed("emergency_halt", null, 0);
  }
  const reason = assessGuardedDemo(request);
  if (reason !== null) {
    return closed(reason, null, 0);
  }
  const granted = store.grantPrepared(
    bindingHash(request),
    JSON.stringify({ symbol: "EURUSD", units: "1000", direction: request.direction }),
    request.parameters.expiresAt,
    request.nowMs,
  );
  if (!granted.ok) {
    return closed(granted.reason, null, 0);
  }
  return { ...closed(null, null, 0), ok: true, authorizationId: granted.id };
}

export function runMockGuardedDemo(store: DemoExecutionStore, request: GuardedDemoRequest, provider: MockExecutionProvider): GuardedDemoResult {
  if (request.broker !== "mock" || provider.kind !== "mock") {
    return closed("real_broker_not_armed", null, provider.calls);
  }
  if (store.emergencyHaltState() !== "separately_cleared") {
    return closed("emergency_halt", null, provider.calls);
  }
  const reason = assessGuardedDemo(request);
  if (reason !== null) {
    return closed(reason, null, provider.calls);
  }
  if (request.authorizationId === null || request.authorizationId.trim().length === 0) {
    return closed("authorization_missing", null, provider.calls);
  }
  const begun = store.beginIntent({
    authorizationId: request.authorizationId,
    parameterHash: bindingHash(request),
    clientOrderId: request.clientOrderId,
    idempotencyKey: request.idempotencyKey,
    symbol: "EURUSD",
    direction: request.direction ?? "",
    baseUnits: "1000",
    apiAmount: "0.001",
    stopLossPrice: request.parameters.stopLossPrice,
    takeProfitPrice: request.parameters.takeProfitPrice,
    slippagePips: request.parameters.slippagePips,
    nowMs: request.nowMs,
    submitPending: true,
  });
  if (begun.status === "duplicate") {
    return closed("duplicate_submission", begun.intent.state, provider.calls);
  }
  if (begun.status === "blocked") {
    return closed(begun.reason, null, provider.calls);
  }
  provider.calls += 1;
  const applied = applyMockScenario(store, begun.intent.id, provider.scenario, provider.fillPrice, request.nowMs);
  if (provider.scenario === "timeout" || provider.scenario === "disconnect") {
    rejectBlindRetry(store, begun.intent.id, request.nowMs);
  }
  if (!applied.ok) {
    return closed(applied.reason, begun.intent.state, provider.calls);
  }
  return {
    ...closed(null, applied.state, provider.calls),
    ok: true,
    authorizationId: request.authorizationId,
  };
}

function closed(reason: string | null, state: string | null, mockCalls: number): GuardedDemoResult {
  return {
    ok: false,
    reason,
    authorizationId: null,
    state,
    executionAvailable: GUARDED_EXECUTION_FLAGS.executionAvailable,
    liveTradingEnabled: GUARDED_EXECUTION_FLAGS.liveTradingEnabled,
    manualDemoExecutionEnabled: GUARDED_EXECUTION_FLAGS.manualDemoExecutionEnabled,
    dukascopyCalled: false,
    clientSideProtection: false,
    mockCalls,
    resubmitted: false,
  };
}
