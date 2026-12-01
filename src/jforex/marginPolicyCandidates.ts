import { DEMO_RISK_POLICY } from "./demoRiskPolicy.js";

/** Earlier review pair. The approval record is DEMO_RISK_POLICY, and it covers demo planning only. */
export const MARGIN_POLICY_CANDIDATES = [
  {
    name: "review_factor_2_utilization_25",
    marginSafetyFactor: DEMO_RISK_POLICY.marginSafetyFactor,
    maxUtilizationPercent: DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent,
    approvedForDemoPlanning: DEMO_RISK_POLICY.policyApproved,
    liveTrading: DEMO_RISK_POLICY.liveTrading,
  },
] as const;
