import { createHash } from "node:crypto";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderMarketMonitorError } from "./errors.js";
import type { MarketMonitorLock, MarketMonitorState } from "./types.js";

export function checksumState(state: Omit<MarketMonitorState, "checksum"> | MarketMonitorState): string {
  const { checksum: _ignored, ...rest } = state as MarketMonitorState;
  return createHash("sha256").update(canonical(rest), "utf8").digest("hex").slice(0, 16);
}

export function readMarketMonitorState(path: string): MarketMonitorState | null {
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderMarketMonitorError(`${path} is corrupted: ${error instanceof Error ? error.message : "invalid JSON"}. Market monitor state was not reset.`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderMarketMonitorError(`${path} is not a market monitor state object. Market monitor state was not reset.`);
  }
  const state = raw as MarketMonitorState;
  if (state.schema !== 1 || state.created_by !== "trader-market-monitor") {
    throw new TraderMarketMonitorError(`${path} is not a recognized market monitor state. Market monitor state was not reset.`);
  }
  if (!Array.isArray(state.candidates) || !Array.isArray(state.candidate_history) || !Array.isArray(state.errors)) {
    throw new TraderMarketMonitorError(`${path} is inconsistent. Market monitor state was not reset.`);
  }
  if (state.checksum !== checksumState(state)) {
    throw new TraderMarketMonitorError(`${path} checksum does not match. Market monitor state was not reset.`);
  }
  return state;
}

export function writeMarketMonitorState(path: string, state: Omit<MarketMonitorState, "checksum">): MarketMonitorState {
  const next: MarketMonitorState = {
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

export function readMarketMonitorLock(path: string): MarketMonitorLock | null {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as MarketMonitorLock;
    if (typeof parsed.pid !== "number" || typeof parsed.owner !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeMarketMonitorLock(path: string, lock: MarketMonitorLock): void {
  atomicWriteJson(path, lock);
}

export function clearMarketMonitorLock(path: string): void {
  if (existsSync(path)) unlinkSync(path);
}

export function requestMarketMonitorStop(path: string): void {
  atomicWriteJson(path, { stop: true, requested_at_utc: new Date().toISOString() });
}

export function marketMonitorStopRequested(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { stop?: unknown };
    return parsed.stop === true;
  } catch {
    return true;
  }
}

export function clearMarketMonitorStop(path: string): void {
  if (existsSync(path)) unlinkSync(path);
}

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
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
