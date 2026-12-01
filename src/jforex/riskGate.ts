import { convertLots, type AmountSpec } from "./amount.js";
import { validateAdverseUsdToChf, type ConversionInput } from "./conversion.js";
import { assessRequiredMargin } from "./margin.js";
import { calculateRisk } from "../risk/calculate.js";
import { DEFAULT_RISK_LIMITS } from "../risk/limits.js";

export type GateDecision = {
  ok: false;
  reasons: string[];
  requiredMargin: "unknown";
  orderAuthorized: false;
};

export type GateInput = {
  accountType: string | null;
  global: boolean | null;
  connected: boolean | null;
  accountState: string | null;
  currency: string | null;
  equity: number | null;
  equityObservedAt: number | null;
  equityMaxAgeMs: number;
  usedMargin: number | null;
  nowMs: number;
  conversion: ConversionInput;
  eurusdBid: number | null;
  eurusdAsk: number | null;
  eurusdTimestamp: number | null;
  quoteMaxAgeMs: number;
  stopLossPips: number | null;
  riskPercent: number | null;
  lots: number | null;
  amountSpec: AmountSpec;
  exposureKnown: boolean;
  instrumentLeverageUnitKnown: boolean;
};

/** Read-only authorization check. It never submits an order, and required margin stays unknown. */
export function evaluateDemoRiskGate(input: GateInput): GateDecision {
  const reasons: string[] = [];
  if (input.accountType !== "DEMO") {
    reasons.push("account_type");
  }
  if (input.global !== false) {
    reasons.push("global_account");
  }
  if (input.connected !== true) {
    reasons.push("not_connected");
  }
  if (input.accountState !== "OK" && input.accountState !== "OK_NO_MARGIN_CALL") {
    reasons.push("account_state");
  }
  if (input.currency !== "CHF") {
    reasons.push("account_currency");
  }
  if (input.equity === null || !Number.isFinite(input.equity) || input.equity <= 0) {
    reasons.push("missing_equity");
  } else if (
    input.equityObservedAt === null
    || !Number.isFinite(input.equityObservedAt)
    || input.nowMs - input.equityObservedAt > input.equityMaxAgeMs
    || input.nowMs < input.equityObservedAt
  ) {
    reasons.push("stale_equity");
  }
  if (input.usedMargin === null || !Number.isFinite(input.usedMargin) || input.usedMargin < 0) {
    reasons.push("missing_used_margin");
  }
  if (!input.exposureKnown) {
    reasons.push("missing_exposure");
  }
  const quoteAge = input.eurusdTimestamp === null ? null : input.nowMs - input.eurusdTimestamp;
  if (
    input.eurusdBid === null
    || input.eurusdAsk === null
    || !Number.isFinite(input.eurusdBid)
    || !Number.isFinite(input.eurusdAsk)
    || input.eurusdBid <= 0
    || input.eurusdAsk <= input.eurusdBid
    || quoteAge === null
    || quoteAge < -2_000
    || quoteAge > input.quoteMaxAgeMs
  ) {
    reasons.push("stale_quote");
  }
  const conversion = validateAdverseUsdToChf(input.conversion);
  if (!conversion.ok) {
    reasons.push(conversion.reason);
  }
  if (input.stopLossPips === null || !Number.isFinite(input.stopLossPips) || input.stopLossPips <= 0) {
    reasons.push("missing_stop");
  }
  if (input.riskPercent === null || !Number.isFinite(input.riskPercent) || input.riskPercent <= 0) {
    reasons.push("missing_risk_percent");
  } else if (input.riskPercent > DEFAULT_RISK_LIMITS.maxRiskPercent) {
    reasons.push("risk_percent_limit");
  }
  if (input.lots === null) {
    reasons.push("missing_amount");
  } else {
    const amount = convertLots(input.lots, input.amountSpec);
    if (!amount.ok) {
      reasons.push(amount.error);
    }
  }
  if (
    input.equity !== null
    && input.riskPercent !== null
    && input.stopLossPips !== null
    && conversion.ok
    && input.currency === "CHF"
  ) {
    const sized = calculateRisk({
      accountBalance: input.equity,
      riskPercent: input.riskPercent,
      pair: "EURUSD",
      stopLossPips: input.stopLossPips,
      accountCurrency: "CHF",
      quoteToAccountRate: conversion.rate,
    });
    if (!sized.ok) {
      if (!reasons.includes(sized.error)) {
        reasons.push(sized.error);
      }
    } else if (input.lots !== null && Math.abs(sized.positionSizeLots - input.lots) > 1e-9) {
      reasons.push("size_mismatch");
    }
  }
  const margin = assessRequiredMargin({
    accountFresh: !reasons.includes("stale_equity") && !reasons.includes("missing_equity"),
    conversionKnown: conversion.ok,
    instrumentLeverageUnitKnown: input.instrumentLeverageUnitKnown,
  });
  if (margin.classification !== "unknown") {
    reasons.push("margin_classification");
  }
  reasons.push(margin.reason);
  return { ok: false, reasons, requiredMargin: "unknown", orderAuthorized: false };
}
