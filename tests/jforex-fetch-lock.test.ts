import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LOCK_RECORD_FILE,
  acquireFetchLock,
  markPublishing,
  releaseFetchLock,
  type LockRecord,
  type ProcessProbe,
} from "../src/jforex/fetchIsolation.js";
import { currentProcessIdentity, identifyProcess, terminateProcessTree, type ProcessIdentity } from "../src/jforex/processIdentity.js";

const TSX = resolve("node_modules/tsx/dist/cli.mjs");
const self: ProcessIdentity = { pid: 41, creationFileTime: "130000000000000041" };

describe("fetch lock ownership", () => {
  it("keeps the lock through publication and preserves a published segment owner", () => {
    const root = mkdtempSync(join(tmpdir(), "tradexa-lock-publish-"));
    const lockPath = join(root, "fetch.lock");
    const probe = probeFor(self);
    const held = acquireFetchLock(lockPath, self, probe);
    expect(held.ok).toBe(true);
    if (!held.ok) {
      return;
    }
    expect(markPublishing(lockPath, held.token)).toBe(true);
    const during = acquireFetchLock(lockPath, { pid: 42, creationFileTime: "130000000000000042" }, probe);
    expect(during.ok).toBe(false);
    if (!during.ok) {
      expect(during.reason).toBe("previous_child_alive");
    }
    expect(releaseFetchLock(lockPath, held.token, { pid: 99, creationFileTime: "130000000000000099" }, probe)).toBe(false);
    expect(readRecord(lockPath)?.token).toBe(held.token);
    expect(releaseFetchLock(lockPath, held.token, self, probe)).toBe(true);
    const after = acquireFetchLock(lockPath, self, probe);
    expect(after.ok).toBe(true);
    if (after.ok) {
      releaseFetchLock(lockPath, after.token, self, probe);
    }
  });

  it("does not reclaim a corrupt lock or a publication whose owner disappeared", () => {
    const root = mkdtempSync(join(tmpdir(), "tradexa-lock-corrupt-"));
    const corrupt = join(root, "corrupt.lock");
    mkdirSync(corrupt);
    writeFileSync(join(corrupt, LOCK_RECORD_FILE), "not-json");
    const probe = probeFor(self);
    const refused = acquireFetchLock(corrupt, self, probe);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.reason).toBe("lock_unverified");
    }
    expect(readFileSync(join(corrupt, LOCK_RECORD_FILE), "utf8")).toBe("not-json");

    const publishing = join(root, "publishing.lock");
    writeLock(publishing, {
      version: 1,
      token: randomUUID(),
      phase: "publishing",
      runner: { pid: 77, creationFileTime: "130000000000000077" },
      child: { pid: 78, creationFileTime: "130000000000000078" },
    });
    const blocked = acquireFetchLock(publishing, self, () => ({ state: "dead" }));
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.reason).toBe("lock_unverified");
    }
    expect(readRecord(publishing)?.phase).toBe("publishing");
  });

  it("treats a reused pid as a dead owner and refuses an unknown identity", () => {
    const root = mkdtempSync(join(tmpdir(), "tradexa-lock-reuse-"));
    const lockPath = join(root, "fetch.lock");
    const original = randomUUID();
    writeLock(lockPath, {
      version: 1,
      token: original,
      phase: "child_running",
      runner: { pid: 50, creationFileTime: "130000000000000050" },
      child: { pid: 51, creationFileTime: "130000000000000051" },
    });
    const reused: ProcessProbe = (pid) => {
      if (pid === 50) return { state: "alive", creationFileTime: "130000000000000999" };
      if (pid === 51) return { state: "alive", creationFileTime: "130000000000000998" };
      if (pid === self.pid) return { state: "alive", creationFileTime: self.creationFileTime };
      return { state: "unknown" };
    };
    const recovered = acquireFetchLock(lockPath, self, reused);
    expect(recovered.ok).toBe(true);
    if (recovered.ok) {
      expect(recovered.token).not.toBe(original);
      releaseFetchLock(lockPath, recovered.token, self, reused);
    }

    writeLock(lockPath, {
      version: 1,
      token: randomUUID(),
      phase: "child_running",
      runner: { pid: 60, creationFileTime: "130000000000000060" },
      child: { pid: 61, creationFileTime: "130000000000000061" },
    });
    const unknown: ProcessProbe = (pid) => pid === self.pid
      ? { state: "alive", creationFileTime: self.creationFileTime }
      : { state: "unknown" };
    const unverified = acquireFetchLock(lockPath, self, unknown);
    expect(unverified.ok).toBe(false);
    if (!unverified.ok) {
      expect(unverified.reason).toBe("lock_unverified");
    }
  });

  it("lets one of two processes recover a dead lock", async () => {
    const root = mkdtempSync(join(tmpdir(), "tradexa-lock-race-"));
    const lockPath = join(root, "fetch.lock");
    const sample = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    const samplePid = sample.pid ?? 0;
    const observed = identifyProcess(samplePid);
    expect(observed.state).toBe("alive");
    if (observed.state !== "alive") {
      return;
    }
    sample.kill("SIGKILL");
    await waitFor(samplePid, "dead");
    writeLock(lockPath, {
      version: 1,
      token: randomUUID(),
      phase: "child_running",
      runner: { pid: samplePid, creationFileTime: observed.creationFileTime },
      child: { pid: samplePid, creationFileTime: observed.creationFileTime },
    });
    const firstResult = join(root, "first.json");
    const secondResult = join(root, "second.json");
    const first = spawn(process.execPath, [TSX, "tests/helpers/fetch-lock-acquire.ts", lockPath, firstResult], { cwd: resolve(".") });
    const second = spawn(process.execPath, [TSX, "tests/helpers/fetch-lock-acquire.ts", lockPath, secondResult], { cwd: resolve(".") });
    const [firstCode, secondCode] = await Promise.all([exitCode(first), exitCode(second)]);
    expect(firstCode).toBe(0);
    expect(secondCode).toBe(0);
    const results = [JSON.parse(readFileSync(firstResult, "utf8")), JSON.parse(readFileSync(secondResult, "utf8"))];
    const winners = results.filter((result) => result.ok === true);
    expect(winners).toHaveLength(1);
    const loser = results.find((result) => result.ok !== true);
    expect(loser.reason === "previous_child_alive" || loser.reason === "lock_unavailable").toBe(true);
  }, 60_000);

  it("blocks a new fetch while an orphaned child remains after its parent exits", async () => {
    const root = mkdtempSync(join(tmpdir(), "tradexa-lock-orphan-"));
    const lockPath = join(root, "fetch.lock");
    const childPath = join(root, "child.json");
    const parent = spawnSync(process.execPath, [TSX, "tests/helpers/orphan-parent.ts", lockPath, childPath], {
      cwd: resolve("."),
      encoding: "utf8",
      timeout: 40_000,
    });
    expect(parent.status).toBe(0);
    const child = JSON.parse(readFileSync(childPath, "utf8")) as ProcessIdentity;
    try {
      const alive = identifyProcess(child.pid);
      expect(alive).toEqual({ state: "alive", creationFileTime: child.creationFileTime });
      const runner = currentProcessIdentity();
      expect(runner).not.toBeNull();
      if (runner === null) {
        return;
      }
      const second = acquireFetchLock(lockPath, runner);
      expect(second.ok).toBe(false);
      if (!second.ok) {
        expect(second.reason).toBe("previous_child_alive");
      }
    } finally {
      terminateProcessTree(child.pid);
    }
    const gone = await waitFor(child.pid, "dead");
    expect(gone.state === "dead" || (gone.state === "alive" && gone.creationFileTime !== child.creationFileTime)).toBe(true);
  }, 60_000);

  it("terminates a Windows process tree and confirms both processes are gone", async () => {
    const parent = spawn(process.execPath, ["-e", "const {spawn}=require('node:child_process'); const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); process.stdout.write(String(child.pid)); setInterval(()=>{},1000);"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const grandchildPid = Number(await readStdout(parent, 20_000));
    expect(Number.isInteger(grandchildPid)).toBe(true);
    expect(grandchildPid).toBeGreaterThan(0);
    const parentPid = parent.pid ?? 0;
    const parentIdentity = identifyProcess(parentPid);
    const childIdentity = identifyProcess(grandchildPid);
    expect(parentIdentity.state).toBe("alive");
    expect(childIdentity.state).toBe("alive");
    if (parentIdentity.state !== "alive") {
      return;
    }
    try {
      const killed = terminateProcessTree(parentPid);
      expect(killed.invoked).toBe(true);
      await exitCode(parent);
      const parentAfter = await waitFor(parentPid, "dead");
      const childAfter = await waitFor(grandchildPid, "dead");
      expect(parentAfter.state === "dead" || (parentAfter.state === "alive" && parentIdentity.state === "alive" && parentAfter.creationFileTime !== parentIdentity.creationFileTime)).toBe(true);
      expect(childAfter.state === "dead" || (childAfter.state === "alive" && childIdentity.state === "alive" && childAfter.creationFileTime !== childIdentity.creationFileTime)).toBe(true);
    } finally {
      terminateProcessTree(parentPid);
      terminateProcessTree(grandchildPid);
    }
  }, 60_000);
});

function probeFor(identity: ProcessIdentity): ProcessProbe {
  return (pid) => pid === identity.pid
    ? { state: "alive", creationFileTime: identity.creationFileTime }
    : { state: "dead" };
}

function writeLock(lockPath: string, record: LockRecord): void {
  mkdirSync(lockPath);
  writeFileSync(join(lockPath, LOCK_RECORD_FILE), `${JSON.stringify(record)}\n`);
}

function readRecord(lockPath: string): LockRecord | null {
  try {
    return JSON.parse(readFileSync(join(lockPath, LOCK_RECORD_FILE), "utf8")) as LockRecord;
  } catch {
    return null;
  }
}

function exitCode(child: ReturnType<typeof spawn>): Promise<number | null> {
  return new Promise((resolvePromise) => {
    child.once("exit", (code) => resolvePromise(code));
  });
}

async function readStdout(child: ReturnType<typeof spawn>, timeoutMs: number): Promise<string> {
  let text = "";
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    text += chunk;
  });
  const started = Date.now();
  while (text.length === 0 && Date.now() - started < timeoutMs) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  if (text.length === 0) {
    throw new Error("child_pid_missing");
  }
  return text.trim();
}

async function waitFor(pid: number, state: "dead" | "alive"): Promise<ReturnType<typeof identifyProcess>> {
  const started = Date.now();
  let observed = identifyProcess(pid);
  while (observed.state !== state && Date.now() - started < 15_000) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
    observed = identifyProcess(pid);
  }
  return observed;
}
