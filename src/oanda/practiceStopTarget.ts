import { atr } from "../analysis/indicators.js";
import { QUOTE_MAX_AGE_MS } from "../jforex/conversion.js";
import { DEFAULT_MAX_DAILY_LOSS, DEFAULT_MAX_RISK_PERCENT } from "../risk/limits.js";
import { durationMs } from "./candles.js";
import { mapOandaLedger } from "./closeSeries.js";
import { activeOandaSeries, readOandaLedger } from "./ledger.js";
import { assessPracticeTradeRisk, type PracticeRiskAssessment, type PracticeRiskInput } from "./practiceRisk.js";
import type { EurUsdInstrumentMetadata, PracticeAccountSummary } from "./practiceRead.js";

/**
 * Approved OANDA Practice stop, target, and risk-budget calculation.
 * This does not authorize an order or enable execution.
 */
export const APPROVED_PRACTICE_STOP_POLICY = {
  approved: true,
  status: "approved_practice_calculation",
  atrPeriod: 14,
  stopAtrMultiple: 1.5,
  targetRMultiple: 2,
  nominalRiskPercentOfNav: 1,
  maxRiskPercentOfNav: DEFAULT_MAX_RISK_PERCENT,
  maxRiskPercentOfBalance: DEFAULT_MAX_RISK_PERCENT,
  dailyLossCapUsd: DEFAULT_MAX_DAILY_LOSS,
  timeframe: "H1",
  priceComponent: "bid",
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
};

export type PracticeStopCandle = {
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
};

export type PracticeStopTargetInput = {
  readonly direction: "BUY" | "SELL" | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly displayPrecision: number | null;
  readonly candles: readonly PracticeStopCandle[] | null;
  readonly nowMs: number;
  readonly quoteObservedAtMs: number | null;
};

export type PracticeStopTargetProposal = typeof CLOSED & {
  readonly status: "CALCULATED" | "REJECTED";
  readonly reasons: readonly string[];
  readonly direction: "BUY" | "SELL" | null;
  readonly entryPrice: number | null;
  readonly atr: number | null;
  readonly atrSourceCandleUtc: string | null;
  readonly stopDistance: number | null;
  readonly stopLossPrice: number | null;
  readonly takeProfitPrice: number | null;
  readonly policy: typeof APPROVED_PRACTICE_STOP_POLICY;
};

export type PracticeRiskBudgetInput = {
  readonly nav: number | null;
  readonly balance: number | null;
  readonly dailyLoss: number | null;
};

export type PracticeRiskBudget = typeof CLOSED & {
  readonly status: "CALCULATED" | "REJECTED";
  readonly reasons: readonly string[];
  readonly nominalRiskPercent: typeof APPROVED_PRACTICE_STOP_POLICY.nominalRiskPercentOfNav;
  readonly nominalRiskUsd: number | null;
  readonly remainingDailyLossUsd: number | null;
  readonly maxRiskUsd: number | null;
  readonly effectiveRiskUsd: number | null;
  readonly effectiveRiskPercent: number | null;
};

export type PracticeStopRiskInput = Omit<PracticeRiskInput, "direction" | "stopLossPrice" | "takeProfitPrice" | "riskPercent"> & {
  readonly direction: "BUY" | "SELL" | null;
  readonly displayPrecision: number;
  readonly candles: readonly PracticeStopCandle[] | null;
};

export type PracticeStopRiskResult = typeof CLOSED & {
  readonly status: "CALCULATED" | "REJECTED";
  readonly reasons: readonly string[];
  readonly proposal: PracticeStopTargetProposal;
  readonly budget: PracticeRiskBudget;
  readonly risk: PracticeRiskAssessment | null;
};

export type PracticeH1CandleRead = {
  readonly candles: readonly PracticeStopCandle[] | null;
  readonly reasons: readonly string[];
};

export type PracticeReadinessCalculationInput = {
  readonly direction: "BUY" | "SELL" | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly displayPrecision: number | null;
  readonly candles: readonly PracticeStopCandle[] | null;
  readonly candleReasons?: readonly string[];
  readonly nowMs: number;
  readonly quoteObservedAtMs: number | null;
  readonly nav: number | null;
  readonly balance: number | null;
  readonly dailyLoss: number | null;
  readonly summary: PracticeAccountSummary | null;
  readonly instrument: EurUsdInstrumentMetadata | null;
  readonly quoteToAccountRate: number | null;
  readonly accountObservedAtMs: number | null;
  readonly dailyLossRecord: { readonly currency: string; readonly loss: number } | null;
  readonly emergencyHalt: "fail_closed" | "separately_cleared";
  readonly idempotencyKey: string;
  readonly existingIntentKeys: readonly string[];
};

export type PracticeReadinessCalculation = typeof CLOSED & {
  readonly status: "CALCULATED" | "REJECTED";
  readonly reasons: readonly string[];
  readonly policy: typeof APPROVED_PRACTICE_STOP_POLICY;
  readonly direction: "BUY" | "SELL" | null;
  readonly entryPrice: number | null;
  readonly atr: number | null;
  readonly atrSourceCandleUtc: string | null;
  readonly stopLossPrice: number | null;
  readonly takeProfitPrice: number | null;
  readonly nominalRiskPercent: typeof APPROVED_PRACTICE_STOP_POLICY.nominalRiskPercentOfNav;
  readonly nominalRiskUsd: number | null;
  readonly effectiveRiskUsd: number | null;
  readonly effectiveRiskPercent: number | null;
  readonly remainingDailyLossUsd: number | null;
  readonly positionUnits: number | null;
  readonly estimatedMargin: number | null;
  readonly projectedMarginUtilizationPercent: number | null;
  readonly marginStatus: "passed" | "rejected" | "not_run";
};

/** ATR stop and 2R target from completed H1 BID candles. */
export function proposePracticeStopTarget(input: PracticeStopTargetInput): PracticeStopTargetProposal {
  const reasons: string[] = [];
  if (input.direction !== "BUY" && input.direction !== "SELL") reasons.push("missing_direction");
  if (input.bid === null || input.ask === null || !Number.isFinite(input.bid) || !Number.isFinite(input.ask) || !(input.bid > 0) || !(input.ask >= input.bid)) {
    reasons.push("invalid_quote");
  }
  if (input.displayPrecision === null || !Number.isInteger(input.displayPrecision) || input.displayPrecision < 0 || input.displayPrecision > 8) {
    reasons.push("invalid_display_precision");
  } else if (input.bid !== null && input.ask !== null && (!onGrid(input.bid, input.displayPrecision) || !onGrid(input.ask, input.displayPrecision))) {
    reasons.push("price_grid");
  }
  if (input.quoteObservedAtMs === null || !Number.isInteger(input.quoteObservedAtMs) || !Number.isInteger(input.nowMs)) {
    reasons.push("missing_quote_observation");
  } else if (input.quoteObservedAtMs > input.nowMs) {
    reasons.push("future_quote");
  } else if (input.nowMs - input.quoteObservedAtMs > QUOTE_MAX_AGE_MS) {
    reasons.push("stale_quote");
  }

  const atrReading = latestCompletedAtr(input.candles, input.nowMs, reasons);
  if (reasons.length > 0 || input.direction === null || input.bid === null || input.ask === null || input.displayPrecision === null || atrReading === null) {
    return rejectedProposal(reasons, input.direction, atrReading);
  }

  const entryPrice = input.direction === "BUY" ? input.ask : input.bid;
  const stopDistance = APPROVED_PRACTICE_STOP_POLICY.stopAtrMultiple * atrReading.atr;
  if (!(stopDistance > 0) || !Number.isFinite(stopDistance)) {
    return rejectedProposal(["invalid_atr"], input.direction, atrReading);
  }
  const rawStop = input.direction === "BUY" ? entryPrice - stopDistance : entryPrice + stopDistance;
  const rawTarget = input.direction === "BUY"
    ? entryPrice + APPROVED_PRACTICE_STOP_POLICY.targetRMultiple * stopDistance
    : entryPrice - APPROVED_PRACTICE_STOP_POLICY.targetRMultiple * stopDistance;
  const stopLossPrice = protectiveRound(rawStop, input.displayPrecision, input.direction, "stop");
  const takeProfitPrice = protectiveRound(rawTarget, input.displayPrecision, input.direction, "target");
  if (stopLossPrice === null || takeProfitPrice === null) {
    return rejectedProposal(["price_grid"], input.direction, atrReading);
  }
  if (input.direction === "BUY" && !(stopLossPrice < entryPrice && takeProfitPrice > entryPrice)) {
    return rejectedProposal(["stop_or_target_direction"], input.direction, atrReading);
  }
  if (input.direction === "SELL" && !(stopLossPrice > entryPrice && takeProfitPrice < entryPrice)) {
    return rejectedProposal(["stop_or_target_direction"], input.direction, atrReading);
  }
  const roundedDistance = Math.abs(entryPrice - stopLossPrice);
  if (!(roundedDistance > 0)) {
    return rejectedProposal(["stop_distance_invalid"], input.direction, atrReading);
  }
  return {
    ...CLOSED,
    status: "CALCULATED",
    reasons: [],
    direction: input.direction,
    entryPrice,
    atr: atrReading.atr,
    atrSourceCandleUtc: atrReading.sourceCandleUtc,
    stopDistance: roundedDistance,
    stopLossPrice,
    takeProfitPrice,
    policy: APPROVED_PRACTICE_STOP_POLICY,
  };
}

/** ATR can be reported even when no confirmed direction exists. */
export function readPracticeAtr(candles: readonly PracticeStopCandle[] | null, nowMs: number): {
  readonly atr: number | null;
  readonly atrSourceCandleUtc: string | null;
  readonly reasons: readonly string[];
} {
  const reasons: string[] = [];
  const reading = latestCompletedAtr(candles, nowMs, reasons);
  return {
    atr: reading?.atr ?? null,
    atrSourceCandleUtc: reading?.sourceCandleUtc ?? null,
    reasons,
  };
}

/**
 * Effective risk is the minimum of 1% NAV, remaining daily-loss budget,
 * 2% NAV, and the existing 2% balance cap used by calculateRisk.
 */
export function computeEffectivePracticeRiskBudget(input: PracticeRiskBudgetInput): PracticeRiskBudget {
  const reasons: string[] = [];
  if (input.nav === null || !Number.isFinite(input.nav) || !(input.nav > 0)) reasons.push("missing_account_data");
  if (input.balance === null || !Number.isFinite(input.balance) || !(input.balance > 0)) reasons.push("missing_account_data");
  if (input.dailyLoss === null || !Number.isFinite(input.dailyLoss) || input.dailyLoss < 0) reasons.push("daily_loss_unvalidated");
  if (reasons.length > 0 || input.nav === null || input.balance === null || input.dailyLoss === null) {
    return rejectedBudget(reasons);
  }
  const remainingDailyLossUsd = DEFAULT_MAX_DAILY_LOSS - input.dailyLoss;
  if (!(remainingDailyLossUsd > 0) || input.dailyLoss >= DEFAULT_MAX_DAILY_LOSS) {
    return rejectedBudget(["daily_loss_limit"], {
      nominalRiskUsd: input.nav * (APPROVED_PRACTICE_STOP_POLICY.nominalRiskPercentOfNav / 100),
      remainingDailyLossUsd: Math.max(0, remainingDailyLossUsd),
    });
  }
  const nominalRiskUsd = input.nav * (APPROVED_PRACTICE_STOP_POLICY.nominalRiskPercentOfNav / 100);
  const maxRiskUsd = Math.min(
    input.nav * (APPROVED_PRACTICE_STOP_POLICY.maxRiskPercentOfNav / 100),
    input.balance * (APPROVED_PRACTICE_STOP_POLICY.maxRiskPercentOfBalance / 100),
  );
  const effectiveRiskUsd = Math.min(nominalRiskUsd, remainingDailyLossUsd, maxRiskUsd);
  if (!(effectiveRiskUsd > 0) || !Number.isFinite(effectiveRiskUsd)) {
    return rejectedBudget(["invalid_risk_budget"]);
  }
  const effectiveRiskPercent = (effectiveRiskUsd / input.balance) * 100;
  if (!(effectiveRiskPercent > 0) || effectiveRiskPercent > DEFAULT_MAX_RISK_PERCENT) {
    return rejectedBudget(["risk_percent_limit"]);
  }
  return {
    ...CLOSED,
    status: "CALCULATED",
    reasons: [],
    nominalRiskPercent: APPROVED_PRACTICE_STOP_POLICY.nominalRiskPercentOfNav,
    nominalRiskUsd,
    remainingDailyLossUsd,
    maxRiskUsd,
    effectiveRiskUsd,
    effectiveRiskPercent,
  };
}

/** Reads completed H1 BID candles from the Practice ledger. This does not collect candles. */
export function readPracticeH1BidCandles(path: string): PracticeH1CandleRead {
  const read = readOandaLedger(path);
  if (read.status === "missing") return { candles: null, reasons: ["missing_candles"] };
  if (read.status !== "ok") return { candles: null, reasons: [read.reason] };
  const active = activeOandaSeries(read.records);
  if (active.status !== "ok") return { candles: null, reasons: [active.reason] };
  const mapped = mapOandaLedger([...active.h1, ...active.h4]);
  if (!mapped.ok) return { candles: null, reasons: [mapped.reason] };
  if (mapped.h1.priceComponent !== "bid" || mapped.h1.timeframe !== "H1") {
    return { candles: null, reasons: ["invalid_candle"] };
  }
  if (mapped.h1.candles.length === 0) return { candles: null, reasons: ["missing_candles"] };
  return {
    candles: mapped.h1.candles.map((candle) => ({
      timeMs: candle.timeMs,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
    })),
    reasons: [],
  };
}

/**
 * Production readiness calculation. ATR and the risk budget can be reported
 * without a confirmed direction. Stop, target, and size require CONFIRMED_BUY or CONFIRMED_SELL.
 */
export function evaluatePracticeReadinessCalculation(input: PracticeReadinessCalculationInput): PracticeReadinessCalculation {
  const candleReasons = [...(input.candleReasons ?? [])];
  const atrReading = readPracticeAtr(input.candles, input.nowMs);
  const budget = computeEffectivePracticeRiskBudget({
    nav: input.nav,
    balance: input.balance,
    dailyLoss: input.dailyLoss,
  });
  const proposal = proposePracticeStopTarget({
    direction: input.direction,
    bid: input.bid,
    ask: input.ask,
    displayPrecision: input.displayPrecision,
    candles: input.candles,
    nowMs: input.nowMs,
    quoteObservedAtMs: input.quoteObservedAtMs,
  });
  const reasons = [...candleReasons, ...atrReading.reasons, ...budget.reasons, ...proposal.reasons];
  let risk: PracticeRiskAssessment | null = null;
  if (
    proposal.status === "CALCULATED"
    && budget.status === "CALCULATED"
    && input.summary !== null
    && input.instrument !== null
    && input.bid !== null
    && input.ask !== null
    && input.quoteObservedAtMs !== null
    && input.accountObservedAtMs !== null
    && proposal.direction !== null
    && proposal.stopLossPrice !== null
    && proposal.takeProfitPrice !== null
    && budget.effectiveRiskPercent !== null
  ) {
    const assessed = assessPracticeStopRisk({
      summary: input.summary,
      instrument: input.instrument,
      direction: proposal.direction,
      bid: input.bid,
      ask: input.ask,
      quoteToAccountRate: input.quoteToAccountRate,
      accountObservedAtMs: input.accountObservedAtMs,
      quoteObservedAtMs: input.quoteObservedAtMs,
      nowMs: input.nowMs,
      dailyLoss: input.dailyLossRecord,
      emergencyHalt: input.emergencyHalt,
      idempotencyKey: input.idempotencyKey,
      existingIntentKeys: input.existingIntentKeys,
      displayPrecision: input.instrument.displayPrecision,
      candles: input.candles,
    });
    risk = assessed.risk;
    reasons.push(...assessed.reasons);
  } else if (proposal.status === "CALCULATED" && (input.summary === null || input.instrument === null || input.accountObservedAtMs === null)) {
    reasons.push("missing_account_data");
  }
  const uniqueReasons = unique(reasons);
  const calculated = proposal.status === "CALCULATED" && budget.status === "CALCULATED" && uniqueReasons.length === 0;
  return {
    ...CLOSED,
    status: calculated ? "CALCULATED" : "REJECTED",
    reasons: uniqueReasons,
    policy: APPROVED_PRACTICE_STOP_POLICY,
    direction: proposal.direction,
    entryPrice: proposal.entryPrice,
    atr: atrReading.atr ?? proposal.atr,
    atrSourceCandleUtc: atrReading.atrSourceCandleUtc ?? proposal.atrSourceCandleUtc,
    stopLossPrice: proposal.stopLossPrice,
    takeProfitPrice: proposal.takeProfitPrice,
    nominalRiskPercent: budget.nominalRiskPercent,
    nominalRiskUsd: budget.nominalRiskUsd,
    effectiveRiskUsd: budget.effectiveRiskUsd,
    effectiveRiskPercent: budget.effectiveRiskPercent,
    remainingDailyLossUsd: budget.remainingDailyLossUsd,
    positionUnits: risk?.tradeUnits ?? null,
    estimatedMargin: risk?.estimatedMargin ?? null,
    projectedMarginUtilizationPercent: risk?.projectedMarginUtilizationPercent ?? null,
    marginStatus: risk === null ? "not_run" : risk.reasons.some((reason) => reason.startsWith("margin") || reason === "missing_margin_rate" || reason === "conversion_required") ? "rejected" : risk.estimatedMargin === null ? "not_run" : "passed",
  };
}

/** Calculates stop, target, and effective budget, then runs the existing Practice risk engine. */
export function assessPracticeStopRisk(input: PracticeStopRiskInput): PracticeStopRiskResult {
  const proposal = proposePracticeStopTarget({
    direction: input.direction,
    bid: input.bid,
    ask: input.ask,
    displayPrecision: input.displayPrecision,
    candles: input.candles,
    nowMs: input.nowMs,
    quoteObservedAtMs: input.quoteObservedAtMs,
  });
  const budget = computeEffectivePracticeRiskBudget({
    nav: input.summary.nav,
    balance: input.summary.balance,
    dailyLoss: input.dailyLoss?.loss ?? null,
  });
  const reasons = [...proposal.reasons, ...budget.reasons];
  if (
    proposal.status !== "CALCULATED"
    || budget.status !== "CALCULATED"
    || proposal.direction === null
    || proposal.stopLossPrice === null
    || proposal.takeProfitPrice === null
    || budget.effectiveRiskPercent === null
    || budget.effectiveRiskUsd === null
    || budget.remainingDailyLossUsd === null
  ) {
    return { ...CLOSED, status: "REJECTED", reasons: unique(reasons), proposal, budget, risk: null };
  }
  const risk = assessPracticeTradeRisk({
    summary: input.summary,
    instrument: input.instrument,
    direction: proposal.direction,
    riskPercent: budget.effectiveRiskPercent,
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
  const sizedReasons = [...risk.reasons];
  if (risk.riskAmount !== null && risk.riskAmount - budget.effectiveRiskUsd > 1e-8) {
    sizedReasons.push("effective_risk_exceeded");
  }
  if (risk.riskAmount !== null && input.dailyLoss !== null && risk.riskAmount - budget.remainingDailyLossUsd > 1e-8) {
    sizedReasons.push("daily_loss_budget_exceeded");
  }
  if (risk.status !== "checks_passed" || sizedReasons.length > 0) {
    return { ...CLOSED, status: "REJECTED", reasons: unique(sizedReasons), proposal, budget, risk };
  }
  return { ...CLOSED, status: "CALCULATED", reasons: [], proposal, budget, risk };
}

function latestCompletedAtr(
  candles: readonly PracticeStopCandle[] | null,
  nowMs: number,
  reasons: string[],
): { atr: number; sourceCandleUtc: string } | null {
  if (candles === null || candles.length === 0) {
    reasons.push("missing_candles");
    return null;
  }
  const duration = durationMs("H1");
  for (const candle of candles) {
    if (!finiteCandle(candle)) {
      reasons.push("invalid_candle");
      return null;
    }
    if (candle.timeMs + duration > nowMs) {
      reasons.push("incomplete_candle");
      return null;
    }
  }
  if (candles.length < APPROVED_PRACTICE_STOP_POLICY.atrPeriod) {
    reasons.push("insufficient_candles");
    return null;
  }
  const values = atr(candles, APPROVED_PRACTICE_STOP_POLICY.atrPeriod);
  const latest = values.at(-1) ?? null;
  const source = candles.at(-1);
  if (latest === null || !Number.isFinite(latest) || !(latest > 0) || source === undefined) {
    reasons.push("invalid_atr");
    return null;
  }
  return { atr: latest, sourceCandleUtc: new Date(source.timeMs).toISOString() };
}

function finiteCandle(candle: PracticeStopCandle): boolean {
  return Number.isInteger(candle.timeMs)
    && Number.isFinite(candle.open)
    && Number.isFinite(candle.high)
    && Number.isFinite(candle.low)
    && Number.isFinite(candle.close)
    && candle.high >= candle.low
    && candle.high >= candle.open
    && candle.high >= candle.close
    && candle.low <= candle.open
    && candle.low <= candle.close;
}

function protectiveRound(
  price: number,
  displayPrecision: number,
  direction: "BUY" | "SELL",
  kind: "stop" | "target",
): number | null {
  if (!Number.isFinite(price) || price <= 0) return null;
  const factor = 10 ** displayPrecision;
  const scaled = price * factor;
  let rounded: number;
  if (direction === "BUY" && kind === "stop") rounded = Math.floor(scaled + 1e-8) / factor;
  else if (direction === "BUY" && kind === "target") rounded = Math.ceil(scaled - 1e-8) / factor;
  else if (direction === "SELL" && kind === "stop") rounded = Math.ceil(scaled - 1e-8) / factor;
  else rounded = Math.floor(scaled + 1e-8) / factor;
  return onGrid(rounded, displayPrecision) ? rounded : null;
}

function onGrid(price: number, displayPrecision: number): boolean {
  if (!Number.isFinite(price) || !Number.isInteger(displayPrecision) || displayPrecision < 0 || displayPrecision > 8) return false;
  const factor = 10 ** displayPrecision;
  return Math.abs(price * factor - Math.round(price * factor)) < 1e-6;
}

function rejectedProposal(
  reasons: readonly string[],
  direction: "BUY" | "SELL" | null,
  atrReading: { atr: number; sourceCandleUtc: string } | null,
): PracticeStopTargetProposal {
  return {
    ...CLOSED,
    status: "REJECTED",
    reasons: unique(reasons),
    direction,
    entryPrice: null,
    atr: atrReading?.atr ?? null,
    atrSourceCandleUtc: atrReading?.sourceCandleUtc ?? null,
    stopDistance: null,
    stopLossPrice: null,
    takeProfitPrice: null,
    policy: APPROVED_PRACTICE_STOP_POLICY,
  };
}

function rejectedBudget(
  reasons: readonly string[],
  partial: { nominalRiskUsd?: number; remainingDailyLossUsd?: number } = {},
): PracticeRiskBudget {
  return {
    ...CLOSED,
    status: "REJECTED",
    reasons: unique(reasons),
    nominalRiskPercent: APPROVED_PRACTICE_STOP_POLICY.nominalRiskPercentOfNav,
    nominalRiskUsd: partial.nominalRiskUsd ?? null,
    remainingDailyLossUsd: partial.remainingDailyLossUsd ?? null,
    maxRiskUsd: null,
    effectiveRiskUsd: null,
    effectiveRiskPercent: null,
  };
}

function unique(reasons: readonly string[]): string[] {
  return [...new Set(reasons)];
}
