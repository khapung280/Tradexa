import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { EvidenceStatus } from "./candidateEvidence.js";
import type { OandaAggregateDecision } from "./decisionAggregate.js";
import type { FreshnessClass } from "./marketIntelligence.js";
import { assessPracticeTradeRisk, type PracticeRiskAssessment, type PracticeRiskInput } from "./practiceRisk.js";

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
  executionStatus: "EXECUTION_DISABLED" as const,
  manualAuthorizationRequired: true as const,
  orderSubmitted: false as const,
  orderFilled: false as const,
};

export type PracticeIntentStatus =
  | "NO_CANDIDATE"
  | "CANDIDATE_REJECTED"
  | "RISK_BLOCKED"
  | "READY_FOR_MANUAL_REVIEW"
  | "AWAITING_EXPLICIT_AUTHORIZATION"
  | "EXECUTION_DISABLED";

export type PracticeOrderReadiness = typeof CLOSED & {
  readonly intentStatus: Exclude<PracticeIntentStatus, "AWAITING_EXPLICIT_AUTHORIZATION" | "EXECUTION_DISABLED">;
  readonly authorizationStatus: "NOT_REQUESTED" | "AWAITING_EXPLICIT_AUTHORIZATION";
  readonly strategyStatus: OandaAggregateDecision["status"];
  readonly strategyVerdict: OandaAggregateDecision["verdict"];
  readonly strategyReason: string;
  readonly evidenceStatus: EvidenceStatus;
  readonly blockingReasons: readonly string[];
  readonly riskStatus: PracticeRiskAssessment["status"] | "not_run";
  readonly riskReasons: readonly string[];
  readonly direction: "BUY" | "SELL" | null;
};

export type PracticeOrderReadinessInput = {
  readonly aggregate: OandaAggregateDecision;
  readonly evidenceStatus: EvidenceStatus;
  readonly h1Freshness: FreshnessClass;
  readonly h4Freshness: FreshnessClass;
  readonly intelligenceDirection: "up" | "down" | "flat" | "insufficient" | null;
  readonly risk: Omit<PracticeRiskInput, "direction">;
};

/**
 * Turns an existing confirmed strategy result into a review-only intent.
 * Intelligence direction is ignored. No order payload is created.
 */
export function assessPracticeOrderReadiness(input: PracticeOrderReadinessInput): PracticeOrderReadiness {
  const signalBlock = signalRejection(input);
  if (signalBlock !== null) {
    return report(input, signalBlock.status, signalBlock.reasons, "not_run", [], null);
  }
  const direction = input.aggregate.status === "CONFIRMED_BUY" ? "BUY" : "SELL";
  void input.intelligenceDirection;
  const risk = assessPracticeTradeRisk({ ...input.risk, direction });
  if (risk.status !== "checks_passed") {
    return report(input, "RISK_BLOCKED", risk.reasons, risk.status, risk.reasons, direction);
  }
  return report(input, "READY_FOR_MANUAL_REVIEW", [], risk.status, risk.reasons, direction);
}

export function recordPracticeIntent(
  path: string,
  intent: { readonly idempotencyKey: string; readonly intentStatus: PracticeOrderReadiness["intentStatus"]; readonly recordedAtMs: number },
): { readonly ok: true; readonly duplicate: boolean } | { readonly ok: false; readonly reason: string } {
  if (!intentPathAllowed(path)) return { ok: false, reason: "protected_path" };
  if (intent.intentStatus !== "READY_FOR_MANUAL_REVIEW") return { ok: false, reason: "intent_not_recordable" };
  if (intent.idempotencyKey.trim().length === 0) return { ok: false, reason: "idempotency_key_missing" };
  const existing = readIntentKeys(path);
  if (existing.includes(intent.idempotencyKey)) return { ok: true, duplicate: true };
  const next = [...existing, intent.idempotencyKey];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ v: 1, keys: next, recordedAtMs: intent.recordedAtMs })}\n`);
  return { ok: true, duplicate: false };
}

export function readPracticeIntentKeys(path: string): readonly string[] {
  if (!intentPathAllowed(path)) return [];
  return readIntentKeys(path);
}

function signalRejection(input: PracticeOrderReadinessInput): { status: "NO_CANDIDATE" | "CANDIDATE_REJECTED"; reasons: string[] } | null {
  return practiceCandidateRejection(input);
}

/** Existing H1/H4 confirmation gate. Intelligence is not an input and cannot create a candidate. */
export function practiceCandidateRejection(input: {
  readonly aggregate: OandaAggregateDecision;
  readonly evidenceStatus: EvidenceStatus;
  readonly h1Freshness: FreshnessClass;
  readonly h4Freshness: FreshnessClass;
}): { status: "NO_CANDIDATE" | "CANDIDATE_REJECTED"; reasons: string[] } | null {
  const { aggregate, evidenceStatus, h1Freshness, h4Freshness } = input;
  if (aggregate.status === "NOT_EVALUATED" || aggregate.reason === "no_entries") {
    return { status: "NO_CANDIDATE", reasons: [aggregate.reason] };
  }
  if (h1Freshness === "insufficient" || h4Freshness === "insufficient") return { status: "NO_CANDIDATE", reasons: ["insufficient_data"] };
  if (evidenceStatus !== "EVIDENCE_VALID") return { status: "CANDIDATE_REJECTED", reasons: ["invalid_evidence"] };
  if (h1Freshness === "incomplete" || h4Freshness === "incomplete") return { status: "CANDIDATE_REJECTED", reasons: ["incomplete_candle"] };
  if (h1Freshness === "stale" || h4Freshness === "stale") return { status: "CANDIDATE_REJECTED", reasons: ["stale_data"] };
  if (aggregate.status !== "CONFIRMED_BUY" && aggregate.status !== "CONFIRMED_SELL") {
    return { status: "CANDIDATE_REJECTED", reasons: [aggregate.reason] };
  }
  if (aggregate.verdict !== "BUY CANDIDATE" && aggregate.verdict !== "SELL CANDIDATE") {
    return { status: "CANDIDATE_REJECTED", reasons: [aggregate.reason] };
  }
  return null;
}

function report(
  input: PracticeOrderReadinessInput,
  intentStatus: PracticeOrderReadiness["intentStatus"],
  blockingReasons: readonly string[],
  riskStatus: PracticeOrderReadiness["riskStatus"],
  riskReasons: readonly string[],
  direction: "BUY" | "SELL" | null,
): PracticeOrderReadiness {
  return {
    ...CLOSED,
    intentStatus,
    authorizationStatus: intentStatus === "READY_FOR_MANUAL_REVIEW" ? "AWAITING_EXPLICIT_AUTHORIZATION" : "NOT_REQUESTED",
    strategyStatus: input.aggregate.status,
    strategyVerdict: input.aggregate.verdict,
    strategyReason: input.aggregate.reason,
    evidenceStatus: input.evidenceStatus,
    blockingReasons,
    riskStatus,
    riskReasons,
    direction,
  };
}

function intentPathAllowed(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").toLowerCase();
  return !normalized.includes("/oanda-practice-candles/")
    && !normalized.includes("/demo-signal-candles/")
    && !normalized.includes("/eurusd-bid.jsonl");
}

function readIntentKeys(path: string): string[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    const keys = (parsed as { keys?: unknown }).keys;
    return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}
