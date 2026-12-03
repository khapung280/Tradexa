import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readDemoCandleStore } from "./demoCandleStore.js";
import { SUPERVISOR_HOLD_NAME } from "./demoCollectionSchedule.js";
import type { CollectorSighting } from "./demoCollectionSupervisor.js";

export const RESUME_REQUEST_FILE = "resume-request.json";
export const RESUME_AUDIT_FILE = "resume-audit.jsonl";
export const RESUME_TTL_MS = 15 * 60 * 1000;
const RESUME_MESSAGE = "Resume request submitted. Awaiting Supervisor verification.";

export type ResumeState = "pending" | "consumed" | "refused" | "expired";

export type ResumeRequest = {
  v: 1;
  requestId: string;
  requestedAt: string;
  expiresAt: string;
  operator: "authenticated-dashboard-operator";
  source: "TAILSCALE_ANDROID";
  expectedRunId: string | null;
  observedCollectorStatus: string;
  action: "RESUME_EXISTING_DEMO_COLLECTOR";
  state: ResumeState;
  decision: string | null;
  resultRunId: string | null;
  connection: string | null;
  processedAt: string | null;
  ordersEnabled: false;
  orderAuthorized: false;
  executionAvailable: false;
  manualDemoExecutionEnabled: false;
  liveTradingEnabled: false;
};

export type RecoveryState =
  | "COLLECTOR_RUNNING"
  | "COLLECTOR_STOPPED"
  | "REQUEST_SUBMITTED"
  | "WAITING_FOR_SUPERVISOR"
  | "RECOVERY_CHECKING"
  | "STARTING_DEMO_COLLECTOR"
  | "COLLECTING_WARMUP"
  | "RECOVERY_REFUSED"
  | "REQUEST_EXPIRED"
  | "RECOVERY_FAILED"
  | "OWNERSHIP_UNCERTAIN";

export function readResumeRequest(outputRoot: string): ResumeRequest | null {
  try {
    return parseResume(JSON.parse(readFileSync(join(outputRoot, RESUME_REQUEST_FILE), "utf8")));
  } catch {
    return null;
  }
}

export function submitResumeRequest(outputRoot: string, input: {
  nowMs: number;
  expectedRunId: string | null;
  observedCollectorStatus: string;
}): { ok: true; idempotent: boolean; request: ResumeRequest; message: string } | { ok: false; reason: string } {
  const current = readResumeRequest(outputRoot);
  if (current?.state === "pending") {
    if (Date.parse(current.expiresAt) <= input.nowMs) {
      persist(outputRoot, { ...current, state: "expired", decision: "request_expired", processedAt: new Date(input.nowMs).toISOString() }, "expired");
    } else {
      return { ok: true, idempotent: true, request: current, message: RESUME_MESSAGE };
    }
  }
  const requestedAt = new Date(input.nowMs).toISOString();
  const request: ResumeRequest = {
    v: 1,
    requestId: randomUUID(),
    requestedAt,
    expiresAt: new Date(input.nowMs + RESUME_TTL_MS).toISOString(),
    operator: "authenticated-dashboard-operator",
    source: "TAILSCALE_ANDROID",
    expectedRunId: input.expectedRunId,
    observedCollectorStatus: input.observedCollectorStatus,
    action: "RESUME_EXISTING_DEMO_COLLECTOR",
    state: "pending",
    decision: null,
    resultRunId: null,
    connection: null,
    processedAt: null,
    ordersEnabled: false,
    orderAuthorized: false,
    executionAvailable: false,
    manualDemoExecutionEnabled: false,
    liveTradingEnabled: false,
  };
  persist(outputRoot, request, "submitted");
  return { ok: true, idempotent: false, request, message: RESUME_MESSAGE };
}

export function evaluateResumeRequest(request: ResumeRequest, input: {
  nowMs: number;
  holdActive: boolean;
  sightings: CollectorSighting[] | "unknown";
  selfPid: number;
  lock: "absent" | "stale" | "live" | "unverified";
  identityReady: boolean;
}): { proceed: true } | { proceed: false; state: ResumeState; alert: string } {
  if (!flagsDisarmed(request) || request.action !== "RESUME_EXISTING_DEMO_COLLECTOR" || request.source !== "TAILSCALE_ANDROID") {
    return { proceed: false, state: "refused", alert: "resume_request_refused" };
  }
  if (Date.parse(request.expiresAt) <= input.nowMs) {
    return { proceed: false, state: "expired", alert: "resume_request_expired" };
  }
  if (request.state !== "pending") {
    return { proceed: false, state: request.state, alert: "resume_request_already_processed" };
  }
  if (!input.identityReady) {
    return { proceed: false, state: "refused", alert: "demo_identity_unverified" };
  }
  if (input.holdActive) {
    return { proceed: false, state: "refused", alert: "supervisor_hold_active" };
  }
  if (input.sightings === "unknown") {
    return { proceed: false, state: "refused", alert: "collector_probe_unverified" };
  }
  const others = input.sightings.filter((sighting) => sighting.pid !== input.selfPid);
  const adapter = others.some((sighting) => sighting.command.includes("com.tradexa.jforexdemo.DemoAdapterMain"));
  const collector = others.some((sighting) => sighting.command.includes("demo-collection-20261130.ts"));
  const supervisor = others.some((sighting) => sighting.command.includes("demo-collection-supervisor.ts"));
  if (supervisor) {
    return { proceed: false, state: "refused", alert: "supervisor_already_running" };
  }
  if (adapter && !collector) {
    return { proceed: false, state: "refused", alert: "collector_ownership_uncertain" };
  }
  if (adapter || collector) {
    return { proceed: false, state: "refused", alert: "collector_already_running" };
  }
  if (input.lock === "live") {
    return { proceed: false, state: "refused", alert: "duplicate_collector" };
  }
  if (input.lock === "unverified") {
    return { proceed: false, state: "refused", alert: "lock_unverified" };
  }
  return { proceed: true };
}

/** No request file means the scheduled supervisor keeps its existing behavior. */
export function settleResumeRequest(outputRoot: string, input: {
  nowMs: number;
  holdActive: boolean;
  sightings: CollectorSighting[] | "unknown";
  selfPid: number;
  lock: "absent" | "stale" | "live" | "unverified";
  identityReady: boolean;
}): { blocked: false; consumed: boolean } | { blocked: true; alert: string } {
  const current = readResumeRequest(outputRoot);
  if (current === null || current.state !== "pending") {
    return { blocked: false, consumed: false };
  }
  const decision = evaluateResumeRequest(current, input);
  if (!decision.proceed) {
    persist(outputRoot, {
      ...current,
      state: decision.state,
      decision: decision.alert,
      processedAt: new Date(input.nowMs).toISOString(),
    }, decision.alert);
    return { blocked: true, alert: decision.alert };
  }
  persist(outputRoot, {
    ...current,
    state: "consumed",
    decision: "accepted",
    processedAt: new Date(input.nowMs).toISOString(),
  }, "accepted");
  return { blocked: false, consumed: true };
}

export function noteResumeOutcome(outputRoot: string, input: { nowMs: number; decision: string; resultRunId: string | null; connection: string | null; failed: boolean }): void {
  const current = readResumeRequest(outputRoot);
  if (current === null) {
    return;
  }
  persist(outputRoot, {
    ...current,
    state: input.failed ? "refused" : current.state,
    decision: input.decision,
    resultRunId: input.resultRunId,
    connection: input.connection,
    processedAt: new Date(input.nowMs).toISOString(),
  }, input.failed ? "recovery_failed" : "recovery_recorded");
}

export function observeCollectorControl(input: {
  nowMs: number;
  outputRoot: string;
  storePath: string;
  sightings: CollectorSighting[] | "unknown";
  health: string;
  runId: string | null;
  heartbeatAt: string | null;
  h1EpochId: string | null;
  h4EpochId: string | null;
  h1AcceptedAt: string | null;
  h4AcceptedAt: string | null;
  continuityStatus: string | null;
}) {
  const sightings = input.sightings;
  const collectorProcess = sightings === "unknown" ? "unknown" as const : sightings.some((sighting) => sighting.command.includes("demo-collection-20261130.ts")) ? "alive" as const : "stopped" as const;
  const brokerProcess = sightings === "unknown" ? "unknown" as const : sightings.some((sighting) => sighting.command.includes("com.tradexa.jforexdemo.DemoAdapterMain")) ? "alive" as const : "stopped" as const;
  const supervisorProcess = sightings === "unknown" ? "unknown" as const : sightings.some((sighting) => sighting.command.includes("demo-collection-supervisor.ts")) ? "alive" as const : "stopped" as const;
  const store = readDemoCandleStore(input.storePath);
  const identityReady = store.status !== "corrupt" && !(store.status === "ok" && new Set(store.records.map((record) => record.accountFingerprint)).size > 1);
  return describeCollectorControl({
    nowMs: input.nowMs,
    request: readResumeRequest(input.outputRoot),
    collectorProcess,
    brokerProcess,
    supervisorProcess,
    holdActive: existsSync(join(input.outputRoot, SUPERVISOR_HOLD_NAME)),
    health: input.health,
    runId: input.runId,
    heartbeatAt: input.heartbeatAt,
    h1EpochId: input.h1EpochId,
    h4EpochId: input.h4EpochId,
    h1AcceptedAt: input.h1AcceptedAt,
    h4AcceptedAt: input.h4AcceptedAt,
    continuityStatus: input.continuityStatus,
    identityReady,
  });
}

export function describeCollectorControl(input: {
  nowMs: number;
  request: ResumeRequest | null;
  collectorProcess: "alive" | "stopped" | "unknown";
  brokerProcess: "alive" | "stopped" | "unknown";
  supervisorProcess: "alive" | "stopped" | "unknown";
  holdActive: boolean;
  health: string;
  runId: string | null;
  heartbeatAt: string | null;
  h1EpochId: string | null;
  h4EpochId: string | null;
  h1AcceptedAt: string | null;
  h4AcceptedAt: string | null;
  continuityStatus: string | null;
  identityReady: boolean;
}): {
  state: RecoveryState;
  disabledReason: string | null;
  request: ResumeRequest | null;
  epochInterrupted: boolean;
  ordersEnabled: false;
} {
  const expired = input.request?.state === "pending" && Date.parse(input.request.expiresAt) <= input.nowMs;
  const ownershipUncertain = input.collectorProcess === "unknown" || input.brokerProcess === "unknown" || (input.brokerProcess === "alive" && input.collectorProcess !== "alive");
  let state: RecoveryState = input.collectorProcess === "alive" ? "COLLECTOR_RUNNING" : input.collectorProcess === "stopped" ? "COLLECTOR_STOPPED" : "OWNERSHIP_UNCERTAIN";
  if (ownershipUncertain) state = "OWNERSHIP_UNCERTAIN";
  else if (expired || input.request?.state === "expired") state = "REQUEST_EXPIRED";
  else if (input.request?.state === "pending") state = "WAITING_FOR_SUPERVISOR";
  else if (input.request?.state === "refused") state = input.request.decision === "collector_ownership_uncertain" ? "OWNERSHIP_UNCERTAIN" : "RECOVERY_REFUSED";
  else if (input.request?.decision === "recovery_failed") state = "RECOVERY_FAILED";
  else if (input.request?.state === "consumed" && input.collectorProcess === "alive" && (input.health === "COLLECTING" || input.health === "CONNECTED") && input.heartbeatAt !== null) state = "COLLECTING_WARMUP";
  else if (input.request?.state === "consumed" && input.collectorProcess !== "alive") state = "STARTING_DEMO_COLLECTOR";
  const disabledReason = ownershipUncertain
    ? "Process ownership is uncertain. Resume is unavailable."
    : input.collectorProcess === "alive"
      ? "A collector process is already running."
      : input.supervisorProcess === "alive"
        ? "A supervisor run is already in progress."
        : input.holdActive
          ? "A supervisor safety hold is active."
          : input.request?.state === "pending" && !expired
            ? "A resume request is already pending."
            : !input.identityReady
              ? "DEMO identity verification is unavailable."
              : null;
  return {
    state,
    disabledReason,
    request: input.request,
    epochInterrupted: (input.continuityStatus ?? "").includes("gap") || input.health === "CONTINUITY_FAILURE",
    ordersEnabled: false,
  };
}

function persist(outputRoot: string, request: ResumeRequest, event: string): void {
  mkdirSync(outputRoot, { recursive: true });
  const path = join(outputRoot, RESUME_REQUEST_FILE);
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(request)}\n`);
  renameSync(temporary, path);
  appendFileSync(join(outputRoot, RESUME_AUDIT_FILE), `${JSON.stringify({
    at: request.processedAt ?? request.requestedAt,
    event,
    requestId: request.requestId,
    operator: request.operator,
    source: request.source,
    observedCollectorStatus: request.observedCollectorStatus,
    decision: request.decision,
    resultRunId: request.resultRunId,
    connection: request.connection,
    ordersEnabled: false,
  })}\n`);
}

function parseResume(value: unknown): ResumeRequest | null {
  if (value === null || typeof value !== "object") return null;
  const record = value as Partial<ResumeRequest>;
  if (record.v !== 1 || record.action !== "RESUME_EXISTING_DEMO_COLLECTOR" || record.source !== "TAILSCALE_ANDROID") return null;
  if (record.operator !== "authenticated-dashboard-operator" || typeof record.requestId !== "string") return null;
  if (typeof record.requestedAt !== "string" || typeof record.expiresAt !== "string") return null;
  if (record.state !== "pending" && record.state !== "consumed" && record.state !== "refused" && record.state !== "expired") return null;
  if (!flagsDisarmed(record)) return null;
  return {
    v: 1,
    requestId: record.requestId,
    requestedAt: record.requestedAt,
    expiresAt: record.expiresAt,
    operator: "authenticated-dashboard-operator",
    source: "TAILSCALE_ANDROID",
    expectedRunId: typeof record.expectedRunId === "string" ? record.expectedRunId : null,
    observedCollectorStatus: typeof record.observedCollectorStatus === "string" ? record.observedCollectorStatus : "COLLECTOR_STOPPED",
    action: "RESUME_EXISTING_DEMO_COLLECTOR",
    state: record.state,
    decision: typeof record.decision === "string" ? record.decision : null,
    resultRunId: typeof record.resultRunId === "string" ? record.resultRunId : null,
    connection: typeof record.connection === "string" ? record.connection : null,
    processedAt: typeof record.processedAt === "string" ? record.processedAt : null,
    ordersEnabled: false,
    orderAuthorized: false,
    executionAvailable: false,
    manualDemoExecutionEnabled: false,
    liveTradingEnabled: false,
  };
}

function flagsDisarmed(record: Partial<ResumeRequest>): boolean {
  return record.ordersEnabled === false
    && record.orderAuthorized === false
    && record.executionAvailable === false
    && record.manualDemoExecutionEnabled === false
    && record.liveTradingEnabled === false;
}

void existsSync;
