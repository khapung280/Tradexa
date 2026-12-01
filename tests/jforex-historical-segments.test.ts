import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NATIVE_CSV_HEADER } from "../src/market/nativeCandles.js";
import { EXPECTED_M1_LEDGER_SHA256, aggregateCompleteBuckets, assessHistoricalMinutes, joinHistoricalWarmup } from "../src/jforex/historicalWarmup.js";
import {
  HISTORICAL_SEGMENT_ROOT,
  composeHistoricalMinutes,
  extendHistoricalMinutes,
  readHistoricalSegments,
  type HistoricalSegment,
} from "../src/jforex/historicalSegments.js";
import { evaluateVerifiedBars, type LiveCandle } from "../src/jforex/liveCandles.js";
import { evaluateSignalReadiness, type SignalReadinessInput } from "../src/jforex/signalReadiness.js";
import { createSessionLedger, evaluateExternalObservation } from "../src/jforex/sessionObservation.js";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const FOUR_HOURS = 14_400_000;
const LEDGER = resolve("services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.ledger.properties");
const SCHEDULER = resolve("services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.scheduler.properties");
const NATIVE_SESSION = resolve("services/dukascopy-downloader/output/EURUSD_native_timeframes_3y/session.properties");

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tradexa-segment-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("append-only historical segments", () => {
  it("loads a valid segment and deduplicates an identical production overlap", () => {
    const endpoint = Date.UTC(2026, 10, 16, 6, 41, 0);
    const production = [candle(endpoint - MINUTE), candle(endpoint)];
    writeSegment(root, "eurusd-m1-extension", [candle(endpoint), candle(endpoint + MINUTE), candle(endpoint + 2 * MINUTE)]);
    const result = extendHistoricalMinutes(production, root);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value).toHaveLength(4);
    expect(result.value[1]).toEqual(production[1]);
    expect(result.value[3]?.timeMs).toBe(endpoint + 2 * MINUTE);
    expect(production).toHaveLength(2);
  });

  it("rejects an invalid manifest, a hash mismatch, and an unexpected file", () => {
    const endpoint = Date.UTC(2026, 10, 16, 6, 41, 0);
    writeSegment(root, "eurusd-m1-extra", [candle(endpoint), candle(endpoint + MINUTE)], (manifest) => {
      manifest.note = "not allowed";
      return manifest;
    });
    expect(readHistoricalSegments(root).ok).toBe(false);
    rmSync(resolve(root, "eurusd-m1-extra"), { recursive: true, force: true });

    writeSegment(root, "eurusd-m1-hash", [candle(endpoint), candle(endpoint + MINUTE)], (manifest) => {
      manifest.sha256 = "a".repeat(64);
      return manifest;
    });
    const hashed = readHistoricalSegments(root);
    expect(hashed.ok).toBe(false);
    if (!hashed.ok) {
      expect(hashed.reason).toBe("historical_segment_hash_mismatch:eurusd-m1-hash");
    }
    rmSync(resolve(root, "eurusd-m1-hash"), { recursive: true, force: true });

    writeSegment(root, "eurusd-m1-clean", [candle(endpoint), candle(endpoint + MINUTE)]);
    writeFileSync(resolve(root, "eurusd-m1-clean", "notes.txt"), "nope");
    const unexpected = readHistoricalSegments(root);
    expect(unexpected.ok).toBe(false);
    if (!unexpected.ok) {
      expect(unexpected.reason).toBe("historical_segment_unexpected_file:eurusd-m1-clean/notes.txt");
    }
  });

  it("rejects a conflicting overlap, a duplicate timestamp, and a reversed timestamp", () => {
    const endpoint = Date.UTC(2026, 10, 16, 6, 41, 0);
    const production = [candle(endpoint)];
    const conflict = candle(endpoint);
    conflict.close = 1.2;
    conflict.high = 1.21;
    writeSegment(root, "eurusd-m1-conflict", [conflict, candle(endpoint + MINUTE)]);
    const overlapped = extendHistoricalMinutes(production, root);
    expect(overlapped.ok).toBe(false);
    if (!overlapped.ok) {
      expect(overlapped.reason).toBe(`historical_segment_overlap_conflict:${endpoint}`);
    }
    rmSync(resolve(root, "eurusd-m1-conflict"), { recursive: true, force: true });

    writeCsv(root, "eurusd-m1-duplicate", [candle(endpoint), candle(endpoint)]);
    const duplicate = readHistoricalSegments(root);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.reason).toBe("historical_segment_duplicate_timestamp");
    }
    rmSync(resolve(root, "eurusd-m1-duplicate"), { recursive: true, force: true });

    writeCsv(root, "eurusd-m1-reversed", [candle(endpoint + MINUTE), candle(endpoint)]);
    const reversed = readHistoricalSegments(root);
    expect(reversed.ok).toBe(false);
    if (!reversed.ok) {
      expect(reversed.reason).toBe("historical_segment_reversed_timestamp");
    }
  });

  it("rejects a missing weekday minute, an invalid weekend span, and an unknown gap", () => {
    const wednesday = Date.UTC(2026, 10, 18, 10, 0, 0);
    const missing = composeOne([candle(wednesday)], [candle(wednesday), candle(wednesday + 2 * MINUTE)]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reason).toBe(`historical_segment_unclassified_gap:${wednesday}:${wednesday + 2 * MINUTE}`);
    }

    const friday = Date.UTC(2026, 10, 13, 21, 0, 0);
    const mondayTooLate = Date.UTC(2026, 10, 16, 22, 0, 0);
    const invalidWeekend = composeOne([candle(friday)], [candle(friday), candle(mondayTooLate)]);
    expect(invalidWeekend.ok).toBe(false);
    if (!invalidWeekend.ok) {
      expect(invalidWeekend.reason).toContain("historical_segment_unclassified_gap:");
    }

    const unknown = composeOne([candle(wednesday)], [candle(wednesday), candle(wednesday + 2 * HOUR)]);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.reason).toBe(`historical_segment_unclassified_gap:${wednesday}:${wednesday + 2 * HOUR}`);
    }
  });

  it("accepts a Friday-to-Sunday closure and aggregates the composed minutes", () => {
    const friday = Date.UTC(2026, 10, 13, 21, 59, 0);
    const sunday = Date.UTC(2026, 10, 15, 22, 0, 0);
    const composed = composeOne(
      [candle(friday)],
      [candle(friday), candle(sunday), candle(sunday + MINUTE)],
    );
    expect(composed.ok).toBe(true);
    if (!composed.ok) {
      return;
    }
    expect(composed.value.map((row) => row.timeMs)).toEqual([friday, sunday, sunday + MINUTE]);

    const start = Date.UTC(2026, 0, 5, 0, 0, 0);
    const hour = Array.from({ length: 240 }, (_, index) => candle(start + index * MINUTE));
    expect(aggregateCompleteBuckets(hour, HOUR)).toHaveLength(4);
    expect(aggregateCompleteBuckets(hour, FOUR_HOURS)).toHaveLength(1);
    expect(aggregateCompleteBuckets(hour.slice(0, 239), HOUR)).toHaveLength(3);
    expect(aggregateCompleteBuckets(hour.slice(0, 239), FOUR_HOURS)).toHaveLength(0);
  });

  it("seals composed history as historical evidence and still rejects a non-adjacent live bar", () => {
    const start = Date.UTC(2026, 0, 5, 0, 0, 0);
    const minutes = Array.from({ length: 800 * 60 }, (_, index) => candle(start + index * MINUTE));
    const short = assessHistoricalMinutes(minutes.slice(0, 120), 1);
    expect(short.available).toBe(false);
    expect(short.reason).toBe("verified_history_shorter_than_200:2:0");
    expect(short.verifiedDataset).toBeNull();

    const assessed = assessHistoricalMinutes(minutes, 1);
    expect(assessed.available).toBe(true);
    expect(assessed.reason).toBe("verified_historical_warmup");
    expect(assessed.hourlyBars).toBe(260);
    expect(assessed.fourHourBars).toBe(200);
    expect(assessed.verifiedDataset?.lineage).toBe("historical_file");
    expect(assessed.verifiedDataset?.classification).toBe("DUKASCOPY_HISTORICAL");
    const lastHour = assessed.lastHourlyTimeMs;
    const lastFour = assessed.lastFourHourTimeMs;
    expect(lastHour).not.toBeNull();
    expect(lastFour).not.toBeNull();
    if (lastHour === null || lastFour === null || assessed.verifiedDataset === null) {
      return;
    }
    const joined = joinHistoricalWarmup(
      assessed.hourly,
      assessed.fourHour,
      [candle(lastHour + HOUR)],
      [candle(lastFour + FOUR_HOURS)],
    );
    expect(joined.joined).toBe(true);
    expect(joined.reason).toBe("joined");
    const separated = joinHistoricalWarmup(
      assessed.hourly,
      assessed.fourHour,
      [candle(lastHour + 194 * HOUR)],
      [candle(lastFour + 196 * HOUR)],
    );
    expect(separated.joined).toBe(false);
    expect(separated.reason).toBe("warmup_not_adjacent");

    const nowMs = lastHour + HOUR;
    const evaluated = evaluateVerifiedBars({ dataset: assessed.verifiedDataset, nowMs });
    const readiness = evaluateSignalReadiness(readinessInput(assessed.verifiedDataset, evaluated, nowMs));
    expect(readiness.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(readiness.signal).toBeNull();
    expect(readiness.orderAuthorized).toBe(false);
    expect(readiness.executionAvailable).toBe(false);
    expect(readiness.manualDemoExecutionEnabled).toBe(false);
    expect(readiness.liveTradingEnabled).toBe(false);
    expect(readiness.emergencyHalt).toBe("fail_closed");
    expect(readiness.reasonCodes).not.toContain("readiness_review_required");
    expect(evaluateExternalObservation(assessed.verifiedDataset).trust).toBe("rejected");
  });

  it("keeps live custody inside the session and clears it on retire", () => {
    const nowMs = Date.UTC(2026, 10, 24, 8, 0, 0);
    const session = createSessionLedger();
    session.activate();
    expect(session.evaluate(nowMs).verdict).toBe("NO VALID SIGNAL");
    expect(session.recordClosedBar({
      instrument: "EURUSD",
      offerSide: "BID",
      origin: "on_bar",
      timeframe: "H1",
      timeMs: nowMs - HOUR,
      open: 1.1,
      high: 1.11,
      low: 1.09,
      close: 1.1,
      volume: 1,
    }, nowMs)).toBe("accepted");
    expect(session.counts().hourly).toBe(1);
    session.retire();
    expect(session.counts()).toEqual({ hourly: 0, fourHour: 0, hourlyTimeMs: null, fourHourTimeMs: null });
    expect(session.evaluate(nowMs).reason).toBe("session_closed");
    expect(session.recordClosedBar({
      instrument: "EURUSD",
      offerSide: "BID",
      origin: "on_bar",
      timeframe: "H1",
      timeMs: nowMs - HOUR,
      open: 1.1,
      high: 1.11,
      low: 1.09,
      close: 1.1,
      volume: 1,
    }, nowMs)).toBe("rejected");
  });

  it("leaves the production ledger, scheduler, and native session unchanged", () => {
    expect(HISTORICAL_SEGMENT_ROOT.includes("EURUSD_M1_3y_production")).toBe(false);
    expect(HISTORICAL_SEGMENT_ROOT.includes("EURUSD_native_timeframes_3y")).toBe(false);
    // Any genuine published segment must stay valid and hash-consistent; the protected
    // production files must be byte-identical regardless of what the repair has published.
    const stored = readHistoricalSegments(HISTORICAL_SEGMENT_ROOT);
    expect(stored.ok).toBe(true);
    if (stored.ok) {
      for (const seg of stored.value) {
        expect(seg.symbol).toBe("EURUSD");
        expect(seg.timeframe).toBe("M1");
        const csv = readFileSync(resolve(HISTORICAL_SEGMENT_ROOT, seg.segmentId, "candles.csv"));
        expect(createHash("sha256").update(csv).digest("hex")).toBe(seg.sha256);
      }
    }
    expect(sha256(LEDGER)).toBe(EXPECTED_M1_LEDGER_SHA256);
    expect(sha256(SCHEDULER)).toBe("008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440");
    expect(sha256(NATIVE_SESSION)).toBe("6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb");
  });
});

function composeOne(production: LiveCandle[], rows: LiveCandle[]): { ok: true; value: LiveCandle[] } | { ok: false; reason: string } {
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (first === undefined || last === undefined) {
    return { ok: false, reason: "empty" };
  }
  const segment: HistoricalSegment = {
    segmentId: "eurusd-m1-memory",
    symbol: "EURUSD",
    timeframe: "M1",
    firstCandleMs: first.timeMs,
    lastCandleMs: last.timeMs,
    rowCount: rows.length,
    sha256: "a".repeat(64),
    candles: rows,
  };
  return composeHistoricalMinutes(production, [segment]);
}

function readinessInput(
  dataset: NonNullable<ReturnType<typeof assessHistoricalMinutes>["verifiedDataset"]>,
  evaluated: ReturnType<typeof evaluateVerifiedBars>,
  nowMs: number,
): SignalReadinessInput {
  return {
    hourlyStatus: evaluated.hourlyStatus,
    fourHourStatus: evaluated.fourHourStatus,
    decisions: evaluated.decisions,
    hourlyCloseMs: evaluated.hourlyClose === null ? null : Date.parse(evaluated.hourlyClose),
    fourHourCloseMs: evaluated.fourHourClose === null ? null : Date.parse(evaluated.fourHourClose),
    nowMs,
    dataset,
    formingBarIncluded: false,
    geminiRecommended: null,
    preflightRequested: false,
    seenSignalIds: [],
    accountFingerprint: null,
    quoteTimestampMs: null,
    quoteFresh: null,
    bookKnown: null,
    bookObservedAtMs: null,
    previewCapture: null,
    previewPlan: null,
    userDecisionsComplete: false,
    riskPercent: null,
    positionLots: null,
    projectedUtilizationPercent: null,
    marginClaimedBrokerConfirmed: false,
    quoteSessionId: null,
    bookSessionId: null,
    emergencyHaltObserved: "fail_closed",
  };
}

function candle(timeMs: number, close = 1.1): LiveCandle {
  return { timeMs, open: close, high: close + 0.01, low: close - 0.01, close, volume: 1 };
}

function writeSegment(
  directory: string,
  segmentId: string,
  rows: LiveCandle[],
  patch?: (manifest: Record<string, unknown>) => Record<string, unknown>,
): void {
  const csv = csvText(rows);
  const manifest: Record<string, unknown> = {
    segmentId,
    symbol: "EURUSD",
    timeframe: "M1",
    firstCandleMs: rows[0]?.timeMs,
    lastCandleMs: rows[rows.length - 1]?.timeMs,
    rowCount: rows.length,
    sha256: createHash("sha256").update(csv).digest("hex"),
  };
  writeFiles(directory, segmentId, csv, patch === undefined ? manifest : patch(manifest));
}

function writeCsv(directory: string, segmentId: string, rows: LiveCandle[]): void {
  const csv = csvText(rows);
  const times = rows.map((row) => row.timeMs);
  writeFiles(directory, segmentId, csv, {
    segmentId,
    symbol: "EURUSD",
    timeframe: "M1",
    firstCandleMs: Math.min(...times),
    lastCandleMs: Math.max(...times),
    rowCount: rows.length,
    sha256: createHash("sha256").update(csv).digest("hex"),
  });
}

function writeFiles(directory: string, segmentId: string, csv: string, manifest: Record<string, unknown>): void {
  const segmentDirectory = resolve(directory, segmentId);
  mkdirSync(segmentDirectory);
  writeFileSync(resolve(segmentDirectory, "candles.csv"), csv);
  writeFileSync(resolve(segmentDirectory, "manifest.json"), JSON.stringify(manifest));
}

function csvText(rows: readonly LiveCandle[]): string {
  const lines = [NATIVE_CSV_HEADER];
  for (const row of rows) {
    lines.push(`${stamp(row.timeMs)},${row.open},${row.high},${row.low},${row.close},${row.volume}`);
  }
  return `${lines.join("\n")}\n`;
}

function stamp(timeMs: number): string {
  const date = new Date(timeMs);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
