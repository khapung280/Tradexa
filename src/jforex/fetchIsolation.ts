import { randomUUID } from "node:crypto";
import { constants, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";
import { identifyProcess, type ProcessIdentity, type ProcessObservation } from "./processIdentity.js";

export const HARD_PROCESS_DEADLINE_MS = 180_000;
export const SHUTDOWN_WAIT_MS = 5_000;
export const LOCK_RECORD_FILE = "record.json";

export interface IsolatedChild {
  readonly pid?: number | undefined;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
}

export type Supervision = {
  started: boolean;
  exited: boolean;
  code: number | null;
  terminated: boolean;
  pid: number | undefined;
  reason: "previous_child_alive" | "overall_fetch_timeout" | "shutdown_timeout" | null;
};

export type ProcessProbe = (pid: number) => ProcessObservation;
export type LockPhase = "starting" | "child_running" | "publishing" | "complete";
export type LockRecord = {
  version: 1;
  token: string;
  phase: LockPhase;
  runner: ProcessIdentity;
  child: ProcessIdentity | null;
};
export type LockFailure = "previous_child_alive" | "lock_unverified" | "lock_unavailable";
type Occupancy = "busy" | "stale" | "unverified";

export class FetchGate {
  private childAlive = false;

  tryEnter(): boolean {
    if (this.childAlive) {
      return false;
    }
    this.childAlive = true;
    return true;
  }

  markExited(): void {
    this.childAlive = false;
  }

  isBusy(): boolean {
    return this.childAlive;
  }
}

export function createAttemptDirectory(attemptsRoot: string, id = defaultAttemptId()): string {
  if (!/^m1-[a-z0-9-]{8,160}$/.test(id)) {
    throw new Error("attempt_id_rejected");
  }
  mkdirSync(attemptsRoot, { recursive: true });
  const directory = join(attemptsRoot, id);
  mkdirSync(directory);
  return directory;
}

export function defaultAttemptId(): string {
  return `m1-${process.pid}-${randomUUID()}`;
}

export function acquireFetchLock(
  lockPath: string,
  self: ProcessIdentity,
  probe: ProcessProbe = identifyProcess,
): { ok: true; token: string } | { ok: false; reason: LockFailure } {
  if (!validIdentity(self)) {
    return { ok: false, reason: "lock_unverified" };
  }
  mkdirSync(dirname(lockPath), { recursive: true });
  if (existsSync(lockPath) && !statSync(lockPath).isDirectory()) {
    return { ok: false, reason: "lock_unverified" };
  }
  const created = tryCreate(lockPath, self);
  if (created !== "exists") {
    return created;
  }
  const record = readRecord(lockPath);
  if (record === null) {
    return { ok: false, reason: "lock_unverified" };
  }
  const state = occupancy(record, probe);
  if (state === "busy") {
    return { ok: false, reason: "previous_child_alive" };
  }
  if (state === "unverified") {
    return { ok: false, reason: "lock_unverified" };
  }
  return reclaim(lockPath, self, probe);
}

export function recordChildProcess(lockPath: string, token: string, child: ProcessIdentity): boolean {
  if (!validIdentity(child)) {
    return false;
  }
  return updateRecord(lockPath, token, (record) => {
    if (record.child !== null) {
      return record.child.pid === child.pid && record.child.creationFileTime === child.creationFileTime
        ? record
        : record;
    }
    return { ...record, phase: "child_running", child };
  }, (record) => record.child?.pid === child.pid && record.child.creationFileTime === child.creationFileTime);
}

export function markPublishing(lockPath: string, token: string): boolean {
  return updateRecord(lockPath, token, (record) => ({ ...record, phase: "publishing" }), (record) => record.phase === "publishing");
}

/**
 * Removes the lock only when its record still carries this token.
 * A mismatched token puts the directory back and leaves the other owner in place.
 */
export function releaseFetchLock(
  lockPath: string,
  token: string,
  self: ProcessIdentity,
  probe: ProcessProbe = identifyProcess,
): boolean {
  if (!validIdentity(self) || !/^[0-9a-f-]{36}$/.test(token)) {
    return false;
  }
  const current = readRecord(lockPath);
  if (current === null || current.token !== token || !sameIdentity(current.runner, self)) {
    return false;
  }
  const gate = claimGate(lockPath, self, probe);
  if (gate !== "acquired") {
    return false;
  }
  const confirmed = readRecord(lockPath);
  if (confirmed === null || confirmed.token !== token || !sameIdentity(confirmed.runner, self)) {
    releaseGate(lockPath);
    return false;
  }
  const released = `${lockPath}.released-${token}`;
  try {
    renameSync(lockPath, released);
  } catch {
    releaseGate(lockPath);
    return false;
  }
  const moved = readRecord(released);
  if (moved === null || moved.token !== token) {
    try {
      renameSync(released, lockPath);
    } catch {
      // The canonical directory is occupied. Leave the moved copy in place.
    }
    releaseGate(lockPath);
    return false;
  }
  rmSync(released, { recursive: true, force: true });
  releaseGate(lockPath);
  return true;
}

export async function superviseChild(input: {
  start: () => IsolatedChild;
  gate: FetchGate;
  deadlineMs: number;
  shutdownWaitMs: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  terminateTree?: ((pid: number) => void) | undefined;
}): Promise<Supervision> {
  if (!input.gate.tryEnter()) {
    return { started: false, exited: false, code: null, terminated: false, pid: undefined, reason: "previous_child_alive" };
  }
  const child = input.start();
  const pid = child.pid;
  let code: number | null = null;
  let exited = false;
  child.once("exit", (exitCode) => {
    exited = true;
    code = exitCode;
  });
  const startedAt = input.now();
  const killAt = startedAt + Math.max(0, input.deadlineMs - input.shutdownWaitMs);
  const hardEnd = startedAt + input.deadlineMs;
  while (!exited && input.now() < killAt) {
    await input.sleep(Math.max(1, Math.min(20, killAt - input.now())));
  }
  if (exited) {
    input.gate.markExited();
    return { started: true, exited: true, code, terminated: false, pid, reason: null };
  }
  child.kill("SIGKILL");
  if (pid !== undefined && input.terminateTree) {
    input.terminateTree(pid);
  }
  while (!exited && input.now() < hardEnd) {
    await input.sleep(Math.max(1, Math.min(20, hardEnd - input.now())));
  }
  if (!exited) {
    return { started: true, exited: false, code: null, terminated: true, pid, reason: "shutdown_timeout" };
  }
  input.gate.markExited();
  return { started: true, exited: true, code, terminated: true, pid, reason: "overall_fetch_timeout" };
}

function tryCreate(lockPath: string, self: ProcessIdentity): { ok: true; token: string } | "exists" | { ok: false; reason: LockFailure } {
  try {
    mkdirSync(lockPath);
  } catch (error) {
    const code = errorCode(error);
    if (code === "EEXIST") {
      return "exists";
    }
    return { ok: false, reason: "lock_unavailable" };
  }
  const record = freshRecord(self);
  try {
    writeRecord(lockPath, record);
  } catch {
    return { ok: false, reason: "lock_unverified" };
  }
  return { ok: true, token: record.token };
}

function reclaim(
  lockPath: string,
  self: ProcessIdentity,
  probe: ProcessProbe,
): { ok: true; token: string } | { ok: false; reason: LockFailure } {
  const gate = claimGate(lockPath, self, probe);
  if (gate === "busy") {
    return { ok: false, reason: "previous_child_alive" };
  }
  if (gate === "unverified") {
    return { ok: false, reason: "lock_unverified" };
  }
  const record = readRecord(lockPath);
  const state = record === null ? "unverified" : occupancy(record, probe);
  if (state !== "stale") {
    releaseGate(lockPath);
    return { ok: false, reason: state === "busy" ? "previous_child_alive" : "lock_unverified" };
  }
  const replacement = freshRecord(self);
  try {
    writeRecord(lockPath, replacement);
  } catch {
    return { ok: false, reason: "lock_unverified" };
  }
  const written = readRecord(lockPath);
  releaseGate(lockPath);
  if (written === null || written.token !== replacement.token) {
    return { ok: false, reason: "lock_unverified" };
  }
  return { ok: true, token: replacement.token };
}

function claimGate(lockPath: string, self: ProcessIdentity, probe: ProcessProbe): "acquired" | "busy" | "unverified" {
  const gatePath = `${lockPath}.recover`;
  if (writeGate(gatePath, self)) {
    return "acquired";
  }
  const holder = readIdentity(gatePath);
  if (holder === null) {
    return "unverified";
  }
  const holderState = classify(holder, probe);
  if (holderState === "alive") {
    return "busy";
  }
  if (holderState === "unverified") {
    return "unverified";
  }
  const held = `${gatePath}.held-${randomUUID()}`;
  try {
    renameSync(gatePath, held);
  } catch {
    return "busy";
  }
  const moved = readIdentity(held);
  if (moved === null || classify(moved, probe) !== "dead") {
    try {
      renameSync(held, gatePath);
    } catch {
      return "unverified";
    }
    return "unverified";
  }
  unlinkSync(held);
  return writeGate(gatePath, self) ? "acquired" : "busy";
}

function writeGate(gatePath: string, self: ProcessIdentity): boolean {
  try {
    const fd = openSync(gatePath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY);
    writeSync(fd, `${JSON.stringify(self)}\n`);
    closeSync(fd);
    return true;
  } catch {
    return false;
  }
}

function releaseGate(lockPath: string): void {
  try {
    unlinkSync(`${lockPath}.recover`);
  } catch {
    // A missing gate is already released. The lock directory is a separate decision.
  }
}

function updateRecord(
  lockPath: string,
  token: string,
  change: (record: LockRecord) => LockRecord,
  accept: (record: LockRecord) => boolean,
): boolean {
  const current = readRecord(lockPath);
  if (current === null || current.token !== token) {
    return false;
  }
  const next = change(current);
  if (next.token !== token || next.version !== 1) {
    return false;
  }
  try {
    writeRecord(lockPath, next);
  } catch {
    return false;
  }
  const written = readRecord(lockPath);
  return written !== null && written.token === token && accept(written);
}

function freshRecord(self: ProcessIdentity): LockRecord {
  return { version: 1, token: randomUUID(), phase: "starting", runner: self, child: null };
}

function writeRecord(lockPath: string, record: LockRecord): void {
  const temporary = join(lockPath, `record.${randomUUID()}.tmp`);
  writeFileSync(temporary, `${JSON.stringify(record)}\n`, { flag: "wx" });
  renameSync(temporary, join(lockPath, LOCK_RECORD_FILE));
}

function readRecord(lockPath: string): LockRecord | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(lockPath, LOCK_RECORD_FILE), "utf8"));
    return validRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readIdentity(path: string): ProcessIdentity | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return validIdentity(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function occupancy(record: LockRecord, probe: ProcessProbe): Occupancy {
  const runner = classify(record.runner, probe);
  const child = record.child === null ? "missing" : classify(record.child, probe);
  if (runner === "alive" || child === "alive") {
    return "busy";
  }
  // A missing child means the runner may have spawned a JVM before recording it.
  // That lock stays non-reclaimable. Remove it only after confirming that JVM is gone:
  // delete output/historical-segment-fetch/fetch.lock and fetch.lock.recover, and leave attempt evidence.
  if (runner === "unverified" || child === "unverified" || record.phase === "publishing" || child === "missing") {
    return "unverified";
  }
  return "stale";
}

function sameIdentity(left: ProcessIdentity, right: ProcessIdentity): boolean {
  return left.pid === right.pid && left.creationFileTime === right.creationFileTime;
}

function classify(identity: ProcessIdentity, probe: ProcessProbe): "alive" | "dead" | "unverified" {
  const observed = probe(identity.pid);
  if (observed.state === "unknown") {
    return "unverified";
  }
  if (observed.state === "dead") {
    return "dead";
  }
  return observed.creationFileTime === identity.creationFileTime ? "alive" : "dead";
}

function validRecord(value: unknown): value is LockRecord {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return record.version === 1
    && typeof record.token === "string"
    && /^[0-9a-f-]{36}$/.test(record.token)
    && (record.phase === "starting" || record.phase === "child_running" || record.phase === "publishing" || record.phase === "complete")
    && validIdentity(record.runner)
    && (record.child === null || validIdentity(record.child));
}

function validIdentity(value: unknown): value is ProcessIdentity {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return Number.isInteger(record.pid)
    && Number(record.pid) > 0
    && typeof record.creationFileTime === "string"
    && /^\d{10,20}$/.test(record.creationFileTime);
}

function errorCode(error: unknown): string {
  return error instanceof Error && "code" in error ? String(error.code) : "";
}
