export type MarginClassification = "broker_verified" | "documented_calculation" | "indicative_estimate" | "unknown";

export type UseOfLeverageResult =
  | { classification: "documented_calculation"; percent: number; formula: "used_margin_over_equity_times_100" }
  | { classification: "unknown"; reason: string };

/** Wiki identity: use of leverage percent = (used margin / equity) * 100. This is not required margin for a new order. */
export function documentedUseOfLeveragePercent(usedMargin: number | null, equity: number | null): UseOfLeverageResult {
  if (equity === null || !Number.isFinite(equity) || equity <= 0) {
    return { classification: "unknown", reason: "missing_equity" };
  }
  if (usedMargin === null || !Number.isFinite(usedMargin) || usedMargin < 0) {
    return { classification: "unknown", reason: "missing_used_margin" };
  }
  return {
    classification: "documented_calculation",
    percent: (usedMargin / equity) * 100,
    formula: "used_margin_over_equity_times_100",
  };
}

export type OrderMarginResult = {
  classification: "unknown";
  reason: "no_required_margin_method" | "instrument_leverage_unit_undocumented" | "missing_conversion" | "stale_account";
  normalMargin: null;
  weekendMargin: null;
  marginCurrency: null;
};

/**
 * API 2.13.99 has no method that returns required margin for a proposed order.
 * getLeverageUse() has no documented unit, so account leverage is not used as a substitute.
 */
export function assessRequiredMargin(input: {
  instrumentLeverageUnitKnown: boolean;
  conversionKnown: boolean;
  accountFresh: boolean;
}): OrderMarginResult {
  if (!input.accountFresh) {
    return unknown("stale_account");
  }
  if (!input.conversionKnown) {
    return unknown("missing_conversion");
  }
  if (!input.instrumentLeverageUnitKnown) {
    return unknown("instrument_leverage_unit_undocumented");
  }
  return unknown("no_required_margin_method");
}

function unknown(reason: OrderMarginResult["reason"]): OrderMarginResult {
  return {
    classification: "unknown",
    reason,
    normalMargin: null,
    weekendMargin: null,
    marginCurrency: null,
  };
}
