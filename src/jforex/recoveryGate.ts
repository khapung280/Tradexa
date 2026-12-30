import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SUPERVISOR_HOLD_NAME } from "./demoCollectionSchedule.js";
import type { CollectorSighting } from "./demoCollectionSupervisor.js";
import type { ProcessObservation } from "./processIdentity.js";

/** Matches the supervisor collector lock directory. Recovery does not reuse it. */
export const COLLECTOR_LOCK_DIRECTORY = "collector.lock";
export const RECOVERY_LOCK_NAME = "recovery.lock";
export const MANUAL_AUTHORIZATION_NAME = "supervisor.start-authorized.json";
export const AUTHORIZATION_TTL_MS = 10 * 60 * 1000;
const AUTH_MAX_BYTES = 4_096;
const PROCESS_MARKERS = ["demo-collection-20261130.ts", "com.tradexa.jforexdemo.DemoAdapterMain", "demo-collection-supervisor.ts"];

export type RecoveryPurpose = "clear" | "prepare" | "manual-start" | "scheduled" | "release";

export type RecoveryDeps = {
  outputRoot: string;
  nowMs: number;
  selfPid: number;
  /** Parent pid for an owned session. Manual start stores the parent pid in the lock. */
  parentPid?: number;
  processes: () => CollectorSighting[] | "unknown";
  identify: (pid: number) => ProcessObservation;
  writeAuditFile?: (path: string, bytes: Buffer) => void;
};

export type GateReport = {
  exitCode: number;
  alert: string;
  started: boolean;
  holdCleared: boolean;
  ordersEnabled: false;
  /** Returned once to the operator. Never written into the authorization file. */
  nonce?: string;
};

export type OwnedChild = {
  pid: number;
  hasExited: () => boolean;
};

type LockRecord = {
  v: 1;
  token: string;
  pid: number;
  purpose: RecoveryPurpose;
  acquiredAtMs: number;
  creationFileTime: string | null;
  capabilityHash: string | null;
  ordersEnabled: false;
};

type AuthRecord = {
  v: 1;
  mode: "manual";
  nonceHash: string;
  expiresAt: string;
  ordersEnabled: false;
};

/**
 * One recovery gate for clear, prepare, manual start, scheduled refusal, and stale-lock release.
 * A stale or unknown lock is left in place. This module does not start the production supervisor by itself.
 */
export async function runRecoveryCommand(
  args: readonly string[],
  deps: RecoveryDeps,
  io: {
    readNonce?: () => Promise<string>;
    interactive?: boolean;
    spawnOwned?: (token: string) => OwnedChild;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    handoffTimeoutMs?: number;
    runOwnedSession?: (token: string) => Promise<number>;
  } = {},
): Promise<GateReport> {
  const clear = args.includes("--clear-hold") || args.includes("--clear-hold-only");
  const prepare = args.includes("--prepare-manual-authorization");
  const manual = args.includes("--manual-start");
  const release = args.includes("--release-stale-recovery-lock");
  const owned = args.includes("--owned-session");
  const selected = [clear, prepare, manual, release, owned].filter(Boolean).length;
  if (selected > 1) {
    return refused("ambiguous_command");
  }
  if (clear) {
    return clearHoldOnly(deps);
  }
  if (prepare) {
    if (io.interactive === false) {
      return refused("nonce_output_refused");
    }
    return prepareManualAuthorization(deps);
  }
  if (release) {
    return releaseStaleRecoveryLock(deps);
  }
  if (manual) {
    const nonce = io.readNonce ? await io.readNonce() : "";
    return openManualSession(deps, nonce, io.spawnOwned ?? (() => ({ pid: 0, hasExited: () => true })), io.sleep, io.now, io.handoffTimeoutMs);
  }
  if (owned) {
    const allowed = ownedSessionAllowed(deps);
    if (!allowed.ok) {
      return refused(allowed.alert);
    }
    if (!io.runOwnedSession) {
      return refused("owned_session_unwired");
    }
    const code = await io.runOwnedSession(allowed.token);
    return { exitCode: code, alert: "owned_session_exit", started: true, holdCleared: false, ordersEnabled: false };
  }
  return scheduledEntry(deps);
}

export function scheduledEntry(deps: RecoveryDeps): GateReport {
  if (existsSync(holdPath(deps))) {
    return { exitCode: 0, alert: "supervisor_hold_active", started: false, holdCleared: false, ordersEnabled: false };
  }
  return { exitCode: 0, alert: "start_not_authorized", started: false, holdCleared: false, ordersEnabled: false };
}

export function clearHoldOnly(deps: RecoveryDeps): GateReport {
  const acquired = acquire(deps, "clear");
  if (!acquired.ok) {
    return refused(acquired.alert);
  }
  const finish = (alert: string, exitCode: number, holdCleared: boolean): GateReport => {
    releaseOwn(acquired.directory, acquired.token, deps.nowMs);
    return { exitCode, alert, started: false, holdCleared, ordersEnabled: false };
  };
  if (!existsSync(holdPath(deps))) {
    return finish("hold_absent", 0, false);
  }
  const blocked = processBlock(deps);
  if (blocked !== null) {
    return finish(blocked, 2, false);
  }
  const source = holdPath(deps);
  const bytes = readFileSync(source);
  const audit = auditPath(deps);
  if (existsSync(audit)) {
    return finish("audit_exists", 2, false);
  }
  try {
    (deps.writeAuditFile ?? writeExclusive)(audit, bytes);
  } catch {
    return finish("audit_write_failed", 2, false);
  }
  const written = existsSync(audit) ? readFileSync(audit) : Buffer.alloc(0);
  if (!sameHash(bytes, written) || !existsSync(source)) {
    return finish("audit_hash_mismatch", 2, false);
  }
  const again = processBlock(deps);
  if (again !== null) {
    return finish(again, 2, false);
  }
  try {
    unlinkSync(source);
  } catch {
    return finish("hold_unchanged", 2, false);
  }
  return finish("hold_cleared", 0, true);
}

export function prepareManualAuthorization(deps: RecoveryDeps): GateReport {
  const acquired = acquire(deps, "prepare");
  if (!acquired.ok) {
    return refused(acquired.alert);
  }
  const path = authPath(deps);
  if (existsSync(path)) {
    releaseOwn(acquired.directory, acquired.token, deps.nowMs);
    return refused("authorization_exists");
  }
  const nonce = randomBytes(32).toString("hex");
  const record: AuthRecord = {
    v: 1,
    mode: "manual",
    nonceHash: digest(nonce),
    expiresAt: new Date(deps.nowMs + AUTHORIZATION_TTL_MS).toISOString(),
    ordersEnabled: false,
  };
  try {
    writeFileSync(path, `${JSON.stringify(record)}\n`, { flag: "wx" });
  } catch {
    releaseOwn(acquired.directory, acquired.token, deps.nowMs);
    return refused("authorization_write_failed");
  }
  releaseOwn(acquired.directory, acquired.token, deps.nowMs);
  return { exitCode: 0, alert: "manual_authorization_prepared", started: false, holdCleared: false, ordersEnabled: false, nonce };
}

export function releaseStaleRecoveryLock(deps: RecoveryDeps): GateReport {
  const directory = join(deps.outputRoot, RECOVERY_LOCK_NAME);
  if (!existsSync(directory)) {
    return { exitCode: 0, alert: "recovery_lock_absent", started: false, holdCleared: false, ordersEnabled: false };
  }
  const record = readLock(directory);
  if (record === null) {
    return refused("recovery_lock_unverified");
  }
  const seen = deps.identify(record.pid);
  if (seen.state === "unknown" || record.creationFileTime === null) {
    return refused("recovery_lock_unverified");
  }
  if (seen.state === "alive" && seen.creationFileTime !== record.creationFileTime) {
    return refused("recovery_lock_unverified");
  }
  if (seen.state === "alive") {
    return refused("recovery_lock_held");
  }
  return { exitCode: 0, alert: "recovery_lock_inspected", started: false, holdCleared: false, ordersEnabled: false };
}

export async function openManualSession(
  deps: RecoveryDeps,
  nonce: string,
  spawn: (token: string) => OwnedChild,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => number = () => Date.now(),
  handoffTimeoutMs = 15_000,
): Promise<GateReport> {
  const acquired = acquire(deps, "manual-start");
  if (!acquired.ok) {
    return refused(acquired.alert);
  }
  const fail = (alert: string): GateReport => {
    releaseOwn(acquired.directory, acquired.token, deps.nowMs);
    return refused(alert);
  };
  if (existsSync(holdPath(deps))) {
    return fail("supervisor_hold_active");
  }
  const blocked = processBlock(deps);
  if (blocked !== null) {
    return fail(blocked);
  }
  const auth = readAuth(authPath(deps));
  if (!auth.ok) {
    return fail(auth.alert);
  }
  if (Date.parse(auth.record.expiresAt) <= deps.nowMs) {
    return fail("start_not_authorized");
  }
  if (!nonceMatches(nonce, auth.record.nonceHash)) {
    return fail("start_not_authorized");
  }
  const consumed = consumedPath(deps, auth.record.nonceHash);
  if (existsSync(consumed)) {
    return fail("start_not_authorized");
  }
  try {
    renameSync(authPath(deps), consumed);
  } catch {
    return fail("start_not_authorized");
  }
  const again = processBlock(deps);
  if (again !== null) {
    return { exitCode: 2, alert: again, started: false, holdCleared: false, ordersEnabled: false };
  }
  let child: OwnedChild;
  try {
    child = spawn(acquired.token);
  } catch {
    return { exitCode: 2, alert: "handoff_failed", started: false, holdCleared: false, ordersEnabled: false };
  }
  const deadline = now() + handoffTimeoutMs;
  while (now() < deadline) {
    if (child.hasExited()) {
      return { exitCode: 2, alert: "handoff_failed", started: false, holdCleared: false, ordersEnabled: false };
    }
    const owned = collectorOwnedBy(deps, child.pid);
    if (owned === "unknown") {
      return { exitCode: 2, alert: "handoff_unverified", started: false, holdCleared: false, ordersEnabled: false };
    }
    if (owned === "owned") {
      releaseOwn(acquired.directory, acquired.token, deps.nowMs);
      return { exitCode: 0, alert: "manual_session_started", started: true, holdCleared: false, ordersEnabled: false };
    }
    await sleep(20);
  }
  return { exitCode: 2, alert: "handoff_failed", started: false, holdCleared: false, ordersEnabled: false };
}

export function ownedSessionAllowed(deps: RecoveryDeps): { ok: true; token: string } | { ok: false; alert: string } {
  const record = readLock(join(deps.outputRoot, RECOVERY_LOCK_NAME));
  const parent = deps.parentPid ?? deps.selfPid;
  if (record === null || record.purpose !== "manual-start" || record.pid !== parent) {
    return { ok: false, alert: "owned_session_refused" };
  }
  const seen = deps.identify(record.pid);
  if (seen.state !== "alive") {
    return { ok: false, alert: "owned_session_refused" };
  }
  return { ok: true, token: record.token };
}

export function digest(nonce: string): string {
  return createHash("sha256").update(nonce, "utf8").digest("hex");
}

export function collectorBlockedByRecovery(outputRoot: string, capability?: string | null): boolean {
  const directory = join(outputRoot, RECOVERY_LOCK_NAME);
  if (!existsSync(directory)) {
    return false;
  }
  const record = readLock(directory);
  if (record === null || record.purpose !== "manual-start" || record.capabilityHash === null) {
    return true;
  }
  return !nonceMatches(capability ?? "", record.capabilityHash);
}

export function nonceMatches(nonce: string, hash: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(hash) || nonce.length === 0) {
    return false;
  }
  const actual = Buffer.from(digest(nonce), "utf8");
  const expected = Buffer.from(hash, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function refused(alert: string): GateReport {
  return { exitCode: alert === "supervisor_hold_active" || alert === "start_not_authorized" ? 0 : 2, alert, started: false, holdCleared: false, ordersEnabled: false };
}

function holdPath(deps: RecoveryDeps): string {
  return join(deps.outputRoot, SUPERVISOR_HOLD_NAME);
}

function authPath(deps: RecoveryDeps): string {
  return join(deps.outputRoot, MANUAL_AUTHORIZATION_NAME);
}

function consumedPath(deps: RecoveryDeps, hash: string): string {
  return join(deps.outputRoot, `supervisor.start-authorized.consumed-${hash.slice(0, 12)}.json`);
}

function auditPath(deps: RecoveryDeps): string {
  const stamp = new Date(deps.nowMs).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return join(deps.outputRoot, `supervisor.hold.audit-${stamp}-${deps.selfPid}.json`);
}

function processBlock(deps: RecoveryDeps): string | null {
  const sightings = deps.processes();
  if (sightings === "unknown") {
    return "process_probe_unverified";
  }
  const others = sightings.filter((sighting) => sighting.pid !== deps.selfPid);
  if (others.some((sighting) => PROCESS_MARKERS.some((marker) => sighting.command.includes(marker)))) {
    return "collector_already_running";
  }
  return null;
}

function acquire(deps: RecoveryDeps, purpose: RecoveryPurpose): { ok: true; token: string; directory: string } | { ok: false; alert: string } {
  const directory = join(deps.outputRoot, RECOVERY_LOCK_NAME);
  mkdirSync(deps.outputRoot, { recursive: true });
  if (existsSync(directory)) {
    return { ok: false, alert: existingLockAlert(deps, directory) };
  }
  try {
    mkdirSync(directory);
  } catch {
    return { ok: false, alert: "recovery_lock_held" };
  }
  const token = randomUUID();
  const seen = deps.identify(deps.selfPid);
  const record: LockRecord = {
    v: 1,
    token,
    pid: deps.selfPid,
    purpose,
    acquiredAtMs: deps.nowMs,
    creationFileTime: seen.state === "alive" ? seen.creationFileTime : null,
    capabilityHash: null,
    ordersEnabled: false,
  };
  writeFileSync(join(directory, "record.json"), `${JSON.stringify(record)}\n`);
  return { ok: true, token, directory };
}

function existingLockAlert(deps: RecoveryDeps, directory: string): string {
  const record = readLock(directory);
  if (record === null) {
    return "recovery_lock_unverified";
  }
  const seen = deps.identify(record.pid);
  if (seen.state === "alive") {
    return "recovery_lock_held";
  }
  if (seen.state === "dead") {
    return "recovery_lock_stale";
  }
  return "recovery_lock_unverified";
}

function releaseOwn(directory: string, token: string, nowMs: number): void {
  const record = readLock(directory);
  if (record === null || record.token !== token) {
    return;
  }
  const stamp = `${record.pid}-${nowMs}-${record.token.slice(0, 8)}`;
  renameSync(directory, `${directory}.released-${stamp}`);
}

function readLock(directory: string): LockRecord | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(directory, "record.json"), "utf8"));
    if (parsed === null || typeof parsed !== "object") {
      return null;
    }
    const record = parsed as Partial<LockRecord>;
    if (
      record.v !== 1
      || typeof record.token !== "string"
      || !Number.isInteger(record.pid)
      || (record.purpose !== "clear" && record.purpose !== "prepare" && record.purpose !== "manual-start" && record.purpose !== "scheduled" && record.purpose !== "release")
      || record.ordersEnabled !== false
    ) {
      return null;
    }
    return {
      v: 1,
      token: record.token,
      pid: record.pid as number,
      purpose: record.purpose,
      acquiredAtMs: typeof record.acquiredAtMs === "number" ? record.acquiredAtMs : 0,
      creationFileTime: typeof record.creationFileTime === "string" ? record.creationFileTime : null,
      capabilityHash: typeof record.capabilityHash === "string" ? record.capabilityHash : null,
      ordersEnabled: false,
    };
  } catch {
    return null;
  }
}

function readAuth(path: string): { ok: true; record: AuthRecord } | { ok: false; alert: string } {
  try {
    const bytes = readFileSync(path);
    if (bytes.length === 0 || bytes.length > AUTH_MAX_BYTES) {
      return { ok: false, alert: "start_not_authorized" };
    }
    const text = bytes.toString("utf8");
    if (text.includes("\"nonce\"")) {
      return { ok: false, alert: "start_not_authorized" };
    }
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, alert: "start_not_authorized" };
    }
    const record = parsed as Partial<AuthRecord> & { nonce?: unknown };
    if (record.nonce !== undefined || record.v !== 1 || record.mode !== "manual" || record.ordersEnabled !== false || typeof record.nonceHash !== "string" || typeof record.expiresAt !== "string") {
      return { ok: false, alert: "start_not_authorized" };
    }
    return { ok: true, record: { v: 1, mode: "manual", nonceHash: record.nonceHash, expiresAt: record.expiresAt, ordersEnabled: false } };
  } catch {
    return { ok: false, alert: "start_not_authorized" };
  }
}

function collectorOwnedBy(deps: RecoveryDeps, pid: number): "owned" | "absent" | "unknown" {
  const path = join(deps.outputRoot, COLLECTOR_LOCK_DIRECTORY, "record.json");
  if (!existsSync(path)) {
    return "absent";
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (parsed === null || typeof parsed !== "object") {
      return "unknown";
    }
    const record = parsed as { pid?: unknown; token?: unknown; ordersEnabled?: unknown };
    if (record.pid !== pid || typeof record.token !== "string" || record.ordersEnabled !== false) {
      return "absent";
    }
  } catch {
    return "unknown";
  }
  const seen = deps.identify(pid);
  if (seen.state === "alive") {
    return "owned";
  }
  if (seen.state === "unknown") {
    return "unknown";
  }
  return "absent";
}

function sameHash(left: Buffer, right: Buffer): boolean {
  const actual = createHash("sha256").update(left).digest();
  const expected = createHash("sha256").update(right).digest();
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function writeExclusive(path: string, bytes: Buffer): void {
  writeFileSync(path, bytes, { flag: "wx" });
}
