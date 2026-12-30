export const QC_SIGNAL_CONTRACT_VERSION = "tradexa.qc.signal.v1" as const;

export const QC_SIGNALS = ["BUY", "SELL", "WAIT"] as const;
export const QC_ASSET_CLASSES = ["forex", "us_equity"] as const;
export const QC_FOREX_TIMEFRAMES = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"] as const;
export const QC_STOCK_TIMEFRAMES = ["1m", "5m", "1d"] as const;
export const QC_FOREX_SYMBOLS = ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCHF", "USDCAD"] as const;
export const QC_STOCK_SYMBOLS = ["TSLA"] as const;
export const QC_VALIDATION_STATUSES = [
  "UNVALIDATED",
  "INSUFFICIENT_DATA",
  "INSUFFICIENT_EVIDENCE",
  "NEGATIVE_HISTORICAL_RESULT",
  "MIXED_HISTORICAL_RESULT",
  "POSITIVE_HISTORICAL_RESULT",
] as const;

const REQUIRED_FIELDS = [
  "contract_version",
  "symbol",
  "asset_class",
  "timeframe",
  "signal",
  "model_id",
  "model_version",
  "signal_timestamp",
  "data_timestamp",
  "data_source",
  "validation_status",
  "evidence",
  "execution_authorized",
] as const;

const OPTIONAL_FIELDS = ["confidence", "confidence_calibrated"] as const;
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export type QcSignal = (typeof QC_SIGNALS)[number];
export type QcAssetClass = (typeof QC_ASSET_CLASSES)[number];
export type QcValidationStatus = (typeof QC_VALIDATION_STATUSES)[number];

export type QcSignalV1 = {
  readonly contract_version: typeof QC_SIGNAL_CONTRACT_VERSION;
  readonly symbol: string;
  readonly asset_class: QcAssetClass;
  readonly timeframe: string;
  readonly signal: QcSignal;
  readonly model_id: string;
  readonly model_version: string;
  readonly signal_timestamp: string;
  readonly data_timestamp: string;
  readonly data_source: string;
  readonly validation_status: QcValidationStatus;
  readonly evidence: Readonly<Record<string, unknown>> | readonly unknown[];
  readonly execution_authorized: false;
  readonly confidence?: number;
  readonly confidence_calibrated?: true;
};

export type QcSignalValidation =
  | { readonly ok: true; readonly signal: QcSignalV1 }
  | { readonly ok: false; readonly reasons: readonly string[] };

export function validateQcSignal(input: unknown): QcSignalValidation {
  const reasons: string[] = [];
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, reasons: ["signal_not_object"] };
  }
  const record = input as Record<string, unknown>;
  for (const field of REQUIRED_FIELDS) {
    if (!(field in record)) {
      reasons.push(`missing_${field}`);
    }
  }
  for (const key of Object.keys(record)) {
    if (!(REQUIRED_FIELDS as readonly string[]).includes(key) && !(OPTIONAL_FIELDS as readonly string[]).includes(key)) {
      reasons.push(`unknown_field_${key}`);
    }
  }

  if (record.contract_version !== QC_SIGNAL_CONTRACT_VERSION) {
    reasons.push("contract_version_incompatible");
  }
  if (!isNonEmptyString(record.model_id)) {
    reasons.push("model_id_missing");
  }
  if (!isNonEmptyString(record.model_version)) {
    reasons.push("model_version_missing");
  }
  if (!isNonEmptyString(record.data_source)) {
    reasons.push("data_source_missing");
  }
  if (!isQcSignal(record.signal)) {
    reasons.push("signal_not_allowed");
  }
  if (!isValidationStatus(record.validation_status)) {
    reasons.push("validation_status_invalid");
  }
  if (record.execution_authorized !== false) {
    reasons.push("execution_authorized_not_false");
  }
  if (!isEvidence(record.evidence)) {
    reasons.push("evidence_invalid");
  }

  const assetClass = record.asset_class;
  if (!isAssetClass(assetClass)) {
    reasons.push("asset_class_invalid");
  } else {
    if (!isAllowedSymbol(assetClass, record.symbol)) {
      reasons.push("symbol_invalid_for_asset_class");
    }
    if (!isAllowedTimeframe(assetClass, record.timeframe)) {
      reasons.push("timeframe_inconsistent_with_asset_class");
    }
  }

  const signalMs = parseUtcInstant(record.signal_timestamp);
  const dataMs = parseUtcInstant(record.data_timestamp);
  if (signalMs === null) {
    reasons.push("signal_timestamp_invalid");
  }
  if (dataMs === null) {
    reasons.push("data_timestamp_invalid");
  }
  if (signalMs !== null && dataMs !== null && dataMs > signalMs) {
    reasons.push("data_timestamp_after_signal_timestamp");
  }

  const hasConfidence = "confidence" in record;
  const hasCalibrated = "confidence_calibrated" in record;
  if (hasConfidence || hasCalibrated) {
    if (record.confidence_calibrated !== true) {
      reasons.push("confidence_not_calibrated");
    }
    if (!isUnitInterval(record.confidence)) {
      reasons.push("confidence_invalid");
    }
  }

  if (reasons.length > 0) {
    return { ok: false, reasons };
  }

  const accepted: QcSignalV1 = {
    contract_version: QC_SIGNAL_CONTRACT_VERSION,
    symbol: record.symbol as string,
    asset_class: assetClass as QcAssetClass,
    timeframe: record.timeframe as string,
    signal: record.signal as QcSignal,
    model_id: record.model_id as string,
    model_version: record.model_version as string,
    signal_timestamp: record.signal_timestamp as string,
    data_timestamp: record.data_timestamp as string,
    data_source: record.data_source as string,
    validation_status: record.validation_status as QcValidationStatus,
    evidence: record.evidence as QcSignalV1["evidence"],
    execution_authorized: false,
    ...(hasConfidence
      ? { confidence: record.confidence as number, confidence_calibrated: true as const }
      : {}),
  };
  return { ok: true, signal: accepted };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isQcSignal(value: unknown): value is QcSignal {
  return typeof value === "string" && (QC_SIGNALS as readonly string[]).includes(value);
}

function isAssetClass(value: unknown): value is QcAssetClass {
  return typeof value === "string" && (QC_ASSET_CLASSES as readonly string[]).includes(value);
}

function isValidationStatus(value: unknown): value is QcValidationStatus {
  return typeof value === "string" && (QC_VALIDATION_STATUSES as readonly string[]).includes(value);
}

function isAllowedSymbol(assetClass: QcAssetClass, symbol: unknown): boolean {
  if (!isNonEmptyString(symbol)) {
    return false;
  }
  return assetClass === "forex"
    ? (QC_FOREX_SYMBOLS as readonly string[]).includes(symbol)
    : (QC_STOCK_SYMBOLS as readonly string[]).includes(symbol);
}

function isAllowedTimeframe(assetClass: QcAssetClass, timeframe: unknown): boolean {
  if (!isNonEmptyString(timeframe)) {
    return false;
  }
  return assetClass === "forex"
    ? (QC_FOREX_TIMEFRAMES as readonly string[]).includes(timeframe)
    : (QC_STOCK_TIMEFRAMES as readonly string[]).includes(timeframe);
}

function isEvidence(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return value !== null && typeof value === "object" && Object.keys(value).length > 0;
}

function parseUtcInstant(value: unknown): number | null {
  if (typeof value !== "string" || !UTC_INSTANT.test(value)) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function isUnitInterval(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}
