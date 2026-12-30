import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderObservationError } from "./errors.js";
import type { ObservationPaths } from "./paths.js";
import type { ObservationCandidate, ObservationEvent, ObservationState } from "./types.js";

export function checksumState(state: Omit<ObservationState, "checksum"> | ObservationState): string {
  const { checksum: _ignored, ...rest } = state as ObservationState;
  return createHash("sha256").update(canonical(rest), "utf8").digest("hex").slice(0, 16);
}

export function readObservationState(path: string): ObservationState | null {
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderObservationError(`${path} is corrupted: ${error instanceof Error ? error.message : "invalid JSON"}. Observation state was not reset.`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderObservationError(`${path} is not an observation state object. Observation state was not reset.`);
  }
  const state = raw as ObservationState;
  if (state.schema !== 1 || state.created_by !== "trader-observation") {
    throw new TraderObservationError(`${path} is not a recognized observation state. Observation state was not reset.`);
  }
  if (state.checksum !== checksumState(state)) {
    throw new TraderObservationError(`${path} checksum does not match. Observation state was not reset.`);
  }
  return state;
}

export function writeObservationState(path: string, state: Omit<ObservationState, "checksum">): ObservationState {
  const next: ObservationState = {
    ...state,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    liveTradingEnabled: false,
    orderAuthorized: false,
    submissionEnabled: false,
    signalEligible: false,
    practiceOrderNetworkEnabled: false,
    checksum: checksumState({ ...state, checksum: "" }),
  };
  atomicWriteJson(path, next);
  return next;
}

export function readFingerprintIndex(path: string): Set<string> {
  if (!existsSync(path)) return new Set();
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { fingerprints?: unknown };
    if (!Array.isArray(parsed.fingerprints)) return new Set();
    return new Set(parsed.fingerprints.filter((item): item is string => typeof item === "string"));
  } catch (error) {
    throw new TraderObservationError(`${path} is corrupted: ${error instanceof Error ? error.message : "invalid JSON"}. Observation index was not reset.`);
  }
}

export function writeFingerprintIndex(path: string, fingerprints: ReadonlySet<string>): void {
  atomicWriteJson(path, { fingerprints: [...fingerprints].sort() });
}

export function appendHistory(path: string, record: ObservationCandidate): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(record)}\n`, "utf8");
}

export function appendEvent(path: string, event: ObservationEvent): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(event)}\n`, "utf8");
}

export function readHistory(path: string): { readonly records: ObservationCandidate[]; readonly corrupt: number } {
  if (!existsSync(path)) return { records: [], corrupt: 0 };
  const records: ObservationCandidate[] = [];
  let corrupt = 0;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line) as ObservationCandidate;
      if (typeof parsed.fingerprint !== "string" || typeof parsed.observation_id !== "string") {
        corrupt += 1;
        continue;
      }
      records.push(parsed);
    } catch {
      corrupt += 1;
    }
  }
  return { records, corrupt };
}

export function readEvents(path: string): { readonly events: ObservationEvent[]; readonly corrupt: number } {
  if (!existsSync(path)) return { events: [], corrupt: 0 };
  const events: ObservationEvent[] = [];
  let corrupt = 0;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line) as ObservationEvent;
      if (typeof parsed.event_id !== "string" || typeof parsed.kind !== "string") {
        corrupt += 1;
        continue;
      }
      events.push(parsed);
    } catch {
      corrupt += 1;
    }
  }
  return { events, corrupt };
}

export function ensureObservationDir(paths: ObservationPaths): void {
  mkdirSync(paths.dir, { recursive: true });
}

function canonical(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return "null";
}
