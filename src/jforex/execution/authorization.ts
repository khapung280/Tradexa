import { createHash } from "node:crypto";
import { describeEurusdUnits } from "../amountUnits.js";
import { QUOTE_MAX_AGE_MS } from "../conversion.js";
import { DEMO_RISK_POLICY } from "../demoRiskPolicy.js";
import type { BrokerPreview } from "../firstOrderReadiness.js";
import { previewIdentityBlocker, isAccountFingerprint } from "../manualPreviewCapture.js";
import { DEFAULT_MAX_RISK_PERCENT } from "../../risk/limits.js";

const TENTH_PIP = 0.00001;

export type BoundOrderParameters = {
  accountType: string;
  accountCurrency: string;
  accountIdentity: string | null;
  symbol: string;
  direction: "BUY" | "SELL";
  entryType: "MARKET" | null;
  baseUnits: string;
  standardLots: string;
  apiAmount: string;
  entryBid: number;
  entryAsk: number;
  entryTimestamp: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  riskPercent: number;
  usdchfBid: number;
  usdchfAsk: number;
  usdchfTimestamp: number;
  preview: BrokerPreview;
  policyVersion: string;
  slippagePips: number;
  commissionChfPerLotRoundTrip: number;
  spreadTreatment: "included_in_stop" | "add_adverse_spread" | null;
  spreadPips: number | null;
  holdingHorizon: "intraday" | "overnight" | "weekend" | "unknown";
  weekendPermission: boolean;
  marginScenario: "normal" | "weekend";
  expiresAt: number;
};

export type AuthorizationCheck =
  | { ok: true; hash: string }
  | { ok: false; reasons: string[] };

/** Binds one manual DEMO authorization to the exact order. It does not submit anything. */
export function assessBoundAuthorization(input: BoundOrderParameters, nowMs: number): AuthorizationCheck {
  const reasons: string[] = [];
  if (input.accountType !== "DEMO") {
    reasons.push("account_mismatch");
  }
  if (input.accountCurrency !== "CHF") {
    reasons.push("account_currency_mismatch");
  }
  if (input.symbol !== "EURUSD") {
    reasons.push("wrong_instrument");
  }
  if (input.direction !== "BUY" && input.direction !== "SELL") {
    reasons.push("direction_missing");
  }
  if (input.entryType !== "MARKET") {
    reasons.push("entry_type_missing");
  }
  const amount = describeEurusdUnits(input.baseUnits);
  if (amount.error !== null || amount.units === null || amount.apiAmount === null) {
    reasons.push(amount.error ?? "invalid_amount");
  } else if (amount.apiAmount !== input.apiAmount || lotsFromUnits(amount.units) !== input.standardLots) {
    reasons.push("amount_conversion_mismatch");
  }
  if (!onGrid(input.entryBid) || !onGrid(input.entryAsk) || input.entryBid > input.entryAsk) {
    reasons.push("invalid_entry_quote");
  }
  if (!fresh(input.entryTimestamp, nowMs) || !fresh(input.usdchfTimestamp, nowMs)) {
    reasons.push("stale_market_data");
  }
  if (!onGrid(input.stopLossPrice) || !onGrid(input.takeProfitPrice)) {
    reasons.push("invalid_stop_or_target");
  } else if (input.direction === "BUY" && !(input.stopLossPrice < input.entryAsk && input.takeProfitPrice > input.entryAsk)) {
    reasons.push("stop_or_target_wrong_side");
  } else if (input.direction === "SELL" && !(input.stopLossPrice > input.entryBid && input.takeProfitPrice < input.entryBid)) {
    reasons.push("stop_or_target_wrong_side");
  }
  if (!Number.isFinite(input.riskPercent) || input.riskPercent <= 0 || input.riskPercent > DEFAULT_MAX_RISK_PERCENT) {
    reasons.push("risk_percent_invalid");
  }
  if (!Number.isFinite(input.usdchfBid) || !Number.isFinite(input.usdchfAsk) || input.usdchfBid <= 0 || input.usdchfAsk <= 0 || input.usdchfBid > input.usdchfAsk) {
    reasons.push("conversion_invalid");
  }
  if (!Number.isFinite(input.slippagePips) || input.slippagePips < 0) {
    reasons.push("slippage_not_explicit");
  }
  if (!Number.isFinite(input.commissionChfPerLotRoundTrip) || input.commissionChfPerLotRoundTrip < 0) {
    reasons.push("commission_not_explicit");
  }
  if (input.spreadTreatment === null) {
    reasons.push("spread_not_explicit");
  } else if (input.spreadTreatment === "add_adverse_spread" && (input.spreadPips === null || !Number.isFinite(input.spreadPips) || input.spreadPips < 0)) {
    reasons.push("spread_not_explicit");
  }
  if (requiredMarginScenario(input.holdingHorizon, input.weekendPermission) !== input.marginScenario) {
    reasons.push("horizon_margin_inconsistent");
  }
  const preview = input.preview;
  if (input.accountIdentity == null || input.accountIdentity.trim().length === 0) {
    reasons.push("account_identity_missing");
  } else if (!isAccountFingerprint(input.accountIdentity)) {
    reasons.push("ACCOUNT_ID_UNAVAILABLE");
  }
  if (preview.sourceClassification === "USER_REPORTED_MANUAL_PREVIEW") {
    reasons.push("user_reported_preview_not_authorization_input");
  } else if (preview.sourceClassification === "BROKER_API_CONFIRMED") {
    reasons.push("manual_ui_cannot_be_labeled_broker_api_confirmed");
  } else if (preview.sourceClassification === "ESTIMATED_MARGIN") {
    reasons.push("estimated_margin_not_a_preview");
  } else if (preview.sourceClassification !== "TIMESTAMPED_BROKER_UI") {
    reasons.push("source_classification_missing");
  }
  if (preview.accountType !== "DEMO" || preview.accountCurrency !== "CHF" || preview.eurusdUnits !== input.baseUnits) {
    reasons.push("broker_preview_mismatch");
  }
  if (!isAccountFingerprint(preview.accountIdentity) || preview.accountIdentity !== input.accountIdentity) {
    reasons.push("account_identity_mismatch");
  }
  if (preview.amountUnit !== "base_units") {
    reasons.push("amount_unit_not_verified");
  }
  if (preview.verificationStatus !== "matched_to_quote") {
    reasons.push("verification_status_not_matched");
  }
  const identityBlocker = previewIdentityBlocker(preview);
  if (identityBlocker !== null) {
    reasons.push(identityBlocker);
  }
  if (preview.instrument !== "EURUSD") {
    reasons.push("broker_preview_instrument_mismatch");
  }
  if (preview.marginScenario !== input.marginScenario) {
    reasons.push("broker_preview_scenario_mismatch");
  }
  if (
    preview.eurusdBid !== input.entryBid
    || preview.eurusdAsk !== input.entryAsk
    || preview.usdchfBid !== input.usdchfBid
    || preview.usdchfAsk !== input.usdchfAsk
  ) {
    reasons.push("broker_preview_quote_mismatch");
  }
  if (preview.policyVersion !== input.policyVersion || input.policyVersion !== DEMO_RISK_POLICY.approvedOn) {
    reasons.push("policy_mismatch");
  }
  if (!positiveMargin(preview.displayedRequiredMarginChf) || !positiveMargin(preview.displayedWeekendRequiredMarginChf)) {
    reasons.push("missing_margin_preview");
  }
  const previewTimes = [preview.previewTimestamp, preview.eurusdTimestamp, preview.usdchfTimestamp];
  if (previewTimes.some((time) => !fresh(time, nowMs))) {
    reasons.push("stale_broker_preview");
  }
  if (!Number.isFinite(input.expiresAt) || input.expiresAt <= nowMs || input.expiresAt - nowMs > QUOTE_MAX_AGE_MS) {
    reasons.push("authorization_window_invalid");
  }
  if (reasons.length > 0) {
    return { ok: false, reasons };
  }
  return { ok: true, hash: orderParameterHash(input) };
}

export function orderParameterHash(input: BoundOrderParameters): string {
  const canonical = [
    input.accountType,
    input.accountCurrency,
    input.accountIdentity,
    input.symbol,
    input.direction,
    input.entryType,
    input.baseUnits,
    input.standardLots,
    input.apiAmount,
    input.entryBid,
    input.entryAsk,
    input.entryTimestamp,
    input.stopLossPrice,
    input.takeProfitPrice,
    input.riskPercent,
    input.usdchfBid,
    input.usdchfAsk,
    input.usdchfTimestamp,
    input.preview.previewTimestamp,
    input.preview.instrument,
    input.preview.marginScenario,
    input.preview.displayedRequiredMarginChf,
    input.preview.displayedWeekendRequiredMarginChf,
    input.preview.sourceClassification ?? "",
    input.preview.previewIdentity ?? "",
    input.preview.amountUnit ?? "",
    input.preview.accountIdentity ?? "",
    input.policyVersion,
    input.slippagePips,
    input.commissionChfPerLotRoundTrip,
    input.spreadTreatment,
    input.spreadPips,
    input.holdingHorizon,
    input.weekendPermission,
    input.marginScenario,
    input.expiresAt,
  ].join("|");
  return createHash("sha256").update(canonical).digest("hex");
}

export function requiredMarginScenario(
  horizon: BoundOrderParameters["holdingHorizon"],
  weekendPermission: boolean,
): "normal" | "weekend" | null {
  if ((horizon === "intraday" || horizon === "overnight") && weekendPermission === false) {
    return "normal";
  }
  if ((horizon === "weekend" || horizon === "unknown") && weekendPermission === true) {
    return "weekend";
  }
  return null;
}

function positiveMargin(value: number | null): boolean {
  return value !== null && Number.isFinite(value) && value > 0;
}

function lotsFromUnits(units: string): string {
  const value = BigInt(units);
  const whole = value / 100_000n;
  const fraction = value % 100_000n;
  if (fraction === 0n) {
    return whole.toString();
  }
  return `${whole.toString()}.${fraction.toString().padStart(5, "0").replace(/0+$/, "")}`;
}

function onGrid(price: number): boolean {
  if (!Number.isFinite(price) || price <= 0) {
    return false;
  }
  const scaled = price / TENTH_PIP;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

function fresh(timestamp: number | null, nowMs: number): boolean {
  return timestamp !== null && Number.isFinite(timestamp) && timestamp <= nowMs && nowMs - timestamp <= QUOTE_MAX_AGE_MS;
}
