import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LIVE_MAX_AGE_MS } from "../src/decision/freshness.js";
import { NATIVE_CSV_HEADER, parseNativeTimestamp } from "../src/market/nativeCandles.js";
import { promoteValidatedSegment } from "../src/jforex/fetchStaging.js";
import {
  HISTORICAL_SEGMENT_ROOT,
  brokerOriginEstablished,
  composeHistoricalMinutes,
  readHistoricalSegments,
} from "../src/jforex/historicalSegments.js";
import {
  EXPECTED_M1_LEDGER_SHA256,
  aggregateCompleteBuckets,
  assessHistoricalMinutes,
  historicalWarmupFreshness,
  inspectHistoricalWarmup,
  joinHistoricalWarmup,
  warmupLiveAdjacency,
} from "../src/jforex/historicalWarmup.js";
import { continuesHistoricalMinute, validateClosedBarStructure, type LiveCandle } from "../src/jforex/liveCandles.js";
import { createSessionLedger } from "../src/jforex/sessionObservation.js";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const FOUR_HOURS = 14_400_000;
const ENDPOINT = Date.UTC(2026, 10, 16, 6, 41, 0);
const LEDGER = resolve("services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.ledger.properties");
const SCHEDULER = resolve("services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.scheduler.properties");
const NATIVE_SESSION = resolve("services/dukascopy-downloader/output/EURUSD_native_timeframes_3y/session.properties");

let root = "";

afterEach(() => {
  if (root.length > 0) {
    rmSync(root, { recursive: true, force: true });
    root = "";
  }
});

describe("EURUSD M1 continuity", () => {
  it("accepts dense minutes and the Friday close to Sunday reopen", () => {
    const friday = Date.UTC(2026, 10, 13, 21, 59, 0);
    const sunday = Date.UTC(2026, 10, 15, 22, 0, 0);
    expect(continuesHistoricalMinute(friday, friday + MINUTE)).toBe(true);
    expect(continuesHistoricalMinute(friday, sunday)).toBe(true);
    const production = [candle(friday)];
    const composed = composeHistoricalMinutes(production, [segment("eurusd-m1-weekend", [candle(friday), candle(sunday), candle(sunday + MINUTE)])]);
    expect(composed.ok).toBe(true);
    if (composed.ok) {
      expect(composed.value.map((row) => row.timeMs)).toEqual([friday, sunday, sunday + MINUTE]);
    }
    expect(production).toHaveLength(1);
  });

  it("rejects a missing weekday minute, including a Friday afternoon hole before Sunday", () => {
    const wednesday = Date.UTC(2026, 10, 18, 10, 0, 0);
    const fridayAfternoon = Date.UTC(2026, 10, 13, 12, 0, 0);
    const sunday = Date.UTC(2026, 10, 15, 22, 0, 0);
    expect(continuesHistoricalMinute(wednesday, wednesday + 2 * MINUTE)).toBe(false);
    expect(continuesHistoricalMinute(fridayAfternoon, sunday)).toBe(false);
    const missing = composeHistoricalMinutes([candle(wednesday)], [segment("eurusd-m1-hole", [candle(wednesday), candle(wednesday + 2 * MINUTE)])]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reason).toBe(`historical_segment_unclassified_gap:${wednesday}:${wednesday + 2 * MINUTE}`);
    }
  });

  it("rejects duplicate, reversed, overlapping, and bad candle values before publication", () => {
    root = mkdtempSync(join(tmpdir(), "tradexa-m1-values-"));
    writeCsv(root, "eurusd-m1-duplicate", [candle(ENDPOINT), candle(ENDPOINT)]);
    expect(readHistoricalSegments(root).ok).toBe(false);

    rmSync(resolve(root, "eurusd-m1-duplicate"), { recursive: true, force: true });
    writeCsv(root, "eurusd-m1-reversed", [candle(ENDPOINT + MINUTE), candle(ENDPOINT)]);
    const reversed = readHistoricalSegments(root);
    expect(reversed.ok).toBe(false);
    if (!reversed.ok) {
      expect(reversed.reason).toBe("historical_segment_reversed_timestamp");
    }

    rmSync(resolve(root, "eurusd-m1-reversed"), { recursive: true, force: true });
    const lowHigh = candle(ENDPOINT);
    lowHigh.high = 1.0;
    lowHigh.low = 1.2;
    writeRaw(root, "eurusd-m1-ohlc", [lowHigh, candle(ENDPOINT + MINUTE)]);
    const ohlc = readHistoricalSegments(root);
    expect(ohlc.ok).toBe(false);
    if (!ohlc.ok) {
      expect(ohlc.reason).toBe("historical_segment_invalid_ohlc");
    }

    rmSync(resolve(root, "eurusd-m1-ohlc"), { recursive: true, force: true });
    const badVolume = candle(ENDPOINT);
    badVolume.volume = -1;
    writeRaw(root, "eurusd-m1-number", [badVolume, candle(ENDPOINT + MINUTE)]);
    const numeric = readHistoricalSegments(root);
    expect(numeric.ok).toBe(false);
    if (!numeric.ok) {
      expect(numeric.reason).toBe("historical_segment_invalid_number");
    }

    const overlapped = composeHistoricalMinutes(
      [candle(ENDPOINT)],
      [
        segment("eurusd-m1-a", [candle(ENDPOINT), candle(ENDPOINT + MINUTE), candle(ENDPOINT + 2 * MINUTE)]),
        segment("eurusd-m1-b", [candle(ENDPOINT + MINUTE), candle(ENDPOINT + 2 * MINUTE), candle(ENDPOINT + 3 * MINUTE)]),
      ],
    );
    expect(overlapped.ok).toBe(false);
  });

  it("rejects the wrong instrument and a provenance label, and keeps a bad manifest unpublished", () => {
    root = mkdtempSync(join(tmpdir(), "tradexa-m1-manifest-"));
    writeSegment(root, "eurusd-m1-gbp", [candle(ENDPOINT), candle(ENDPOINT + MINUTE)], (manifest) => {
      manifest.symbol = "GBPUSD";
      return manifest;
    });
    const instrument = readHistoricalSegments(root);
    expect(instrument.ok).toBe(false);
    if (!instrument.ok) {
      expect(instrument.reason).toBe("historical_segment_instrument_rejected:eurusd-m1-gbp");
    }

    for (const label of ["MOCK", "FIXTURE", "BACKTEST", "DUKASCOPY_LIVE"]) {
      rmSync(resolve(root, "eurusd-m1-gbp"), { recursive: true, force: true });
      writeSegment(root, "eurusd-m1-label", [candle(ENDPOINT), candle(ENDPOINT + MINUTE)], (manifest) => {
        manifest.provenance = label;
        return manifest;
      });
      const labeled = readHistoricalSegments(root);
      expect(labeled.ok).toBe(false);
      if (!labeled.ok) {
        expect(labeled.reason).toBe("historical_segment_provenance_rejected:eurusd-m1-label");
      }
      rmSync(resolve(root, "eurusd-m1-label"), { recursive: true, force: true });
    }

    writeSegment(root, "eurusd-m1-hash", [candle(ENDPOINT), candle(ENDPOINT + MINUTE)], (manifest) => {
      manifest.sha256 = "b".repeat(64);
      return manifest;
    });
    const hashed = readHistoricalSegments(root);
    expect(hashed.ok).toBe(false);
    if (!hashed.ok) {
      expect(hashed.reason).toBe("historical_segment_hash_mismatch:eurusd-m1-hash");
    }

    rmSync(resolve(root, "eurusd-m1-hash"), { recursive: true, force: true });
    writeSegment(root, "eurusd-m1-rows", [candle(ENDPOINT), candle(ENDPOINT + MINUTE)], (manifest) => {
      manifest.rowCount = 9;
      return manifest;
    });
    const rows = readHistoricalSegments(root);
    expect(rows.ok).toBe(false);
    if (!rows.ok) {
      expect(rows.reason).toBe("historical_segment_row_count_mismatch:eurusd-m1-rows");
    }
  });

  it("does not publish an empty weekday chunk or a failed attempt", () => {
    root = mkdtempSync(join(tmpdir(), "tradexa-m1-empty-"));
    const scan = resolve(root, "segments");
    const attempt = resolve(root, "attempts", "m1-failed-attempt");
    mkdirSync(attempt, { recursive: true });
    writeFileSync(resolve(attempt, "candles.partial.csv"), "do-not-publish\n");
    const directory = resolve(scan, "eurusd-m1-gap");
    mkdirSync(directory, { recursive: true });
    const rows = [candle(ENDPOINT), candle(ENDPOINT + 2 * MINUTE)];
    const csv = csvText(rows);
    writeFileSync(resolve(directory, "candles.csv"), csv);
    writeFileSync(resolve(directory, "manifest.json"), JSON.stringify({
      segmentId: "eurusd-m1-gap",
      symbol: "EURUSD",
      timeframe: "M1",
      firstCandleMs: ENDPOINT,
      lastCandleMs: ENDPOINT + 2 * MINUTE,
      rowCount: 2,
      sha256: createHash("sha256").update(csv).digest("hex"),
    }));
    const published = resolve(root, "published");
    const promoted = promoteValidatedSegment(scan, "eurusd-m1-gap", published);
    expect(promoted.ok).toBe(false);
    if (!promoted.ok) {
      expect(promoted.reason).toContain("historical_segment_unclassified_gap");
    }
    expect(existsSync(published)).toBe(false);
    expect(readFileSync(resolve(attempt, "candles.partial.csv"), "utf8")).toBe("do-not-publish\n");
    expect(existsSync(resolve(directory, "candles.csv"))).toBe(true);
  });

  it("rejects an incomplete final bucket, a forming minute, a future minute, and a stale series", () => {
    const start = Date.UTC(2026, 0, 5, 0, 0, 0);
    expect(aggregateCompleteBuckets(Array.from({ length: 59 }, (_, index) => candle(start + index * MINUTE)), HOUR)).toHaveLength(0);
    expect(validateClosedBarStructure([candle(start + HOUR)], HOUR, start + HOUR).status).toBe("forming_bar");
    expect(validateClosedBarStructure([candle(start + 2 * HOUR)], HOUR, start + HOUR).status).toBe("future_timestamp");
    const closed = Array.from({ length: 200 }, (_, index) => candle(start + index * HOUR));
    const latest = closed[closed.length - 1];
    expect(latest).toBeDefined();
    if (latest === undefined) {
      return;
    }
    const staleNow = latest.timeMs + HOUR + DEFAULT_LIVE_MAX_AGE_MS + 1;
    expect(validateClosedBarStructure(closed, HOUR, staleNow).status).toBe("stale");
    expect(DEFAULT_LIVE_MAX_AGE_MS).toBe(3 * 24 * 60 * 60 * 1000);
    expect(historicalWarmupFreshness(ENDPOINT, Date.parse("2026-11-27T12:48:00Z"))).toBe("stale");
    expect(historicalWarmupFreshness(ENDPOINT, ENDPOINT + MINUTE - 1)).toBe("forming");
    expect(historicalWarmupFreshness(ENDPOINT, ENDPOINT - MINUTE)).toBe("future");
  });

  it("does not treat a warm-up gap or a reconnected session as continuous live history", () => {
    const start = Date.UTC(2026, 0, 5, 0, 0, 0);
    const hourly = Array.from({ length: 200 }, (_, index) => candle(start + index * HOUR));
    const fourHour = Array.from({ length: 200 }, (_, index) => candle(start + index * FOUR_HOURS));
    const lastHour = hourly[hourly.length - 1]?.timeMs ?? start;
    const lastFour = fourHour[fourHour.length - 1]?.timeMs ?? start;
    expect(joinHistoricalWarmup(hourly, fourHour, [candle(lastHour + 5 * HOUR)], [candle(lastFour + 2 * FOUR_HOURS)]).reason).toBe("warmup_not_adjacent");
    expect(warmupLiveAdjacency(ENDPOINT, null)).toBe("live_not_observed");
    expect(warmupLiveAdjacency(ENDPOINT, ENDPOINT + 2 * MINUTE)).toBe("gap");
    expect(parseNativeTimestamp("2026-11-16T06:41:00+05:45")).toBeNull();
    expect(parseNativeTimestamp("2026-11-16 06:41:00")).toBe(Date.parse("2026-11-16T06:41:00Z"));

    const now = Date.UTC(2026, 10, 27, 12, 0, 0);
    const session = createSessionLedger();
    session.activate();
    expect(session.recordClosedBar(closedBar(now - HOUR), now)).toBe("accepted");
    session.retire();
    session.activate();
    expect(session.counts()).toEqual({ hourly: 0, fourHour: 0, hourlyTimeMs: null, fourHourTimeMs: null });
    expect(session.evaluate(now).reason).toBe("missing_bars");
    const short = assessHistoricalMinutes(Array.from({ length: 120 }, (_, index) => candle(start + index * MINUTE)), 1);
    expect(short.available).toBe(false);
    expect(short.reason).toBe("verified_history_shorter_than_200:2:0");
  });

  it("leaves published segments and the protected production files unchanged", () => {
    // The authorized repair may have published genuine segments. The invariant this test
    // guards is not emptiness but that every published segment is a valid, hash-consistent,
    // strictly continuous EURUSD M1 segment and that the protected production files are intact.
    const stored = readHistoricalSegments(HISTORICAL_SEGMENT_ROOT);
    expect(stored.ok).toBe(true);
    if (stored.ok) {
      for (const seg of stored.value) {
        expect(seg.symbol).toBe("EURUSD");
        expect(seg.timeframe).toBe("M1");
        const csv = readFileSync(resolve(HISTORICAL_SEGMENT_ROOT, seg.segmentId, "candles.csv"));
        expect(createHash("sha256").update(csv).digest("hex")).toBe(seg.sha256);
        expect(seg.candles).toHaveLength(seg.rowCount);
        for (let i = 1; i < seg.candles.length; i += 1) {
          expect(continuesHistoricalMinute(seg.candles[i - 1]!.timeMs, seg.candles[i]!.timeMs)).toBe(true);
        }
      }
    }
    const warmup = inspectHistoricalWarmup();
    expect(warmup.ledgerHashMatched).toBe(true);
    expect(warmup.available).toBe(true);
    expect(warmup.hourlyBars).toBeGreaterThanOrEqual(200);
    expect(warmup.fourHourBars).toBeGreaterThanOrEqual(200);
    expect(warmup.verifiedDataset?.classification).toBe("DUKASCOPY_HISTORICAL");
    expect(warmup.verifiedDataset?.lineage).toBe("historical_file");
    expect(brokerOriginEstablished()).toBe(false);
    expect(sha(LEDGER)).toBe(EXPECTED_M1_LEDGER_SHA256);
    expect(sha(SCHEDULER)).toBe("008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440");
    expect(sha(NATIVE_SESSION)).toBe("6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb");
  });
});

function segment(segmentId: string, rows: LiveCandle[]) {
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (first === undefined || last === undefined) {
    throw new Error("empty segment");
  }
  return {
    segmentId,
    symbol: "EURUSD" as const,
    timeframe: "M1" as const,
    firstCandleMs: first.timeMs,
    lastCandleMs: last.timeMs,
    rowCount: rows.length,
    sha256: "a".repeat(64),
    candles: rows,
  };
}

function writeSegment(
  directory: string,
  segmentId: string,
  rows: LiveCandle[],
  patch: (manifest: Record<string, unknown>) => Record<string, unknown>,
): void {
  const csv = csvText(rows);
  const manifest = patch({
    segmentId,
    symbol: "EURUSD",
    timeframe: "M1",
    firstCandleMs: rows[0]?.timeMs,
    lastCandleMs: rows[rows.length - 1]?.timeMs,
    rowCount: rows.length,
    sha256: createHash("sha256").update(csv).digest("hex"),
  });
  const segmentDirectory = resolve(directory, segmentId);
  mkdirSync(segmentDirectory, { recursive: true });
  writeFileSync(resolve(segmentDirectory, "candles.csv"), csv);
  writeFileSync(resolve(segmentDirectory, "manifest.json"), JSON.stringify(manifest));
}

function writeCsv(directory: string, segmentId: string, rows: LiveCandle[]): void {
  writeRaw(directory, segmentId, rows);
}

function writeRaw(directory: string, segmentId: string, rows: LiveCandle[]): void {
  const csv = csvText(rows);
  const times = rows.map((row) => row.timeMs);
  const segmentDirectory = resolve(directory, segmentId);
  mkdirSync(segmentDirectory, { recursive: true });
  writeFileSync(resolve(segmentDirectory, "candles.csv"), csv);
  writeFileSync(resolve(segmentDirectory, "manifest.json"), JSON.stringify({
    segmentId,
    symbol: "EURUSD",
    timeframe: "M1",
    firstCandleMs: Math.min(...times),
    lastCandleMs: Math.max(...times),
    rowCount: rows.length,
    sha256: createHash("sha256").update(csv).digest("hex"),
  }));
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

function candle(timeMs: number, close = 1.1): LiveCandle {
  return { timeMs, open: close, high: close + 0.01, low: close - 0.01, close, volume: 1 };
}

function closedBar(timeMs: number): Record<string, unknown> {
  return {
    instrument: "EURUSD",
    offerSide: "BID",
    origin: "on_bar",
    timeframe: "H1",
    timeMs,
    open: 1.1,
    high: 1.11,
    low: 1.09,
    close: 1.1,
    volume: 1,
  };
}

function sha(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
