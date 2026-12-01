import { createHash } from "node:crypto";
import { QUOTE_MAX_AGE_MS } from "./conversion.js";
import type { BrokerPreview } from "./firstOrderReadiness.js";
import { RECORDED_USER_MARGIN_OBSERVATION } from "./userReportedPreview.js";

export const PREVIEW_SOURCE_CLASSIFICATIONS = [
  "USER_REPORTED_MANUAL_PREVIEW",
  "TIMESTAMPED_BROKER_UI",
  "BROKER_API_CONFIRMED",
  "ESTIMATED_MARGIN",
] as const;

export type PreviewSourceClassification = (typeof PREVIEW_SOURCE_CLASSIFICATIONS)[number];

const FUTURE_SKEW_MS = 2_000;
const MATCHED_STATUS = "matched_to_quote";

export type ManualPreviewCapture = {
  instrument: string | null;
  accountIdentity: string | null;
  accountType: string | null;
  accountCurrency: string | null;
  displayedAmount: string | null;
  amountUnit: string | null;
  normalRequiredMarginChf: number | null;
  weekendRequiredMarginChf: number | null;
  captureTimestampMs: number | null;
  eurusdBid: number | null;
  eurusdAsk: number | null;
  eurusdQuoteTimestampMs: number | null;
  usdchfBid: number | null;
  usdchfAsk: number | null;
  usdchfQuoteTimestampMs: number | null;
  marginScenario: "normal" | "weekend" | null;
  sourceClassification: PreviewSourceClassification | null;
  previewIdentity: string | null;
  verificationStatus: string | null;
};

export type ManualPreviewPlan = {
  instrument: "EURUSD";
  accountIdentity: string | null;
  accountType: "DEMO";
  accountCurrency: "CHF";
  displayedAmount: string;
  amountUnit: "base_units";
  marginScenario: "normal" | "weekend";
  eurusdBid: number | null;
  eurusdAsk: number | null;
  usdchfBid: number | null;
  usdchfAsk: number | null;
  nowMs: number;
  planPreviewIdentity: string | null;
};

export type ManualPreviewAssessment = {
  usableForCurrentPreflight: boolean;
  brokerApiConfirmed: false;
  orderAuthorized: false;
  executionAvailable: false;
  sourceClassification: PreviewSourceClassification | "unclassified";
  blockers: string[];
};

/** The recorded panel observation. Missing metadata stays null. Nothing here is invented. */
export function recordedUserMarginCapture(): ManualPreviewCapture {
  return {
    instrument: RECORDED_USER_MARGIN_OBSERVATION.instrument,
    accountIdentity: null,
    accountType: "DEMO",
    accountCurrency: RECORDED_USER_MARGIN_OBSERVATION.accountCurrency,
    displayedAmount: RECORDED_USER_MARGIN_OBSERVATION.displayedAmount,
    amountUnit: RECORDED_USER_MARGIN_OBSERVATION.displayedAmountUnit,
    normalRequiredMarginChf: RECORDED_USER_MARGIN_OBSERVATION.normalRequiredMarginChf,
    weekendRequiredMarginChf: RECORDED_USER_MARGIN_OBSERVATION.weekendRequiredMarginChf,
    captureTimestampMs: RECORDED_USER_MARGIN_OBSERVATION.captureTimestamp,
    eurusdBid: RECORDED_USER_MARGIN_OBSERVATION.exactBid,
    eurusdAsk: RECORDED_USER_MARGIN_OBSERVATION.exactAsk,
    eurusdQuoteTimestampMs: null,
    usdchfBid: RECORDED_USER_MARGIN_OBSERVATION.exactUsdchfBid,
    usdchfAsk: RECORDED_USER_MARGIN_OBSERVATION.exactUsdchfAsk,
    usdchfQuoteTimestampMs: null,
    marginScenario: null,
    sourceClassification: RECORDED_USER_MARGIN_OBSERVATION.classification,
    previewIdentity: null,
    verificationStatus: RECORDED_USER_MARGIN_OBSERVATION.verificationStatus,
  };
}

export function computePreviewIdentity(preview: {
  instrument: string | null;
  accountIdentity?: string | null;
  accountType: string | null;
  accountCurrency: string | null;
  eurusdUnits?: string | null;
  displayedAmount?: string | null;
  amountUnit?: string | null;
  displayedRequiredMarginChf?: number | null;
  normalRequiredMarginChf?: number | null;
  displayedWeekendRequiredMarginChf?: number | null;
  weekendRequiredMarginChf?: number | null;
  previewTimestamp?: number | null;
  captureTimestampMs?: number | null;
  eurusdBid: number | null;
  eurusdAsk: number | null;
  eurusdTimestamp?: number | null;
  eurusdQuoteTimestampMs?: number | null;
  usdchfBid: number | null;
  usdchfAsk: number | null;
  usdchfTimestamp?: number | null;
  usdchfQuoteTimestampMs?: number | null;
  marginScenario: "normal" | "weekend" | null;
  sourceClassification?: string | null;
  verificationStatus?: string | null;
}): string {
  const canonical = [
    preview.instrument,
    preview.accountIdentity,
    preview.accountType,
    preview.accountCurrency,
    preview.eurusdUnits ?? preview.displayedAmount,
    preview.amountUnit,
    preview.displayedRequiredMarginChf ?? preview.normalRequiredMarginChf,
    preview.displayedWeekendRequiredMarginChf ?? preview.weekendRequiredMarginChf,
    preview.previewTimestamp ?? preview.captureTimestampMs,
    preview.eurusdBid,
    preview.eurusdAsk,
    preview.eurusdTimestamp ?? preview.eurusdQuoteTimestampMs,
    preview.usdchfBid,
    preview.usdchfAsk,
    preview.usdchfTimestamp ?? preview.usdchfQuoteTimestampMs,
    preview.marginScenario,
    preview.sourceClassification,
    preview.verificationStatus,
  ].map((part) => (part == null ? "" : String(part))).join("|");
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * Checks one manual preview against one plan. A passing result is still not an order authorization.
 * Broker API confirmation is never granted by this function.
 */
export function assessManualPreview(capture: ManualPreviewCapture, plan: ManualPreviewPlan): ManualPreviewAssessment {
  const blockers: string[] = [];
  const source = capture.sourceClassification;
  if (source === "USER_REPORTED_MANUAL_PREVIEW") {
    blockers.push("user_reported_preview_not_authorization_input");
  } else if (source === "BROKER_API_CONFIRMED") {
    blockers.push("manual_ui_cannot_be_labeled_broker_api_confirmed");
  } else if (source === "ESTIMATED_MARGIN") {
    blockers.push("estimated_margin_not_a_preview");
  } else if (source !== "TIMESTAMPED_BROKER_UI") {
    blockers.push("source_classification_missing");
  }
  if (capture.instrument == null || capture.instrument.length === 0) {
    blockers.push("instrument_missing");
  } else if (capture.instrument !== plan.instrument) {
    blockers.push("instrument_mismatch");
  }
  if (capture.accountIdentity == null || capture.accountIdentity.trim().length === 0) {
    blockers.push("account_identity_missing");
  } else if (!isAccountFingerprint(capture.accountIdentity)) {
    blockers.push("ACCOUNT_ID_UNAVAILABLE");
  } else if (!isAccountFingerprint(plan.accountIdentity)) {
    blockers.push("account_identity_unavailable_for_match");
  } else if (capture.accountIdentity !== plan.accountIdentity) {
    blockers.push("account_identity_mismatch");
  }
  if (capture.accountType == null) {
    blockers.push("account_type_missing");
  } else if (capture.accountType !== plan.accountType) {
    blockers.push("account_type_mismatch");
  }
  if (capture.accountCurrency == null) {
    blockers.push("account_currency_missing");
  } else if (capture.accountCurrency !== plan.accountCurrency) {
    blockers.push("account_currency_mismatch");
  }
  if (capture.displayedAmount == null) {
    blockers.push("displayed_amount_missing");
  } else if (capture.displayedAmount !== plan.displayedAmount) {
    blockers.push("displayed_amount_mismatch");
  }
  if (capture.amountUnit == null) {
    blockers.push("amount_unit_missing");
  } else if (capture.amountUnit === "displayed_units") {
    blockers.push("amount_unit_not_verified");
  } else if (capture.amountUnit !== plan.amountUnit) {
    blockers.push("amount_unit_mismatch");
  }
  if (!positiveMargin(capture.normalRequiredMarginChf)) {
    blockers.push("normal_required_margin_missing");
  }
  if (!positiveMargin(capture.weekendRequiredMarginChf)) {
    blockers.push("weekend_required_margin_missing");
  }
  pushTimestamp(blockers, capture.captureTimestampMs, plan.nowMs, "capture_timestamp");
  pushTimestamp(blockers, capture.eurusdQuoteTimestampMs, plan.nowMs, "eurusd_quote_timestamp");
  pushTimestamp(blockers, capture.usdchfQuoteTimestampMs, plan.nowMs, "usdchf_quote_timestamp");
  pushMatchingWindow(blockers, capture);
  pushPrice(blockers, capture.eurusdBid, plan.eurusdBid, "eurusd_bid");
  pushPrice(blockers, capture.eurusdAsk, plan.eurusdAsk, "eurusd_ask");
  pushPrice(blockers, capture.usdchfBid, plan.usdchfBid, "usdchf_bid");
  pushPrice(blockers, capture.usdchfAsk, plan.usdchfAsk, "usdchf_ask");
  if (capture.marginScenario == null) {
    blockers.push("margin_scenario_missing");
  } else if (capture.marginScenario !== plan.marginScenario) {
    blockers.push("margin_scenario_mismatch");
  }
  if (capture.verificationStatus == null) {
    blockers.push("verification_status_missing");
  } else if (capture.verificationStatus !== MATCHED_STATUS) {
    blockers.push("verification_status_not_matched");
  }
  const identity = computePreviewIdentity({
    instrument: capture.instrument,
    accountIdentity: capture.accountIdentity,
    accountType: capture.accountType,
    accountCurrency: capture.accountCurrency,
    displayedAmount: capture.displayedAmount,
    amountUnit: capture.amountUnit,
    normalRequiredMarginChf: capture.normalRequiredMarginChf,
    weekendRequiredMarginChf: capture.weekendRequiredMarginChf,
    captureTimestampMs: capture.captureTimestampMs,
    eurusdBid: capture.eurusdBid,
    eurusdAsk: capture.eurusdAsk,
    eurusdQuoteTimestampMs: capture.eurusdQuoteTimestampMs,
    usdchfBid: capture.usdchfBid,
    usdchfAsk: capture.usdchfAsk,
    usdchfQuoteTimestampMs: capture.usdchfQuoteTimestampMs,
    marginScenario: capture.marginScenario,
    sourceClassification: capture.sourceClassification,
    verificationStatus: capture.verificationStatus,
  });
  if (capture.previewIdentity == null || capture.previewIdentity.length === 0) {
    blockers.push("preview_identity_missing");
  } else if (capture.previewIdentity !== identity) {
    blockers.push("preview_identity_mismatch");
  } else if (plan.planPreviewIdentity == null) {
    blockers.push("preview_identity_not_bound_to_plan");
  } else if (plan.planPreviewIdentity !== capture.previewIdentity) {
    blockers.push("preview_identity_not_current_plan");
  }
  return {
    usableForCurrentPreflight: blockers.length === 0 && source === "TIMESTAMPED_BROKER_UI",
    brokerApiConfirmed: false,
    orderAuthorized: false,
    executionAvailable: false,
    sourceClassification: source ?? "unclassified",
    blockers,
  };
}

export function fingerprintAccountId(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return createHash("sha256").update(trimmed, "utf8").digest("hex");
}

export function isAccountFingerprint(value: string | null | undefined): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

export function readAccountIdentity(status: unknown, fingerprint: unknown): {
  accountIdStatus: "available" | "ACCOUNT_ID_UNAVAILABLE";
  accountIdFingerprint: string | null;
} {
  if (status === "available" && isAccountFingerprint(typeof fingerprint === "string" ? fingerprint : null)) {
    return { accountIdStatus: "available", accountIdFingerprint: fingerprint as string };
  }
  return { accountIdStatus: "ACCOUNT_ID_UNAVAILABLE", accountIdFingerprint: null };
}

export function previewIdentityBlocker(preview: BrokerPreview): "preview_identity_missing" | "preview_identity_mismatch" | null {
  if (preview.previewIdentity == null || preview.previewIdentity.length === 0) {
    return "preview_identity_missing";
  }
  if (preview.previewIdentity !== computePreviewIdentity(preview)) {
    return "preview_identity_mismatch";
  }
  return null;
}

function pushTimestamp(blockers: string[], timestamp: number | null, nowMs: number, name: string): void {
  if (timestamp == null || !Number.isFinite(timestamp)) {
    blockers.push(`${name}_missing`);
    return;
  }
  if (timestamp > nowMs + FUTURE_SKEW_MS) {
    blockers.push(`${name}_in_future`);
    return;
  }
  if (nowMs - timestamp > QUOTE_MAX_AGE_MS) {
    blockers.push(`${name}_stale`);
  }
}

function pushMatchingWindow(blockers: string[], capture: ManualPreviewCapture): void {
  const times = [capture.captureTimestampMs, capture.eurusdQuoteTimestampMs, capture.usdchfQuoteTimestampMs];
  if (times.some((time) => time == null || !Number.isFinite(time))) {
    return;
  }
  const values = times as number[];
  if (Math.max(...values) - Math.min(...values) > QUOTE_MAX_AGE_MS) {
    blockers.push("preview_quote_window_mismatch");
  }
}

function pushPrice(blockers: string[], actual: number | null, expected: number | null, name: string): void {
  if (actual == null || !Number.isFinite(actual)) {
    blockers.push(`${name}_missing`);
    return;
  }
  if (expected == null || !Number.isFinite(expected)) {
    blockers.push(`${name}_plan_unavailable`);
    return;
  }
  if (actual !== expected) {
    blockers.push(`${name}_mismatch`);
  }
}

function positiveMargin(value: number | null): boolean {
  return value != null && Number.isFinite(value) && value > 0;
}
