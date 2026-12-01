import { assessBrokerQuote, type BrokerQuote } from "./brokerQuote.js";

export type MarginEstimate =
  | {
      ok: true;
      classification: "estimated";
      normalLabel: "ESTIMATED_NORMAL_MARGIN";
      weekendLabel: "ESTIMATED_WEEKEND_MARGIN";
      brokerVerified: false;
      priceUsed: number;
      rateUsed: number;
      notionalUsd: number;
      notionalChf: number;
      normalLeverage: number;
      weekendLeverage: number;
      estimatedNormalMarginChf: number;
      estimatedWeekendMarginChf: number;
    }
  | { ok: false; classification: "UNKNOWN"; reason: string; brokerVerified: false };

/**
 * Indicative CHF margin for an EURUSD amount.
 * Notional USD = base units × the higher of bid and ask.
 * Notional CHF = that notional × the USDCHF ask.
 * Margin = notional CHF / the leverage supplied for that session.
 * This is not a broker-confirmed margin.
 */
export function estimateEurusdMargin(input: {
  baseUnits: number | null;
  eurusd: BrokerQuote;
  usdchf: BrokerQuote;
  normalLeverage: number | null;
  weekendLeverage: number | null;
  nowMs: number;
}): MarginEstimate {
  if (input.baseUnits === null || !Number.isFinite(input.baseUnits) || input.baseUnits <= 0) {
    return unknown("invalid_units");
  }
  const price = assessBrokerQuote(input.eurusd, "EURUSD", input.nowMs);
  if (!price.ok) {
    return unknown(price.reason);
  }
  const rate = assessBrokerQuote(input.usdchf, "USDCHF", input.nowMs);
  if (!rate.ok) {
    return unknown(rate.reason === "wrong_instrument" ? "wrong_direction" : rate.reason);
  }
  if (input.normalLeverage === null || !Number.isFinite(input.normalLeverage) || input.normalLeverage <= 0) {
    return unknown("invalid_leverage");
  }
  if (input.weekendLeverage === null || !Number.isFinite(input.weekendLeverage) || input.weekendLeverage <= 0) {
    return unknown("invalid_leverage");
  }
  const priceUsed = price.ask;
  const rateUsed = rate.ask;
  const notionalUsd = input.baseUnits * priceUsed;
  const notionalChf = notionalUsd * rateUsed;
  return {
    ok: true,
    classification: "estimated",
    normalLabel: "ESTIMATED_NORMAL_MARGIN",
    weekendLabel: "ESTIMATED_WEEKEND_MARGIN",
    brokerVerified: false,
    priceUsed,
    rateUsed,
    notionalUsd,
    notionalChf,
    normalLeverage: input.normalLeverage,
    weekendLeverage: input.weekendLeverage,
    estimatedNormalMarginChf: notionalChf / input.normalLeverage,
    estimatedWeekendMarginChf: notionalChf / input.weekendLeverage,
  };
}

function unknown(reason: string): MarginEstimate {
  return { ok: false, classification: "UNKNOWN", reason, brokerVerified: false };
}

export type MarginPolicyResult = {
  status: "MARGIN_POLICY_PASS" | "MARGIN_POLICY_FAIL";
  scenario: "normal" | "weekend";
  projectedUsedMarginChf: number | null;
  projectedNormalUtilizationPercent: number | null;
  projectedWeekendUtilizationPercent: number | null;
  reason: string | null;
};

/**
 * projected used margin = current used margin + safety factor × estimated margin.
 * projected utilization = that sum / current equity × 100.
 * This is a Tradexa estimate. It is not Dukascopy use-of-leverage and it does not use the credit line.
 * A missing safety factor, utilization limit, equity, used margin, or estimate keeps the gate closed.
 */
export function evaluateMarginPolicy(input: {
  equity: number | null;
  usedMargin: number | null;
  estimatedNormalMargin: number | null;
  estimatedWeekendMargin: number | null;
  scenario: "normal" | "weekend";
  marginSafetyFactor: number | null;
  maxUtilizationPercent: number | null;
}): MarginPolicyResult {
  const closed = (reason: string): MarginPolicyResult => ({
    status: "MARGIN_POLICY_FAIL",
    scenario: input.scenario,
    projectedUsedMarginChf: null,
    projectedNormalUtilizationPercent: null,
    projectedWeekendUtilizationPercent: null,
    reason,
  });
  if (input.equity === null || !Number.isFinite(input.equity) || input.equity <= 0) {
    return closed("missing_equity");
  }
  if (input.usedMargin === null || !Number.isFinite(input.usedMargin) || input.usedMargin < 0) {
    return closed("missing_used_margin");
  }
  if (input.marginSafetyFactor === null || !Number.isFinite(input.marginSafetyFactor) || input.marginSafetyFactor < 1) {
    return closed("missing_margin_safety_factor");
  }
  if (input.maxUtilizationPercent === null || !Number.isFinite(input.maxUtilizationPercent) || input.maxUtilizationPercent <= 0) {
    return closed("missing_utilization_policy");
  }
  if (
    input.estimatedNormalMargin === null
    || input.estimatedWeekendMargin === null
    || !Number.isFinite(input.estimatedNormalMargin)
    || !Number.isFinite(input.estimatedWeekendMargin)
    || input.estimatedNormalMargin <= 0
    || input.estimatedWeekendMargin <= 0
  ) {
    return closed("missing_estimated_margin");
  }
  const normalUsed = input.usedMargin + input.marginSafetyFactor * input.estimatedNormalMargin;
  const weekendUsed = input.usedMargin + input.marginSafetyFactor * input.estimatedWeekendMargin;
  const selectedUsed = input.scenario === "normal" ? normalUsed : weekendUsed;
  const normalUtilization = (normalUsed / input.equity) * 100;
  const weekendUtilization = (weekendUsed / input.equity) * 100;
  const selectedUtilization = input.scenario === "normal" ? normalUtilization : weekendUtilization;
  return {
    status: selectedUtilization <= input.maxUtilizationPercent ? "MARGIN_POLICY_PASS" : "MARGIN_POLICY_FAIL",
    scenario: input.scenario,
    projectedUsedMarginChf: selectedUsed,
    projectedNormalUtilizationPercent: normalUtilization,
    projectedWeekendUtilizationPercent: weekendUtilization,
    reason: selectedUtilization <= input.maxUtilizationPercent ? null : "utilization_above_policy",
  };
}
