import { DEFAULT_RISK_LIMITS, type RiskLimits } from "./limits.js";
import { findPair } from "./pairs.js";
import type { ConversionStatus, RiskRequest, RiskResult } from "./types.js";

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function readAccountCurrency(request: RiskRequest): string | null {
  if (!("accountCurrency" in request) || request.accountCurrency === undefined) {
    return null;
  }
  const currency = request.accountCurrency.trim().toUpperCase();
  return currency.length > 0 ? currency : null;
}

const UNIT_GRID_TOLERANCE = 1e-6;

/**
 * A size a fraction of a unit above the lot cap is the same integer unit count.
 * A size at least one tradable unit above the cap stays rejected and is not reduced to the cap.
 */
function alignLotBoundary(lots: number, maxLots: number, unitsPerLot: number): number | null {
  if (lots <= maxLots) {
    return lots;
  }
  const units = lots * unitsPerLot;
  const maxUnits = maxLots * unitsPerLot;
  const nearestUnits = Math.round(units);
  const onUnitGrid = Number.isFinite(units) && Math.abs(units - nearestUnits) <= UNIT_GRID_TOLERANCE;
  if (!onUnitGrid || nearestUnits > maxUnits) {
    return null;
  }
  return nearestUnits / unitsPerLot;
}

function readQuoteToAccountRate(request: RiskRequest): number | null {
  if (!("quoteToAccountRate" in request) || request.quoteToAccountRate === undefined) {
    return null;
  }
  return request.quoteToAccountRate;
}

function conversionStatus(
  accountCurrency: string,
  quote: string,
): ConversionStatus {
  return accountCurrency === quote ? "not_required" : "required";
}

export function calculateRisk(
  request: RiskRequest,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
): RiskResult {
  if (!isPositiveFinite(request.accountBalance)) {
    return { ok: false, error: "invalid_balance" };
  }
  if (!isPositiveFinite(request.riskPercent)) {
    return { ok: false, error: "invalid_risk_percent" };
  }
  if (!isPositiveFinite(request.stopLossPips)) {
    return { ok: false, error: "invalid_stop_loss_pips" };
  }
  if (request.riskPercent > limits.maxRiskPercent) {
    return { ok: false, error: "risk_percent_limit" };
  }

  const pair = findPair(request.pair);
  if (pair === undefined) {
    return { ok: false, error: "unknown_pair" };
  }

  const accountCurrency = readAccountCurrency(request);
  if (accountCurrency === null) {
    return { ok: false, error: "conversion_required" };
  }

  const conversion = conversionStatus(accountCurrency, pair.quote);
  const suppliedRate = readQuoteToAccountRate(request);

  let quoteToAccountRate: number;
  if (conversion === "not_required") {
    quoteToAccountRate = 1;
  } else if (suppliedRate === null) {
    return { ok: false, error: "conversion_required" };
  } else if (!isPositiveFinite(suppliedRate)) {
    return { ok: false, error: "invalid_conversion_rate" };
  } else {
    quoteToAccountRate = suppliedRate;
  }

  const pipValueQuotePerLot = pair.unitsPerLot * pair.pipSize;
  const pipValueAccountPerLot = pipValueQuotePerLot * quoteToAccountRate;
  const riskAmount = request.accountBalance * (request.riskPercent / 100);
  const rawLots = riskAmount / (request.stopLossPips * pipValueAccountPerLot);
  const positionSizeLots = alignLotBoundary(rawLots, limits.maxLots, pair.unitsPerLot);
  if (positionSizeLots === null) {
    return { ok: false, error: "lot_size_limit" };
  }

  return {
    ok: true,
    pair: pair.symbol,
    base: pair.base,
    quote: pair.quote,
    pipSize: pair.pipSize,
    unitsPerLot: pair.unitsPerLot,
    accountBalance: request.accountBalance,
    riskPercent: request.riskPercent,
    stopLossPips: request.stopLossPips,
    riskAmount,
    pipValueQuotePerLot,
    pipValueAccountPerLot,
    pipValueCurrency: pair.quote,
    positionSizeLots,
    quoteToAccountRate,
    conversion,
    accountCurrency,
  };
}
