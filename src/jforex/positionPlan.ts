import { convertLotText, type AmountSpec } from "./amount.js";
import { assessBrokerQuote, PIP_VALUE_USD_PER_STANDARD_LOT, VERIFIED_MIN_STANDARD_LOTS, type BrokerQuote } from "./brokerQuote.js";
import { DEMO_RISK_POLICY } from "./demoRiskPolicy.js";
import { DEFAULT_EQUITY_MAX_AGE_MS } from "./demoProtocol.js";
import { estimateEurusdMargin, evaluateMarginPolicy } from "./marginEstimate.js";
import { calculateRisk } from "../risk/calculate.js";
import { DEFAULT_MAX_LOTS, DEFAULT_MAX_RISK_PERCENT } from "../risk/limits.js";

export const PLAN_STATUSES = [
  "RISK_VALID",
  "MARGIN_ESTIMATED",
  "MARGIN_POLICY_PASS",
  "MARGIN_POLICY_FAIL",
  "DATA_STALE",
  "CONVERSION_INVALID",
  "SIZE_BELOW_MINIMUM",
  "SIZE_INCREMENT_UNKNOWN",
  "RISK_EXCEEDS_LIMIT",
  "ACCOUNT_UNVERIFIED",
  "NOT_AUTHORIZED",
] as const;

export type PlanStatus = (typeof PLAN_STATUSES)[number];

export type SpreadTreatment = "included_in_stop" | "add_adverse_spread";
export type HoldingHorizon = "intraday" | "weekend" | "unknown";
export type EntryType = "MARKET";

export type PositionPlanInput = {
  direction: "BUY" | "SELL" | null;
  verifiedDemo: boolean;
  accountType: string | null;
  accountCurrency: string | null;
  connected: boolean | null;
  global: boolean | null;
  equity: number | null;
  equityObservedAt: number | null;
  usedMargin: number | null;
  normalLeverage: number | null;
  weekendLeverage: number | null;
  riskPercent: number | null;
  stopLossPips: number | null;
  eurusd: BrokerQuote;
  usdchf: BrokerQuote;
  spreadTreatment: SpreadTreatment | null;
  spreadPips: number | null;
  slippagePips: number | null;
  commissionChfPerLotRoundTrip: number | null;
  holdingHorizon: HoldingHorizon | null;
  weekendPermission?: boolean | null;
  entryType?: EntryType | null;
  marginSafetyFactor: number | null;
  maxUtilizationPercent: number | null;
  incrementUnitVerified: boolean;
  amountSpec: AmountSpec | null;
  nowMs: number;
  equityMaxAgeMs?: number;
};

export type PositionPlan = {
  instrument: "EURUSD";
  direction: "BUY" | "SELL" | null;
  accountCurrency: string | null;
  equity: number | null;
  riskBudgetChf: number | null;
  stopLossPips: number | null;
  pipValueChfPerStandardLot: number | null;
  theoreticalLots: number | null;
  phase4LotsExcludingExtraCosts: number | null;
  finalLots: string | null;
  apiAmount: string | null;
  estimatedNormalMarginChf: number | null;
  estimatedWeekendMarginChf: number | null;
  marginScenario: "normal" | "weekend" | null;
  projectedUsedMarginChf: number | null;
  projectedNormalUtilizationPercent: number | null;
  projectedWeekendUtilizationPercent: number | null;
  projectedUtilizationMeaning: "tradexa_estimate_not_broker_use_of_leverage";
  executionCosts: {
    spreadTreatment: SpreadTreatment | null;
    spreadPips: number | null;
    slippagePips: number | null;
    commissionChfPerLotRoundTrip: number | null;
    complete: boolean;
  };
  statuses: PlanStatus[];
  warnings: string[];
  approvedPolicyApplied: boolean;
  executionReady: false;
  orderAuthorized: false;
  brokerVerifiedMargin: false;
};

export function calculateDemoPositionPlan(input: PositionPlanInput): PositionPlan {
  const statuses = new Set<PlanStatus>(["NOT_AUTHORIZED"]);
  const warnings: string[] = [];
  const equityMaxAge = input.equityMaxAgeMs ?? DEFAULT_EQUITY_MAX_AGE_MS;
  const accountVerified = input.verifiedDemo === true
    && input.accountType === "DEMO"
    && input.accountCurrency === "CHF"
    && input.connected === true
    && input.global === false;
  if (!accountVerified) {
    statuses.add("ACCOUNT_UNVERIFIED");
  }

  const equityFresh = input.equity !== null
    && Number.isFinite(input.equity)
    && input.equity > 0
    && input.equityObservedAt !== null
    && Number.isFinite(input.equityObservedAt)
    && input.nowMs >= input.equityObservedAt
    && input.nowMs - input.equityObservedAt <= equityMaxAge;
  if (input.equity === null || !Number.isFinite(input.equity) || input.equity <= 0) {
    warnings.push("missing_equity");
  } else if (!equityFresh) {
    statuses.add("DATA_STALE");
    warnings.push("stale_equity");
  }

  const eurusd = freshEnough(input.eurusd, "EURUSD", input.nowMs, statuses);
  const usdchf = freshEnough(input.usdchf, "USDCHF", input.nowMs, statuses);
  if (eurusd.reason !== null) {
    warnings.push(`eurusd_${eurusd.reason}`);
  }
  if (usdchf.reason !== null) {
    warnings.push(`usdchf_${usdchf.reason}`);
  }
  const costs = readCosts(input, warnings);
  const pipValue = usdchf.ask === null ? null : PIP_VALUE_USD_PER_STANDARD_LOT * usdchf.ask;
  const riskBudget = equityFresh && input.riskPercent !== null && Number.isFinite(input.riskPercent) && input.riskPercent > 0
    ? input.equity! * (input.riskPercent / 100)
    : null;

  if (input.riskPercent !== null && input.riskPercent > DEFAULT_MAX_RISK_PERCENT) {
    statuses.add("RISK_EXCEEDS_LIMIT");
  }

  let theoreticalLots: number | null = null;
  let phase4Lots: number | null = null;
  const stopLossPips = input.stopLossPips;
  if (stopLossPips === null || !Number.isFinite(stopLossPips) || stopLossPips <= 0) {
    warnings.push("invalid_stop");
  } else if (
    equityFresh
    && input.accountCurrency === "CHF"
    && input.riskPercent !== null
    && pipValue !== null
    && costs.complete
    && costs.extraPips !== null
    && costs.commission !== null
  ) {
    const phase4 = calculateRisk({
      accountBalance: input.equity!,
      riskPercent: input.riskPercent,
      pair: "EURUSD",
      stopLossPips,
      accountCurrency: "CHF",
      quoteToAccountRate: usdchf.ask!,
    });
    if (phase4.ok) {
      phase4Lots = phase4.positionSizeLots;
    } else if (phase4.error === "risk_percent_limit") {
      statuses.add("RISK_EXCEEDS_LIMIT");
    } else if (phase4.error === "lot_size_limit" && costs.extraPips === 0 && costs.commission === 0) {
      statuses.add("RISK_EXCEEDS_LIMIT");
    }
    const distance = stopLossPips + costs.extraPips;
    const lossPerLot = distance * pipValue + costs.commission;
    if (distance > 0 && lossPerLot > 0 && riskBudget !== null) {
      theoreticalLots = riskBudget / lossPerLot;
      if (theoreticalLots > DEFAULT_MAX_LOTS) {
        statuses.add("RISK_EXCEEDS_LIMIT");
      }
    }
  }

  if (theoreticalLots !== null && costs.complete && costs.commission === 0 && costs.extraPips === 0 && phase4Lots !== null) {
    if (Math.abs(theoreticalLots - phase4Lots) > 1e-9) {
      warnings.push("phase4_mismatch");
      theoreticalLots = null;
    }
  }

  let finalLots: string | null = null;
  let apiAmount: string | null = null;
  if (theoreticalLots !== null && theoreticalLots < VERIFIED_MIN_STANDARD_LOTS) {
    statuses.add("SIZE_BELOW_MINIMUM");
  }
  // The strategy wiki documents a one-unit order step. getTradeAmountIncrement() still has no unit, so this gate stays closed.
  if (!input.incrementUnitVerified || input.amountSpec === null) {
    statuses.add("SIZE_INCREMENT_UNKNOWN");
    warnings.push("increment_unit_undocumented");
  } else if (
    theoreticalLots !== null
    && theoreticalLots >= VERIFIED_MIN_STANDARD_LOTS
    && theoreticalLots <= DEFAULT_MAX_LOTS
    && input.riskPercent !== null
    && input.riskPercent <= DEFAULT_MAX_RISK_PERCENT
  ) {
    const rounded = roundDownToSpec(theoreticalLots, input.amountSpec);
    if (!rounded.ok) {
      statuses.add(rounded.error === "below_minimum" ? "SIZE_BELOW_MINIMUM" : "SIZE_INCREMENT_UNKNOWN");
    } else if (Number(rounded.lots) < VERIFIED_MIN_STANDARD_LOTS) {
      statuses.add("SIZE_BELOW_MINIMUM");
    } else {
      finalLots = rounded.lots;
      apiAmount = rounded.apiAmount;
    }
  }

  const units = finalLots === null ? unitsFromLots(theoreticalLots) : Number(finalLots) * 100_000;
  const margin = estimateEurusdMargin({
    baseUnits: units,
    eurusd: input.eurusd,
    usdchf: input.usdchf,
    normalLeverage: input.normalLeverage,
    weekendLeverage: input.weekendLeverage,
    nowMs: input.nowMs,
  });
  let normalMargin: number | null = null;
  let weekendMargin: number | null = null;
  if (margin.ok) {
    statuses.add("MARGIN_ESTIMATED");
    normalMargin = margin.estimatedNormalMarginChf;
    weekendMargin = margin.estimatedWeekendMarginChf;
    warnings.push("margin_is_estimated_not_broker_confirmed");
  } else {
    warnings.push(margin.reason);
    if (margin.reason === "stale_quote") {
      statuses.add("DATA_STALE");
    }
    if (margin.reason === "wrong_direction") {
      statuses.add("CONVERSION_INVALID");
    }
  }

  const horizon = input.holdingHorizon ?? "unknown";
  let scenario: "normal" | "weekend" = horizon === "intraday" ? "normal" : "weekend";
  if (horizon === "unknown") {
    if (normalMargin !== null && weekendMargin !== null && normalMargin > weekendMargin) {
      scenario = "normal";
    }
    warnings.push("unknown_horizon_uses_higher_estimate");
  }
  const policy = evaluateMarginPolicy({
    equity: equityFresh ? input.equity : null,
    usedMargin: input.usedMargin,
    estimatedNormalMargin: normalMargin,
    estimatedWeekendMargin: weekendMargin,
    scenario,
    marginSafetyFactor: input.marginSafetyFactor,
    maxUtilizationPercent: input.maxUtilizationPercent,
  });
  statuses.add(policy.status);
  const approvedPair = input.marginSafetyFactor === DEMO_RISK_POLICY.marginSafetyFactor
    && input.maxUtilizationPercent === DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent;
  if (input.marginSafetyFactor !== null && input.maxUtilizationPercent !== null && !approvedPair) {
    statuses.delete("MARGIN_POLICY_PASS");
    statuses.add("MARGIN_POLICY_FAIL");
    warnings.push("policy_not_the_approved_demo_pair");
  }
  const staleEquity = policy.reason === "missing_equity" && input.equity !== null && Number.isFinite(input.equity) && input.equity > 0;
  if (policy.reason !== null && policy.reason !== "utilization_above_policy" && !staleEquity) {
    warnings.push(policy.reason);
  }

  const riskValid = theoreticalLots !== null
    && theoreticalLots >= VERIFIED_MIN_STANDARD_LOTS
    && theoreticalLots <= DEFAULT_MAX_LOTS
    && costs.complete
    && equityFresh
    && input.riskPercent !== null
    && input.riskPercent > 0
    && input.riskPercent <= DEFAULT_MAX_RISK_PERCENT
    && !statuses.has("CONVERSION_INVALID")
    && !statuses.has("DATA_STALE")
    && !warnings.includes("phase4_mismatch");
  if (riskValid) {
    statuses.add("RISK_VALID");
  }

  return {
    instrument: "EURUSD",
    direction: input.direction,
    accountCurrency: input.accountCurrency,
    equity: input.equity,
    riskBudgetChf: riskBudget,
    stopLossPips: input.stopLossPips,
    pipValueChfPerStandardLot: pipValue,
    theoreticalLots,
    phase4LotsExcludingExtraCosts: phase4Lots,
    finalLots,
    apiAmount,
    estimatedNormalMarginChf: normalMargin,
    estimatedWeekendMarginChf: weekendMargin,
    marginScenario: normalMargin === null && weekendMargin === null ? null : scenario,
    projectedUsedMarginChf: policy.projectedUsedMarginChf,
    projectedNormalUtilizationPercent: policy.projectedNormalUtilizationPercent,
    projectedWeekendUtilizationPercent: policy.projectedWeekendUtilizationPercent,
    projectedUtilizationMeaning: "tradexa_estimate_not_broker_use_of_leverage",
    executionCosts: {
      spreadTreatment: input.spreadTreatment,
      spreadPips: input.spreadPips,
      slippagePips: input.slippagePips,
      commissionChfPerLotRoundTrip: input.commissionChfPerLotRoundTrip,
      complete: costs.complete,
    },
    statuses: PLAN_STATUSES.filter((status) => statuses.has(status)),
    warnings,
    approvedPolicyApplied: approvedPair && statuses.has("MARGIN_POLICY_PASS"),
    executionReady: false,
    orderAuthorized: false,
    brokerVerifiedMargin: false,
  };
}

function freshEnough(quote: BrokerQuote, symbol: string, nowMs: number, statuses: Set<PlanStatus>): { ask: number | null; reason: string | null } {
  const decision = assessBrokerQuote(quote, symbol, nowMs);
  if (!decision.ok) {
    if (decision.reason === "stale_quote" || decision.reason === "missing_timestamp" || decision.reason === "future_timestamp" || decision.reason === "missing_quote") {
      statuses.add("DATA_STALE");
    }
    if (symbol === "USDCHF" && (decision.reason === "wrong_instrument" || decision.reason === "wrong_source" || decision.reason === "invalid_price" || decision.reason === "crossed")) {
      statuses.add("CONVERSION_INVALID");
    }
    return { ask: null, reason: decision.reason };
  }
  return { ask: decision.ask, reason: null };
}

function readCosts(input: PositionPlanInput, warnings: string[]): { complete: boolean; extraPips: number | null; commission: number | null } {
  if (input.spreadTreatment === null || input.slippagePips === null || input.commissionChfPerLotRoundTrip === null) {
    warnings.push("execution_costs_incomplete");
    return { complete: false, extraPips: null, commission: null };
  }
  if (!Number.isFinite(input.slippagePips) || input.slippagePips < 0 || !Number.isFinite(input.commissionChfPerLotRoundTrip) || input.commissionChfPerLotRoundTrip < 0) {
    warnings.push("execution_costs_incomplete");
    return { complete: false, extraPips: null, commission: null };
  }
  if (input.spreadTreatment === "included_in_stop") {
    return { complete: true, extraPips: input.slippagePips, commission: input.commissionChfPerLotRoundTrip };
  }
  if (input.spreadPips === null || !Number.isFinite(input.spreadPips) || input.spreadPips < 0) {
    warnings.push("execution_costs_incomplete");
    return { complete: false, extraPips: null, commission: null };
  }
  return { complete: true, extraPips: input.spreadPips + input.slippagePips, commission: input.commissionChfPerLotRoundTrip };
}

function unitsFromLots(lots: number | null): number | null {
  if (lots === null || !Number.isFinite(lots) || lots <= 0) {
    return null;
  }
  return lots * 100_000;
}

function roundDownToSpec(lots: number, spec: AmountSpec): { ok: true; lots: string; apiAmount: string } | { ok: false; error: "below_minimum" | "invalid_amount" } {
  const units = Math.floor(lots * 100_000 + 1e-6);
  if (units <= 0 || spec.amountPerContract <= 0n || spec.incrementContracts <= 0n || spec.minContracts <= 0n) {
    return { ok: false, error: "invalid_amount" };
  }
  const amountPerContract = spec.amountPerContract;
  let contracts = BigInt(units) / amountPerContract;
  if (contracts < spec.minContracts) {
    return { ok: false, error: "below_minimum" };
  }
  const steps = (contracts - spec.minContracts) / spec.incrementContracts;
  contracts = spec.minContracts + steps * spec.incrementContracts;
  const baseUnits = contracts * amountPerContract;
  const text = formatLots(baseUnits);
  const converted = convertLotText(text, spec);
  if (!converted.ok) {
    return { ok: false, error: converted.error === "below_minimum" ? "below_minimum" : "invalid_amount" };
  }
  return { ok: true, lots: converted.lots, apiAmount: converted.apiAmount };
}

function formatLots(baseUnits: bigint): string {
  const whole = baseUnits / 100_000n;
  const fraction = baseUnits % 100_000n;
  if (fraction === 0n) {
    return whole.toString();
  }
  return `${whole.toString()}.${fraction.toString().padStart(5, "0").replace(/0+$/, "")}`;
}
