import { describeEurusdUnits } from "./amountUnits.js";
import { QUOTE_MAX_AGE_MS } from "./conversion.js";
import { DEMO_RISK_POLICY } from "./demoRiskPolicy.js";
import { previewIdentityBlocker, isAccountFingerprint, type PreviewSourceClassification } from "./manualPreviewCapture.js";
import { validateDemoPreflight, type PreflightInput } from "./preflight.js";

/** Real Dukascopy execution is still closed. Mock infrastructure does not remove these. */
export const EXECUTION_BLOCKERS = [
  "real_broker_submit_disabled",
  "broker_side_stop_unverified",
  "broker_side_target_unverified",
  "actual_dukascopy_fill_unverified",
] as const;

export const MOCK_INFRASTRUCTURE = [
  "durable_order_intent",
  "duplicate_order_prevention",
  "mock_acknowledgement",
  "mock_fill_verification",
  "timeout_reconciliation",
  "restart_recovery",
  "mock_fill_price",
  "position_reconciliation",
] as const;

export type BrokerPreview = {
  accountType: string | null;
  accountCurrency: string | null;
  instrument: string | null;
  marginScenario: "normal" | "weekend" | null;
  eurusdUnits: string | null;
  displayedRequiredMarginChf: number | null;
  displayedWeekendRequiredMarginChf: number | null;
  previewTimestamp: number | null;
  eurusdBid: number | null;
  eurusdAsk: number | null;
  eurusdTimestamp: number | null;
  usdchfBid: number | null;
  usdchfAsk: number | null;
  usdchfTimestamp: number | null;
  policyVersion: string | null;
  sourceClassification?: PreviewSourceClassification | null;
  accountIdentity?: string | null;
  amountUnit?: string | null;
  previewIdentity?: string | null;
  verificationStatus?: string | null;
};

export type FirstOrderInput = PreflightInput & {
  preview: BrokerPreview | null;
  filledOrderCount: number | null;
  pendingOrderCount: number | null;
  emergencyHaltEnabled: boolean | null;
  manualAuthorization: { granted: boolean; oneTime: boolean; amountUnits: string; grantedAt: number } | null;
  parameterBoundAuthorization?: boolean;
  accountIdentity?: string | null;
};

export type FirstOrderReadiness = {
  readiness: "NOT_READY";
  orderAuthorized: false;
  executionAvailable: false;
  proposedUnits: string;
  apiAmount: string | null;
  getterIncrementUnit: "UNKNOWN";
  displayedMargin: "broker_ui" | "user_reported" | "absent";
  estimatedMargin: "tradexa_estimate" | "absent";
  brokerVerifiedMargin: false;
  mockInfrastructure: typeof MOCK_INFRASTRUCTURE;
  dukascopySubmission: "disabled";
  failedGates: string[];
};

/** Checklist for a future manual DEMO order. It cannot submit or authorize one. */
export function assessFirstDemoOrderReadiness(input: FirstOrderInput): FirstOrderReadiness {
  const proposedUnits = "1000";
  const amount = describeEurusdUnits(input.requestedUnits ?? proposedUnits);
  const preflight = validateDemoPreflight({ ...input, requestedUnits: input.requestedUnits ?? proposedUnits });
  const failed = new Set<string>(EXECUTION_BLOCKERS);
  for (const reason of preflight.failedReasons) {
    failed.add(reason);
  }
  if (amount.apiAmount !== "0.001" || amount.units !== proposedUnits) {
    failed.add(amount.error ?? "amount_not_minimum_demo_order");
  }
  if (preflight.policyApproved !== true || preflight.policyScope !== DEMO_RISK_POLICY.policyScope) {
    failed.add("policy_not_approved");
  }
  if (input.filledOrderCount !== 0 || input.pendingOrderCount !== 0) {
    failed.add("existing_orders_or_positions");
  }
  if (input.emergencyHaltEnabled !== false) {
    failed.add("emergency_halt");
  }
  const authorization = input.manualAuthorization;
  if (authorization === null || authorization.granted !== true || authorization.oneTime !== true || authorization.amountUnits !== proposedUnits) {
    failed.add("manual_authorization_missing");
  } else if (!Number.isFinite(authorization.grantedAt) || input.nowMs - authorization.grantedAt > QUOTE_MAX_AGE_MS || authorization.grantedAt > input.nowMs) {
    failed.add("manual_authorization_stale");
  }
  if (input.parameterBoundAuthorization !== true) {
    failed.add("manual_authorization_not_parameter_bound");
  }
  const preview = assessPreview(input.preview, proposedUnits, input.nowMs, {
    marginScenario: input.holdingHorizon === "intraday" ? "normal" : "weekend",
    eurusdBid: input.eurusd.bid,
    eurusdAsk: input.eurusd.ask,
    usdchfBid: input.usdchf.bid,
    usdchfAsk: input.usdchf.ask,
    accountIdentity: input.accountIdentity ?? null,
  });
  if (preview !== null) {
    failed.add(preview);
  }
  return {
    readiness: "NOT_READY",
    orderAuthorized: false,
    executionAvailable: false,
    proposedUnits,
    apiAmount: amount.apiAmount,
    getterIncrementUnit: "UNKNOWN",
    displayedMargin: displayedMarginLabel(input.preview),
    estimatedMargin: preflight.marginConfidence === "estimated" ? "tradexa_estimate" : "absent",
    brokerVerifiedMargin: false,
    mockInfrastructure: MOCK_INFRASTRUCTURE,
    dukascopySubmission: "disabled",
    failedGates: [...failed],
  };
}

function assessPreview(
  preview: BrokerPreview | null,
  units: string,
  nowMs: number,
  expected: {
    marginScenario: "normal" | "weekend";
    eurusdBid: number | null;
    eurusdAsk: number | null;
    usdchfBid: number | null;
    usdchfAsk: number | null;
    accountIdentity: string | null;
  },
): string | null {
  if (preview === null) {
    return "fresh_broker_preview_missing";
  }
  if (preview.sourceClassification === "USER_REPORTED_MANUAL_PREVIEW") {
    return "user_reported_preview_not_authorization_input";
  }
  if (preview.accountType !== "DEMO" || preview.accountCurrency !== "CHF" || preview.eurusdUnits !== units) {
    return "broker_preview_mismatch";
  }
  if (preview.instrument !== "EURUSD") {
    return "broker_preview_instrument_mismatch";
  }
  if (preview.marginScenario === null) {
    return "broker_preview_scenario_missing";
  }
  if (preview.marginScenario !== expected.marginScenario) {
    return "broker_preview_scenario_mismatch";
  }
  if (
    preview.eurusdBid !== expected.eurusdBid
    || preview.eurusdAsk !== expected.eurusdAsk
    || preview.usdchfBid !== expected.usdchfBid
    || preview.usdchfAsk !== expected.usdchfAsk
  ) {
    return "broker_preview_quote_mismatch";
  }
  if (preview.policyVersion !== DEMO_RISK_POLICY.approvedOn) {
    return "broker_preview_policy_mismatch";
  }
  if (!positiveMargin(preview.displayedRequiredMarginChf) || !positiveMargin(preview.displayedWeekendRequiredMarginChf)) {
    return "broker_preview_margin_missing";
  }
  const times = [preview.previewTimestamp, preview.eurusdTimestamp, preview.usdchfTimestamp];
  if (times.some((time) => time === null || !Number.isFinite(time) || nowMs - time > QUOTE_MAX_AGE_MS || time > nowMs)) {
    return "stale_broker_preview";
  }
  if (preview.sourceClassification === "BROKER_API_CONFIRMED") {
    return "manual_ui_cannot_be_labeled_broker_api_confirmed";
  }
  if (preview.sourceClassification === "ESTIMATED_MARGIN") {
    return "estimated_margin_not_a_preview";
  }
  if (preview.sourceClassification !== "TIMESTAMPED_BROKER_UI") {
    return "source_classification_missing";
  }
  if (preview.amountUnit !== "base_units") {
    return "amount_unit_not_verified";
  }
  if (preview.accountIdentity == null || preview.accountIdentity.trim().length === 0) {
    return "account_identity_missing";
  }
  if (!isAccountFingerprint(preview.accountIdentity)) {
    return "ACCOUNT_ID_UNAVAILABLE";
  }
  if (!isAccountFingerprint(expected.accountIdentity) || expected.accountIdentity !== preview.accountIdentity) {
    return "account_identity_mismatch";
  }
  if (preview.verificationStatus !== "matched_to_quote") {
    return "verification_status_not_matched";
  }
  return previewIdentityBlocker(preview);
}

function displayedMarginLabel(preview: BrokerPreview | null): FirstOrderReadiness["displayedMargin"] {
  if (!positiveMargin(preview?.displayedRequiredMarginChf ?? null)) {
    return "absent";
  }
  if (preview?.sourceClassification === "USER_REPORTED_MANUAL_PREVIEW") {
    return "user_reported";
  }
  if (preview?.sourceClassification === "TIMESTAMPED_BROKER_UI") {
    return "broker_ui";
  }
  return "absent";
}

function positiveMargin(value: number | null): boolean {
  return value !== null && Number.isFinite(value) && value > 0;
}
