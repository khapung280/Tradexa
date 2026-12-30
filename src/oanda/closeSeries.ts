import { candleValueIssue } from "../jforex/liveCandles.js";
import type { OandaAcquisition, OandaLedgerRecord } from "./ledger.js";
import { OANDA_CANDLE_ORIGIN, OANDA_INSTRUMENT } from "./marketData.js";
import { classifyOandaStep } from "./session.js";
import { durationMs, type OandaGranularity } from "./candles.js";

export type OandaClosePoint = {
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly source: typeof OANDA_CANDLE_ORIGIN;
  readonly epochId: string;
};

export type OandaCloseSeries = {
  readonly provider: "oanda";
  readonly environment: "practice";
  readonly source: typeof OANDA_CANDLE_ORIGIN;
  readonly acquisition: OandaAcquisition;
  readonly instrument: typeof OANDA_INSTRUMENT;
  readonly priceComponent: "bid";
  readonly timeframe: OandaGranularity;
  readonly accountFingerprint: string;
  readonly candles: readonly OandaClosePoint[];
};

/** Copies bid OHLC into a strategy series. The input records are not modified. */
export function mapOandaTimeframe(
  records: readonly OandaLedgerRecord[],
  timeframe: OandaGranularity,
): { ok: true; series: OandaCloseSeries } | { ok: false; reason: string } {
  if (records.length === 0) {
    return { ok: false, reason: "missing_provenance" };
  }
  if (records.some((record) => record.timeframe !== timeframe)) {
    return { ok: false, reason: "mixed_timeframe" };
  }
  const issue = sharedProvenance(records);
  if (issue !== null) {
    return { ok: false, reason: issue };
  }
  const duration = durationMs(timeframe);
  const candles: OandaClosePoint[] = [];
  for (const record of records) {
    if (record.timeMs % duration !== 0) {
      return { ok: false, reason: "misaligned" };
    }
    if (candleValueIssue(record) !== "ok") {
      return { ok: false, reason: "invalid_ohlc" };
    }
    const step = classifyOandaStep(candles.at(-1)?.timeMs ?? null, record.timeMs, duration);
    if (step === "duplicate" || step === "out_of_order" || step === "gap") {
      return { ok: false, reason: step === "gap" ? "unexpected_gap" : step };
    }
    candles.push({
      timeMs: record.timeMs,
      open: record.open,
      high: record.high,
      low: record.low,
      close: record.close,
      volume: record.volume,
      source: OANDA_CANDLE_ORIGIN,
      epochId: record.epochId,
    });
  }
  const first = records[0];
  const latest = records[records.length - 1];
  if (first === undefined || latest === undefined) {
    return { ok: false, reason: "missing_provenance" };
  }
  return {
    ok: true,
    series: {
      provider: "oanda",
      environment: "practice",
      source: OANDA_CANDLE_ORIGIN,
      acquisition: latest.acquisition,
      instrument: OANDA_INSTRUMENT,
      priceComponent: "bid",
      timeframe,
      accountFingerprint: first.accountFingerprint,
      candles,
    },
  };
}

export function mapOandaLedger(records: readonly OandaLedgerRecord[]): { ok: true; h1: OandaCloseSeries; h4: OandaCloseSeries } | { ok: false; reason: string } {
  const issue = records.length === 0 ? "missing_provenance" : sharedProvenance(records);
  if (issue !== null) {
    return { ok: false, reason: issue };
  }
  const h1 = mapOandaTimeframe(records.filter((record) => record.timeframe === "H1"), "H1");
  const h4 = mapOandaTimeframe(records.filter((record) => record.timeframe === "H4"), "H4");
  if (records.some((record) => record.timeframe === "H1") && !h1.ok) {
    return h1;
  }
  if (records.some((record) => record.timeframe === "H4") && !h4.ok) {
    return h4;
  }
  const provenance = records[0];
  if (provenance === undefined) {
    return { ok: false, reason: "missing_provenance" };
  }
  return {
    ok: true,
    h1: h1.ok ? h1.series : emptySeries(provenance, "H1"),
    h4: h4.ok ? h4.series : emptySeries(provenance, "H4"),
  };
}

/** `historical_rest` and `forward_rest` may share a series. Each record keeps its own label. */
function sharedProvenance(records: readonly OandaLedgerRecord[]): string | null {
  const first = records[0];
  if (first === undefined) {
    return "missing_provenance";
  }
  for (const record of records) {
    if (record.provider !== "oanda") return "mixed_provider";
    if (record.environment !== "practice") return "invalid_provenance";
    if (record.source !== OANDA_CANDLE_ORIGIN) return "invalid_provenance";
    if (record.acquisition !== "historical_rest" && record.acquisition !== "forward_rest") return "invalid_acquisition";
    if (record.instrument !== OANDA_INSTRUMENT) return "wrong_instrument";
    if (record.priceComponent !== "bid") return "wrong_price_component";
    if (record.accountFingerprint !== first.accountFingerprint) return "mixed_account_fingerprint";
  }
  return null;
}

function emptySeries(record: OandaLedgerRecord, timeframe: OandaGranularity): OandaCloseSeries {
  return {
    provider: "oanda",
    environment: "practice",
    source: OANDA_CANDLE_ORIGIN,
    acquisition: record.acquisition,
    instrument: OANDA_INSTRUMENT,
    priceComponent: "bid",
    timeframe,
    accountFingerprint: record.accountFingerprint,
    candles: [],
  };
}
