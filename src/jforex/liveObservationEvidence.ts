import { createHash } from "node:crypto";
import { isAccountFingerprint } from "./manualPreviewCapture.js";
import type { RecordOutcome } from "./sessionObservation.js";

/**
 * Immutable record of one closed-bar decision from a process-observed session.
 * The hash binds the observed fields. It is not a Dukascopy signature, and this
 * module cannot set broker attestation.
 */
export type ClosedBarEvidence = {
  outcome: RecordOutcome;
  instrument: string | null;
  timeframe: string | null;
  offerSide: string | null;
  origin: string | null;
  timeMs: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
  receivedAtMs: number | null;
  validatedAtMs: number;
  brokerAttested: false;
  cryptographicAttestation: false;
  contentSha256: string;
};

export type ObservationEvidenceBundle = {
  kind: "live_observation_evidence";
  brokerAttested: false;
  cryptographicAttestation: false;
  orderAuthorized: false;
  executionAvailable: false;
  liveTradingEnabled: false;
  accountIdFingerprint: string | null;
  accountType: string | null;
  global: boolean | null;
  connection: string | null;
  identityGate: "demo_non_global_fingerprinted" | "identity_incomplete";
  bars: readonly ClosedBarEvidence[];
  bundleSha256: string;
};

/** Copies only the closed-bar fields. Unknown fields, including a raw account id, are dropped. */
export function sealClosedBarEvidence(
  message: Record<string, unknown>,
  outcome: RecordOutcome,
  validatedAtMs: number,
): ClosedBarEvidence {
  const body = {
    outcome,
    instrument: text(message.instrument),
    timeframe: text(message.timeframe),
    offerSide: text(message.offerSide),
    origin: text(message.origin),
    timeMs: finite(message.timeMs),
    open: finite(message.open),
    high: finite(message.high),
    low: finite(message.low),
    close: finite(message.close),
    volume: finite(message.volume),
    receivedAtMs: finite(message.receivedAt),
    validatedAtMs: Number.isFinite(validatedAtMs) ? validatedAtMs : 0,
    brokerAttested: false as const,
    cryptographicAttestation: false as const,
  };
  return Object.freeze({ ...body, contentSha256: sha256(canonicalBar(body)) });
}

/**
 * Binds a session's closed-bar evidence to a fingerprinted DEMO identity.
 * A raw account id, a source label, or a requested attestation flag cannot pass this gate.
 */
export function sealObservationEvidence(input: {
  accountIdFingerprint: unknown;
  accountType: string | null;
  global: boolean | null;
  connection: string | null;
  bars: readonly ClosedBarEvidence[];
}): ObservationEvidenceBundle {
  const accountIdFingerprint = typeof input.accountIdFingerprint === "string" && isAccountFingerprint(input.accountIdFingerprint)
    ? input.accountIdFingerprint
    : null;
  const identityGate: ObservationEvidenceBundle["identityGate"] = accountIdFingerprint !== null
    && input.accountType === "DEMO"
    && input.global === false
    && input.connection === "connected"
    ? "demo_non_global_fingerprinted"
    : "identity_incomplete";
  const bars = input.bars.map((bar) => Object.freeze({ ...bar, brokerAttested: false as const, cryptographicAttestation: false as const }));
  const body = {
    kind: "live_observation_evidence" as const,
    brokerAttested: false as const,
    cryptographicAttestation: false as const,
    orderAuthorized: false as const,
    executionAvailable: false as const,
    liveTradingEnabled: false as const,
    accountIdFingerprint,
    accountType: input.accountType,
    global: input.global,
    connection: input.connection,
    identityGate,
    bars,
  };
  const sealed: ObservationEvidenceBundle = {
    ...body,
    bundleSha256: sha256(canonicalBundle(body)),
  };
  Object.freeze(sealed);
  return sealed;
}

function canonicalBar(bar: Omit<ClosedBarEvidence, "contentSha256">): string {
  return JSON.stringify([
    bar.outcome,
    bar.instrument,
    bar.timeframe,
    bar.offerSide,
    bar.origin,
    bar.timeMs,
    bar.open,
    bar.high,
    bar.low,
    bar.close,
    bar.volume,
    bar.receivedAtMs,
    bar.validatedAtMs,
    bar.brokerAttested,
    bar.cryptographicAttestation,
  ]);
}

function canonicalBundle(bundle: Omit<ObservationEvidenceBundle, "bundleSha256">): string {
  return JSON.stringify([
    bundle.kind,
    bundle.brokerAttested,
    bundle.cryptographicAttestation,
    bundle.orderAuthorized,
    bundle.executionAvailable,
    bundle.liveTradingEnabled,
    bundle.accountIdFingerprint,
    bundle.accountType,
    bundle.global,
    bundle.connection,
    bundle.identityGate,
    bundle.bars.map((bar) => bar.contentSha256),
  ]);
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
