/**
 * Approved on 2026-11-20 for DEMO planning and testing only.
 * This is not a live-trading policy and it does not authorize an order.
 */
export const DEMO_RISK_POLICY = {
  marginSafetyFactor: 2.0,
  maxProjectedMarginUtilizationPercent: 25,
  policyApproved: true,
  policyScope: "DEMO_PLANNING_AND_TESTING_ONLY",
  approvedOn: "2026-11-20",
  liveTrading: false,
} as const;

export type PolicyCalculation = {
  bufferedMarginChf: number | null;
  projectedUsedMarginChf: number | null;
  utilizationPercent: number | null;
  status: "MARGIN_POLICY_PASS" | "MARGIN_POLICY_FAIL";
  brokerVerified: false;
  reason: "missing_equity" | "missing_margin" | "utilization_above_policy" | null;
};

/** Applies the approved demo factor to a supplied margin figure. The figure is not broker-confirmed. */
export function applyDemoRiskPolicy(input: {
  estimatedMarginChf: number | null;
  equityChf: number | null;
  usedMarginChf: number | null;
}): PolicyCalculation {
  if (input.equityChf === null || !Number.isFinite(input.equityChf) || input.equityChf <= 0) {
    return { bufferedMarginChf: null, projectedUsedMarginChf: null, utilizationPercent: null, status: "MARGIN_POLICY_FAIL", brokerVerified: false, reason: "missing_equity" };
  }
  if (
    input.estimatedMarginChf === null
    || input.usedMarginChf === null
    || !Number.isFinite(input.estimatedMarginChf)
    || !Number.isFinite(input.usedMarginChf)
    || input.estimatedMarginChf <= 0
    || input.usedMarginChf < 0
  ) {
    return { bufferedMarginChf: null, projectedUsedMarginChf: null, utilizationPercent: null, status: "MARGIN_POLICY_FAIL", brokerVerified: false, reason: "missing_margin" };
  }
  const bufferedMarginChf = DEMO_RISK_POLICY.marginSafetyFactor * input.estimatedMarginChf;
  const projectedUsedMarginChf = input.usedMarginChf + bufferedMarginChf;
  const utilizationPercent = (projectedUsedMarginChf / input.equityChf) * 100;
  const pass = utilizationPercent <= DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent;
  return {
    bufferedMarginChf,
    projectedUsedMarginChf,
    utilizationPercent,
    status: pass ? "MARGIN_POLICY_PASS" : "MARGIN_POLICY_FAIL",
    brokerVerified: false,
    reason: pass ? null : "utilization_above_policy",
  };
}
