import type { EvidenceStatus } from "./candidateEvidence.js";
import type { OandaAggregateDecision } from "./decisionAggregate.js";
import type { FreshnessClass } from "./marketIntelligence.js";
import { practiceCandidateRejection } from "./orderReadiness.js";
import { buildPracticeReadinessSnapshot, type PracticeReadinessSnapshot, type PracticeReadinessSnapshotInput } from "./practiceReadinessSnapshot.js";
import { assessPracticeTradeRisk, type PracticeRiskAssessment } from "./practiceRisk.js";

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
};

export type PracticeSnapshotRiskStatus =
  | "SNAPSHOT_NOT_READY"
  | "SNAPSHOT_INVALID"
  | "NO_CONFIRMED_SIGNAL"
  | "EVIDENCE_INVALID"
  | "STALE_MARKET_DATA"
  | "RISK_REJECTED"
  | "RISK_PASSED_REQUIRES_MANUAL_REVIEW";

export type PracticeSnapshotRiskResult = typeof CLOSED & {
  readonly status: PracticeSnapshotRiskStatus;
  readonly reasons: readonly string[];
  readonly direction: "BUY" | "SELL" | null;
  readonly riskStatus: PracticeRiskAssessment["status"] | "not_run";
  readonly risk: PracticeRiskAssessment | null;
};

/**
 * Runs the existing risk assessment only after the snapshot and the confirmed candidate both pass.
 * A passing result still cannot authorize or execute an order.
 * Market intelligence is ignored and cannot create a BUY or SELL.
 */
export function assessPracticeSnapshotRisk(input: {
  readonly snapshot: PracticeReadinessSnapshot;
  readonly readiness: PracticeReadinessSnapshotInput;
  readonly aggregate: OandaAggregateDecision | null;
  readonly evidenceStatus: EvidenceStatus;
  readonly h1Freshness: FreshnessClass;
  readonly h4Freshness: FreshnessClass;
  readonly intelligenceDirection: "up" | "down" | "flat" | "insufficient" | null;
  readonly stopLossPrice: number | null;
  readonly takeProfitPrice: number | null;
  readonly riskPercent: number;
  readonly idempotencyKey: string;
  readonly existingIntentKeys: readonly string[];
}): PracticeSnapshotRiskResult {
  void input.intelligenceDirection;
  const rebuilt = buildPracticeReadinessSnapshot(input.readiness);
  if (rebuilt.status !== input.snapshot.status || rebuilt.reasons.join("\n") !== input.snapshot.reasons.join("\n")) {
    return result("SNAPSHOT_INVALID", ["snapshot_mismatch"], null, "not_run", null);
  }
  if (rebuilt.status === "NOT_READY") return result("SNAPSHOT_NOT_READY", rebuilt.reasons, null, "not_run", null);
  if (rebuilt.status !== "READY_FOR_RISK_ASSESSMENT") return result("SNAPSHOT_INVALID", rebuilt.reasons, null, "not_run", null);
  if (input.aggregate === null) return result("NO_CONFIRMED_SIGNAL", ["missing_candidate"], null, "not_run", null);
  const candidate = practiceCandidateRejection({
    aggregate: input.aggregate,
    evidenceStatus: input.evidenceStatus,
    h1Freshness: input.h1Freshness,
    h4Freshness: input.h4Freshness,
  });
  if (candidate !== null) return result(signalStatus(candidate), signalReasons(candidate, input.h1Freshness, input.h4Freshness), null, "not_run", null);
  const direction = input.aggregate.status === "CONFIRMED_BUY" ? "BUY" : "SELL";
  const stopLossPrice = finitePrice(input.stopLossPrice);
  const takeProfitPrice = finitePrice(input.takeProfitPrice);
  const missingPrices: string[] = [];
  if (stopLossPrice === null) missingPrices.push("missing_stop_loss");
  if (takeProfitPrice === null) missingPrices.push("missing_take_profit");
  if (stopLossPrice === null || takeProfitPrice === null) return result("RISK_REJECTED", missingPrices, direction, "not_run", null);
  const source = riskSource(input.readiness, rebuilt.conversion.quoteToAccountRate);
  if (source === null) return result("SNAPSHOT_INVALID", ["snapshot_inputs_incomplete"], direction, "not_run", null);
  const risk = assessPracticeTradeRisk({
    ...source,
    direction,
    riskPercent: input.riskPercent,
    stopLossPrice,
    takeProfitPrice,
    idempotencyKey: input.idempotencyKey,
    existingIntentKeys: input.existingIntentKeys,
  });
  if (risk.status !== "checks_passed") return result("RISK_REJECTED", risk.reasons, direction, risk.status, risk);
  return result("RISK_PASSED_REQUIRES_MANUAL_REVIEW", [], direction, risk.status, risk);
}

function finitePrice(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value : null;
}

function signalStatus(
  candidate: { status: "NO_CANDIDATE" | "CANDIDATE_REJECTED"; reasons: readonly string[] },
): PracticeSnapshotRiskStatus {
  if (candidate.reasons.includes("invalid_evidence")) return "EVIDENCE_INVALID";
  if (candidate.reasons.includes("stale_data")) return "STALE_MARKET_DATA";
  return "NO_CONFIRMED_SIGNAL";
}

function signalReasons(
  candidate: { reasons: readonly string[] },
  h1Freshness: FreshnessClass,
  h4Freshness: FreshnessClass,
): readonly string[] {
  if (!candidate.reasons.includes("stale_data")) return candidate.reasons;
  const named = [
    ...(h1Freshness === "stale" ? ["stale_h1"] : []),
    ...(h4Freshness === "stale" ? ["stale_h4"] : []),
  ];
  return named.length > 0 ? named : candidate.reasons;
}

function riskSource(readiness: PracticeReadinessSnapshotInput, quoteToAccountRate: number | null): {
  summary: NonNullable<PracticeReadinessSnapshotInput["summary"]>;
  instrument: NonNullable<PracticeReadinessSnapshotInput["instrument"]>;
  bid: number;
  ask: number;
  quoteToAccountRate: number;
  accountObservedAtMs: number;
  quoteObservedAtMs: number;
  nowMs: number;
  dailyLoss: NonNullable<PracticeReadinessSnapshotInput["dailyLoss"]>;
  emergencyHalt: "separately_cleared";
} | null {
  const quote = readiness.quote;
  if (
    readiness.summary === null
    || readiness.instrument === null
    || quote === null
    || quote.bid === null
    || quote.ask === null
    || quote.quoteObservedAtMs === null
    || readiness.accountObservedAtMs === null
    || readiness.dailyLoss === null
    || quoteToAccountRate === null
  ) {
    return null;
  }
  return {
    summary: readiness.summary,
    instrument: readiness.instrument,
    bid: quote.bid,
    ask: quote.ask,
    quoteToAccountRate,
    accountObservedAtMs: readiness.accountObservedAtMs,
    quoteObservedAtMs: quote.quoteObservedAtMs,
    nowMs: readiness.nowMs,
    dailyLoss: readiness.dailyLoss,
    emergencyHalt: "separately_cleared",
  };
}

function result(
  status: PracticeSnapshotRiskStatus,
  reasons: readonly string[],
  direction: "BUY" | "SELL" | null,
  riskStatus: PracticeSnapshotRiskResult["riskStatus"],
  risk: PracticeRiskAssessment | null,
): PracticeSnapshotRiskResult {
  return { ...CLOSED, status, reasons, direction, riskStatus, risk };
}
