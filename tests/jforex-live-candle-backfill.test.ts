import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { createJforexDemoClient, type AdapterProcess } from "../src/jforex/demoClient.ts";
import {
  acceptBackfillChunk,
  detectMissingInterval,
  emptyCandleJournal,
  planBackfillRequest,
  readCandleJournal,
  recordAcceptedCandle,
} from "../src/jforex/liveCandleJournal.ts";
import {
  assessHistoricalLiveCompatibility,
  joinWithCompatibilityGate,
} from "../src/jforex/historicalLiveCompatibility.ts";
import { createSessionLedger } from "../src/jforex/sessionObservation.ts";
import { sealObservedDataset } from "../src/jforex/candleProvenance.ts";
import type { LiveCandle } from "../src/jforex/liveCandles.ts";

const HOUR = 3_600_000;
const FOUR_HOURS = 14_400_000;
/** Monday 2026-11-23 00:00 UTC. */
const MONDAY = Date.UTC(2026, 10, 23);
/** Friday 2026-11-20 00:00 UTC. */
const FRIDAY = Date.UTC(2026, 10, 20);
/** Sunday 2026-11-22 00:00 UTC. */
const SUNDAY = Date.UTC(2026, 10, 22);
const NOW = MONDAY + 12 * HOUR;

const ENABLED = {
  TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
  TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
  JFOREX_DEMO_USERNAME: "demo-user",
  JFOREX_DEMO_PASSWORD: "demo-secret",
};

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-candle-journal-"));
  tempDirs.push(dir);
  return join(dir, "nested", "journal.json");
}

function candle(timeMs: number, close = 1.094): LiveCandle {
  return { timeMs, open: close - 0.001, high: close + 0.0015, low: close - 0.0025, close, volume: 120 };
}

function hourly(firstOpen: number, count: number): LiveCandle[] {
  return Array.from({ length: count }, (_, index) => candle(firstOpen + index * HOUR, 1.09 + (index % 7) * 0.0004));
}

function fourHourly(firstOpen: number, count: number): LiveCandle[] {
  return Array.from({ length: count }, (_, index) => candle(firstOpen + index * FOUR_HOURS, 1.091 + (index % 5) * 0.0005));
}

function barMessage(timeframe: "H1" | "H4", bar: LiveCandle, origin: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    instrument: "EURUSD",
    offerSide: "BID",
    origin,
    timeframe,
    timeMs: bar.timeMs,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    ...extra,
  };
}

describe("candle journal persistence", () => {
  it("persists the last accepted open per timeframe and reads it back", () => {
    const path = tempPath();
    expect(readCandleJournal(path)).toEqual({ status: "missing" });
    const h1 = recordAcceptedCandle(path, { timeframe: "H1", openMs: MONDAY + 9 * HOUR, sessionFingerprint: "f".repeat(64), nowMs: NOW });
    expect(h1.ok).toBe(true);
    const h4 = recordAcceptedCandle(path, { timeframe: "H4", openMs: MONDAY + 4 * HOUR, sessionFingerprint: "f".repeat(64), nowMs: NOW });
    expect(h4.ok).toBe(true);
    const read = readCandleJournal(path);
    expect(read.status).toBe("ok");
    if (read.status === "ok") {
      expect(read.journal.h1LastAcceptedOpenMs).toBe(MONDAY + 9 * HOUR);
      expect(read.journal.h4LastAcceptedOpenMs).toBe(MONDAY + 4 * HOUR);
      expect(read.journal.instrument).toBe("EURUSD");
    }
  });

  it("never rewinds, never stores a forming bar, and rejects misaligned opens", () => {
    const path = tempPath();
    expect(recordAcceptedCandle(path, { timeframe: "H1", openMs: MONDAY + 9 * HOUR, sessionFingerprint: null, nowMs: NOW }).ok).toBe(true);
    expect(recordAcceptedCandle(path, { timeframe: "H1", openMs: MONDAY + 9 * HOUR, sessionFingerprint: null, nowMs: NOW })).toEqual({ ok: false, reason: "journal_not_monotonic" });
    expect(recordAcceptedCandle(path, { timeframe: "H1", openMs: MONDAY + 8 * HOUR, sessionFingerprint: null, nowMs: NOW })).toEqual({ ok: false, reason: "journal_not_monotonic" });
    expect(recordAcceptedCandle(path, { timeframe: "H1", openMs: NOW - HOUR / 2, sessionFingerprint: null, nowMs: NOW })).toEqual({ ok: false, reason: "open_not_aligned" });
    expect(recordAcceptedCandle(path, { timeframe: "H1", openMs: NOW, sessionFingerprint: null, nowMs: NOW })).toEqual({ ok: false, reason: "bar_not_closed" });
    expect(recordAcceptedCandle(path, { timeframe: "H4", openMs: MONDAY + 9 * HOUR, sessionFingerprint: null, nowMs: NOW })).toEqual({ ok: false, reason: "open_not_aligned" });
    const read = readCandleJournal(path);
    expect(read.status === "ok" && read.journal.h1LastAcceptedOpenMs).toBe(MONDAY + 9 * HOUR);
  });

  it("reports a corrupt journal instead of guessing, and refuses to extend it", () => {
    const path = tempPath();
    expect(recordAcceptedCandle(path, { timeframe: "H1", openMs: MONDAY + 9 * HOUR, sessionFingerprint: null, nowMs: NOW }).ok).toBe(true);
    writeFileSync(path, "{not json");
    expect(readCandleJournal(path)).toEqual({ status: "corrupt", reason: "journal_not_json" });
    expect(recordAcceptedCandle(path, { timeframe: "H1", openMs: MONDAY + 10 * HOUR, sessionFingerprint: null, nowMs: NOW })).toEqual({ ok: false, reason: "journal_not_json" });
    writeFileSync(path, JSON.stringify({ instrument: "GBPUSD", h1LastAcceptedOpenMs: null, h4LastAcceptedOpenMs: null, sessionFingerprint: null, updatedAtMs: 1 }));
    expect(readCandleJournal(path)).toEqual({ status: "corrupt", reason: "journal_fields_invalid" });
    expect(emptyCandleJournal().h1LastAcceptedOpenMs).toBeNull();
  });
});

describe("missing-interval detection and backfill planning", () => {
  it("separates adjacency, the weekend closure, and genuinely missing bars", () => {
    expect(detectMissingInterval(MONDAY + 8 * HOUR, MONDAY + 9 * HOUR, HOUR).kind).toBe("adjacent");
    const weekend = detectMissingInterval(FRIDAY + 20 * HOUR, SUNDAY + 22 * HOUR, HOUR);
    expect(weekend.kind).toBe("weekend_closure");
    expect(weekend.missingOpens).toEqual([]);
    const missing = detectMissingInterval(MONDAY + 6 * HOUR, MONDAY + 10 * HOUR, HOUR);
    expect(missing.kind).toBe("missing");
    expect(missing.missingCount).toBe(3);
    expect(missing.missingOpens).toEqual([MONDAY + 7 * HOUR, MONDAY + 8 * HOUR, MONDAY + 9 * HOUR]);
    // A Tuesday 3-hour hole is not a weekend and is never excused.
    expect(detectMissingInterval(MONDAY + 30 * HOUR, MONDAY + 33 * HOUR, HOUR).kind).toBe("missing");
    expect(detectMissingInterval(MONDAY + 9 * HOUR, MONDAY + 9 * HOUR, HOUR).kind).toBe("invalid");
    expect(detectMissingInterval(MONDAY + 9 * HOUR + 1, MONDAY + 11 * HOUR, HOUR).kind).toBe("invalid");
  });

  it("plans the exact IHistory.getBars window for a gap", () => {
    expect(planBackfillRequest(MONDAY + 6 * HOUR, MONDAY + 10 * HOUR, HOUR)).toEqual({ needed: true, fromMs: MONDAY + 7 * HOUR, toMs: MONDAY + 10 * HOUR });
    expect(planBackfillRequest(MONDAY + 9 * HOUR, MONDAY + 9 * HOUR, HOUR).needed).toBe(false);
    expect(planBackfillRequest(MONDAY + 4 * HOUR, MONDAY + 12 * HOUR, FOUR_HOURS)).toEqual({ needed: true, fromMs: MONDAY + 8 * HOUR, toMs: MONDAY + 12 * HOUR });
  });
});

describe("backfill chunk validation fails closed", () => {
  const base = { lastAcceptedOpenMs: MONDAY + 6 * HOUR, lastClosedOpenMs: MONDAY + 9 * HOUR, durationMs: HOUR, nowMs: NOW };

  it("accepts only a complete, ordered, fully covering chunk", () => {
    const full = acceptBackfillChunk({ ...base, chunk: hourly(MONDAY + 7 * HOUR, 3) });
    expect(full.ok).toBe(true);
    if (full.ok) {
      expect(full.candles.map((item) => item.timeMs)).toEqual([MONDAY + 7 * HOUR, MONDAY + 8 * HOUR, MONDAY + 9 * HOUR]);
    }
  });

  it("rejects empty, incomplete, duplicate, out-of-order, forming, and invalid chunks", () => {
    expect(acceptBackfillChunk({ ...base, chunk: [] })).toEqual({ ok: false, reason: "backfill_empty_response" });
    const bars = hourly(MONDAY + 7 * HOUR, 3);
    const head = bars[0] as LiveCandle;
    const middle = bars[1] as LiveCandle;
    const tail = bars[2] as LiveCandle;
    expect(acceptBackfillChunk({ ...base, chunk: [head, tail] })).toEqual({ ok: false, reason: "backfill_incomplete_coverage" });
    expect(acceptBackfillChunk({ ...base, chunk: [head, middle] })).toEqual({ ok: false, reason: "backfill_incomplete_coverage" });
    expect(acceptBackfillChunk({ ...base, chunk: [middle, tail] })).toEqual({ ok: false, reason: "backfill_incomplete_coverage" });
    expect(acceptBackfillChunk({ ...base, chunk: [head, head, middle, tail] })).toEqual({ ok: false, reason: "duplicate" });
    expect(acceptBackfillChunk({ ...base, chunk: [head, middle, head, tail] })).toEqual({ ok: false, reason: "out_of_order" });
    expect(acceptBackfillChunk({ ...base, lastClosedOpenMs: NOW, chunk: [...hourly(MONDAY + 7 * HOUR, 5), candle(NOW)], nowMs: NOW })).toEqual({ ok: false, reason: "forming_bar" });
    expect(acceptBackfillChunk({ ...base, chunk: [head, { ...middle, high: middle.low - 0.01 }, tail] })).toEqual({ ok: false, reason: "invalid_candle" });
    expect(acceptBackfillChunk({ ...base, chunk: [head, { ...middle, timeMs: middle.timeMs + 5 }, tail] })).toEqual({ ok: false, reason: "invalid_candle" });
  });

  it("treats the weekend closure as continuity and skips flat closure bars without accepting them", () => {
    const chunk = [
      candle(FRIDAY + 21 * HOUR),
      { timeMs: SUNDAY + 10 * HOUR, open: 1.09, high: 1.09, low: 1.09, close: 1.09, volume: 0 },
      candle(SUNDAY + 22 * HOUR),
      candle(SUNDAY + 23 * HOUR),
    ];
    const result = acceptBackfillChunk({
      lastAcceptedOpenMs: FRIDAY + 20 * HOUR,
      lastClosedOpenMs: SUNDAY + 23 * HOUR,
      durationMs: HOUR,
      chunk,
      nowMs: MONDAY + HOUR,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.candles.map((item) => item.timeMs)).toEqual([FRIDAY + 21 * HOUR, SUNDAY + 22 * HOUR, SUNDAY + 23 * HOUR]);
    }
    // A chunk of only flat bars is an empty response, not progress.
    expect(acceptBackfillChunk({
      ...base,
      chunk: [{ timeMs: MONDAY + 7 * HOUR, open: 1.09, high: 1.09, low: 1.09, close: 1.09, volume: 0 }],
    })).toEqual({ ok: false, reason: "backfill_empty_response" });
  });
});

describe("session ledger backfill intake", () => {
  it("routes by origin so neither source can impersonate the other", () => {
    const ledger = createSessionLedger();
    ledger.activate();
    const first = candle(NOW - 3 * HOUR);
    expect(ledger.recordBackfillBar(barMessage("H1", first, "on_bar"), NOW)).toBe("wrong_origin");
    expect(ledger.recordClosedBar(barMessage("H1", first, "history_backfill"), NOW)).toBe("wrong_origin");
    expect(ledger.recordBackfillBar(barMessage("H1", first, "history_backfill"), NOW)).toBe("quarantined");
    expect(ledger.recordClosedBar(barMessage("H1", candle(NOW - 2 * HOUR), "on_bar"), NOW)).toBe("accepted");
    expect(ledger.originCounts()).toEqual({ onBar: 1, barFeed: 0, backfill: 1 });
    expect(ledger.counts().hourly).toBe(1);
  });

  it("applies every completion and integrity gate to backfilled bars too", () => {
    const ledger = createSessionLedger();
    ledger.activate();
    const origin = "history_backfill";
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW - HOUR / 2), origin), NOW)).toBe("forming_bar");
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW + HOUR), origin), NOW)).toBe("forming_bar");
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW - 2 * HOUR), origin, { brokerSigned: true }), NOW)).toBe("label_rejected");
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW - 2 * HOUR), origin, { instrument: "GBPUSD" }), NOW)).toBe("wrong_instrument");
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW - 2 * HOUR), origin, { offerSide: "ASK" }), NOW)).toBe("wrong_offer_side");
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW - 2 * HOUR), origin), NOW)).toBe("quarantined");
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW - 2 * HOUR), origin), NOW)).toBe("duplicate_bar");
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW - 2 * HOUR, 1.2), origin), NOW)).toBe("conflicting_bar");
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW - 3 * HOUR), origin), NOW)).toBe("out_of_order");
    ledger.retire();
    expect(ledger.recordBackfillBar(barMessage("H1", candle(NOW - HOUR), origin), NOW)).toBe("rejected");
    expect(ledger.originCounts()).toEqual({ onBar: 0, barFeed: 0, backfill: 0 });
  });

  it("keeps history backfill out of the strategy series", () => {
    const ledger = createSessionLedger();
    ledger.activate();
    const backfill = hourly(NOW - 210 * HOUR, 208);
    for (const bar of backfill) {
      expect(ledger.recordBackfillBar(barMessage("H1", bar, "history_backfill"), NOW)).toBe("quarantined");
    }
    const liveH1Previous = candle(NOW - 2 * HOUR);
    const liveH1 = candle(NOW - HOUR);
    expect(ledger.recordClosedBar(barMessage("H1", liveH1Previous, "on_bar"), NOW)).toBe("accepted");
    expect(ledger.recordClosedBar(barMessage("H1", liveH1, "on_bar"), NOW)).toBe("accepted");
    for (const bar of fourHourly(NOW - 210 * FOUR_HOURS, 210)) {
      expect(ledger.recordBackfillBar(barMessage("H4", bar, "history_backfill"), NOW)).toBe("quarantined");
    }
    const signal = ledger.evaluate(NOW);
    expect(signal.verdict).toBe("NO VALID SIGNAL");
    expect(signal.decisions).toEqual([]);
    expect(ledger.counts()).toMatchObject({ hourly: 2, fourHour: 0 });
    expect(ledger.originCounts()).toEqual({ onBar: 2, barFeed: 0, backfill: 418 });
  });

  it("produces no signal while the series is unverified or incomplete", () => {
    const ledger = createSessionLedger();
    ledger.activate();
    // Fewer than 200 bars: the series validator blocks evaluation.
    for (const bar of hourly(NOW - 10 * HOUR, 9)) {
      ledger.recordBackfillBar(barMessage("H1", bar, "history_backfill"), NOW);
    }
    const starved = ledger.evaluate(NOW);
    expect(starved.verdict).toBe("NO VALID SIGNAL");
    expect(starved.decisions).toEqual([]);
  });
});

describe("demo client routes backfilled bars end to end", () => {
  it("accepts adapter backfill events, keeps origins distinct, and journals accepted opens", async () => {
    const path = tempPath();
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW, requestTimeoutMs: 200, journalPath: path });
    const starting = client.start();
    io.write({ v: 1, kind: "event", eventId: "e-demo", name: "status", connection: "connected", code: "connected", accountType: "DEMO", global: false });
    io.write({ v: 1, kind: "response", id: "r1", ok: true, code: "connected", connection: "connected" });
    await starting;
    const recovered = candle(NOW - 3 * HOUR);
    const live = candle(NOW - 2 * HOUR);
    io.write({ v: 1, kind: "event", eventId: "bf-1", name: "closed_bar", ...barMessage("H1", recovered, "history_backfill"), receivedAt: NOW });
    io.write({ v: 1, kind: "event", eventId: "lv-1", name: "closed_bar", ...barMessage("H1", live, "on_bar"), receivedAt: NOW });
    io.write({ v: 1, kind: "event", eventId: "bf-bad", name: "closed_bar", ...barMessage("H1", candle(NOW - HOUR), "history_backfill"), origin: "on_bar", receivedAt: NOW });
    const outcomes = client.closedBarEvidence().map((item) => `${item.origin}:${item.outcome}`);
    expect(outcomes).toEqual(["history_backfill:quarantined", "on_bar:accepted", "on_bar:accepted"]);
    expect(client.observedBars().hourly).toBe(2);
    const journal = readCandleJournal(path);
    expect(journal.status).toBe("ok");
    expect(journal.status === "ok" && journal.journal.h1LastAcceptedOpenMs).toBe(NOW - HOUR);
  });
});

describe("historical/live compatibility gate", () => {
  const warmupHourly = hourly(MONDAY - 300 * HOUR, 260);
  const warmupFourHour = fourHourly(MONDAY - 300 * FOUR_HOURS, 260);
  const dataset = sealObservedDataset({
    lineage: "historical_file",
    instrument: "EURUSD",
    hourly: warmupHourly,
    fourHour: warmupFourHour,
    ingestedAtMs: warmupHourly[warmupHourly.length - 1]?.timeMs ?? 1,
    ingestionRunId: null,
  });

  it("stays closed without overlap: matching timestamps alone prove nothing", () => {
    const liveHourly = hourly(MONDAY + 8 * HOUR, 3);
    const assessment = assessHistoricalLiveCompatibility({ historical: dataset, liveHourly, liveFourHour: fourHourly(MONDAY + 8 * HOUR, 2) });
    expect(assessment.verdict).toBe("UNVERIFIED_NO_OVERLAP");
    expect(assessment.continuityGateOpen).toBe(false);
    expect(assessment.reason).toContain("overlap_below_minimum");
    expect(assessment.requiredEvidence.length).toBeGreaterThan(0);
    expect(assessment.volumeSemanticsVerified).toBe(false);
  });

  it("stays closed when overlapping bars disagree on OHLC", () => {
    const overlapH1 = warmupHourly.slice(-4).map((bar) => ({ ...bar }));
    const overlapH4 = warmupFourHour.slice(-4).map((bar) => ({ ...bar }));
    const tampered = overlapH1.map((bar, index) => (index === 1 ? { ...bar, close: bar.close + 0.0001, high: bar.high + 0.0001 } : bar));
    const assessment = assessHistoricalLiveCompatibility({ historical: dataset, liveHourly: tampered, liveFourHour: overlapH4 });
    expect(assessment.verdict).toBe("INCOMPATIBLE_OHLC_MISMATCH");
    expect(assessment.continuityGateOpen).toBe(false);
    expect(assessment.mismatches.length).toBeGreaterThan(0);
    expect(assessment.mismatches[0]?.field).toBeDefined();
  });

  it("opens only for verified input with sufficient matching overlap", () => {
    const overlapH1 = warmupHourly.slice(-4).map((bar) => ({ ...bar }));
    const overlapH4 = warmupFourHour.slice(-4).map((bar) => ({ ...bar }));
    const compatible = assessHistoricalLiveCompatibility({ historical: dataset, liveHourly: overlapH1, liveFourHour: overlapH4 });
    expect(compatible.verdict).toBe("COMPATIBLE_OVERLAP_VERIFIED");
    expect(compatible.continuityGateOpen).toBe(true);
    expect(compatible.overlapHourly).toBe(4);
    // Unverified datasets and non-historical lineages never reach the comparison.
    expect(assessHistoricalLiveCompatibility({ historical: null, liveHourly: overlapH1, liveFourHour: overlapH4 }).verdict).toBe("UNVERIFIED_INPUT");
    const fixtureDataset = sealObservedDataset({
      lineage: "fixture",
      instrument: "EURUSD",
      hourly: warmupHourly,
      fourHour: warmupFourHour,
      ingestedAtMs: warmupHourly[warmupHourly.length - 1]?.timeMs ?? 1,
      ingestionRunId: null,
    });
    expect(assessHistoricalLiveCompatibility({
      historical: fixtureDataset,
      liveHourly: overlapH1,
      liveFourHour: overlapH4,
    }).verdict).toBe("UNVERIFIED_INPUT");
    expect(assessHistoricalLiveCompatibility({
      historical: dataset,
      liveHourly: [{ ...candle(MONDAY), high: 0 }],
      liveFourHour: overlapH4,
    }).verdict).toBe("UNVERIFIED_INPUT");
  });

  it("keeps the merge closed and live-only when compatibility is unproven", () => {
    const liveHourly = hourly(MONDAY + 8 * HOUR, 2);
    const liveFourHour = fourHourly(MONDAY + 8 * HOUR, 1);
    const gated = joinWithCompatibilityGate({
      historical: dataset,
      warmupHourly,
      warmupFourHour,
      liveHourly,
      liveFourHour,
    });
    expect(gated.joined).toBe(false);
    expect(gated.reason).toBe("continuity_gate_closed:UNVERIFIED_NO_OVERLAP");
    expect(gated.hourly).toEqual(liveHourly);
    expect(gated.fourHour).toEqual(liveFourHour);
    expect(gated.compatibility.continuityGateOpen).toBe(false);
  });

  it("merges through joinHistoricalWarmup only after a compatible overlap", () => {
    const lastWarmupH1 = warmupHourly[warmupHourly.length - 1] as LiveCandle;
    const lastWarmupH4 = warmupFourHour[warmupFourHour.length - 1] as LiveCandle;
    // Live bars overlap the warmup tail (equal OHLC) and continue it adjacently.
    const liveHourly = [
      ...warmupHourly.slice(-3).map((bar) => ({ ...bar })),
      candle(lastWarmupH1.timeMs + HOUR, 1.093),
    ];
    const liveFourHour = [
      ...warmupFourHour.slice(-3).map((bar) => ({ ...bar })),
      candle(lastWarmupH4.timeMs + FOUR_HOURS, 1.0935),
    ];
    const gated = joinWithCompatibilityGate({
      historical: dataset,
      warmupHourly,
      warmupFourHour,
      liveHourly,
      liveFourHour,
    });
    expect(gated.compatibility.verdict).toBe("COMPATIBLE_OVERLAP_VERIFIED");
    expect(gated.joined).toBe(true);
    expect(gated.hourly[gated.hourly.length - 1]?.timeMs).toBe(lastWarmupH1.timeMs + HOUR);
  });
});

function harness() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const exits: Array<(code: number | null) => void> = [];
  const process: AdapterProcess = {
    stdin,
    stdout,
    stderr,
    kill() {
      for (const listener of exits) {
        listener(0);
      }
    },
    onExit(listener) {
      exits.push(listener);
    },
  };
  return {
    process,
    write(message: Record<string, unknown>) {
      stdout.write(`${JSON.stringify(message)}\n`);
    },
  };
}
