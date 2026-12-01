import { createHash } from "node:crypto";
import type { LiveCandle } from "./liveCandles.js";

/**
 * Content-bound candle evidence.
 * DUKASCOPY_LIVE is not minted here. The adapter's provenance string is not accepted.
 * A caller who copies this object's label onto other candles fails the digest check.
 */
const datasetBrand = Symbol("tradexa.candleDataset");

export const OBSERVED_LINEAGES = ["historical_file", "backtest", "mock", "fixture"] as const;

export type DatasetLineage = (typeof OBSERVED_LINEAGES)[number];

export type DatasetClassification = "DUKASCOPY_LIVE" | "DUKASCOPY_HISTORICAL" | "BACKTEST" | "MOCK" | "FIXTURE";

const LINEAGE_CLASSIFICATION = {
  historical_file: "DUKASCOPY_HISTORICAL",
  backtest: "BACKTEST",
  mock: "MOCK",
  fixture: "FIXTURE",
} as const satisfies Record<DatasetLineage, Exclude<DatasetClassification, "DUKASCOPY_LIVE">>;

export type CandleDataset = {
  readonly classification: DatasetClassification;
  readonly instrument: "EURUSD";
  readonly hourlyTimeframe: "H1";
  readonly fourHourTimeframe: "H4";
  readonly lineage: DatasetLineage;
  readonly hourly: readonly LiveCandle[];
  readonly fourHour: readonly LiveCandle[];
  readonly candleCount: number;
  readonly firstHourlyMs: number | null;
  readonly lastHourlyMs: number | null;
  readonly firstFourHourMs: number | null;
  readonly lastFourHourMs: number | null;
  readonly contentDigest: string;
  readonly ingestedAtMs: number;
  readonly ingestionRunId: null;
};

type SealInput = {
  lineage: DatasetLineage;
  instrument: "EURUSD";
  hourly: readonly LiveCandle[];
  fourHour: readonly LiveCandle[];
  ingestedAtMs: number;
  ingestionRunId: null;
};

/** Seals historical, backtest, mock, or fixture evidence. It cannot create live provenance. */
export function sealObservedDataset(input: SealInput): CandleDataset | null {
  if (!isLineage(input.lineage) || input.instrument !== "EURUSD" || input.ingestionRunId !== null) {
    return null;
  }
  if (!Number.isFinite(input.ingestedAtMs) || input.ingestedAtMs <= 0) {
    return null;
  }
  const hourly = copyCandles(input.hourly);
  const fourHour = copyCandles(input.fourHour);
  if (hourly === null || fourHour === null) {
    return null;
  }
  const classification = LINEAGE_CLASSIFICATION[input.lineage];
  const dataset = {
    classification,
    instrument: "EURUSD" as const,
    hourlyTimeframe: "H1" as const,
    fourHourTimeframe: "H4" as const,
    lineage: input.lineage,
    hourly,
    fourHour,
    candleCount: hourly.length + fourHour.length,
    firstHourlyMs: endpoint(hourly, "first"),
    lastHourlyMs: endpoint(hourly, "last"),
    firstFourHourMs: endpoint(fourHour, "first"),
    lastFourHourMs: endpoint(fourHour, "last"),
    contentDigest: "",
    ingestedAtMs: input.ingestedAtMs,
    ingestionRunId: null,
    [datasetBrand]: true as const,
  };
  dataset.contentDigest = contentDigest(dataset);
  return Object.freeze(dataset);
}

/** Returns the dataset only when its private brand and content digest both match. */
export function verifyCandleDataset(value: unknown): CandleDataset | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as CandleDataset & { [datasetBrand]?: unknown };
  if (record[datasetBrand] !== true || record.classification === "DUKASCOPY_LIVE") {
    return null;
  }
  if (!isLineage(record.lineage) || LINEAGE_CLASSIFICATION[record.lineage] !== record.classification) {
    return null;
  }
  if (record.instrument !== "EURUSD" || record.hourlyTimeframe !== "H1" || record.fourHourTimeframe !== "H4") {
    return null;
  }
  if (record.ingestionRunId !== null || !Number.isFinite(record.ingestedAtMs) || record.ingestedAtMs <= 0) {
    return null;
  }
  if (!Array.isArray(record.hourly) || !Array.isArray(record.fourHour)) {
    return null;
  }
  if (record.candleCount !== record.hourly.length + record.fourHour.length) {
    return null;
  }
  if (
    record.firstHourlyMs !== endpoint(record.hourly, "first")
    || record.lastHourlyMs !== endpoint(record.hourly, "last")
    || record.firstFourHourMs !== endpoint(record.fourHour, "first")
    || record.lastFourHourMs !== endpoint(record.fourHour, "last")
  ) {
    return null;
  }
  if (record.contentDigest !== contentDigest(record)) {
    return null;
  }
  return record;
}

/**
 * The only adapter-to-readiness intake.
 * Candle strings, sourceLabel, legacy provenance, and nested objects are not parsed into candles.
 * The returned dataset is null unless `verifyCandleDataset` accepts the payload itself.
 */
export function openAdapterDatasetForReadiness(payload: unknown): {
  dataset: CandleDataset | null;
  sourceLabel: string | null;
} {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return { dataset: null, sourceLabel: null };
  }
  const record = payload as Record<string, unknown>;
  const raw = typeof record.sourceLabel === "string"
    ? record.sourceLabel
    : typeof record.provenance === "string"
      ? record.provenance
      : null;
  return {
    dataset: verifyCandleDataset(payload),
    sourceLabel: raw !== null && raw.length > 0 ? raw : null,
  };
}

export function datasetsAreDistinct(left: CandleDataset, right: CandleDataset): boolean {
  return left.contentDigest !== right.contentDigest
    || left.lineage !== right.lineage
    || left.instrument !== right.instrument;
}

function isLineage(value: unknown): value is DatasetLineage {
  return value === "historical_file" || value === "backtest" || value === "mock" || value === "fixture";
}

function copyCandles(candles: readonly LiveCandle[]): readonly LiveCandle[] | null {
  if (!Array.isArray(candles)) {
    return null;
  }
  const copy: LiveCandle[] = [];
  for (const candle of candles) {
    if (candle === null || typeof candle !== "object") {
      return null;
    }
    const next = {
      timeMs: candle.timeMs,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
    };
    if (![next.timeMs, next.open, next.high, next.low, next.close, next.volume].every(Number.isFinite)) {
      return null;
    }
    copy.push(Object.freeze(next));
  }
  return Object.freeze(copy);
}

function endpoint(candles: readonly LiveCandle[], edge: "first" | "last"): number | null {
  const candle = edge === "first" ? candles[0] : candles[candles.length - 1];
  return candle === undefined ? null : candle.timeMs;
}

function contentDigest(dataset: {
  classification: DatasetClassification;
  instrument: "EURUSD";
  lineage: DatasetLineage;
  hourly: readonly LiveCandle[];
  fourHour: readonly LiveCandle[];
  ingestedAtMs: number;
}): string {
  return createHash("sha256").update([
    dataset.classification,
    dataset.instrument,
    "H1",
    "H4",
    dataset.lineage,
    dataset.ingestedAtMs,
    "no-session",
    dataset.hourly.length,
    dataset.fourHour.length,
    endpoint(dataset.hourly, "first") ?? "",
    endpoint(dataset.hourly, "last") ?? "",
    endpoint(dataset.fourHour, "first") ?? "",
    endpoint(dataset.fourHour, "last") ?? "",
    dataset.hourly.map(encodeCandle).join(";"),
    dataset.fourHour.map(encodeCandle).join(";"),
  ].join("\n")).digest("hex");
}

function encodeCandle(candle: LiveCandle): string {
  return [candle.timeMs, candle.open, candle.high, candle.low, candle.close, candle.volume].join(",");
}
