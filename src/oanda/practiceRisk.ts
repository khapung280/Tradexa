import { DEMO_RISK_POLICY } from "../jforex/demoRiskPolicy.js";
import { QUOTE_MAX_AGE_MS } from "../jforex/conversion.js";
import { calculateRisk } from "../risk/calculate.js";
import { DEFAULT_MAX_DAILY_LOSS, DEFAULT_MAX_LOTS, DEFAULT_MAX_RISK_PERCENT } from "../risk/limits.js";
import { STANDARD_LOT_UNITS, findPair } from "../risk/pairs.js";
import type { EurUsdInstrumentMetadata, PracticeAccountSummary } from "./practiceRead.js";

/**
 * One standard lot is 100,000 OANDA base units.
 * This module checks whether a proposed practice trade fits the existing limits.
 * It does not build an order payload and it does not authorize execution.
 */
export const OANDA_UNITS_PER_STANDARD_LOT = STANDARD_LOT_UNITS;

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

export type PracticeRiskInput = {
  readonly summary: PracticeAccountSummary;
  readonly instrument: EurUsdInstrumentMetadata;
  readonly direction: "BUY" | "SELL";
  readonly riskPercent: number;
  readonly bid: number;
  readonly ask: number;
  readonly stopLossPrice: number;
  readonly takeProfitPrice: number;
  readonly quoteToAccountRate: number | null;
  readonly accountObservedAtMs: number;
  readonly quoteObservedAtMs: number;
  readonly nowMs: number;
  readonly dailyLoss: { readonly currency: string; readonly loss: number } | null;
  readonly emergencyHalt: "fail_closed" | "separately_cleared";
  readonly idempotencyKey: string;
  readonly existingIntentKeys: readonly string[];
};

export type PracticeRiskAssessment = typeof CLOSED & {
  readonly status: "checks_passed" | "blocked";
  readonly reasons: readonly string[];
  readonly riskAmount: number | null;
  readonly positionSizeLots: number | null;
  readonly tradeUnits: number | null;
  readonly standardLotUnits: typeof OANDA_UNITS_PER_STANDARD_LOT;
  readonly estimatedMargin: number | null;
  readonly projectedMarginUtilizationPercent: number | null;
};

/** Account-summary checks shared with readiness. This does not size a position. */
export function validatePracticeAccountSummary(summary: PracticeAccountSummary): readonly string[] {
  const reasons: string[] = [];
  if (!/^[A-Z]{3}$/.test(summary.currency)) reasons.push("invalid_currency");
  if (!positive(summary.balance)) reasons.push("invalid_balance");
  if (!positive(summary.nav)) reasons.push("invalid_nav");
  if (!Number.isFinite(summary.unrealizedPL)) reasons.push("invalid_unrealized_pl");
  if (!Number.isFinite(summary.marginUsed) || summary.marginUsed < 0) reasons.push("invalid_margin_used");
  if (!Number.isFinite(summary.marginAvailable)) reasons.push("invalid_margin_available");
  return reasons;
}

/** The 15-second quote window. A missing, future, or older timestamp is not fresh. */
export function classifyPracticeObservation(observedAtMs: number | null, nowMs: number): "missing" | "invalid" | "future" | "stale" | "fresh" {
  if (observedAtMs === null) return "missing";
  if (!Number.isInteger(observedAtMs) || !Number.isInteger(nowMs)) return "invalid";
  if (observedAtMs > nowMs) return "future";
  if (nowMs - observedAtMs > QUOTE_MAX_AGE_MS) return "stale";
  return "fresh";
}

/** Bid and ask must be positive, ordered, and on the instrument price grid. */
export function validatePracticeBidAsk(bid: number, ask: number, displayPrecision: number): "invalid_quote" | null {
  if (!onGrid(bid, displayPrecision) || !onGrid(ask, displayPrecision) || !(ask >= bid) || !positive(bid)) return "invalid_quote";
  return null;
}

/** EUR_USD pip size comes from the existing pair table. */
export function eurUsdPipLocationAccepted(pipLocation: number): boolean {
  const pair = findPair("EURUSD");
  const pip = pipSizeFrom(pipLocation);
  return pair !== undefined && pip !== null && pair.pipSize === pip;
}

export function assessPracticeTradeRisk(input: PracticeRiskInput): PracticeRiskAssessment {
  const reasons: string[] = [];
  const entry = input.direction === "BUY" ? input.ask : input.bid;
  const pipSize = pipSizeFrom(input.instrument.pipLocation);
  reasons.push(...validatePracticeAccountSummary(input.summary));
  if (!fresh(input.accountObservedAtMs, input.nowMs)) reasons.push("stale_account");
  if (!fresh(input.quoteObservedAtMs, input.nowMs)) reasons.push("stale_quote");
  const quoteIssue = validatePracticeBidAsk(input.bid, input.ask, input.instrument.displayPrecision);
  if (quoteIssue !== null) reasons.push(quoteIssue);
  if (!onGrid(input.stopLossPrice, input.instrument.displayPrecision) || !onGrid(input.takeProfitPrice, input.instrument.displayPrecision)) {
    reasons.push("price_grid");
  } else if (input.direction === "BUY" && !(input.stopLossPrice < input.ask && input.takeProfitPrice > input.ask)) {
    reasons.push("stop_or_target_direction");
  } else if (input.direction === "SELL" && !(input.stopLossPrice > input.bid && input.takeProfitPrice < input.bid)) {
    reasons.push("stop_or_target_direction");
  }
  if (input.emergencyHalt !== "separately_cleared") reasons.push("emergency_halt");
  if (input.idempotencyKey.trim().length === 0) reasons.push("idempotency_key_missing");
  else if (input.existingIntentKeys.includes(input.idempotencyKey)) reasons.push("duplicate_intent");
  if (!input.summary.openTradeCount.available) reasons.push("open_trade_count_unavailable");
  else if (input.summary.openTradeCount.value !== 0) reasons.push("existing_open_trades");
  if (input.dailyLoss === null) reasons.push("daily_loss_unvalidated");
  else if (input.dailyLoss.currency !== input.summary.currency) reasons.push("daily_loss_currency_mismatch");
  else if (!Number.isFinite(input.dailyLoss.loss) || input.dailyLoss.loss < 0) reasons.push("invalid_daily_loss");
  else if (input.dailyLoss.loss >= DEFAULT_MAX_DAILY_LOSS) reasons.push("daily_loss_limit");

  const pair = findPair("EURUSD");
  const rawPips = pipSize === null || !positive(entry) ? null : Math.abs(entry - input.stopLossPrice) / pipSize;
  const stopPips = rawPips === null ? null : Math.round(rawPips * 1e8) / 1e8;
  const sized = pair === undefined || pipSize === null || pair.pipSize !== pipSize || stopPips === null || !(stopPips > 0)
    ? null
    : calculateRisk({
        accountBalance: input.summary.balance,
        accountCurrency: input.summary.currency,
        riskPercent: input.riskPercent,
        pair: "EURUSD",
        stopLossPips: stopPips,
        ...(input.summary.currency === pair.quote
          ? { quoteToAccountRate: 1 }
          : input.quoteToAccountRate !== null
            ? { quoteToAccountRate: input.quoteToAccountRate }
            : {}),
      });
  if (!eurUsdPipLocationAccepted(input.instrument.pipLocation)) reasons.push("invalid_pip_location");
  if (sized === null && !reasons.includes("invalid_pip_location")) reasons.push("stop_distance_invalid");
  if (sized !== null && !sized.ok) reasons.push(sized.error);

  const lots = sized !== null && sized.ok ? sized.positionSizeLots : null;
  const units = lots === null ? null : unitsFromLots(lots, input.instrument.tradeUnitsPrecision);
  if (lots !== null && units === null) reasons.push("unit_precision");
  if (units !== null && units < input.instrument.minimumTradeSize) reasons.push("below_minimum_trade_size");
  if (units !== null && input.instrument.maximumOrderUnits.available && units > input.instrument.maximumOrderUnits.value) {
    reasons.push("above_maximum_order_units");
  }
  if (units !== null && !input.instrument.maximumOrderUnits.available) reasons.push("maximum_order_units_unavailable");

  const margin = marginAssessment(input, units, entry);
  if (margin.reason !== null) reasons.push(margin.reason);

  return {
    ...CLOSED,
    status: reasons.length === 0 ? "checks_passed" : "blocked",
    reasons,
    riskAmount: sized !== null && sized.ok ? sized.riskAmount : null,
    positionSizeLots: lots,
    tradeUnits: units,
    standardLotUnits: OANDA_UNITS_PER_STANDARD_LOT,
    estimatedMargin: margin.estimated,
    projectedMarginUtilizationPercent: margin.utilization,
  };
}

function marginAssessment(
  input: PracticeRiskInput,
  units: number | null,
  entry: number,
): { estimated: number | null; utilization: number | null; reason: string | null } {
  if (!input.instrument.marginRate.available) {
    return { estimated: null, utilization: null, reason: "missing_margin_rate" };
  }
  if (units === null || !positive(entry) || !positive(input.summary.nav)) {
    return { estimated: null, utilization: null, reason: null };
  }
  const rate = input.summary.currency === "USD" ? 1 : input.quoteToAccountRate;
  if (rate === null || !positive(rate)) {
    return { estimated: null, utilization: null, reason: "conversion_required" };
  }
  const estimated = units * entry * input.instrument.marginRate.value * rate;
  const projected = input.summary.marginUsed + DEMO_RISK_POLICY.marginSafetyFactor * estimated;
  const utilization = (projected / input.summary.nav) * 100;
  if (estimated > input.summary.marginAvailable) {
    return { estimated, utilization, reason: "margin_available_insufficient" };
  }
  if (utilization > DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent) {
    return { estimated, utilization, reason: "margin_utilization" };
  }
  return { estimated, utilization, reason: null };
}

function unitsFromLots(lots: number, tradeUnitsPrecision: number): number | null {
  if (!Number.isInteger(tradeUnitsPrecision) || tradeUnitsPrecision < 0 || tradeUnitsPrecision > 8) return null;
  const units = lots * OANDA_UNITS_PER_STANDARD_LOT;
  const factor = 10 ** tradeUnitsPrecision;
  const scaled = units * factor;
  if (!Number.isFinite(scaled) || Math.abs(scaled - Math.round(scaled)) > 1e-6) return null;
  return Math.round(scaled) / factor;
}

function pipSizeFrom(pipLocation: number): number | null {
  if (!Number.isInteger(pipLocation) || pipLocation > 0 || pipLocation < -8) return null;
  return 10 ** pipLocation;
}

function onGrid(price: number, displayPrecision: number): boolean {
  if (!Number.isFinite(price) || !Number.isInteger(displayPrecision) || displayPrecision < 0 || displayPrecision > 8) return false;
  const factor = 10 ** displayPrecision;
  return Math.abs(price * factor - Math.round(price * factor)) < 1e-6;
}

function fresh(observedAtMs: number, nowMs: number): boolean {
  return classifyPracticeObservation(observedAtMs, nowMs) === "fresh";
}

function positive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}
