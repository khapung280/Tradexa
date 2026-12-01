import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { continuesHistoricalMinute, isClosedForexMinute } from "./liveCandles.js";

/**
 * Validation of the adapter's locally recorded acquisition evidence.
 *
 * Trust model, strongest first:
 * - Cryptographic broker attestation: NOT AVAILABLE. JForex-API bars are time and OHLCV only.
 *   No function here can produce or accept the "broker_attested" tier.
 * - Authenticated-session acquisition evidence: the adapter logged in with dedicated DEMO
 *   credentials, verified the DEMO engine, isolated its SDK cache, recorded every request
 *   boundary and response hash, and bound the whole run to the published CSV bytes.
 * - A source label, a classification string, or a locally minted hash alone proves nothing
 *   and evaluates to "unverified".
 */
export type ProvenanceTier = "broker_attested" | "authenticated_session_evidence" | "unverified";

export type ProvenanceAssessment = {
  tier: ProvenanceTier;
  reasons: string[];
};

export type SegmentExpectation = {
  anchorMs: number;
  firstCandleMs: number;
  lastCandleMs: number;
  rowCount: number;
  csvSha256: string;
};

const MINUTE_MS = 60_000;
const SHA256 = /^[0-9a-f]{64}$/;

/** The SDK exposes no signature, certificate, or source attestation on returned bars. */
export function cryptographicAttestationAvailable(): boolean {
  return false;
}

export function evaluateAcquisitionEvidence(value: unknown, expected: SegmentExpectation): ProvenanceAssessment {
  const reasons: string[] = [];
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { tier: "unverified", reasons: ["evidence_missing"] };
  }
  const record = value as Record<string, unknown>;
  if (record.schema !== 1) {
    reasons.push("evidence_schema_unknown");
  }
  if (record.brokerAttested !== false) {
    // No capability exists to attest. A true claim is forged, an absent field is an old format.
    reasons.push("forged_attestation_claim");
  }
  for (const key of ["accountId", "userName", "username", "password"]) {
    if (Object.hasOwn(record, key)) {
      reasons.push("raw_identity_material_present");
      break;
    }
  }
  if (record.accountType !== "DEMO" || record.accountGlobal !== false || record.accountConnected !== true) {
    reasons.push("session_identity_unverified");
  }
  if (typeof record.accountIdFingerprint !== "string" || !SHA256.test(record.accountIdFingerprint)) {
    reasons.push("account_fingerprint_missing");
  }
  if (record.instrument !== "EURUSD" || record.period !== "ONE_MIN" || record.offerSide !== "BID" || record.filter !== "NO_FILTER") {
    reasons.push("request_identity_mismatch");
  }
  if (record.cacheIsolated !== true) {
    reasons.push("sdk_cache_not_isolated");
  }
  const connectedAt = finite(record.connectedAtMs);
  const completedAt = finite(record.completedAtMs);
  if (connectedAt === null || completedAt === null || connectedAt <= 0 || completedAt < connectedAt) {
    reasons.push("session_lifecycle_invalid");
  }
  const startMs = finite(record.startMs);
  const endMs = finite(record.endMs);
  const rowCount = finite(record.rowCount);
  if (startMs !== expected.anchorMs || finite(record.firstCandleMs) !== expected.anchorMs) {
    reasons.push("anchor_mismatch");
  }
  if (endMs === null || finite(record.lastCandleMs) !== endMs || endMs !== expected.lastCandleMs || expected.firstCandleMs !== expected.anchorMs) {
    reasons.push("segment_binding_mismatch");
  }
  if (rowCount === null || rowCount !== expected.rowCount) {
    reasons.push("row_count_mismatch");
  }
  if (typeof record.csvSha256 !== "string" || !SHA256.test(record.csvSha256) || record.csvSha256 !== expected.csvSha256) {
    reasons.push("content_hash_mismatch");
  }
  reasons.push(...chunkReasons(record.chunks, startMs, endMs, rowCount));
  const unique = [...new Set(reasons)];
  return unique.length === 0 ? { tier: "authenticated_session_evidence", reasons: [] } : { tier: "unverified", reasons: unique };
}

/**
 * Publication gate used by the fetch runner: reads the staged segment and the attempt
 * evidence and accepts only a complete authenticated-session evidence chain.
 */
export function segmentPublishableWithEvidence(
  evidenceValue: unknown,
  segmentDir: string,
  anchorMs: number,
): { ok: boolean; tier: ProvenanceTier; reasons: string[] } {
  let manifest: Record<string, unknown>;
  let csvBytes: Buffer;
  try {
    const parsed: unknown = JSON.parse(readFileSync(resolve(segmentDir, "manifest.json"), "utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, tier: "unverified", reasons: ["segment_manifest_invalid"] };
    }
    manifest = parsed as Record<string, unknown>;
    csvBytes = readFileSync(resolve(segmentDir, "candles.csv"));
  } catch {
    return { ok: false, tier: "unverified", reasons: ["segment_unreadable"] };
  }
  const firstCandleMs = finite(manifest.firstCandleMs);
  const lastCandleMs = finite(manifest.lastCandleMs);
  const rowCount = finite(manifest.rowCount);
  if (firstCandleMs === null || lastCandleMs === null || rowCount === null) {
    return { ok: false, tier: "unverified", reasons: ["segment_manifest_invalid"] };
  }
  const assessment = evaluateAcquisitionEvidence(evidenceValue, {
    anchorMs,
    firstCandleMs,
    lastCandleMs,
    rowCount,
    csvSha256: createHash("sha256").update(csvBytes).digest("hex"),
  });
  return { ok: assessment.tier === "authenticated_session_evidence", tier: assessment.tier, reasons: assessment.reasons };
}

function chunkReasons(value: unknown, startMs: number | null, endMs: number | null, rowCount: number | null): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    return ["request_evidence_missing"];
  }
  const reasons: string[] = [];
  let rows = 0;
  let previousTo: number | null = null;
  for (let index = 0; index < value.length; index += 1) {
    const chunk = value[index] as Record<string, unknown> | null;
    if (chunk === null || typeof chunk !== "object" || Array.isArray(chunk)) {
      reasons.push("request_evidence_missing");
      break;
    }
    const from = finite(chunk.fromMs);
    const to = finite(chunk.toMs);
    const chunkRows = finite(chunk.rows);
    const firstMs = finite(chunk.firstMs);
    const lastMs = finite(chunk.lastMs);
    if (chunk.index !== index) {
      reasons.push("duplicate_request");
    }
    if (from === null || to === null || from % MINUTE_MS !== 0 || to % MINUTE_MS !== 0 || from > to) {
      reasons.push("request_boundary_invalid");
      continue;
    }
    if (closedMinuteInside(from, to)) {
      reasons.push("closed_minute_requested");
    }
    if (chunkRows === null || chunkRows === 0) {
      reasons.push("empty_weekday_chunk");
      continue;
    }
    if (chunkRows !== (to - from) / MINUTE_MS + 1 || firstMs !== from || lastMs !== to) {
      reasons.push("response_request_mismatch");
    }
    if (typeof chunk.sha256 !== "string" || !SHA256.test(chunk.sha256)) {
      reasons.push("response_hash_missing");
    }
    const retries = finite(chunk.retries);
    if (retries === null || retries < 0 || retries > 1) {
      reasons.push("retry_record_invalid");
    }
    if (index === 0 && startMs !== null && from !== startMs) {
      reasons.push("request_chain_gap");
    }
    if (previousTo !== null && !continuesHistoricalMinute(previousTo, from)) {
      reasons.push("request_chain_gap");
    }
    previousTo = to;
    rows += chunkRows;
  }
  if (previousTo !== null && endMs !== null && previousTo !== endMs) {
    reasons.push("incomplete_fetch");
  }
  if (rowCount !== null && rows !== rowCount) {
    reasons.push("incomplete_fetch");
  }
  return reasons;
}

function closedMinuteInside(from: number, to: number): boolean {
  for (let time = from; time <= to; time += MINUTE_MS) {
    if (isClosedForexMinute(time)) {
      return true;
    }
  }
  return false;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
