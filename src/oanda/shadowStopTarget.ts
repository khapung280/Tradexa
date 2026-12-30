import { assessPracticeTradeRisk, type PracticeRiskAssessment, type PracticeRiskInput } from "./practiceRisk.js";
import {
  APPROVED_PRACTICE_STOP_POLICY,
  proposePracticeStopTarget,
  type PracticeStopCandle,
} from "./practiceStopTarget.js";

/**
 * Shadow wrapper around the approved Practice ATR stop and target calculation.
 * Production readiness consumes `practiceStopTarget`, not this module.
 * A shadow result cannot authorize an order.
 */
export const SHADOW_STOP_TARGET_POLICY = {
  approved: false,
  status: "shadow_only",
  atrPeriod: APPROVED_PRACTICE_STOP_POLICY.atrPeriod,
  stopAtrMultiple: APPROVED_PRACTICE_STOP_POLICY.stopAtrMultiple,
  targetRMultiple: APPROVED_PRACTICE_STOP_POLICY.targetRMultiple,
  timeframe: APPROVED_PRACTICE_STOP_POLICY.timeframe,
  priceComponent: APPROVED_PRACTICE_STOP_POLICY.priceComponent,
  rationale: "This module remains a shadow wrapper. Production stop, target, and risk-budget calculation live in practiceStopTarget.",
} as const;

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
  approvedTrade: false as const,
  shadowOnly: true as const,
};

export type ShadowCandle = PracticeStopCandle;

export type ShadowStopTargetInput = {
  readonly direction: "BUY" | "SELL" | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly displayPrecision: number | null;
  readonly candles: readonly ShadowCandle[] | null;
  readonly nowMs: number;
  readonly quoteObservedAtMs: number | null;
};

export type ShadowStopTargetProposal = typeof CLOSED & {
  readonly status: "SHADOW_PROPOSED" | "SHADOW_REJECTED";
  readonly reasons: readonly string[];
  readonly direction: "BUY" | "SELL" | null;
  readonly entryPrice: number | null;
  readonly atr: number | null;
  readonly stopDistance: number | null;
  readonly stopLossPrice: number | null;
  readonly takeProfitPrice: number | null;
  readonly policy: typeof SHADOW_STOP_TARGET_POLICY;
};

export type ShadowPracticeRiskInput = Omit<PracticeRiskInput, "direction" | "stopLossPrice" | "takeProfitPrice" | "riskPercent"> & {
  readonly direction: "BUY" | "SELL" | null;
  readonly riskPercent: number | null;
  readonly displayPrecision: number;
  readonly candles: readonly ShadowCandle[] | null;
};

export type ShadowPracticeRiskResult = typeof CLOSED & {
  readonly status: "SHADOW_RISK_PASSED" | "SHADOW_REJECTED";
  readonly reasons: readonly string[];
  readonly proposal: ShadowStopTargetProposal;
  readonly risk: PracticeRiskAssessment | null;
};

/** Proposes ATR-based stop and target prices using the production calculator. */
export function proposeShadowStopTarget(input: ShadowStopTargetInput): ShadowStopTargetProposal {
  const proposal = proposePracticeStopTarget(input);
  return {
    ...CLOSED,
    status: proposal.status === "CALCULATED" ? "SHADOW_PROPOSED" : "SHADOW_REJECTED",
    reasons: proposal.reasons,
    direction: proposal.direction,
    entryPrice: proposal.entryPrice,
    atr: proposal.atr,
    stopDistance: proposal.stopDistance,
    stopLossPrice: proposal.stopLossPrice,
    takeProfitPrice: proposal.takeProfitPrice,
    policy: SHADOW_STOP_TARGET_POLICY,
  };
}

/**
 * Shadow risk check: propose stop and target, then run the existing Practice risk engine.
 * A missing risk percent stays rejected. A pass still cannot authorize an order.
 */
export function assessShadowPracticeRisk(input: ShadowPracticeRiskInput): ShadowPracticeRiskResult {
  const proposal = proposeShadowStopTarget({
    direction: input.direction,
    bid: input.bid,
    ask: input.ask,
    displayPrecision: input.displayPrecision,
    candles: input.candles,
    nowMs: input.nowMs,
    quoteObservedAtMs: input.quoteObservedAtMs,
  });
  const reasons = [...proposal.reasons];
  const riskPercent = input.riskPercent;
  if (riskPercent === null || !Number.isFinite(riskPercent)) reasons.push("missing_risk_percent");
  if (proposal.status !== "SHADOW_PROPOSED" || proposal.direction === null || proposal.stopLossPrice === null || proposal.takeProfitPrice === null || riskPercent === null || reasons.length > 0) {
    return {
      ...CLOSED,
      status: "SHADOW_REJECTED",
      reasons: unique(reasons),
      proposal,
      risk: null,
    };
  }
  const risk = assessPracticeTradeRisk({
    summary: input.summary,
    instrument: input.instrument,
    direction: proposal.direction,
    riskPercent,
    bid: input.bid,
    ask: input.ask,
    stopLossPrice: proposal.stopLossPrice,
    takeProfitPrice: proposal.takeProfitPrice,
    quoteToAccountRate: input.quoteToAccountRate,
    accountObservedAtMs: input.accountObservedAtMs,
    quoteObservedAtMs: input.quoteObservedAtMs,
    nowMs: input.nowMs,
    dailyLoss: input.dailyLoss,
    emergencyHalt: input.emergencyHalt,
    idempotencyKey: input.idempotencyKey,
    existingIntentKeys: input.existingIntentKeys,
  });
  if (risk.status !== "checks_passed") {
    return {
      ...CLOSED,
      status: "SHADOW_REJECTED",
      reasons: risk.reasons,
      proposal,
      risk,
    };
  }
  return {
    ...CLOSED,
    status: "SHADOW_RISK_PASSED",
    reasons: [],
    proposal,
    risk,
  };
}

function unique(reasons: readonly string[]): string[] {
  return [...new Set(reasons)];
}
