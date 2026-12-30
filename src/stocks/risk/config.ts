import type { StockRiskConfig } from "./types.js";

export type StockRiskConfigReadResult =
  | { readonly ok: true; readonly config: StockRiskConfig }
  | { readonly ok: false; readonly status: "BLOCKED_CONFIGURATION"; readonly missing: readonly string[] };

const REQUIRED_KEYS = [
  "riskManagerEnabled",
  "stockAccountEquity",
  "maxRiskPerTrade",
  "maxPositionValue",
  "maxPortfolioExposure",
  "maxSimultaneousPositions",
  "maxDailyRealizedLoss",
  "maxDailyTotalLoss",
  "buyingPowerSafetyBufferPct",
  "maxInstrumentConcentrationPct",
  "feePerShare",
  "slippagePerShare",
  "fractionalSharePermission",
  "tradingSessionCutoff",
  "accountMaxAgeMs",
] as const;

export function readStockRiskConfig(raw: unknown): StockRiskConfigReadResult {
  if (raw === null || raw === undefined || typeof raw !== "object") {
    return { ok: false, status: "BLOCKED_CONFIGURATION", missing: [...REQUIRED_KEYS] };
  }
  const record = raw as Record<string, unknown>;
  const missing: string[] = [];
  for (const key of REQUIRED_KEYS) {
    if (record[key] === undefined || record[key] === null || record[key] === "") {
      missing.push(key);
    }
  }
  if (missing.length > 0) {
    return { ok: false, status: "BLOCKED_CONFIGURATION", missing };
  }
  const stockAccountEquity = positiveNumber(record.stockAccountEquity);
  const maxRiskPerTrade = positiveNumber(record.maxRiskPerTrade);
  const maxPositionValue = positiveNumber(record.maxPositionValue);
  const maxPortfolioExposure = positiveNumber(record.maxPortfolioExposure);
  const maxSimultaneousPositions = positiveInteger(record.maxSimultaneousPositions);
  const maxDailyRealizedLoss = positiveNumber(record.maxDailyRealizedLoss);
  const maxDailyTotalLoss = positiveNumber(record.maxDailyTotalLoss);
  const buyingPowerSafetyBufferPct = nonNegativeNumber(record.buyingPowerSafetyBufferPct);
  const maxInstrumentConcentrationPct = positiveNumber(record.maxInstrumentConcentrationPct);
  const feePerShare = nonNegativeNumber(record.feePerShare);
  const slippagePerShare = nonNegativeNumber(record.slippagePerShare);
  const accountMaxAgeMs = positiveInteger(record.accountMaxAgeMs);
  const tradingSessionCutoff = parseCutoff(record.tradingSessionCutoff);
  if (
    typeof record.riskManagerEnabled !== "boolean" ||
    stockAccountEquity === null ||
    maxRiskPerTrade === null ||
    maxPositionValue === null ||
    maxPortfolioExposure === null ||
    maxSimultaneousPositions === null ||
    maxDailyRealizedLoss === null ||
    maxDailyTotalLoss === null ||
    buyingPowerSafetyBufferPct === null ||
    buyingPowerSafetyBufferPct >= 100 ||
    maxInstrumentConcentrationPct === null ||
    maxInstrumentConcentrationPct > 100 ||
    feePerShare === null ||
    slippagePerShare === null ||
    typeof record.fractionalSharePermission !== "boolean" ||
    tradingSessionCutoff === null ||
    accountMaxAgeMs === null
  ) {
    return {
      ok: false,
      status: "BLOCKED_CONFIGURATION",
      missing: ["one or more stock risk configuration values are invalid"],
    };
  }
  if (maxDailyRealizedLoss > maxDailyTotalLoss) {
    return {
      ok: false,
      status: "BLOCKED_CONFIGURATION",
      missing: ["maxDailyRealizedLoss cannot exceed maxDailyTotalLoss"],
    };
  }
  if (maxPositionValue > maxPortfolioExposure) {
    return {
      ok: false,
      status: "BLOCKED_CONFIGURATION",
      missing: ["maxPositionValue cannot exceed maxPortfolioExposure"],
    };
  }
  if (maxRiskPerTrade > maxDailyTotalLoss) {
    return {
      ok: false,
      status: "BLOCKED_CONFIGURATION",
      missing: ["maxRiskPerTrade cannot exceed maxDailyTotalLoss"],
    };
  }
  return {
    ok: true,
    config: {
      riskManagerEnabled: record.riskManagerEnabled,
      stockAccountEquity,
      maxRiskPerTrade,
      maxPositionValue,
      maxPortfolioExposure,
      maxSimultaneousPositions,
      maxDailyRealizedLoss,
      maxDailyTotalLoss,
      buyingPowerSafetyBufferPct,
      maxInstrumentConcentrationPct,
      feePerShare,
      slippagePerShare,
      fractionalSharePermission: record.fractionalSharePermission,
      tradingSessionCutoff,
      accountMaxAgeMs,
    },
  };
}

function positiveNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function nonNegativeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function parseCutoff(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match === null ? null : `${match[1]}:${match[2]}`;
}
