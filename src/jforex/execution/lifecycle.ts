import { assessBoundAuthorization, type BoundOrderParameters } from "./authorization.js";
import { explicitSlippageAccepted } from "./futureInterface.js";
import { planMockScenario, type MockScenario } from "./mockBroker.js";
import type { PreflightResult } from "../preflight.js";
import { DemoExecutionStore, type StoredIntent } from "./store.js";
import type { OrderState } from "./states.js";

export type MockSubmissionRequest = {
  parameters: BoundOrderParameters;
  preflight: PreflightResult;
  clientOrderId: string;
  idempotencyKey: string;
  nowMs: number;
  submitPending: boolean;
};

export function beginMockSubmission(store: DemoExecutionStore, request: MockSubmissionRequest):
  | { ok: true; status: "created" | "duplicate"; intent: StoredIntent; dukascopyExecution: false }
  | { ok: false; reason: string; dukascopyExecution: false } {
  if (request.preflight.orderAuthorized !== false || request.preflight.executionAvailable !== false || request.preflight.liveTrading !== false) {
    return { ok: false, reason: "preflight_must_stay_unauthorized", dukascopyExecution: false };
  }
  if (request.preflight.failedReasons.length > 0 || request.preflight.policyStatus !== "MARGIN_POLICY_PASS") {
    return { ok: false, reason: "preflight_not_clear", dukascopyExecution: false };
  }
  if (!explicitSlippageAccepted(request.parameters.slippagePips)) {
    return { ok: false, reason: "slippage_not_explicit", dukascopyExecution: false };
  }
  const existing = store.findByIdempotency(request.idempotencyKey);
  if (existing !== null) {
    return { ok: true, status: "duplicate", intent: existing, dukascopyExecution: false };
  }
  const blocking = store.blockingReason();
  if (blocking !== null) {
    return { ok: false, reason: blocking, dukascopyExecution: false };
  }
  const authorization = assessBoundAuthorization(request.parameters, request.nowMs);
  if (!authorization.ok) {
    return { ok: false, reason: authorization.reasons[0] ?? "authorization_rejected", dukascopyExecution: false };
  }
  const granted = store.grantAuthorization(request.parameters, request.nowMs);
  if (!granted.ok) {
    return { ok: false, reason: granted.reasons[0] ?? "authorization_rejected", dukascopyExecution: false };
  }
  const begun = store.beginIntent({
    authorizationId: granted.id,
    parameterHash: granted.hash,
    clientOrderId: request.clientOrderId,
    idempotencyKey: request.idempotencyKey,
    symbol: request.parameters.symbol,
    direction: request.parameters.direction,
    baseUnits: request.parameters.baseUnits,
    apiAmount: request.parameters.apiAmount,
    stopLossPrice: request.parameters.stopLossPrice,
    takeProfitPrice: request.parameters.takeProfitPrice,
    slippagePips: request.parameters.slippagePips,
    nowMs: request.nowMs,
    submitPending: request.submitPending,
  });
  if (begun.status === "blocked") {
    return { ok: false, reason: begun.reason, dukascopyExecution: false };
  }
  return { ok: true, status: begun.status, intent: begun.intent, dukascopyExecution: false };
}

export function applyMockScenario(store: DemoExecutionStore, intentId: string, scenario: MockScenario, fillPrice: number | null, nowMs: number):
  | { ok: true; state: OrderState; source: "MOCK"; dukascopyExecution: false; duplicateEvents: number; resubmitted: false }
  | { ok: false; reason: string; dukascopyExecution: false; resubmitted: false } {
  const intent = store.getIntent(intentId);
  if (intent === null) {
    return { ok: false, reason: "missing_intent", dukascopyExecution: false, resubmitted: false };
  }
  if (intent.state !== "SUBMISSION_PENDING") {
    return { ok: false, reason: "submission_not_pending", dukascopyExecution: false, resubmitted: false };
  }
  const plan = planMockScenario(scenario, { units: intent.baseUnits, fillPrice, eventSalt: intent.id });
  if (!plan.ok) {
    return { ok: false, reason: plan.reason, dukascopyExecution: false, resubmitted: false };
  }
  let duplicateEvents = 0;
  let state: OrderState = intent.state;
  for (const step of plan.steps) {
    const moved = store.transition(intentId, step.nextState, step.eventKey, step.eventType, "MOCK", step, nowMs);
    if (!moved.ok) {
      return { ok: false, reason: moved.reason, dukascopyExecution: false, resubmitted: false };
    }
    if (moved.duplicate) {
      duplicateEvents += 1;
    }
    state = moved.state;
    store.recordMockBrokerOrder({
      intentId,
      label: intent.brokerLabel,
      apiState: step.apiState,
      requestedAmount: intent.apiAmount,
      filledAmount: step.filledUnits,
      fillPrice: step.fillPrice,
      nowMs,
    });
    if (step.filledUnits !== null) {
      store.recordMockPosition(intent.brokerLabel, intentId, step.filledUnits, nowMs);
    }
  }
  return { ok: true, state, source: "MOCK", dukascopyExecution: false, duplicateEvents, resubmitted: false };
}

export function recoverUnresolvedSubmissions(store: DemoExecutionStore, nowMs: number): { moved: string[]; resubmitted: false } {
  const moved: string[] = [];
  for (const intent of store.listIntents()) {
    if (intent.state !== "SUBMISSION_PENDING") {
      continue;
    }
    const known = store.brokerOrders().some((order) => order.label === intent.brokerLabel);
    if (known) {
      continue;
    }
    const result = store.transition(
      intent.id,
      "SUBMISSION_UNKNOWN",
      `recover:${intent.id}`,
      "restart_recovery",
      "LOCAL",
      { resubmitted: false, dukascopyExecution: false },
      nowMs,
    );
    if (result.ok && !result.duplicate) {
      store.recordReconciliation(intent.id, "mismatch", "submission_unknown_after_restart", true, nowMs);
      moved.push(intent.id);
    }
  }
  return { moved, resubmitted: false };
}

export function rejectBlindRetry(store: DemoExecutionStore, intentId: string, nowMs: number): { ok: false; reason: "blind_retry_forbidden"; resubmitted: false } {
  const intent = store.getIntent(intentId);
  if (intent !== null && (intent.state === "SUBMISSION_UNKNOWN" || intent.state === "SUBMISSION_PENDING") && intent.submissionAttempts > 0) {
    store.recordReconciliation(intentId, "mismatch", "blind_retry_forbidden", true, nowMs);
  }
  return { ok: false, reason: "blind_retry_forbidden", resubmitted: false };
}

export function reconcileMockBook(store: DemoExecutionStore, brokerLabels: string[], nowMs: number): { status: "match" | "mismatch"; blocksNewEntries: boolean } {
  const localLabels = new Set(store.listIntents().map((intent) => intent.brokerLabel));
  const unmatchedBroker = brokerLabels.filter((label) => !localLabels.has(label));
  const localOpen = store.listIntents().filter((intent) => intent.state === "FILLED" || intent.state === "PARTIALLY_FILLED" || intent.state === "OPENED");
  const unmatchedLocal = localOpen.filter((intent) => !brokerLabels.includes(intent.brokerLabel));
  const mismatch = unmatchedBroker.length > 0 || unmatchedLocal.length > 0;
  store.recordReconciliation(
    unmatchedLocal[0]?.id ?? null,
    mismatch ? "mismatch" : "match",
    mismatch ? `unmatched_broker:${unmatchedBroker.join(",")};unmatched_local:${unmatchedLocal.map((intent) => intent.id).join(",")}` : "matched",
    mismatch,
    nowMs,
  );
  return { status: mismatch ? "mismatch" : "match", blocksNewEntries: mismatch };
}
