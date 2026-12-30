import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isAccountFingerprint } from "./manualPreviewCapture.js";
import { candleValueIssue, isWeekendClosureSpan, type LiveCandle } from "./liveCandles.js";

/**
 * Append-only store of accepted DEMO callback candles.
 *
 * This is the strategy history. It is not the historical production ledger, not an M1
 * segment, and not a place for history_backfill, historical_file, mock, fixture, or
 * backtest candles. A corrupt or contaminated file is not repaired and is not loaded.
 */
export type DemoCallbackOrigin = "on_bar" | "bar_feed";
export type DemoContinuity = "contiguous" | "weekend_closure" | "epoch_start";

export type DemoCandleRecord = {
  readonly v: 1;
  readonly environment: "DEMO";
  readonly instrument: "EURUSD";
  readonly period: "H1" | "H4";
  readonly offerSide: "BID";
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly origin: DemoCallbackOrigin;
  readonly accountFingerprint: string;
  readonly acceptance: "accepted";
  readonly continuity: DemoContinuity;
  readonly epochId: string;
  readonly acceptedAtMs: number;
};

export type DemoCandleDraft = {
  period: "H1" | "H4";
  timeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  origin: DemoCallbackOrigin;
  accountFingerprint: string;
  acceptedAtMs: number;
};

export type DemoStoreRead =
  | { status: "missing" }
  | { status: "corrupt"; reason: string }
  | { status: "ok"; records: readonly DemoCandleRecord[] };

export type DemoActiveSeries = {
  status: "ok";
  hourly: LiveCandle[];
  fourHour: LiveCandle[];
  hourlyEpochId: string | null;
  fourHourEpochId: string | null;
  ignoredOtherFingerprints: number;
};

const HOUR_MS = 3_600_000;
const FOUR_HOUR_MS = 14_400_000;

export function classifyDemoStep(
  previousOpenMs: number | null,
  nextOpenMs: number,
  durationMs: number,
): "epoch_start" | "contiguous" | "weekend_closure" | "duplicate" | "out_of_order" | "gap" {
  if (previousOpenMs === null) {
    return "epoch_start";
  }
  if (nextOpenMs === previousOpenMs) {
    return "duplicate";
  }
  if (nextOpenMs < previousOpenMs) {
    return "out_of_order";
  }
  if (nextOpenMs - previousOpenMs === durationMs) {
    return "contiguous";
  }
  if (isWeekendClosureSpan(previousOpenMs, nextOpenMs)) {
    return "weekend_closure";
  }
  return "gap";
}

/** Describes one continuity step. It does not create or repair a candle. */
export function describeContinuityStep(
  previousOpenMs: number | null,
  actualOpenMs: number,
  period: "H1" | "H4",
): {
  timeframe: "H1" | "H4";
  previousOpenMs: number | null;
  expectedNextOpenMs: number | null;
  actualOpenMs: number;
  gapMs: number | null;
  step: ReturnType<typeof classifyDemoStep>;
  reason: string;
  newEpochId: string | null;
} {
  const duration = period === "H1" ? HOUR_MS : FOUR_HOUR_MS;
  const step = classifyDemoStep(previousOpenMs, actualOpenMs, duration);
  const expectedNextOpenMs = previousOpenMs === null ? null : previousOpenMs + duration;
  const gapMs = expectedNextOpenMs === null ? null : actualOpenMs - expectedNextOpenMs;
  const newEpochId = step === "epoch_start" || step === "gap" ? `e-${actualOpenMs}` : null;
  const reason = step === "gap"
    ? `${period.toLowerCase()}_continuity_gap`
    : step === "out_of_order"
      ? `${period.toLowerCase()}_out_of_order`
      : step === "duplicate"
        ? `${period.toLowerCase()}_duplicate_open`
        : step;
  return {
    timeframe: period,
    previousOpenMs,
    expectedNextOpenMs,
    actualOpenMs,
    gapMs,
    step,
    reason,
    newEpochId,
  };
}

/** H1 strategy candles come from onBar. H4 strategy candles come from the bar feed. */
export function custodyAcceptsClosedBar(origin: unknown, outcome: string, period: unknown): boolean {
  if (outcome !== "accepted") {
    return false;
  }
  if (period === "H1") {
    return origin === "on_bar";
  }
  if (period === "H4") {
    return origin === "bar_feed";
  }
  return false;
}

/** Production history paths are never a DEMO candle store. */
export function demoStorePathAllowed(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").toLowerCase();
  return !normalized.includes("/historical-production/")
    && !normalized.includes("/historical-segments/")
    && !normalized.includes("/historical-segment-")
    && !normalized.includes("/eurusd_m1")
    && !normalized.includes("dukascopy-downloader/output")
    && !normalized.includes("/oanda-practice-candles/");
}

export function readDemoCandleStore(path: string): DemoStoreRead {
  if (!demoStorePathAllowed(path)) {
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
  const lines = text.slice(0, -1).split("\n");
  const records: DemoCandleRecord[] = [];
  for (const line of lines) {
    if (line.length === 0) {
      return { status: "corrupt", reason: "store_blank_line" };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { status: "corrupt", reason: "store_not_json" };
    }
    const record = parseRecord(parsed);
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

export function appendDemoCandle(
  path: string,
  draft: DemoCandleDraft,
): { ok: true; duplicate: boolean } | { ok: false; reason: string } {
  if (!demoStorePathAllowed(path)) {
    return { ok: false, reason: "protected_path_rejected" };
  }
  if (!isAccountFingerprint(draft.accountFingerprint)) {
    return { ok: false, reason: "fingerprint_rejected" };
  }
  if (!custodyAcceptsClosedBar(draft.origin, "accepted", draft.period)) {
    return { ok: false, reason: "forbidden_origin" };
  }
  const candle = candleOf(draft);
  if (candle === null) {
    return { ok: false, reason: "invalid_candle" };
  }
  const existing = readDemoCandleStore(path);
  if (existing.status === "corrupt") {
    return { ok: false, reason: existing.reason };
  }
  const records = existing.status === "ok" ? existing.records : [];
  const previous = lastFor(records, draft.accountFingerprint, draft.period);
  const step = classifyDemoStep(previous?.timeMs ?? null, draft.timeMs, durationOf(draft.period));
  if (step === "duplicate") {
    if (previous !== undefined && samePrice(previous, draft) && previous.origin === draft.origin) {
      return { ok: true, duplicate: true };
    }
    return { ok: false, reason: "conflicting_candle" };
  }
  if (step === "out_of_order") {
    return { ok: false, reason: "out_of_order" };
  }
  const continuity: DemoContinuity = step === "gap" || step === "epoch_start" ? "epoch_start" : step;
  const epochId = continuity === "epoch_start" || previous === undefined ? `e-${draft.timeMs}` : previous.epochId;
  const record: DemoCandleRecord = {
    v: 1,
    environment: "DEMO",
    instrument: "EURUSD",
    period: draft.period,
    offerSide: "BID",
    timeMs: draft.timeMs,
    open: draft.open,
    high: draft.high,
    low: draft.low,
    close: draft.close,
    volume: draft.volume,
    origin: draft.origin,
    accountFingerprint: draft.accountFingerprint,
    acceptance: "accepted",
    continuity,
    epochId,
    acceptedAtMs: draft.acceptedAtMs,
  };
  const prior = existing.status === "missing" ? "" : readFileSync(path, "utf8");
  if (!writeAtomically(path, `${prior}${JSON.stringify(record)}\n`)) {
    return { ok: false, reason: "store_write_failed" };
  }
  return { ok: true, duplicate: false };
}

export function activeDemoSeries(records: readonly DemoCandleRecord[], fingerprint: string): DemoActiveSeries | { status: "corrupt"; reason: string } | { status: "rejected_fingerprint" } {
  if (!isAccountFingerprint(fingerprint)) {
    return { status: "rejected_fingerprint" };
  }
  const audit = auditRecords(records);
  if (audit !== null) {
    return { status: "corrupt", reason: audit };
  }
  const hourly = epochCandles(records, fingerprint, "H1");
  const fourHour = epochCandles(records, fingerprint, "H4");
  return {
    status: "ok",
    hourly: hourly.candles,
    fourHour: fourHour.candles,
    hourlyEpochId: hourly.epochId,
    fourHourEpochId: fourHour.epochId,
    ignoredOtherFingerprints: records.filter((record) => record.accountFingerprint !== fingerprint).length,
  };
}

function epochCandles(
  records: readonly DemoCandleRecord[],
  fingerprint: string,
  period: "H1" | "H4",
): { candles: LiveCandle[]; epochId: string | null } {
  const mine = records.filter((record) => record.accountFingerprint === fingerprint && record.period === period);
  const latest = mine[mine.length - 1];
  if (latest === undefined) {
    return { candles: [], epochId: null };
  }
  return {
    epochId: latest.epochId,
    candles: mine.filter((record) => record.epochId === latest.epochId).map(candleOfRecord),
  };
}

function auditRecords(records: readonly DemoCandleRecord[]): string | null {
  const last = new Map<string, DemoCandleRecord>();
  for (const record of records) {
    const key = `${record.accountFingerprint}|${record.period}`;
    const previous = last.get(key);
    const step = classifyDemoStep(previous?.timeMs ?? null, record.timeMs, durationOf(record.period));
    const expected: DemoContinuity = step === "gap" || step === "epoch_start" ? "epoch_start" : step === "contiguous" || step === "weekend_closure" ? step : "epoch_start";
    if (step === "duplicate" || step === "out_of_order" || record.continuity !== expected) {
      return "continuity_mismatch";
    }
    if (expected === "epoch_start" && record.epochId !== `e-${record.timeMs}`) {
      return "epoch_mismatch";
    }
    if (expected !== "epoch_start" && previous !== undefined && record.epochId !== previous.epochId) {
      return "epoch_mismatch";
    }
    last.set(key, record);
  }
  return null;
}

function parseRecord(value: unknown): DemoCandleRecord | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.v !== 1 || record.environment !== "DEMO" || record.instrument !== "EURUSD" || record.offerSide !== "BID" || record.acceptance !== "accepted") {
    return null;
  }
  if (record.period !== "H1" && record.period !== "H4") {
    return null;
  }
  if (record.origin !== "on_bar" && record.origin !== "bar_feed") {
    return null;
  }
  if (!custodyAcceptsClosedBar(record.origin, "accepted", record.period)) {
    return null;
  }
  if (record.continuity !== "contiguous" && record.continuity !== "weekend_closure" && record.continuity !== "epoch_start") {
    return null;
  }
  const fingerprint = typeof record.accountFingerprint === "string" ? record.accountFingerprint : null;
  if (!isAccountFingerprint(fingerprint)) {
    return null;
  }
  if (typeof record.epochId !== "string" || record.epochId.length === 0 || record.epochId.length > 64) {
    return null;
  }
  const candle = candleOf({
    timeMs: record.timeMs,
    open: record.open,
    high: record.high,
    low: record.low,
    close: record.close,
    volume: record.volume,
  });
  if (candle === null || typeof record.acceptedAtMs !== "number" || !Number.isFinite(record.acceptedAtMs) || record.acceptedAtMs < 0) {
    return null;
  }
  return {
    v: 1,
    environment: "DEMO",
    instrument: "EURUSD",
    period: record.period,
    offerSide: "BID",
    timeMs: candle.timeMs,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    origin: record.origin,
    accountFingerprint: fingerprint,
    acceptance: "accepted",
    continuity: record.continuity,
    epochId: record.epochId,
    acceptedAtMs: record.acceptedAtMs,
  };
}

function candleOf(value: { timeMs: unknown; open: unknown; high: unknown; low: unknown; close: unknown; volume: unknown }): LiveCandle | null {
  if (typeof value.timeMs !== "number" || typeof value.open !== "number" || typeof value.high !== "number" || typeof value.low !== "number" || typeof value.close !== "number" || typeof value.volume !== "number") {
    return null;
  }
  const candle = { timeMs: value.timeMs, open: value.open, high: value.high, low: value.low, close: value.close, volume: value.volume };
  return candleValueIssue(candle) === "ok" ? candle : null;
}

function candleOfRecord(record: DemoCandleRecord): LiveCandle {
  return { timeMs: record.timeMs, open: record.open, high: record.high, low: record.low, close: record.close, volume: record.volume };
}

function lastFor(records: readonly DemoCandleRecord[], fingerprint: string, period: "H1" | "H4"): DemoCandleRecord | undefined {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    if (record !== undefined && record.accountFingerprint === fingerprint && record.period === period) {
      return record;
    }
  }
  return undefined;
}

function samePrice(record: DemoCandleRecord, draft: DemoCandleDraft): boolean {
  return record.open === draft.open && record.high === draft.high && record.low === draft.low && record.close === draft.close && record.volume === draft.volume;
}

function durationOf(period: "H1" | "H4"): number {
  return period === "H1" ? HOUR_MS : FOUR_HOUR_MS;
}

export type DemoRejectionRecord = {
  readonly v: 1;
  readonly timeframe: "H1" | "H4" | null;
  readonly timeMs: number | null;
  readonly origin: string | null;
  readonly reason: string;
  readonly recordedAtMs: number;
  readonly recordedAtUtc: string;
  readonly callbackAtMs: number | null;
  readonly runId: string | null;
  readonly epochId: string | null;
};

export function demoRejectionPath(storePath: string): string {
  return `${storePath}.rejections.jsonl`;
}

/** Append-only rejection note. A corrupt log is left untouched and is not repaired. */
export function appendDemoRejection(
  storePath: string,
  draft: {
    timeframe: unknown;
    timeMs: unknown;
    origin: unknown;
    reason: string;
    recordedAtMs: number;
    callbackAtMs?: unknown;
    runId?: unknown;
    epochId?: unknown;
  },
): { ok: true } | { ok: false; reason: string } {
  if (!demoStorePathAllowed(storePath) || !demoStorePathAllowed(demoRejectionPath(storePath))) {
    return { ok: false, reason: "protected_path_rejected" };
  }
  const reason = draft.reason.trim();
  if (reason.length === 0 || reason.length > 80 || containsSecret(reason)) {
    return { ok: false, reason: "rejection_reason_rejected" };
  }
  const callbackAtMs = optionalTime(draft.callbackAtMs);
  const runId = optionalToken(draft.runId);
  const epochId = optionalToken(draft.epochId);
  if (draft.callbackAtMs !== undefined && callbackAtMs === null) {
    return { ok: false, reason: "rejection_time_rejected" };
  }
  if ((draft.runId !== undefined && runId === null) || (draft.epochId !== undefined && epochId === null)) {
    return { ok: false, reason: "rejection_context_rejected" };
  }
  const record = {
    v: 1 as const,
    timeframe: draft.timeframe === "H1" || draft.timeframe === "H4" ? draft.timeframe : null,
    timeMs: typeof draft.timeMs === "number" && Number.isFinite(draft.timeMs) ? draft.timeMs : null,
    origin: typeof draft.origin === "string" && draft.origin.length > 0 && draft.origin.length <= 64 && !containsSecret(draft.origin) ? draft.origin : null,
    reason,
    recordedAtMs: draft.recordedAtMs,
    recordedAtUtc: new Date(draft.recordedAtMs).toISOString(),
    ...(callbackAtMs === null ? {} : { callbackAtMs }),
    ...(runId === null ? {} : { runId }),
    ...(epochId === null ? {} : { epochId }),
  };
  if (!Number.isFinite(record.recordedAtMs) || record.recordedAtMs < 0) {
    return { ok: false, reason: "rejection_time_rejected" };
  }
  const path = demoRejectionPath(storePath);
  const existing = readDemoRejections(storePath);
  if (existing.status === "corrupt") {
    return { ok: false, reason: existing.reason };
  }
  const prior = existing.status === "missing" ? "" : readFileSync(path, "utf8");
  if (!writeAtomically(path, `${prior}${JSON.stringify(record)}\n`)) {
    return { ok: false, reason: "rejection_write_failed" };
  }
  return { ok: true };
}

/** A diagnostic rejection is recorded only when the callback itself carried both a reason and a candle time. */
export function diagnosticRejectionDraft(input: {
  timeframe: "H1" | "H4";
  reason: unknown;
  openMs: unknown;
  callbackAtMs: unknown;
  recordedAtMs: number;
  runId?: string;
  epochId?: string;
}): {
  timeframe: "H1" | "H4";
  timeMs: number;
  origin: string | null;
  reason: string;
  recordedAtMs: number;
  callbackAtMs?: number;
  runId?: string;
  epochId?: string;
} | null {
  if (typeof input.reason !== "string") {
    return null;
  }
  const reason = input.reason.trim();
  if (reason.length === 0 || reason.length > 80 || containsSecret(reason)) {
    return null;
  }
  if (typeof input.openMs !== "number" || !Number.isFinite(input.openMs) || input.openMs < 0) {
    return null;
  }
  const callbackAtMs = optionalTime(input.callbackAtMs);
  return {
    timeframe: input.timeframe,
    timeMs: input.openMs,
    origin: reason.includes("bar_feed") ? "bar_feed" : reason.includes("on_bar") || reason.endsWith("_forming_bar") || reason === "forming_bar" ? "on_bar" : null,
    reason,
    recordedAtMs: input.recordedAtMs,
    ...(callbackAtMs === null ? {} : { callbackAtMs }),
    ...(input.runId === undefined || input.runId.length === 0 ? {} : { runId: input.runId }),
    ...(input.epochId === undefined || input.epochId.length === 0 ? {} : { epochId: input.epochId }),
  };
}

export function readDemoRejections(storePath: string): { status: "missing" } | { status: "corrupt"; reason: string } | { status: "ok"; records: readonly DemoRejectionRecord[] } {
  const path = demoRejectionPath(storePath);
  if (!demoStorePathAllowed(storePath) || !demoStorePathAllowed(path)) {
    return { status: "corrupt", reason: "protected_path_rejected" };
  }
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" ? { status: "missing" } : { status: "corrupt", reason: "rejection_unreadable" };
  }
  if (text.length === 0) {
    return { status: "ok", records: [] };
  }
  if (!text.endsWith("\n")) {
    return { status: "corrupt", reason: "rejection_incomplete_line" };
  }
  const records: DemoRejectionRecord[] = [];
  for (const line of text.slice(0, -1).split("\n")) {
    if (line.length === 0) {
      return { status: "corrupt", reason: "rejection_blank_line" };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { status: "corrupt", reason: "rejection_not_json" };
    }
    const record = parseRejection(parsed);
    if (record === null) {
      return { status: "corrupt", reason: "rejection_record_invalid" };
    }
    records.push(record);
  }
  return { status: "ok", records };
}

function parseRejection(value: unknown): DemoRejectionRecord | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.v !== 1 || typeof record.reason !== "string" || record.reason.length === 0 || record.reason.length > 80) {
    return null;
  }
  const timeframe = record.timeframe === "H1" || record.timeframe === "H4" ? record.timeframe : null;
  if (record.timeframe !== null && timeframe === null) {
    return null;
  }
  const timeMs = typeof record.timeMs === "number" && Number.isFinite(record.timeMs) ? record.timeMs : null;
  if (record.timeMs !== null && timeMs === null) {
    return null;
  }
  const origin = typeof record.origin === "string" && record.origin.length > 0 && record.origin.length <= 64 ? record.origin : null;
  if (record.origin !== null && origin === null) {
    return null;
  }
  if (typeof record.recordedAtMs !== "number" || !Number.isFinite(record.recordedAtMs) || record.recordedAtMs < 0) {
    return null;
  }
  const callbackAtMs = record.callbackAtMs === undefined || record.callbackAtMs === null ? null : optionalTime(record.callbackAtMs);
  const runId = record.runId === undefined || record.runId === null ? null : optionalToken(record.runId);
  const epochId = record.epochId === undefined || record.epochId === null ? null : optionalToken(record.epochId);
  if ((record.callbackAtMs !== undefined && record.callbackAtMs !== null && callbackAtMs === null)
    || (record.runId !== undefined && record.runId !== null && runId === null)
    || (record.epochId !== undefined && record.epochId !== null && epochId === null)) {
    return null;
  }
  return {
    v: 1,
    timeframe,
    timeMs,
    origin,
    reason: record.reason,
    recordedAtMs: record.recordedAtMs,
    recordedAtUtc: typeof record.recordedAtUtc === "string" ? record.recordedAtUtc : new Date(record.recordedAtMs).toISOString(),
    callbackAtMs,
    runId,
    epochId,
  };
}

function optionalTime(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function optionalToken(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const token = value.trim();
  if (token.length === 0 || token.length > 80 || containsSecret(token)) {
    return null;
  }
  return token;
}

function containsSecret(value: string): boolean {
  return /password|secret|token|credential/i.test(value);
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
