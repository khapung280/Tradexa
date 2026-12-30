export const STOCK_EXIT_METHODOLOGY_VERSION = "tradexa-stock-exit-v1";
export const STOCK_BUDGET_METHODOLOGY_VERSION = "tradexa-stock-budget-v1";
export const STOCK_FRACTIONAL_SHARE_INCREMENT = 0.001;

export type StockTradePlanConfig = {
  readonly stockAccountEquity: number;
  readonly maxLossPerTrade: number;
  readonly maxDailyLoss: number;
  readonly maxPositionExposurePct: number;
  readonly maxOrderValue: number;
  readonly minRewardRisk: number;
  readonly cashBuyingPowerBufferPct: number;
  readonly availableBuyingPower: number;
  readonly fractionalSharePermission: boolean;
  readonly tradingSessionCutoff: string;
  readonly targetRMultiple: number;
  readonly feePerShare: number;
  readonly slippagePerShare: number;
  readonly breakoutLookback: number;
  readonly breakoutStopBuffer: number;
  readonly bullFlagStopBuffer: number;
  readonly ma20StopBuffer: number;
  readonly rsiStopBuffer: number;
};

export type StockConfigReadResult =
  | { readonly ok: true; readonly config: StockTradePlanConfig }
  | { readonly ok: false; readonly status: "CONFIGURATION_REQUIRED"; readonly missing: readonly string[] };

const REQUIRED_KEYS = [
  "stockAccountEquity",
  "maxLossPerTrade",
  "maxDailyLoss",
  "maxPositionExposurePct",
  "maxOrderValue",
  "minRewardRisk",
  "cashBuyingPowerBufferPct",
  "availableBuyingPower",
  "fractionalSharePermission",
  "tradingSessionCutoff",
  "targetRMultiple",
  "feePerShare",
  "slippagePerShare",
  "breakoutLookback",
  "breakoutStopBuffer",
  "bullFlagStopBuffer",
  "ma20StopBuffer",
  "rsiStopBuffer",
] as const;

export function readStockTradePlanConfig(raw: unknown): StockConfigReadResult {
  if (raw === null || raw === undefined || typeof raw !== "object") {
    return { ok: false, status: "CONFIGURATION_REQUIRED", missing: [...REQUIRED_KEYS] };
  }
  const record = raw as Record<string, unknown>;
  const missing: string[] = [];
  for (const key of REQUIRED_KEYS) {
    if (record[key] === undefined || record[key] === null || record[key] === "") {
      missing.push(key);
    }
  }
  if (missing.length > 0) {
    return { ok: false, status: "CONFIGURATION_REQUIRED", missing };
  }
  const stockAccountEquity = positiveNumber(record.stockAccountEquity);
  const maxLossPerTrade = positiveNumber(record.maxLossPerTrade);
  const maxDailyLoss = positiveNumber(record.maxDailyLoss);
  const maxPositionExposurePct = positiveNumber(record.maxPositionExposurePct);
  const maxOrderValue = positiveNumber(record.maxOrderValue);
  const minRewardRisk = positiveNumber(record.minRewardRisk);
  const cashBuyingPowerBufferPct = nonNegativeNumber(record.cashBuyingPowerBufferPct);
  const availableBuyingPower = nonNegativeNumber(record.availableBuyingPower);
  const targetRMultiple = positiveNumber(record.targetRMultiple);
  const feePerShare = nonNegativeNumber(record.feePerShare);
  const slippagePerShare = nonNegativeNumber(record.slippagePerShare);
  const breakoutLookback = positiveInteger(record.breakoutLookback);
  const breakoutStopBuffer = nonNegativeNumber(record.breakoutStopBuffer);
  const bullFlagStopBuffer = nonNegativeNumber(record.bullFlagStopBuffer);
  const ma20StopBuffer = nonNegativeNumber(record.ma20StopBuffer);
  const rsiStopBuffer = nonNegativeNumber(record.rsiStopBuffer);
  const tradingSessionCutoff = parseCutoff(record.tradingSessionCutoff);
  if (
    stockAccountEquity === null ||
    maxLossPerTrade === null ||
    maxDailyLoss === null ||
    maxPositionExposurePct === null ||
    maxPositionExposurePct > 100 ||
    maxOrderValue === null ||
    minRewardRisk === null ||
    cashBuyingPowerBufferPct === null ||
    cashBuyingPowerBufferPct >= 100 ||
    availableBuyingPower === null ||
    typeof record.fractionalSharePermission !== "boolean" ||
    tradingSessionCutoff === null ||
    targetRMultiple === null ||
    feePerShare === null ||
    slippagePerShare === null ||
    breakoutLookback === null ||
    breakoutStopBuffer === null ||
    bullFlagStopBuffer === null ||
    ma20StopBuffer === null ||
    rsiStopBuffer === null
  ) {
    return {
      ok: false,
      status: "CONFIGURATION_REQUIRED",
      missing: ["one or more stock configuration values are invalid"],
    };
  }
  return {
    ok: true,
    config: {
      stockAccountEquity,
      maxLossPerTrade,
      maxDailyLoss,
      maxPositionExposurePct,
      maxOrderValue,
      minRewardRisk,
      cashBuyingPowerBufferPct,
      availableBuyingPower,
      fractionalSharePermission: record.fractionalSharePermission,
      tradingSessionCutoff,
      targetRMultiple,
      feePerShare,
      slippagePerShare,
      breakoutLookback,
      breakoutStopBuffer,
      bullFlagStopBuffer,
      ma20StopBuffer,
      rsiStopBuffer,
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
