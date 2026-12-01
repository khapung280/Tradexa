export const QUOTE_MAX_AGE_MS = 15_000;
export const FUTURE_SKEW_MS = 2_000;
export const BASE_UNITS_PER_STANDARD_LOT = 100_000;
export const EURUSD_PIP_PRICE = 0.0001;

export type RateSide = "bid" | "ask" | "median";

export type ConversionInput = {
  rate: number | null;
  from: string | null;
  to: string | null;
  side: RateSide | null;
  timestamp: number | null;
  nowMs: number;
  maxAgeMs: number;
  pipPrice: number | null;
};

export type ConversionResult =
  | {
      ok: true;
      classification: "documented_calculation";
      side: "ask";
      direction: "USD_to_CHF";
      rate: number;
      pipCostPerBaseUnitChf: number;
      pipCostPerStandardLotChf: number;
      ageMs: number;
    }
  | { ok: false; reason: string };

/** Accepts only a fresh USD-to-CHF ask. A median rate is not the adverse side for a CHF risk estimate. */
export function validateAdverseUsdToChf(input: ConversionInput): ConversionResult {
  if (input.from !== "USD" || input.to !== "CHF") {
    return { ok: false, reason: "wrong_direction" };
  }
  if (input.side !== "ask") {
    return { ok: false, reason: input.side === "median" || input.side === "bid" ? "non_adverse_side" : "missing_side" };
  }
  if (input.rate === null || !Number.isFinite(input.rate) || input.rate <= 0) {
    return { ok: false, reason: "invalid_rate" };
  }
  if (input.pipPrice === null || !Number.isFinite(input.pipPrice) || input.pipPrice <= 0) {
    return { ok: false, reason: "invalid_pip_price" };
  }
  if (input.timestamp === null || !Number.isFinite(input.timestamp) || input.timestamp <= 0) {
    return { ok: false, reason: "missing_timestamp" };
  }
  const ageMs = input.nowMs - input.timestamp;
  if (ageMs < -FUTURE_SKEW_MS) {
    return { ok: false, reason: "future_timestamp" };
  }
  if (ageMs > input.maxAgeMs) {
    return { ok: false, reason: "stale_rate" };
  }
  const perUnit = input.pipPrice * input.rate;
  return {
    ok: true,
    classification: "documented_calculation",
    side: "ask",
    direction: "USD_to_CHF",
    rate: input.rate,
    pipCostPerBaseUnitChf: perUnit,
    pipCostPerStandardLotChf: perUnit * BASE_UNITS_PER_STANDARD_LOT,
    ageMs: Math.max(0, ageMs),
  };
}

export function indicativeMedianPipCost(pipPrice: number, medianRate: number): {
  classification: "indicative_estimate";
  pipCostPerBaseUnitChf: number;
  pipCostPerStandardLotChf: number;
} | { classification: "unknown"; reason: string } {
  if (!Number.isFinite(pipPrice) || pipPrice <= 0 || !Number.isFinite(medianRate) || medianRate <= 0) {
    return { classification: "unknown", reason: "invalid_rate" };
  }
  const perUnit = pipPrice * medianRate;
  return {
    classification: "indicative_estimate",
    pipCostPerBaseUnitChf: perUnit,
    pipCostPerStandardLotChf: perUnit * BASE_UNITS_PER_STANDARD_LOT,
  };
}
