import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderPaperReadinessError } from "./errors.js";
import type { PaperReadinessState } from "./types.js";

export function checksumState(state: Omit<PaperReadinessState, "checksum"> | PaperReadinessState): string {
  const { checksum: _ignored, ...rest } = state as PaperReadinessState;
  return createHash("sha256").update(canonical(rest), "utf8").digest("hex").slice(0, 16);
}

export function readPaperReadinessState(path: string): PaperReadinessState | null {
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderPaperReadinessError(`${path} is corrupted: ${error instanceof Error ? error.message : "invalid JSON"}. PaperReadiness state was not reset.`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderPaperReadinessError(`${path} is not a PaperReadiness state object. PaperReadiness state was not reset.`);
  }
  const state = raw as PaperReadinessState;
  if (state.schema !== 1 || state.created_by !== "trader-paperreadiness") {
    throw new TraderPaperReadinessError(`${path} is not a recognized PaperReadiness state. PaperReadiness state was not reset.`);
  }
  if (!Array.isArray(state.blockers) || !Array.isArray(state.stages)) {
    throw new TraderPaperReadinessError(`${path} is inconsistent. PaperReadiness state was not reset.`);
  }
  if (state.checksum !== checksumState(state)) {
    throw new TraderPaperReadinessError(`${path} checksum does not match. PaperReadiness state was not reset.`);
  }
  return state;
}

export function writePaperReadinessState(path: string, state: Omit<PaperReadinessState, "checksum">): PaperReadinessState {
  const next: PaperReadinessState = {
    ...state,
    submitted: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
    checksum: checksumState({ ...state, checksum: "" }),
  };
  atomicWriteJson(path, next);
  return next;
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
