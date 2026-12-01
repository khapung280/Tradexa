import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cryptographicAttestationAvailable,
  evaluateAcquisitionEvidence,
  segmentPublishableWithEvidence,
  type SegmentExpectation,
} from "../src/jforex/acquisitionEvidence.js";
import {
  boundedChunkPlan,
  DEFAULT_MAX_CHUNKS_PER_RUN,
  maxChunksPerRun,
  repairAnchor,
  segmentIdFor,
} from "../src/jforex/fetchPlanning.js";
import { brokerOriginEstablished, readHistoricalSegments } from "../src/jforex/historicalSegments.js";
import type { LiveCandle } from "../src/jforex/liveCandles.js";

const MINUTE_MS = 60_000;
const ANCHOR_MS = Date.parse("2026-11-16T06:41:00Z");
const FINGERPRINT = "ab".repeat(32);
const CHUNK_SHA = "0".repeat(64);

function candle(timeMs: number): LiveCandle {
  return { timeMs, open: 1.1, high: 1.1, low: 1.1, close: 1.1, volume: 1 };
}

function csvFor(rowCount: number): string {
  let text = "time_utc,open,high,low,close,volume\n";
  for (let i = 0; i < rowCount; i += 1) {
    const stamp = new Date(ANCHOR_MS + i * MINUTE_MS).toISOString().slice(0, 19).replace("T", " ");
    text += `${stamp},1.10000,1.10000,1.10000,1.10000,1.00\n`;
  }
  return text;
}

function validEvidence(rowCount = 5): { evidence: Record<string, unknown>; expected: SegmentExpectation } {
  const endMs = ANCHOR_MS + (rowCount - 1) * MINUTE_MS;
  const csvSha256 = createHash("sha256").update(csvFor(rowCount)).digest("hex");
  const evidence: Record<string, unknown> = {
    schema: 1,
    attemptId: "attempt-test",
    instrument: "EURUSD",
    period: "ONE_MIN",
    offerSide: "BID",
    filter: "NO_FILTER",
    accountType: "DEMO",
    accountGlobal: false,
    accountIdFingerprint: FINGERPRINT,
    accountConnected: true,
    connectedAtMs: 1_000,
    completedAtMs: 2_000,
    cacheIsolated: true,
    cacheDirectory: "sdk-cache",
    startMs: ANCHOR_MS,
    endMs,
    plannedChunks: 1,
    executedChunks: 1,
    bounded: false,
    rowCount,
    firstCandleMs: ANCHOR_MS,
    lastCandleMs: endMs,
    csvSha256,
    brokerAttested: false,
    chunks: [{
      index: 0,
      fromMs: ANCHOR_MS,
      toMs: endMs,
      rows: rowCount,
      firstMs: ANCHOR_MS,
      lastMs: endMs,
      sha256: CHUNK_SHA,
      retries: 0,
    }],
  };
  return {
    evidence,
    expected: { anchorMs: ANCHOR_MS, firstCandleMs: ANCHOR_MS, lastCandleMs: endMs, rowCount, csvSha256 },
  };
}

describe("acquisition evidence provenance", () => {
  it("never claims cryptographic broker attestation", () => {
    expect(cryptographicAttestationAvailable()).toBe(false);
    expect(brokerOriginEstablished()).toBe(false);
  });

  it("accepts a complete authenticated-session evidence chain", () => {
    const { evidence, expected } = validEvidence();
    const assessment = evaluateAcquisitionEvidence(evidence, expected);
    expect(assessment.reasons).toEqual([]);
    expect(assessment.tier).toBe("authenticated_session_evidence");
  });

  it("accepts a two-chunk chain that covers the window exactly", () => {
    const { evidence, expected } = validEvidence(5);
    evidence.chunks = [
      { index: 0, fromMs: ANCHOR_MS, toMs: ANCHOR_MS + 2 * MINUTE_MS, rows: 3, firstMs: ANCHOR_MS, lastMs: ANCHOR_MS + 2 * MINUTE_MS, sha256: CHUNK_SHA, retries: 0 },
      { index: 1, fromMs: ANCHOR_MS + 3 * MINUTE_MS, toMs: ANCHOR_MS + 4 * MINUTE_MS, rows: 2, firstMs: ANCHOR_MS + 3 * MINUTE_MS, lastMs: ANCHOR_MS + 4 * MINUTE_MS, sha256: CHUNK_SHA, retries: 1 },
    ];
    expect(evaluateAcquisitionEvidence(evidence, expected).tier).toBe("authenticated_session_evidence");
  });

  it("treats missing or malformed evidence as unverified", () => {
    const { expected } = validEvidence();
    expect(evaluateAcquisitionEvidence(null, expected)).toEqual({ tier: "unverified", reasons: ["evidence_missing"] });
    expect(evaluateAcquisitionEvidence([], expected).tier).toBe("unverified");
    expect(evaluateAcquisitionEvidence("evidence", expected).tier).toBe("unverified");
  });

  it("rejects a forged broker attestation claim", () => {
    const { evidence, expected } = validEvidence();
    evidence.brokerAttested = true;
    const assessment = evaluateAcquisitionEvidence(evidence, expected);
    expect(assessment.tier).toBe("unverified");
    expect(assessment.reasons).toContain("forged_attestation_claim");
  });

  it("rejects evidence that carries raw identity material", () => {
    for (const key of ["accountId", "userName", "password"]) {
      const { evidence, expected } = validEvidence();
      evidence[key] = "raw-value";
      expect(evaluateAcquisitionEvidence(evidence, expected).reasons).toContain("raw_identity_material_present");
    }
  });

  it("rejects the wrong session identity", () => {
    for (const patch of [{ accountType: "LIVE" }, { accountGlobal: true }, { accountConnected: false }]) {
      const { evidence, expected } = validEvidence();
      Object.assign(evidence, patch);
      expect(evaluateAcquisitionEvidence(evidence, expected).reasons).toContain("session_identity_unverified");
    }
    const { evidence, expected } = validEvidence();
    evidence.accountIdFingerprint = "not-a-fingerprint";
    expect(evaluateAcquisitionEvidence(evidence, expected).reasons).toContain("account_fingerprint_missing");
  });

  it("rejects the wrong instrument, timeframe, side, or filter", () => {
    for (const patch of [{ instrument: "GBPUSD" }, { period: "FIVE_MINS" }, { offerSide: "ASK" }, { filter: "WEEKENDS" }]) {
      const { evidence, expected } = validEvidence();
      Object.assign(evidence, patch);
      expect(evaluateAcquisitionEvidence(evidence, expected).reasons).toContain("request_identity_mismatch");
    }
  });

  it("rejects a response that does not match its request", () => {
    const { evidence, expected } = validEvidence();
    const chunk = (evidence.chunks as Record<string, unknown>[])[0]!;
    chunk.lastMs = (chunk.toMs as number) - MINUTE_MS;
    expect(evaluateAcquisitionEvidence(evidence, expected).reasons).toContain("response_request_mismatch");
  });

  it("flags an empty weekday chunk instead of skipping it", () => {
    const { evidence, expected } = validEvidence();
    (evidence.chunks as Record<string, unknown>[])[0]!.rows = 0;
    const assessment = evaluateAcquisitionEvidence(evidence, expected);
    expect(assessment.tier).toBe("unverified");
    expect(assessment.reasons).toContain("empty_weekday_chunk");
  });

  it("rejects duplicate requests and a broken request chain", () => {
    const { evidence, expected } = validEvidence(5);
    const base = (evidence.chunks as Record<string, unknown>[])[0]!;
    evidence.chunks = [base, { ...base }];
    const duplicated = evaluateAcquisitionEvidence(evidence, expected);
    expect(duplicated.reasons).toContain("duplicate_request");

    const gapped = validEvidence(5);
    gapped.evidence.chunks = [
      { index: 0, fromMs: ANCHOR_MS, toMs: ANCHOR_MS + MINUTE_MS, rows: 2, firstMs: ANCHOR_MS, lastMs: ANCHOR_MS + MINUTE_MS, sha256: CHUNK_SHA, retries: 0 },
      { index: 1, fromMs: ANCHOR_MS + 3 * MINUTE_MS, toMs: ANCHOR_MS + 4 * MINUTE_MS, rows: 2, firstMs: ANCHOR_MS + 3 * MINUTE_MS, lastMs: ANCHOR_MS + 4 * MINUTE_MS, sha256: CHUNK_SHA, retries: 0 },
    ];
    expect(evaluateAcquisitionEvidence(gapped.evidence, gapped.expected).reasons).toContain("request_chain_gap");
  });

  it("rejects an incomplete fetch", () => {
    const { evidence, expected } = validEvidence(5);
    evidence.chunks = [
      { index: 0, fromMs: ANCHOR_MS, toMs: ANCHOR_MS + 2 * MINUTE_MS, rows: 3, firstMs: ANCHOR_MS, lastMs: ANCHOR_MS + 2 * MINUTE_MS, sha256: CHUNK_SHA, retries: 0 },
    ];
    expect(evaluateAcquisitionEvidence(evidence, expected).reasons).toContain("incomplete_fetch");
  });

  it("rejects hash, anchor, and binding mismatches", () => {
    const hashed = validEvidence();
    hashed.evidence.csvSha256 = "f".repeat(64);
    expect(evaluateAcquisitionEvidence(hashed.evidence, hashed.expected).reasons).toContain("content_hash_mismatch");

    const anchored = validEvidence();
    expect(evaluateAcquisitionEvidence(anchored.evidence, { ...anchored.expected, anchorMs: ANCHOR_MS + MINUTE_MS, firstCandleMs: ANCHOR_MS + MINUTE_MS }).reasons).toContain("anchor_mismatch");

    const bound = validEvidence();
    expect(evaluateAcquisitionEvidence(bound.evidence, { ...bound.expected, rowCount: 7 }).reasons).toContain("row_count_mismatch");
  });

  it("rejects an invalid session lifecycle and retry record", () => {
    const lifecycle = validEvidence();
    lifecycle.evidence.completedAtMs = 500;
    expect(evaluateAcquisitionEvidence(lifecycle.evidence, lifecycle.expected).reasons).toContain("session_lifecycle_invalid");

    const retried = validEvidence();
    ((retried.evidence.chunks as Record<string, unknown>[])[0]!).retries = 2;
    expect(evaluateAcquisitionEvidence(retried.evidence, retried.expected).reasons).toContain("retry_record_invalid");
  });

  it("rejects a chunk that spans a closed market minute", () => {
    const fridayLate = Date.parse("2026-11-20T21:58:00Z");
    const { evidence, expected } = validEvidence();
    const rows = 5;
    const endMs = fridayLate + (rows - 1) * MINUTE_MS;
    Object.assign(evidence, { startMs: fridayLate, endMs, firstCandleMs: fridayLate, lastCandleMs: endMs });
    evidence.chunks = [{ index: 0, fromMs: fridayLate, toMs: endMs, rows, firstMs: fridayLate, lastMs: endMs, sha256: CHUNK_SHA, retries: 0 }];
    const assessment = evaluateAcquisitionEvidence(evidence, { ...expected, anchorMs: fridayLate, firstCandleMs: fridayLate, lastCandleMs: endMs });
    expect(assessment.reasons).toContain("closed_minute_requested");
  });
});

describe("segment publication gate", () => {
  function stageSegment(rowCount: number): string {
    const dir = mkdtempSync(join(tmpdir(), "tradexa-provenance-"));
    const csv = csvFor(rowCount);
    writeFileSync(join(dir, "candles.csv"), csv);
    writeFileSync(join(dir, "manifest.json"), `${JSON.stringify({
      segmentId: segmentIdFor(ANCHOR_MS),
      symbol: "EURUSD",
      timeframe: "M1",
      firstCandleMs: ANCHOR_MS,
      lastCandleMs: ANCHOR_MS + (rowCount - 1) * MINUTE_MS,
      rowCount,
      sha256: createHash("sha256").update(csv).digest("hex"),
    })}\n`);
    return dir;
  }

  it("publishes only with a complete evidence chain", () => {
    const dir = stageSegment(5);
    const { evidence } = validEvidence(5);
    const verdict = segmentPublishableWithEvidence(evidence, dir, ANCHOR_MS);
    expect(verdict).toEqual({ ok: true, tier: "authenticated_session_evidence", reasons: [] });
  });

  it("blocks publication when evidence is missing after a fetch", () => {
    const dir = stageSegment(5);
    const verdict = segmentPublishableWithEvidence(null, dir, ANCHOR_MS);
    expect(verdict.ok).toBe(false);
    expect(verdict.tier).toBe("unverified");
    expect(verdict.reasons).toContain("evidence_missing");
  });

  it("blocks publication when the segment bytes do not match the evidence", () => {
    const dir = stageSegment(5);
    const { evidence } = validEvidence(5);
    writeFileSync(join(dir, "candles.csv"), csvFor(4));
    const verdict = segmentPublishableWithEvidence(evidence, dir, ANCHOR_MS);
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons).toContain("content_hash_mismatch");
  });

  it("blocks publication for an unreadable segment", () => {
    const verdict = segmentPublishableWithEvidence(validEvidence().evidence, join(tmpdir(), "tradexa-missing-segment"), ANCHOR_MS);
    expect(verdict).toEqual({ ok: false, tier: "unverified", reasons: ["segment_unreadable"] });
  });
});

describe("resumable fetch planning", () => {
  it("derives the segment id from the anchor minute", () => {
    expect(segmentIdFor(ANCHOR_MS)).toBe("eurusd-m1-20261116t0641z");
  });

  it("anchors at the production endpoint when nothing is published", () => {
    const endpoint = candle(ANCHOR_MS);
    expect(repairAnchor(endpoint, [])).toEqual({ anchor: endpoint, segmentId: "eurusd-m1-20261116t0641z" });
  });

  it("resumes from the newest published segment endpoint", () => {
    const endpoint = candle(ANCHOR_MS);
    const laterMs = Date.parse("2026-11-17T10:00:00Z");
    const segment = {
      segmentId: "eurusd-m1-20261116t0642z",
      symbol: "EURUSD" as const,
      timeframe: "M1" as const,
      firstCandleMs: ANCHOR_MS,
      lastCandleMs: laterMs,
      rowCount: 2,
      sha256: "0".repeat(64),
      candles: [candle(ANCHOR_MS), candle(laterMs)],
    };
    const resumed = repairAnchor(endpoint, [segment]);
    expect(resumed.anchor.timeMs).toBe(laterMs);
    expect(resumed.segmentId).toBe("eurusd-m1-20261117t1000z");
  });

  it("bounds a long weekday window to the chunk limit", () => {
    const start = ANCHOR_MS;
    const end = Date.parse("2026-11-16T18:40:00Z");
    const unbounded = boundedChunkPlan(start, end, 10);
    expect(unbounded.bounded).toBe(false);
    expect(unbounded.requests).toHaveLength(2);
    expect(unbounded.requests.every((request) => request.minutes <= 360)).toBe(true);
    const bounded = boundedChunkPlan(start, end, 1);
    expect(bounded.bounded).toBe(true);
    expect(bounded.plannedRequests).toBe(2);
    expect(bounded.requests).toHaveLength(1);
    expect(bounded.endMs).toBe(start + 359 * MINUTE_MS);
  });

  it("never plans a request over the weekend closure", () => {
    const start = Date.parse("2026-11-20T21:00:00Z");
    const end = Date.parse("2026-11-22T22:30:00Z");
    const plan = boundedChunkPlan(start, end, 10);
    expect(plan.closures).toEqual([{ fromMs: Date.parse("2026-11-20T22:00:00Z"), toMs: Date.parse("2026-11-22T21:59:00Z") }]);
    expect(plan.requests).toHaveLength(2);
    expect(plan.requests[0]).toMatchObject({ fromMs: start, toMs: Date.parse("2026-11-20T21:59:00Z") });
    expect(plan.requests[1]).toMatchObject({ fromMs: Date.parse("2026-11-22T22:00:00Z"), toMs: end });
  });

  it("rejects invalid planning input", () => {
    expect(boundedChunkPlan(ANCHOR_MS + 1, ANCHOR_MS + MINUTE_MS, 5).requests).toHaveLength(0);
    expect(boundedChunkPlan(ANCHOR_MS, ANCHOR_MS - MINUTE_MS, 5).requests).toHaveLength(0);
    expect(boundedChunkPlan(ANCHOR_MS, ANCHOR_MS + MINUTE_MS, 0).requests).toHaveLength(0);
  });

  it("clamps the per-run chunk budget to a safe bound", () => {
    expect(maxChunksPerRun({})).toBe(DEFAULT_MAX_CHUNKS_PER_RUN);
    expect(maxChunksPerRun({ TRADEXA_FETCH_MAX_CHUNKS: "4" })).toBe(4);
    expect(maxChunksPerRun({ TRADEXA_FETCH_MAX_CHUNKS: "0" })).toBe(DEFAULT_MAX_CHUNKS_PER_RUN);
    expect(maxChunksPerRun({ TRADEXA_FETCH_MAX_CHUNKS: "100" })).toBe(DEFAULT_MAX_CHUNKS_PER_RUN);
    expect(maxChunksPerRun({ TRADEXA_FETCH_MAX_CHUNKS: "six" })).toBe(DEFAULT_MAX_CHUNKS_PER_RUN);
  });
});

describe("published segment protection", () => {
  it("leaves any published segment valid and hash-consistent", () => {
    // The approved repair publishes genuine segments here; the test must not require an empty
    // root, but every published segment must remain a valid EURUSD M1 segment whose candles.csv
    // hash matches its manifest. This verifies integrity without mutating anything.
    const read = readHistoricalSegments(resolve("output/historical-segments"));
    expect(read.ok).toBe(true);
    if (read.ok) {
      for (const seg of read.value) {
        expect(seg.symbol).toBe("EURUSD");
        expect(seg.timeframe).toBe("M1");
        const csv = readFileSync(resolve("output/historical-segments", seg.segmentId, "candles.csv"));
        expect(createHash("sha256").update(csv).digest("hex")).toBe(seg.sha256);
        expect(seg.candles).toHaveLength(seg.rowCount);
      }
    }
  });
});
