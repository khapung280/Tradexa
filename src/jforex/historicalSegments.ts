import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseNativeCsv } from "../market/nativeCandles.js";
import { candleValueIssue, continuesHistoricalMinute, type LiveCandle } from "./liveCandles.js";

/**
 * Immutable M1 segments stored outside the production ledger.
 * This module only reads. It does not write, download, or mint live provenance.
 */
export const HISTORICAL_SEGMENT_ROOT = resolve("output/historical-segments");

const MINUTE_MS = 60_000;
const SEGMENT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MANIFEST_KEYS = ["segmentId", "symbol", "timeframe", "firstCandleMs", "lastCandleMs", "rowCount", "sha256"] as const;

export type HistoricalSegmentManifest = {
  segmentId: string;
  symbol: "EURUSD";
  timeframe: "M1";
  firstCandleMs: number;
  lastCandleMs: number;
  rowCount: number;
  sha256: string;
};

export type HistoricalSegment = HistoricalSegmentManifest & {
  candles: LiveCandle[];
};

export type SegmentResult<T> = { ok: true; value: T } | { ok: false; reason: string };

export function readHistoricalSegments(directory: string): SegmentResult<HistoricalSegment[]> {
  if (!existsSync(directory)) {
    return { ok: true, value: [] };
  }
  if (!statSync(directory).isDirectory()) {
    return { ok: false, reason: "historical_segment_root_invalid" };
  }
  const names = readdirSync(directory);
  if (names.length === 0) {
    return { ok: true, value: [] };
  }
  const segments: HistoricalSegment[] = [];
  for (const name of names) {
    if (!SEGMENT_ID.test(name)) {
      return { ok: false, reason: `historical_segment_unexpected_entry:${name}` };
    }
    const read = readSegment(resolve(directory, name), name);
    if (!read.ok) {
      return read;
    }
    segments.push(read.value);
  }
  segments.sort((left, right) => left.firstCandleMs - right.firstCandleMs || left.segmentId.localeCompare(right.segmentId));
  for (let index = 1; index < segments.length; index += 1) {
    const current = segments[index];
    const previous = segments[index - 1];
    if (current === undefined || previous === undefined) {
      continue;
    }
    if (current.firstCandleMs === previous.firstCandleMs) {
      return { ok: false, reason: `historical_segment_duplicate_range:${current.segmentId}` };
    }
    if (current.firstCandleMs < previous.lastCandleMs) {
      return { ok: false, reason: `historical_segment_overlap:${current.segmentId}` };
    }
  }
  return { ok: true, value: segments };
}

export function composeHistoricalMinutes(
  production: readonly LiveCandle[],
  segments: readonly HistoricalSegment[],
): SegmentResult<LiveCandle[]> {
  if (segments.length === 0) {
    return { ok: true, value: [...production] };
  }
  const endpoint = production[production.length - 1];
  if (endpoint === undefined) {
    return { ok: false, reason: "historical_segment_production_missing" };
  }
  const index = new Map<number, LiveCandle>();
  for (const candle of production) {
    const issue = candleValueIssue(candle);
    if (issue === "number") {
      return { ok: false, reason: `production_invalid_number:${candle.timeMs}` };
    }
    if (issue === "ohlc") {
      return { ok: false, reason: `production_ohlc_invalid:${candle.timeMs}` };
    }
    if (index.has(candle.timeMs)) {
      return { ok: false, reason: `production_duplicate_minute:${candle.timeMs}` };
    }
    index.set(candle.timeMs, candle);
  }
  const composed = [...production];
  let currentEndpoint = endpoint;
  let segmentIndex = 0;
  for (const segment of segments) {
    if (segmentIndex > 0 && segment.firstCandleMs < currentEndpoint.timeMs) {
      return { ok: false, reason: `historical_segment_overlap:${segment.segmentId}` };
    }
    segmentIndex += 1;
    if (!segment.candles.some((candle) => candle.timeMs === currentEndpoint.timeMs)) {
      return { ok: false, reason: `historical_segment_overlap_missing:${segment.segmentId}` };
    }
    const extension: LiveCandle[] = [];
    for (const candle of segment.candles) {
      const issue = candleIssue(candle);
      if (issue !== null) {
        return { ok: false, reason: `${issue}:${candle.timeMs}` };
      }
      if (candle.timeMs <= currentEndpoint.timeMs) {
        const existing = index.get(candle.timeMs);
        if (existing === undefined) {
          return { ok: false, reason: `historical_segment_overlap_not_in_history:${candle.timeMs}` };
        }
        if (!sameCandle(existing, candle)) {
          return { ok: false, reason: `historical_segment_overlap_conflict:${candle.timeMs}` };
        }
        continue;
      }
      if (index.has(candle.timeMs)) {
        return { ok: false, reason: `historical_segment_duplicate_timestamp:${candle.timeMs}` };
      }
      extension.push(candle);
    }
    if (extension.length === 0) {
      return { ok: false, reason: `historical_segment_extension_empty:${segment.segmentId}` };
    }
    let previous = currentEndpoint.timeMs;
    for (const candle of extension) {
      if (!continuesHistoricalMinute(previous, candle.timeMs)) {
        return { ok: false, reason: `historical_segment_unclassified_gap:${previous}:${candle.timeMs}` };
      }
      previous = candle.timeMs;
      composed.push(candle);
      index.set(candle.timeMs, candle);
    }
    const nextEndpoint = extension[extension.length - 1];
    if (nextEndpoint === undefined) {
      return { ok: false, reason: `historical_segment_extension_empty:${segment.segmentId}` };
    }
    currentEndpoint = nextEndpoint;
  }
  return { ok: true, value: composed };
}

/**
 * The adapter returns bars without a Dukascopy signature.
 * A source label, including DUKASCOPY_HISTORICAL, is not this check.
 */
export function brokerOriginEstablished(): boolean {
  return false;
}

export function extendHistoricalMinutes(production: readonly LiveCandle[], directory: string): SegmentResult<LiveCandle[]> {
  const read = readHistoricalSegments(directory);
  if (!read.ok) {
    return read;
  }
  return composeHistoricalMinutes(production, read.value);
}

function readSegment(directory: string, segmentId: string): SegmentResult<HistoricalSegment> {
  if (!statSync(directory).isDirectory()) {
    return { ok: false, reason: `historical_segment_unexpected_entry:${segmentId}` };
  }
  const entries = readdirSync(directory);
  for (const entry of entries) {
    if (entry !== "manifest.json" && entry !== "candles.csv") {
      return { ok: false, reason: `historical_segment_unexpected_file:${segmentId}/${entry}` };
    }
  }
  if (!entries.includes("manifest.json") || !entries.includes("candles.csv")) {
    return { ok: false, reason: `historical_segment_invalid_manifest:${segmentId}` };
  }
  let manifestText: string;
  let csvBytes: Buffer;
  try {
    manifestText = readFileSync(resolve(directory, "manifest.json"), "utf8");
    csvBytes = readFileSync(resolve(directory, "candles.csv"));
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unreadable";
    return { ok: false, reason: `historical_segment_unreadable:${segmentId}:${detail}` };
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(manifestText);
  } catch {
    return { ok: false, reason: `historical_segment_invalid_manifest:${segmentId}` };
  }
  const manifest = parseManifest(parsedJson, segmentId);
  if (typeof manifest === "string") {
    return { ok: false, reason: manifest };
  }
  if (manifest === null) {
    return { ok: false, reason: `historical_segment_invalid_manifest:${segmentId}` };
  }
  const sha256 = createHash("sha256").update(csvBytes).digest("hex");
  if (sha256 !== manifest.sha256) {
    return { ok: false, reason: `historical_segment_hash_mismatch:${segmentId}` };
  }
  let candles: LiveCandle[];
  try {
    candles = parseNativeCsv(csvBytes.toString("utf8"), MINUTE_MS);
  } catch (error) {
    return rejectCsv(error);
  }
  const first = candles[0];
  const last = candles[candles.length - 1];
  if (candles.length !== manifest.rowCount || first === undefined || last === undefined) {
    return { ok: false, reason: `historical_segment_row_count_mismatch:${segmentId}` };
  }
  if (first.timeMs !== manifest.firstCandleMs || last.timeMs !== manifest.lastCandleMs) {
    return { ok: false, reason: `historical_segment_timestamp_mismatch:${segmentId}` };
  }
  for (const candle of candles) {
    const issue = candleIssue(candle);
    if (issue !== null) {
      return { ok: false, reason: `${issue}:${candle.timeMs}` };
    }
  }
  for (let index = 1; index < candles.length; index += 1) {
    const current = candles[index];
    const previous = candles[index - 1];
    if (current === undefined || previous === undefined || !continuesHistoricalMinute(previous.timeMs, current.timeMs)) {
      return { ok: false, reason: `historical_segment_unclassified_gap:${previous?.timeMs}:${current?.timeMs}` };
    }
  }
  return { ok: true, value: { ...manifest, candles } };
}

function parseManifest(value: unknown, segmentId: string): HistoricalSegmentManifest | string | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (["provenance", "sourceLabel", "classification", "lineage"].some((key) => Object.hasOwn(record, key))) {
    return `historical_segment_provenance_rejected:${segmentId}`;
  }
  if (record.symbol !== undefined && record.symbol !== "EURUSD") {
    return `historical_segment_instrument_rejected:${segmentId}`;
  }
  const keys = Object.keys(record);
  if (keys.length !== MANIFEST_KEYS.length || MANIFEST_KEYS.some((key) => !Object.hasOwn(record, key))) {
    return null;
  }
  const firstCandleMs = record.firstCandleMs;
  const lastCandleMs = record.lastCandleMs;
  const rowCount = record.rowCount;
  const sha256 = record.sha256;
  if (record.segmentId !== segmentId || record.timeframe !== "M1") {
    return null;
  }
  if (!isMinute(firstCandleMs) || !isMinute(lastCandleMs) || firstCandleMs > lastCandleMs) {
    return null;
  }
  if (typeof rowCount !== "number" || !Number.isInteger(rowCount) || rowCount < 2) {
    return null;
  }
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) {
    return null;
  }
  return {
    segmentId,
    symbol: "EURUSD",
    timeframe: "M1",
    firstCandleMs,
    lastCandleMs,
    rowCount,
    sha256,
  };
}

function rejectCsv(error: unknown): SegmentResult<HistoricalSegment> {
  const detail = error instanceof Error ? error.message : "unreadable";
  if (detail.includes("duplicates a timestamp")) {
    return { ok: false, reason: "historical_segment_duplicate_timestamp" };
  }
  if (detail.includes("out of order")) {
    return { ok: false, reason: "historical_segment_reversed_timestamp" };
  }
  if (detail.includes("invalid OHLC")) {
    return { ok: false, reason: "historical_segment_invalid_ohlc" };
  }
  if (detail.includes("invalid price") || detail.includes("invalid timestamp") || detail.includes("malformed")) {
    return { ok: false, reason: "historical_segment_invalid_number" };
  }
  return { ok: false, reason: `historical_segment_unreadable:${detail}` };
}

function candleIssue(candle: LiveCandle): "historical_segment_invalid_number" | "historical_segment_invalid_ohlc" | null {
  const issue = candleValueIssue(candle);
  if (issue === "number") {
    return "historical_segment_invalid_number";
  }
  if (issue === "ohlc") {
    return "historical_segment_invalid_ohlc";
  }
  return null;
}

function sameCandle(left: LiveCandle, right: LiveCandle): boolean {
  return left.open === right.open
    && left.high === right.high
    && left.low === right.low
    && left.close === right.close
    && left.volume === right.volume;
}

function isMinute(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value % MINUTE_MS === 0;
}
