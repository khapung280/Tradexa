import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderPaperBrokerError } from "./errors.js";
import type { PaperBrokerState } from "./types.js";

export function readJsonStrict(path: string, what: string): unknown {
  if (!existsSync(path)) throw new TraderPaperBrokerError(`no ${what} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderPaperBrokerError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
}

export function checksumState(state: Omit<PaperBrokerState, "checksum"> | PaperBrokerState): string {
  const { checksum: _ignored, ...rest } = state as PaperBrokerState;
  return createHash("sha256").update(canonical(rest), "utf8").digest("hex").slice(0, 16);
}

export function emptyPaperBrokerState(): Omit<PaperBrokerState, "checksum"> {
  return {
    schema: 1,
    created_by: "trader-paperbroker",
    environment: "ALPACA PAPER",
    paper_verified: false,
    account: null,
    positions: [],
    open_orders: [],
    recent_orders: [],
    prepared: [],
    approvals: [],
    intents: [],
    ledger: [],
    unknown_outcomes: [],
    discrepancies: [],
    last_successful_sync: null,
    submission_enabled: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
  };
}

export function readPaperBrokerState(path: string): PaperBrokerState | null {
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderPaperBrokerError(`${path} is corrupted: ${error instanceof Error ? error.message : "invalid JSON"}. PaperBroker state was not reset.`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderPaperBrokerError(`${path} is not a PaperBroker state object. PaperBroker state was not reset.`);
  }
  const state = raw as PaperBrokerState;
  if (state.schema !== 1 || state.created_by !== "trader-paperbroker" || state.environment !== "ALPACA PAPER") {
    throw new TraderPaperBrokerError(`${path} is not a recognized PaperBroker state. PaperBroker state was not reset.`);
  }
  if (!Array.isArray(state.ledger) || !Array.isArray(state.intents) || !Array.isArray(state.approvals)) {
    throw new TraderPaperBrokerError(`${path} is inconsistent. PaperBroker state was not reset.`);
  }
  const expected = checksumState(state);
  if (state.checksum !== expected) {
    throw new TraderPaperBrokerError(`${path} checksum does not match. PaperBroker state was not reset.`);
  }
  return state;
}

export function writePaperBrokerState(path: string, state: Omit<PaperBrokerState, "checksum">): PaperBrokerState {
  const next: PaperBrokerState = {
    ...state,
    submission_enabled: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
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
