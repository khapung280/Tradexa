import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { candleValueIssue } from "../jforex/liveCandles.js";
import { durationMs, parseOandaCandle, type OandaGranularity } from "./candles.js";
import {
  isPracticeInstrument,
  priceIncrementFor,
  priceOnIncrement,
  type PracticeInstrument,
  type SplitInstrument,
} from "./instruments.js";
import {
  fingerprintOandaAccount,
  oandaLedgerPathAllowed,
  type OandaAcquisition,
  type OandaContinuity,
} from "./ledger.js";
import { OANDA_CANDLE_ORIGIN } from "./marketData.js";
import { classifyOandaStep } from "./session.js";

/**
 * Split H1 and H4 ledgers for the non-EUR practice instruments.
 * The existing EUR/USD file is not written here.
 */
export type InstrumentLedgerRecord = {
  readonly v: 1;
  readonly provider: "oanda";
  readonly environment: "practice";
  readonly source: typeof OANDA_CANDLE_ORIGIN;
  readonly acquisition: OandaAcquisition;
  readonly instrument: SplitInstrument;
  readonly priceComponent: "bid";
  readonly timeframe: OandaGranularity;
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly epochId: string;
  readonly continuity: OandaContinuity;
  readonly acceptedAtMs: number;
  readonly accountFingerprint: string;
};

export type InstrumentLedgerRead =
  | { status: "missing"; path: string }
  | { status: "corrupt"; path: string; reason: string }
  | { status: "ok"; path: string; sha256: string; records: readonly InstrumentLedgerRecord[] };

export type InstrumentAppendResult =
  | {
      ok: true;
      duplicate: boolean;
      gap: boolean;
      continuity: OandaContinuity;
      epochId: string;
      timeframe: OandaGranularity;
      instrument: SplitInstrument;
    }
  | { ok: false; reason: string };

const RECORD_KEYS = [
  "v", "provider", "environment", "source", "acquisition", "instrument", "priceComponent",
  "timeframe", "timeMs", "open", "high", "low", "close", "volume", "epochId", "continuity",
  "acceptedAtMs", "accountFingerprint",
] as const;

export function readInstrumentLedger(
  path: string,
  instrument: SplitInstrument,
  timeframe: OandaGranularity,
): InstrumentLedgerRead {
  if (!oandaLedgerPathAllowed(path) || isProtectedEurPath(path)) {
    return { status: "corrupt", path, reason: "protected_path_rejected" };
  }
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" ? { status: "missing", path } : { status: "corrupt", path, reason: "store_unreadable" };
  }
  const sha256 = createHash("sha256").update(text).digest("hex");
  if (text.length === 0) return { status: "ok", path, sha256, records: [] };
  if (!text.endsWith("\n")) return { status: "corrupt", path, reason: "store_incomplete_line" };
  const records: InstrumentLedgerRecord[] = [];
  for (const line of text.slice(0, -1).split("\n")) {
    if (line.length === 0) return { status: "corrupt", path, reason: "store_blank_line" };
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      return { status: "corrupt", path, reason: "store_not_json" };
    }
    const peeked = peekIdentity(parsed);
    if (peeked !== null && peeked.instrument !== instrument) return { status: "corrupt", path, reason: "wrong_instrument" };
    if (peeked !== null && peeked.timeframe !== timeframe) return { status: "corrupt", path, reason: "wrong_timeframe" };
    const record = parseStoredRecord(parsed);
    if (record === null) return { status: "corrupt", path, reason: "store_record_invalid" };
    if (record.instrument !== instrument) return { status: "corrupt", path, reason: "wrong_instrument" };
    if (record.timeframe !== timeframe) return { status: "corrupt", path, reason: "wrong_timeframe" };
    records.push(record);
  }
  const audit = auditRecords(records, instrument, timeframe);
  if (audit !== null) return { status: "corrupt", path, reason: audit };
  return { status: "ok", path, sha256, records };
}

export function appendInstrumentCandle(
  path: string,
  input: {
    accountId: string;
    candle: unknown;
    instrument: PracticeInstrument;
    timeframe: OandaGranularity;
    acquisition: OandaAcquisition;
    acceptedAtMs: number;
    nowMs: number;
  },
): InstrumentAppendResult {
  if (input.instrument === "EUR_USD" || isProtectedEurPath(path)) {
    return { ok: false, reason: "eurusd_ledger_protected" };
  }
  if (!oandaLedgerPathAllowed(path)) return { ok: false, reason: "protected_path_rejected" };
  if (input.acquisition !== "historical_rest" && input.acquisition !== "forward_rest") {
    return { ok: false, reason: "invalid_acquisition" };
  }
  const accountFingerprint = fingerprintOandaAccount(input.accountId);
  if (accountFingerprint === null) return { ok: false, reason: "invalid_account_id" };
  const parsed = parseOandaCandle(input.candle, input.timeframe, input.nowMs);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const increment = priceIncrementFor(input.instrument);
  if (!priceOnIncrement(parsed.candle.open, increment) || !priceOnIncrement(parsed.candle.high, increment) || !priceOnIncrement(parsed.candle.low, increment) || !priceOnIncrement(parsed.candle.close, increment)) {
    return { ok: false, reason: "invalid_price_increment" };
  }
  const duration = durationMs(input.timeframe);
  if (!Number.isInteger(input.acceptedAtMs) || input.acceptedAtMs < parsed.candle.timeMs + duration) {
    return { ok: false, reason: "invalid_acceptance_time" };
  }
  const existing = readInstrumentLedger(path, input.instrument, input.timeframe);
  if (existing.status === "corrupt") return { ok: false, reason: existing.reason };
  const records = existing.status === "ok" ? existing.records : [];
  const bound = records[0]?.accountFingerprint;
  if (bound !== undefined && bound !== accountFingerprint) return { ok: false, reason: "account_fingerprint_changed" };
  const previous = records[records.length - 1];
  const step = classifyOandaStep(previous?.timeMs ?? null, parsed.candle.timeMs, duration);
  if (step === "duplicate") {
    if (previous !== undefined && samePrice(previous, parsed.candle)) {
      return { ok: true, duplicate: true, gap: false, continuity: previous.continuity, epochId: previous.epochId, timeframe: input.timeframe, instrument: input.instrument };
    }
    return { ok: false, reason: "conflicting_candle" };
  }
  if (step === "out_of_order") return { ok: false, reason: "out_of_order" };
  const continuity: OandaContinuity = step === "contiguous" || step === "weekend_closure" ? step : "epoch_start";
  const epochId = continuity === "epoch_start" || previous === undefined
    ? epochFor(input.instrument, input.timeframe, parsed.candle.timeMs)
    : previous.epochId;
  const record: InstrumentLedgerRecord = {
    v: 1,
    provider: "oanda",
    environment: "practice",
    source: OANDA_CANDLE_ORIGIN,
    acquisition: input.acquisition,
    instrument: input.instrument,
    priceComponent: "bid",
    timeframe: input.timeframe,
    timeMs: parsed.candle.timeMs,
    open: parsed.candle.open,
    high: parsed.candle.high,
    low: parsed.candle.low,
    close: parsed.candle.close,
    volume: parsed.candle.volume,
    epochId,
    continuity,
    acceptedAtMs: input.acceptedAtMs,
    accountFingerprint,
  };
  const line = JSON.stringify(record);
  if (line.includes(input.accountId)) return { ok: false, reason: "account_id_rejected" };
  const prior = existing.status === "missing" ? "" : readFileSync(path, "utf8");
  if (!writeAtomically(path, `${prior}${line}\n`)) return { ok: false, reason: "store_write_failed" };
  return {
    ok: true,
    duplicate: false,
    gap: step === "gap",
    continuity,
    epochId,
    timeframe: input.timeframe,
    instrument: input.instrument,
  };
}

function peekIdentity(value: unknown): { instrument: string; timeframe: string } | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.instrument !== "string" || typeof record.timeframe !== "string") return null;
  return { instrument: record.instrument, timeframe: record.timeframe };
}

function parseStoredRecord(value: unknown): InstrumentLedgerRecord | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== RECORD_KEYS.length || RECORD_KEYS.some((key) => !keys.includes(key))) return null;
  if (
    record.v !== 1
    || record.provider !== "oanda"
    || record.environment !== "practice"
    || record.source !== OANDA_CANDLE_ORIGIN
    || (record.acquisition !== "historical_rest" && record.acquisition !== "forward_rest")
    || !isPracticeInstrument(record.instrument)
    || record.instrument === "EUR_USD"
    || record.priceComponent !== "bid"
    || (record.timeframe !== "H1" && record.timeframe !== "H4")
    || (record.continuity !== "epoch_start" && record.continuity !== "contiguous" && record.continuity !== "weekend_closure")
    || typeof record.epochId !== "string"
    || typeof record.accountFingerprint !== "string"
    || !/^[0-9a-f]{64}$/.test(record.accountFingerprint)
  ) {
    return null;
  }
  const timeMs = finite(record.timeMs);
  const acceptedAtMs = finite(record.acceptedAtMs);
  const open = finite(record.open);
  const high = finite(record.high);
  const low = finite(record.low);
  const close = finite(record.close);
  if (
    timeMs === null || acceptedAtMs === null || open === null || high === null || low === null || close === null
    || typeof record.volume !== "number" || !Number.isInteger(record.volume) || record.volume < 0
    || !Number.isInteger(timeMs) || !Number.isInteger(acceptedAtMs)
    || timeMs % durationMs(record.timeframe) !== 0
  ) {
    return null;
  }
  if (candleValueIssue({ timeMs, open, high, low, close, volume: record.volume }) !== "ok") return null;
  const increment = priceIncrementFor(record.instrument);
  if (!priceOnIncrement(open, increment) || !priceOnIncrement(high, increment) || !priceOnIncrement(low, increment) || !priceOnIncrement(close, increment)) {
    return null;
  }
  return {
    v: 1,
    provider: "oanda",
    environment: "practice",
    source: OANDA_CANDLE_ORIGIN,
    acquisition: record.acquisition,
    instrument: record.instrument,
    priceComponent: "bid",
    timeframe: record.timeframe,
    timeMs,
    open,
    high,
    low,
    close,
    volume: record.volume,
    epochId: record.epochId,
    continuity: record.continuity,
    acceptedAtMs,
    accountFingerprint: record.accountFingerprint,
  };
}

function auditRecords(records: readonly InstrumentLedgerRecord[], instrument: SplitInstrument, timeframe: OandaGranularity): string | null {
  let fingerprint: string | null = null;
  let previous: InstrumentLedgerRecord | null = null;
  for (const record of records) {
    if (record.instrument !== instrument) return "wrong_instrument";
    if (record.timeframe !== timeframe) return "wrong_timeframe";
    if (fingerprint === null) fingerprint = record.accountFingerprint;
    else if (record.accountFingerprint !== fingerprint) return "mixed_account_fingerprint";
    const step = classifyOandaStep(previous?.timeMs ?? null, record.timeMs, durationMs(timeframe));
    if (step === "duplicate" || step === "out_of_order") return step === "duplicate" ? "duplicate_record" : "out_of_order";
    const continuity: OandaContinuity = step === "contiguous" || step === "weekend_closure" ? step : "epoch_start";
    const epochId = continuity === "epoch_start" || previous === null
      ? epochFor(instrument, timeframe, record.timeMs)
      : previous.epochId;
    if (record.continuity !== continuity || record.epochId !== epochId) return "epoch_identity_invalid";
    previous = record;
  }
  return null;
}

function epochFor(instrument: SplitInstrument, timeframe: OandaGranularity, timeMs: number): string {
  return `oanda-${instrument}-${timeframe}-${timeMs}`;
}

function samePrice(left: { open: number; high: number; low: number; close: number; volume: number }, right: { open: number; high: number; low: number; close: number; volume: number }): boolean {
  return left.open === right.open && left.high === right.high && left.low === right.low && left.close === right.close && left.volume === right.volume;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isProtectedEurPath(path: string): boolean {
  return path.replace(/\\/g, "/").toLowerCase().endsWith("/eurusd-bid.jsonl");
}

function writeAtomically(path: string, contents: string): boolean {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, contents);
    renameSync(temporary, path);
    return true;
  } catch {
    return false;
  }
}
