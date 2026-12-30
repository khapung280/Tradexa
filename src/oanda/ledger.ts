import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { durationMs, parseOandaCandle, type OandaGranularity } from "./candles.js";
import { OANDA_CANDLE_ORIGIN, OANDA_INSTRUMENT } from "./marketData.js";
import { classifyOandaStep } from "./session.js";

export const OANDA_PRACTICE_LEDGER_RELATIVE_PATH = "output/oanda-practice-candles/eurusd-bid.jsonl";

const ACCOUNT_PATTERN = /^[A-Za-z0-9-]{3,64}$/;
const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;
const FINGERPRINT_DOMAIN = "tradexa-oanda-practice-v1\0";

export type OandaContinuity = "epoch_start" | "contiguous" | "weekend_closure";
export type OandaAcquisition = "historical_rest" | "forward_rest";

export type OandaLedgerRecord = {
  readonly v: 1;
  readonly provider: "oanda";
  readonly environment: "practice";
  readonly source: typeof OANDA_CANDLE_ORIGIN;
  readonly acquisition: OandaAcquisition;
  readonly instrument: typeof OANDA_INSTRUMENT;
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

export type OandaLedgerRead =
  | { status: "missing" }
  | { status: "corrupt"; reason: string }
  | { status: "ok"; records: readonly OandaLedgerRecord[] };

export type OandaAppendResult =
  | {
      ok: true;
      duplicate: boolean;
      gap: boolean;
      continuity: OandaContinuity;
      epochId: string;
      timeframe: OandaGranularity;
      accountFingerprint: string;
    }
  | { ok: false; reason: string };

const RECORD_KEYS = [
  "v",
  "provider",
  "environment",
  "source",
  "acquisition",
  "instrument",
  "priceComponent",
  "timeframe",
  "timeMs",
  "open",
  "high",
  "low",
  "close",
  "volume",
  "epochId",
  "continuity",
  "acceptedAtMs",
  "accountFingerprint",
] as const;

/** One-way fingerprint. The raw account id is not returned or stored. */
export function fingerprintOandaAccount(accountId: string): string | null {
  if (accountId !== accountId.trim() || !ACCOUNT_PATTERN.test(accountId)) {
    return null;
  }
  return createHash("sha256").update(FINGERPRINT_DOMAIN).update(accountId).digest("hex");
}

export function oandaLedgerPathAllowed(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").toLowerCase();
  return !normalized.includes("/demo-signal-candles/")
    && !normalized.includes("/demo-collection/")
    && !normalized.includes("/historical-production/")
    && !normalized.includes("/historical-segments/")
    && !normalized.includes("/eurusd_m1")
    && !normalized.includes("dukascopy-downloader/output");
}

export function readOandaLedger(path: string): OandaLedgerRead {
  if (!oandaLedgerPathAllowed(path)) {
    return { status: "corrupt", reason: "protected_path_rejected" };
  }
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" ? { status: "missing" } : { status: "corrupt", reason: "store_unreadable" };
  }
  if (text.length === 0) {
    return { status: "ok", records: [] };
  }
  if (!text.endsWith("\n")) {
    return { status: "corrupt", reason: "store_incomplete_line" };
  }
  const records: OandaLedgerRecord[] = [];
  for (const line of text.slice(0, -1).split("\n")) {
    if (line.length === 0) {
      return { status: "corrupt", reason: "store_blank_line" };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      return { status: "corrupt", reason: "store_not_json" };
    }
    const record = parseStoredRecord(parsed);
    if (record === null) {
      return { status: "corrupt", reason: "store_record_invalid" };
    }
    records.push(record);
  }
  const audit = auditRecords(records);
  if (audit !== null) {
    return { status: "corrupt", reason: audit };
  }
  return { status: "ok", records };
}

export function appendOandaCandle(
  path: string,
  input: {
    accountId: string;
    candle: unknown;
    granularity: OandaGranularity;
    acquisition: OandaAcquisition;
    acceptedAtMs: number;
    nowMs: number;
  },
): OandaAppendResult {
  if (!oandaLedgerPathAllowed(path)) {
    return { ok: false, reason: "protected_path_rejected" };
  }
  if (!isAcquisition(input.acquisition)) {
    return { ok: false, reason: "invalid_acquisition" };
  }
  const accountFingerprint = fingerprintOandaAccount(input.accountId);
  if (accountFingerprint === null) {
    return { ok: false, reason: "invalid_account_id" };
  }
  const parsed = parseOandaCandle(input.candle, input.granularity, input.nowMs);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason };
  }
  const duration = durationMs(input.granularity);
  if (!Number.isInteger(input.acceptedAtMs) || input.acceptedAtMs < parsed.candle.timeMs + duration) {
    return { ok: false, reason: "invalid_acceptance_time" };
  }
  const existing = readOandaLedger(path);
  if (existing.status === "corrupt") {
    return { ok: false, reason: existing.reason };
  }
  const records = existing.status === "ok" ? existing.records : [];
  const bound = records[0]?.accountFingerprint;
  if (bound !== undefined && bound !== accountFingerprint) {
    return { ok: false, reason: "account_fingerprint_changed" };
  }
  const previous = lastFor(records, input.granularity);
  const step = classifyOandaStep(previous?.timeMs ?? null, parsed.candle.timeMs, duration);
  if (step === "duplicate") {
    if (previous !== undefined && samePrice(previous, parsed.candle)) {
      return {
        ok: true,
        duplicate: true,
        gap: false,
        continuity: previous.continuity,
        epochId: previous.epochId,
        timeframe: input.granularity,
        accountFingerprint,
      };
    }
    return { ok: false, reason: "conflicting_candle" };
  }
  if (step === "out_of_order") {
    return { ok: false, reason: "out_of_order" };
  }
  const continuity: OandaContinuity = step === "contiguous" || step === "weekend_closure" ? step : "epoch_start";
  const epochId = continuity === "epoch_start" || previous === undefined
    ? epochFor(input.granularity, parsed.candle.timeMs)
    : previous.epochId;
  const record: OandaLedgerRecord = {
    v: 1,
    provider: "oanda",
    environment: "practice",
    source: OANDA_CANDLE_ORIGIN,
    acquisition: input.acquisition,
    instrument: OANDA_INSTRUMENT,
    priceComponent: "bid",
    timeframe: input.granularity,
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
  if (line.includes(input.accountId)) {
    return { ok: false, reason: "account_id_rejected" };
  }
  const prior = existing.status === "missing" ? "" : readFileSync(path, "utf8");
  if (!writeAtomically(path, `${prior}${line}\n`)) {
    return { ok: false, reason: "store_write_failed" };
  }
  return {
    ok: true,
    duplicate: false,
    gap: step === "gap",
    continuity,
    epochId,
    timeframe: input.granularity,
    accountFingerprint,
  };
}

export function activeOandaSeries(records: readonly OandaLedgerRecord[]): {
  status: "ok";
  h1: OandaLedgerRecord[];
  h4: OandaLedgerRecord[];
  h1EpochId: string | null;
  h4EpochId: string | null;
  signalEligible: false;
  ordersEnabled: false;
} | { status: "corrupt"; reason: string } {
  const audit = auditRecords(records);
  if (audit !== null) {
    return { status: "corrupt", reason: audit };
  }
  const h1 = latestEpoch(records, "H1");
  const h4 = latestEpoch(records, "H4");
  return {
    status: "ok",
    h1: h1.records,
    h4: h4.records,
    h1EpochId: h1.epochId,
    h4EpochId: h4.epochId,
    signalEligible: false,
    ordersEnabled: false,
  };
}

function parseStoredRecord(value: unknown): OandaLedgerRecord | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== RECORD_KEYS.length || RECORD_KEYS.some((key) => !keys.includes(key))) {
    return null;
  }
  if (
    record.v !== 1
    || record.provider !== "oanda"
    || record.environment !== "practice"
    || record.source !== OANDA_CANDLE_ORIGIN
    || !isAcquisition(record.acquisition)
    || record.instrument !== OANDA_INSTRUMENT
    || record.priceComponent !== "bid"
    || (record.timeframe !== "H1" && record.timeframe !== "H4")
    || (record.continuity !== "epoch_start" && record.continuity !== "contiguous" && record.continuity !== "weekend_closure")
    || typeof record.epochId !== "string"
    || typeof record.accountFingerprint !== "string"
    || !FINGERPRINT_PATTERN.test(record.accountFingerprint)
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
    timeMs === null
    || acceptedAtMs === null
    || open === null
    || high === null
    || low === null
    || close === null
    || typeof record.volume !== "number"
    || !Number.isInteger(record.volume)
    || record.volume < 0
    || !Number.isInteger(timeMs)
    || !Number.isInteger(acceptedAtMs)
  ) {
    return null;
  }
  const stored: OandaLedgerRecord = {
    v: 1,
    provider: "oanda",
    environment: "practice",
    source: OANDA_CANDLE_ORIGIN,
    acquisition: record.acquisition,
    instrument: OANDA_INSTRUMENT,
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
  const reparsed = parseOandaCandle(rawCandle(stored), stored.timeframe, stored.acceptedAtMs);
  if (!reparsed.ok || !samePrice(stored, reparsed.candle) || reparsed.candle.timeMs !== stored.timeMs) {
    return null;
  }
  return stored;
}

function auditRecords(records: readonly OandaLedgerRecord[]): string | null {
  let fingerprint: string | null = null;
  const latest = new Map<OandaGranularity, OandaLedgerRecord>();
  for (const record of records) {
    if (fingerprint === null) {
      fingerprint = record.accountFingerprint;
    } else if (record.accountFingerprint !== fingerprint) {
      return "mixed_account_fingerprint";
    }
    const previous = latest.get(record.timeframe) ?? null;
    const step = classifyOandaStep(previous?.timeMs ?? null, record.timeMs, durationMs(record.timeframe));
    if (step === "duplicate" || step === "out_of_order") {
      return step === "duplicate" ? "duplicate_record" : "out_of_order";
    }
    const continuity: OandaContinuity = step === "contiguous" || step === "weekend_closure" ? step : "epoch_start";
    const epochId = continuity === "epoch_start" || previous === null
      ? epochFor(record.timeframe, record.timeMs)
      : previous.epochId;
    if (record.continuity !== continuity || record.epochId !== epochId) {
      return "epoch_identity_invalid";
    }
    latest.set(record.timeframe, record);
  }
  return null;
}

function latestEpoch(records: readonly OandaLedgerRecord[], timeframe: OandaGranularity): { epochId: string | null; records: OandaLedgerRecord[] } {
  const mine = records.filter((record) => record.timeframe === timeframe);
  const epochId = mine[mine.length - 1]?.epochId ?? null;
  return { epochId, records: epochId === null ? [] : mine.filter((record) => record.epochId === epochId) };
}

function lastFor(records: readonly OandaLedgerRecord[], timeframe: OandaGranularity): OandaLedgerRecord | undefined {
  return records.filter((record) => record.timeframe === timeframe).at(-1);
}

function epochFor(timeframe: OandaGranularity, timeMs: number): string {
  return `oanda-${timeframe}-${timeMs}`;
}

function rawCandle(record: OandaLedgerRecord): Record<string, unknown> {
  return {
    complete: true,
    volume: record.volume,
    time: new Date(record.timeMs).toISOString(),
    bid: {
      o: formatPrice(record.open),
      h: formatPrice(record.high),
      l: formatPrice(record.low),
      c: formatPrice(record.close),
    },
  };
}

function formatPrice(value: number): string {
  const text = value.toFixed(10).replace(/0+$/, "").replace(/\.$/, "");
  return text.includes(".") ? text : `${text}.0`;
}

function samePrice(left: { open: number; high: number; low: number; close: number; volume: number }, right: { open: number; high: number; low: number; close: number; volume: number }): boolean {
  return left.open === right.open && left.high === right.high && left.low === right.low && left.close === right.close && left.volume === right.volume;
}

function isAcquisition(value: unknown): value is OandaAcquisition {
  return value === "historical_rest" || value === "forward_rest";
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function writeAtomically(path: string, contents: string): boolean {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, contents);
    renameSync(temporary, path);
    return true;
  } catch {
    return false;
  }
}
