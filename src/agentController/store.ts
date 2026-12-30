import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

export type AgentCheckpoint = {
  taskId: string;
  agentId: string | null;
  status: "idle" | "running" | "paused" | "blocked" | "finished";
  expectedHead: string;
  prompt: string;
  report: string;
  updatedAtMs: number;
};

const CHECKPOINT = "checkpoint.json";
const DEVICE = "device.json";
const PAIRING = "pairing.json";
const ATTEMPTS = "attempt-limits.json";
const CLAIM_LOCK = "pairing.claim.lock";
const CONTINUE = "continue.json";
const AUDIT = "audit.jsonl";
const PAIRING_TTL_MS = 10 * 60_000;
const PAIRING_LOCKOUT_MS = 15 * 60_000;
const PAIRING_SOURCE_LIMIT = 5;
const PAIRING_GLOBAL_LIMIT = 20;
const AUTH_SOURCE_LIMIT = 30;

export function createAgentStore(root: string) {
  mkdirSync(root, { recursive: true });
  const path = (name: string) => join(root, name);
  const writeJson = (name: string, value: unknown) => writeFileSync(path(name), `${JSON.stringify(value)}\n`);
  const readJson = (name: string): unknown => {
    if (!existsSync(path(name))) return null;
    return JSON.parse(readFileSync(path(name), "utf8")) as unknown;
  };
  return {
    root,
    audit(event: string, detail: string) {
      const line = JSON.stringify({ at: new Date().toISOString(), event, detail: detail.slice(0, 180) });
      if (line.toLowerCase().includes("bearer ") || /[0-9a-f]{16}/i.test(detail)) return;
      appendFileSync(path(AUDIT), `${line}\n`);
    },
    checkpoint(): AgentCheckpoint | null {
      const value = readJson(CHECKPOINT);
      if (value === null || typeof value !== "object") return null;
      const record = value as AgentCheckpoint;
      if (typeof record.taskId !== "string" || typeof record.expectedHead !== "string" || typeof record.status !== "string") return null;
      return record;
    },
    saveCheckpoint(checkpoint: AgentCheckpoint) {
      writeJson(CHECKPOINT, checkpoint);
    },
    issuePairing(nowMs: number) {
      const code = randomBytes(8).toString("hex");
      writeJson(PAIRING, { codeHash: digest(code), expiresAtMs: nowMs + PAIRING_TTL_MS, claimed: false });
      return code;
    },
    claimPairing(code: string, nowMs: number, remote = "127.0.0.1", duringClaim?: () => void): { ok: true; deviceToken: string } | { ok: false; reason: string } {
      const lockPath = path(CLAIM_LOCK);
      const lock = acquireClaimLock(lockPath);
      if (lock === null) return { ok: false, reason: "pairing_busy" };
      try {
        try {
          duringClaim?.();
        } catch {
          return { ok: false, reason: "pairing_rejected" };
        }
        const source = sourceKey(remote);
        const attempts = loadAttempts(readJson(ATTEMPTS), nowMs);
        if (pairingLocked(attempts, source, nowMs)) return { ok: false, reason: "pairing_limited" };
        const pairing = readJson(PAIRING) as { codeHash?: string; expiresAtMs?: number; claimed?: boolean } | null;
        const presented = digest(code.slice(0, 64));
        const expected = typeof pairing?.codeHash === "string" ? pairing.codeHash : digest("tradexa-pairing-absent");
        const matches = same(presented, expected);
        const usable = pairing !== null && pairing.claimed !== true && typeof pairing.expiresAtMs === "number" && pairing.expiresAtMs >= nowMs && matches && typeof pairing.codeHash === "string";
        if (!usable) {
          notePairingFailure(attempts, source, nowMs);
          writeJson(ATTEMPTS, attempts);
          return { ok: false, reason: "pairing_rejected" };
        }
        const deviceToken = randomBytes(32).toString("hex");
        writeJson(DEVICE, { tokenHash: digest(deviceToken) });
        writeJson(PAIRING, { codeHash: pairing.codeHash, expiresAtMs: pairing.expiresAtMs, claimed: true });
        clearPairingSource(attempts, source);
        writeJson(ATTEMPTS, attempts);
        return { ok: true, deviceToken };
      } finally {
        releaseClaimLock(lockPath, lock.token);
      }
    },
    authLimited(remote: string, nowMs: number): boolean {
      const attempts = loadAttempts(readJson(ATTEMPTS), nowMs);
      return authLocked(attempts, sourceKey(remote), nowMs);
    },
    noteAuthFailure(remote: string, nowMs: number) {
      const attempts = loadAttempts(readJson(ATTEMPTS), nowMs);
      noteAuthFailure(attempts, sourceKey(remote), nowMs);
      writeJson(ATTEMPTS, attempts);
    },
    deviceAccepted(token: string): boolean {
      const device = readJson(DEVICE) as { tokenHash?: string } | null;
      return device !== null && typeof device.tokenHash === "string" && same(digest(token), device.tokenHash);
    },
    revokeDevice() {
      if (existsSync(path(DEVICE))) writeJson(DEVICE, { revoked: true });
    },
    savePushToken(token: string) {
      const device = readJson(DEVICE);
      if (device === null || typeof device !== "object") return false;
      writeJson(DEVICE, { ...(device as object), pushToken: token });
      return true;
    },
    pushToken(): string | null {
      const device = readJson(DEVICE) as { pushToken?: unknown } | null;
      return device !== null && typeof device.pushToken === "string" ? device.pushToken : null;
    },
    issueContinuation(nowMs: number) {
      const token = randomBytes(32).toString("hex");
      writeJson(CONTINUE, { tokenHash: digest(token), expiresAtMs: nowMs + 120_000, used: false });
      return token;
    },
    consumeContinuation(token: string, nowMs: number): boolean {
      const current = readJson(CONTINUE) as { tokenHash?: string; expiresAtMs?: number; used?: boolean } | null;
      if (current === null || current.used === true || typeof current.tokenHash !== "string" || typeof current.expiresAtMs !== "number") return false;
      if (current.expiresAtMs < nowMs || !same(digest(token), current.tokenHash)) return false;
      const spent = path(`continue.used-${nowMs}.json`);
      renameSync(path(CONTINUE), spent);
      return true;
    },
  };
}

type AttemptBucket = { failures: number; lockedUntil: number };
type AttemptState = {
  windowStart: number;
  pairingGlobal: AttemptBucket;
  authGlobal: AttemptBucket;
  pairingSources: Record<string, AttemptBucket>;
  authSources: Record<string, AttemptBucket>;
};

function sourceKey(remote: string): string {
  return remote.replace(/[^0-9a-fA-F:.]/g, "").slice(0, 64) || "unknown";
}

function emptyBucket(): AttemptBucket {
  return { failures: 0, lockedUntil: 0 };
}

function loadAttempts(value: unknown, nowMs: number): AttemptState {
  const record = value !== null && typeof value === "object" ? value as Partial<AttemptState> : {};
  const state: AttemptState = {
    windowStart: typeof record.windowStart === "number" ? record.windowStart : nowMs,
    pairingGlobal: bucket(record.pairingGlobal),
    authGlobal: bucket(record.authGlobal),
    pairingSources: buckets(record.pairingSources),
    authSources: buckets(record.authSources),
  };
  const locked = state.pairingGlobal.lockedUntil > nowMs || Object.values(state.pairingSources).some((item) => item.lockedUntil > nowMs);
  if (!locked && nowMs - state.windowStart >= PAIRING_TTL_MS) {
    state.windowStart = nowMs;
    state.pairingGlobal = emptyBucket();
    state.authGlobal = emptyBucket();
    state.pairingSources = {};
    state.authSources = {};
  }
  return state;
}

function bucket(value: unknown): AttemptBucket {
  const record = value !== null && typeof value === "object" ? value as Partial<AttemptBucket> : {};
  return {
    failures: typeof record.failures === "number" ? record.failures : 0,
    lockedUntil: typeof record.lockedUntil === "number" ? record.lockedUntil : 0,
  };
}

function buckets(value: unknown): Record<string, AttemptBucket> {
  if (value === null || typeof value !== "object") return {};
  const result: Record<string, AttemptBucket> = {};
  for (const [key, item] of Object.entries(value).slice(0, 32)) result[key] = bucket(item);
  return result;
}

function pairingLocked(state: AttemptState, source: string, nowMs: number): boolean {
  return state.pairingGlobal.lockedUntil > nowMs || (state.pairingSources[source]?.lockedUntil ?? 0) > nowMs;
}

function authLocked(state: AttemptState, source: string, nowMs: number): boolean {
  return state.authGlobal.lockedUntil > nowMs || (state.authSources[source]?.lockedUntil ?? 0) > nowMs;
}

function notePairingFailure(state: AttemptState, source: string, nowMs: number) {
  noteFailure(state.pairingSources, source, state.pairingGlobal, nowMs, PAIRING_SOURCE_LIMIT, PAIRING_GLOBAL_LIMIT);
}

function noteAuthFailure(state: AttemptState, source: string, nowMs: number) {
  noteFailure(state.authSources, source, state.authGlobal, nowMs, AUTH_SOURCE_LIMIT, AUTH_SOURCE_LIMIT);
}

function noteFailure(sources: Record<string, AttemptBucket>, source: string, global: AttemptBucket, nowMs: number, sourceLimit: number, globalLimit: number) {
  const current = sources[source] ?? emptyBucket();
  if (current.lockedUntil > nowMs || global.lockedUntil > nowMs) return;
  current.failures += 1;
  if (current.failures >= sourceLimit && current.lockedUntil <= nowMs) current.lockedUntil = nowMs + PAIRING_LOCKOUT_MS;
  sources[source] = current;
  global.failures += 1;
  if (global.failures >= globalLimit && global.lockedUntil <= nowMs) global.lockedUntil = nowMs + PAIRING_LOCKOUT_MS;
  const names = Object.keys(sources);
  if (names.length > 32) {
    const removable = names.find((name) => sources[name]?.lockedUntil ?? 0 <= nowMs);
    if (removable !== undefined) delete sources[removable];
  }
}

function clearPairingSource(state: AttemptState, source: string) {
  delete state.pairingSources[source];
}

const claimHolders = new Set<string>();

function readClaimLock(lockPath: string): { pid: number; token: string } | null {
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown; token?: unknown };
    if (typeof parsed.pid === "number" && typeof parsed.token === "string") return { pid: parsed.pid, token: parsed.token };
  } catch {
    return null;
  }
  return null;
}

function ownerAlive(lock: { pid: number; token: string }): boolean {
  if (lock.pid === process.pid) return claimHolders.has(lock.token);
  try {
    process.kill(lock.pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquireClaimLock(lockPath: string): { token: string } | null {
  const token = randomBytes(8).toString("hex");
  const body = JSON.stringify({ pid: process.pid, token });
  const created = () => {
    writeFileSync(lockPath, body, { flag: "wx" });
    claimHolders.add(token);
    return { token };
  };
  try {
    return created();
  } catch {
    const current = readClaimLock(lockPath);
    if (current !== null && ownerAlive(current)) return null;
    try {
      if (existsSync(lockPath)) unlinkSync(lockPath);
      return created();
    } catch {
      return null;
    }
  }
}

function releaseClaimLock(lockPath: string, token: string) {
  claimHolders.delete(token);
  const current = readClaimLock(lockPath);
  if (current !== null && current.token === token && existsSync(lockPath)) unlinkSync(lockPath);
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function same(actual: string, expected: string): boolean {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
