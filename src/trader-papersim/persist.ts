import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderPaperSimError } from "./errors.js";
import type { PaperSimState } from "./types.js";

export function readJsonStrict(path: string, what: string): unknown {
  if (!existsSync(path)) throw new TraderPaperSimError(`no ${what} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderPaperSimError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
}

export function checksumState(state: Omit<PaperSimState, "checksum"> | PaperSimState): string {
  const { checksum: _ignored, ...rest } = state as PaperSimState;
  return createHash("sha256").update(canonical(rest), "utf8").digest("hex").slice(0, 16);
}

export function readPaperSimState(path: string): PaperSimState | null {
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderPaperSimError(`${path} is corrupted: ${error instanceof Error ? error.message : "invalid JSON"}. The simulated portfolio was not reset.`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderPaperSimError(`${path} is not a PaperSim state object. The simulated portfolio was not reset.`);
  }
  const state = raw as PaperSimState;
  if (state.schema !== 1 || state.created_by !== "trader-papersim" || state.simulated !== true) {
    throw new TraderPaperSimError(`${path} is not a recognized PaperSim state. The simulated portfolio was not reset.`);
  }
  if (!Number.isFinite(state.cash) || !Number.isFinite(state.initial_cash) || !Array.isArray(state.ledger)) {
    throw new TraderPaperSimError(`${path} is inconsistent. The simulated portfolio was not reset.`);
  }
  const expected = checksumState(state);
  if (state.checksum !== expected) {
    throw new TraderPaperSimError(`${path} checksum does not match. The simulated portfolio was not reset.`);
  }
  return state;
}

export function writePaperSimState(path: string, state: Omit<PaperSimState, "checksum">): PaperSimState {
  const next: PaperSimState = { ...state, checksum: checksumState(state) };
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
