import { describeEurusdUnits } from "./amountUnits.js";
import { DEMO_RISK_POLICY } from "./demoRiskPolicy.js";
import { requiredMarginScenario } from "./execution/authorization.js";
import { estimateEurusdMargin, evaluateMarginPolicy } from "./marginEstimate.js";
import { calculateDemoPositionPlan, type PositionPlanInput } from "./positionPlan.js";

const TENTH_PIP = 0.00001;

export type PreflightInput = PositionPlanInput & {
  accountState: string | null;
  exposureKnown: boolean;
  leverageInputsVerified: boolean;
  takeProfitPips: number | null;
  entryPrice: number | null;
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
  requestedUnits: string | null;
};

export type PreflightResult = {
  orderAuthorized: false;
  executionAvailable: false;
  status: "NOT_AUTHORIZED";
  accountEligible: boolean;
  quoteEligible: boolean;
  conversionEligible: boolean;
  riskEligible: boolean;
  pipValueChfPerStandardLot: number | null;
  theoreticalLots: number | null;
  amountGrid: "documented_one_eur_unit" | "rejected";
  amountUnits: string | null;
  apiAmount: string | null;
  getterIncrementUnit: "UNKNOWN";
  brokerAcceptedAmount: false;
  estimatedNormalMarginChf: number | null;
  estimatedWeekendMarginChf: number | null;
  marginSource: "ESTIMATED_NORMAL_MARGIN" | "ESTIMATED_WEEKEND_MARGIN" | "UNKNOWN";
  marginConfidence: "estimated" | "unknown";
  brokerVerifiedMargin: false;
  projectedUtilizationPercent: number | null;
  policyStatus: "MARGIN_POLICY_NOT_APPROVED" | "MARGIN_POLICY_PASS" | "MARGIN_POLICY_FAIL";
  policyApproved: boolean;
  policyScope: "DEMO_PLANNING_AND_TESTING_ONLY";
  policyApprovedOn: "2026-11-20";
  liveTrading: false;
  appliedSafetyFactor: number;
  appliedUtilizationLimitPercent: number;
  stopLossValid: boolean;
  takeProfitValid: boolean;
  failedReasons: string[];
};

/** Read-only pre-trade check. It cannot authorize or submit an order. */
export function validateDemoPreflight(input: PreflightInput): PreflightResult {
  const safetyFactor = input.marginSafetyFactor ?? DEMO_RISK_POLICY.marginSafetyFactor;
  const utilizationLimit = input.maxUtilizationPercent ?? DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent;
  const approvedPair = safetyFactor === DEMO_RISK_POLICY.marginSafetyFactor
    && utilizationLimit === DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent;
  const plan = calculateDemoPositionPlan({
    ...input,
    marginSafetyFactor: safetyFactor,
    maxUtilizationPercent: utilizationLimit,
    incrementUnitVerified: false,
  });
  const failed = new Set<string>();
  const accountEligible = input.verifiedDemo === true
    && input.accountType === "DEMO"
    && input.accountCurrency === "CHF"
    && input.connected === true
    && input.global === false
    && (input.accountState === "OK" || input.accountState === "OK_NO_MARGIN_CALL")
    && input.exposureKnown === true
    && !plan.statuses.includes("ACCOUNT_UNVERIFIED")
    && !plan.warnings.includes("missing_equity")
    && !plan.warnings.includes("stale_equity");
  if (!accountEligible) {
    failed.add(plan.warnings.includes("missing_equity") ? "missing_equity" : "account_unverified");
  }
  const quoteEligible = !plan.statuses.includes("DATA_STALE") && !plan.warnings.some((warning) => warning.startsWith("eurusd_") || warning.startsWith("usdchf_"));
  if (!quoteEligible) {
    failed.add(plan.statuses.includes("DATA_STALE") ? "stale_quote" : "quote_invalid");
  }
  const conversionEligible = quoteEligible
    && input.accountCurrency === "CHF"
    && !plan.statuses.includes("CONVERSION_INVALID")
    && plan.pipValueChfPerStandardLot !== null;
  if (quoteEligible && !conversionEligible) {
    failed.add("conversion_invalid");
  }
  const riskEligible = plan.statuses.includes("RISK_VALID");
  if (!riskEligible) {
    failed.add(plan.statuses.includes("RISK_EXCEEDS_LIMIT") ? "risk_exceeds_limit" : "risk_incomplete");
  }

  const amount = resolveAmount(input.requestedUnits, plan.theoreticalLots);
  if (amount.error !== null) {
    failed.add(amount.error);
  }
  const marginAllowed = amount.error === null
    && quoteEligible
    && conversionEligible
    && input.accountCurrency === "CHF"
    && input.leverageInputsVerified === true
    && input.normalLeverage !== null
    && input.weekendLeverage !== null;
  const margin = marginAllowed
    ? estimateEurusdMargin({
      baseUnits: Number(amount.units),
      eurusd: input.eurusd,
      usdchf: input.usdchf,
      normalLeverage: input.normalLeverage,
      weekendLeverage: input.weekendLeverage,
      nowMs: input.nowMs,
    })
    : null;
  if (!input.leverageInputsVerified) {
    failed.add("leverage_not_verified");
  }
  const estimatedNormal = margin?.ok === true ? margin.estimatedNormalMarginChf : null;
  const estimatedWeekend = margin?.ok === true ? margin.estimatedWeekendMarginChf : null;
  const scenario = input.holdingHorizon === "intraday" ? "normal" : "weekend";
  let policyStatus: PreflightResult["policyStatus"] = "MARGIN_POLICY_NOT_APPROVED";
  let projected: number | null = null;
  if (!approvedPair) {
    failed.add("MARGIN_POLICY_NOT_APPROVED");
  } else {
    const decision = evaluateMarginPolicy({
      equity: accountEligible ? input.equity : null,
      usedMargin: input.usedMargin,
      estimatedNormalMargin: estimatedNormal,
      estimatedWeekendMargin: estimatedWeekend,
      scenario,
      marginSafetyFactor: safetyFactor,
      maxUtilizationPercent: utilizationLimit,
    });
    policyStatus = decision.status;
    projected = scenario === "normal" ? decision.projectedNormalUtilizationPercent : decision.projectedWeekendUtilizationPercent;
    if (decision.status !== "MARGIN_POLICY_PASS") {
      failed.add(decision.reason ?? "margin_policy_fail");
    }
  }
  const levels = validateLevels(input);
  if (!levels.stopLossValid) {
    failed.add("invalid_stop");
  }
  if (!levels.takeProfitValid) {
    failed.add("invalid_take_profit");
  }
  for (const reason of missingUserDecisions(input)) {
    failed.add(reason);
  }

  return {
    orderAuthorized: false,
    executionAvailable: false,
    status: "NOT_AUTHORIZED",
    accountEligible,
    quoteEligible,
    conversionEligible,
    riskEligible,
    pipValueChfPerStandardLot: plan.pipValueChfPerStandardLot,
    theoreticalLots: plan.theoreticalLots,
    amountGrid: amount.error === null ? "documented_one_eur_unit" : "rejected",
    amountUnits: amount.units,
    apiAmount: amount.apiAmount,
    getterIncrementUnit: "UNKNOWN",
    brokerAcceptedAmount: false,
    estimatedNormalMarginChf: estimatedNormal,
    estimatedWeekendMarginChf: estimatedWeekend,
    marginSource: estimatedNormal === null ? "UNKNOWN" : scenario === "normal" ? "ESTIMATED_NORMAL_MARGIN" : "ESTIMATED_WEEKEND_MARGIN",
    marginConfidence: estimatedNormal === null ? "unknown" : "estimated",
    brokerVerifiedMargin: false,
    projectedUtilizationPercent: projected,
    policyStatus,
    policyApproved: approvedPair && DEMO_RISK_POLICY.policyApproved,
    policyScope: DEMO_RISK_POLICY.policyScope,
    policyApprovedOn: DEMO_RISK_POLICY.approvedOn,
    liveTrading: false,
    appliedSafetyFactor: approvedPair ? safetyFactor : DEMO_RISK_POLICY.marginSafetyFactor,
    appliedUtilizationLimitPercent: approvedPair ? utilizationLimit : DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent,
    stopLossValid: levels.stopLossValid,
    takeProfitValid: levels.takeProfitValid,
    failedReasons: [...failed],
  };
}

/** Names each trading choice the software must not invent. A missing choice stays unauthorized. */
export const ABSENT_USER_DECISION_REASONS = [
  "direction_missing",
  "entry_type_missing",
  "holding_horizon_missing",
  "weekend_permission_missing",
  "risk_percent_missing",
  "spread_treatment_missing",
  "slippage_missing",
  "commission_missing",
  "stop_missing",
  "take_profit_missing",
] as const;

export const USER_DECISION_MESSAGES: Record<(typeof ABSENT_USER_DECISION_REASONS)[number], string> = {
  direction_missing: "Direction is missing. BUY or SELL has not been chosen.",
  entry_type_missing: "Entry type is missing. Only an explicit MARKET entry is accepted.",
  holding_horizon_missing: "Holding horizon is missing.",
  weekend_permission_missing: "Weekend permission has not been chosen.",
  risk_percent_missing: "Risk percentage has not been chosen. The 2% figure is a cap, not a selection.",
  spread_treatment_missing: "Spread treatment has not been chosen.",
  slippage_missing: "Slippage has not been chosen.",
  commission_missing: "Commission has not been chosen.",
  stop_missing: "Stop-loss has not been chosen.",
  take_profit_missing: "Take-profit has not been chosen.",
};

export function missingUserDecisions(input: PreflightInput): string[] {
  const reasons: string[] = [];
  if (input.direction === null) {
    reasons.push("direction_missing");
  }
  if (input.entryType !== "MARKET") {
    reasons.push("entry_type_missing");
  }
  if (input.holdingHorizon == null) {
    reasons.push("holding_horizon_missing");
  }
  if (input.weekendPermission == null) {
    reasons.push("weekend_permission_missing");
  }
  if (input.riskPercent == null) {
    reasons.push("risk_percent_missing");
  }
  if (input.spreadTreatment == null) {
    reasons.push("spread_treatment_missing");
  }
  if (input.slippagePips == null) {
    reasons.push("slippage_missing");
  }
  if (input.commissionChfPerLotRoundTrip == null) {
    reasons.push("commission_missing");
  }
  if (input.stopLossPips == null) {
    reasons.push("stop_missing");
  }
  if (input.takeProfitPips == null) {
    reasons.push("take_profit_missing");
  }
  if (input.holdingHorizon != null && input.weekendPermission != null) {
    const required = requiredMarginScenario(input.holdingHorizon, input.weekendPermission);
    const scenario = input.holdingHorizon === "intraday" ? "normal" : "weekend";
    if (required !== scenario) {
      reasons.push("horizon_margin_inconsistent");
    }
  }
  return reasons;
}

function resolveAmount(requested: string | null, lots: number | null): { units: string | null; apiAmount: string | null; error: string | null } {
  const text = requested ?? (lots === null ? null : Math.floor(lots * 100_000 + 1e-6).toString());
  if (text === null) {
    return { units: null, apiAmount: null, error: "missing_amount" };
  }
  const described = describeEurusdUnits(text);
  if (described.error !== null) {
    return { units: null, apiAmount: null, error: described.error };
  }
  return { units: described.units, apiAmount: described.apiAmount, error: null };
}

function validateLevels(input: PreflightInput): { stopLossValid: boolean; takeProfitValid: boolean } {
  const stopDistance = input.stopLossPips !== null && Number.isFinite(input.stopLossPips) && input.stopLossPips > 0;
  const takeDistance = input.takeProfitPips !== null && Number.isFinite(input.takeProfitPips) && input.takeProfitPips > 0;
  const pricesSupplied = input.entryPrice !== null || input.stopLossPrice !== null || input.takeProfitPrice !== null;
  if (!pricesSupplied) {
    return { stopLossValid: stopDistance, takeProfitValid: takeDistance };
  }
  const entry = input.entryPrice;
  const stop = input.stopLossPrice;
  const take = input.takeProfitPrice;
  const prices = entry !== null && stop !== null && take !== null
    && [entry, stop, take].every((price) => Number.isFinite(price) && price > 0 && onTenthPip(price));
  if (!prices || input.direction === null) {
    return { stopLossValid: false, takeProfitValid: false };
  }
  const sided = input.direction === "BUY" ? stop < entry && take > entry : stop > entry && take < entry;
  return { stopLossValid: stopDistance && sided, takeProfitValid: takeDistance && sided };
}

function onTenthPip(price: number): boolean {
  const ticks = price / TENTH_PIP;
  return Math.abs(ticks - Math.round(ticks)) < 1e-6;
}
