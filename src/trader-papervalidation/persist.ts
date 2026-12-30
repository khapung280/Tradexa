import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderPaperValidationError } from "./errors.js";
import type { PaperValidationState } from "./types.js";

export function checksumState(state: Omit<PaperValidationState, "checksum"> | PaperValidationState): string {
  const { checksum: _ignored, ...rest } = state as PaperValidationState;
  return createHash("sha256").update(canonical(rest), "utf8").digest("hex").slice(0, 16);
}

export function readPaperValidationState(path: string): PaperValidationState | null {
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderPaperValidationError(`${path} is corrupted: ${error instanceof Error ? error.message : "invalid JSON"}. PaperValidation state was not reset.`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderPaperValidationError(`${path} is not a PaperValidation state object. PaperValidation state was not reset.`);
  }
  const state = raw as PaperValidationState;
  if (state.schema !== 1 || state.created_by !== "trader-papervalidation") {
    throw new TraderPaperValidationError(`${path} is not a recognized PaperValidation state. PaperValidation state was not reset.`);
  }
  if (!Array.isArray(state.discrepancies) || !Array.isArray(state.stages)) {
    throw new TraderPaperValidationError(`${path} is inconsistent. PaperValidation state was not reset.`);
  }
  if (state.checksum !== checksumState(state)) {
    throw new TraderPaperValidationError(`${path} checksum does not match. PaperValidation state was not reset.`);
  }
  return state;
}

export function writePaperValidationState(path: string, state: Omit<PaperValidationState, "checksum">): PaperValidationState {
  const next: PaperValidationState = {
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
