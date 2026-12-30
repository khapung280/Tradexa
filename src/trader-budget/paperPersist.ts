import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderBudgetError } from "./errors.js";
import type { PaperBudgetState } from "./paperTypes.js";

export function checksumPaperBudgetState(state: Omit<PaperBudgetState, "checksum"> | PaperBudgetState): string {
  const { checksum: _ignored, ...rest } = state as PaperBudgetState;
  return createHash("sha256").update(canonical(rest), "utf8").digest("hex").slice(0, 16);
}

export function readPaperBudgetState(path: string): PaperBudgetState | null {
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderBudgetError(`${path} is corrupted: ${error instanceof Error ? error.message : "invalid JSON"}. Paper budget state was not reset.`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderBudgetError(`${path} is not a paper budget state object. Paper budget state was not reset.`);
  }
  const state = raw as PaperBudgetState;
  if (state.schema !== 1 || state.created_by !== "trader-paperbudget") {
    throw new TraderBudgetError(`${path} is not a recognized paper budget state. Paper budget state was not reset.`);
  }
  if (state.checksum !== checksumPaperBudgetState(state)) {
    throw new TraderBudgetError(`${path} checksum does not match. Paper budget state was not reset.`);
  }
  return state;
}

export function writePaperBudgetState(path: string, state: Omit<PaperBudgetState, "checksum">): PaperBudgetState {
  const next: PaperBudgetState = {
    ...state,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
    checksum: checksumPaperBudgetState({ ...state, checksum: "" }),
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
