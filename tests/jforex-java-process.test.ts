import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  LOCK_RECORD_FILE,
  acquireFetchLock,
  recordChildProcess,
  type LockRecord,
} from "../src/jforex/fetchIsolation.js";
import {
  currentProcessIdentity,
  durableJavaIdentity,
  identifyProcess,
  resolveJavaExecutable,
  terminateProcessTree,
  type ProcessIdentity,
} from "../src/jforex/processIdentity.js";

const TSX = resolve("node_modules/tsx/dist/cli.mjs");
const SOURCE = resolve("tests/helpers/IdleProcess.java");
const spawned: ProcessIdentity[] = [];
let classpath = "";
let javaExecutable = "";

beforeAll(() => {
  classpath = mkdtempSync(join(tmpdir(), "tradexa-idle-java-"));
  const compiled = spawnSync("javac", ["-d", classpath, SOURCE], { encoding: "utf8", windowsHide: true });
  expect(compiled.status).toBe(0);
  const resolved = resolveJavaExecutable();
  expect(resolved).not.toBeNull();
  if (resolved === null) {
    return;
  }
  expect(resolved.toLowerCase().includes("javapath")).toBe(false);
  javaExecutable = resolved;
});

afterEach(async () => {
  for (const identity of spawned.splice(0)) {
    const observed = identifyProcess(identity.pid);
    if (observed.state !== "alive" || observed.creationFileTime !== identity.creationFileTime) {
      continue;
    }
    terminateProcessTree(identity.pid);
    const gone = await waitUntilChanged(identity);
    if (gone.state === "alive" && gone.creationFileTime === identity.creationFileTime) {
      throw new Error(`test java ${identity.pid} was still alive after termination`);
    }
  }
  for (const pid of classpathJavaPids()) {
    terminateProcessTree(pid);
  }
});

describe("actual java process isolation", () => {
  it("spawns the JDK java.exe and records that process, not the javapath shim", () => {
    const child = startIdle();
    const durable = durableJavaIdentity(child.pid ?? 0);
    expect(durable).not.toBeNull();
    expect(durable?.pid).toBe(child.pid);
    expect(identifyProcess(child.pid ?? 0)).toEqual(
      durable === null ? { state: "dead" } : { state: "alive", creationFileTime: durable.creationFileTime },
    );
  }, 60_000);

  it("leaves the JDK JVM alive when only the javapath shim handle is killed", async () => {
    const shim = spawn("java", ["-cp", classpath, "IdleProcess"], { stdio: "ignore", windowsHide: true });
    const durable = await waitForDurableChild(shim.pid ?? 0);
    expect(durable.pid).not.toBe(shim.pid);
    spawned.push(durable);
    shim.kill();
    await exitOf(shim);
    expect(identifyProcess(durable.pid)).toEqual({ state: "alive", creationFileTime: durable.creationFileTime });
    const killed = terminateProcessTree(durable.pid);
    expect(killed.invoked).toBe(true);
    const gone = await waitUntilChanged(durable);
    expect(gone.state === "dead" || (gone.state === "alive" && gone.creationFileTime !== durable.creationFileTime)).toBe(true);
  }, 60_000);

  it("records a java.exe identity, terminates that tree, and confirms the identity is gone", async () => {
    const child = startIdle();
    const observed = identifyProcess(child.pid ?? 0);
    expect(observed.state).toBe("alive");
    if (observed.state !== "alive" || child.pid === undefined) {
      return;
    }
    const identity = { pid: child.pid, creationFileTime: observed.creationFileTime };
    const root = mkdtempSync(join(tmpdir(), "tradexa-java-lock-"));
    const lockPath = join(root, "fetch.lock");
    const runner = requireRunner();
    const lock = acquireFetchLock(lockPath, runner);
    expect(lock.ok).toBe(true);
    if (!lock.ok) {
      return;
    }
    expect(recordChildProcess(lockPath, lock.token, identity)).toBe(true);
    expect(readRecord(lockPath)?.child).toEqual(identity);
    const killed = terminateProcessTree(identity.pid);
    expect(killed.invoked).toBe(true);
    await exitOf(child);
    const gone = await waitUntilChanged(identity);
    expect(gone.state === "dead" || (gone.state === "alive" && gone.creationFileTime !== identity.creationFileTime)).toBe(true);
  }, 60_000);

  it("reaps a non-detached java.exe when its Node parent exits", async () => {
    const identity = await exitParent("record", false);
    const alive = identifyProcess(identity.pid);
    const survived = alive.state === "alive" && alive.creationFileTime === identity.creationFileTime;
    expect(survived).toBe(false);
    expect(classpathJavaPids()).toEqual([]);
    const second = acquireFetchLock(identity.lockPath, requireRunner());
    expect(second.ok).toBe(true);
  }, 60_000);

  it("refuses a second fetch while a detached java.exe is still alive", async () => {
    const identity = await exitParent("record", true);
    const alive = identifyProcess(identity.pid);
    expect(alive).toEqual({ state: "alive", creationFileTime: identity.creationFileTime });
    const second = acquireFetchLock(identity.lockPath, requireRunner());
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.reason).toBe("previous_child_alive");
    }
  }, 60_000);

  it("leaves the lock non-reclaimable when java starts before its identity is recorded", async () => {
    const identity = await exitParent("norecord", false);
    expect(identity.recorded).toBe(false);
    expect(readRecord(identity.lockPath)?.child).toBeNull();
    expect(readRecord(identity.lockPath)?.phase).toBe("starting");
    const second = acquireFetchLock(identity.lockPath, requireRunner());
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.reason).toBe("lock_unverified");
    }
    expect(readRecord(identity.lockPath)?.child).toBeNull();
    const alive = identifyProcess(identity.pid);
    expect(alive.state === "alive" && alive.creationFileTime === identity.creationFileTime).toBe(false);
    expect(classpathJavaPids()).toEqual([]);
  }, 60_000);

  it("does not treat another live process at a reused pid as the original java process", async () => {
    const first = startIdle();
    const original = identifyProcess(first.pid ?? 0);
    expect(original.state).toBe("alive");
    if (original.state !== "alive" || first.pid === undefined) {
      return;
    }
    const originalIdentity = { pid: first.pid, creationFileTime: original.creationFileTime };
    terminateProcessTree(originalIdentity.pid);
    await exitOf(first);
    await waitUntilChanged(originalIdentity);
    const secondProcess = startIdle();
    const replacement = identifyProcess(secondProcess.pid ?? 0);
    expect(replacement.state).toBe("alive");
    if (replacement.state !== "alive" || secondProcess.pid === undefined) {
      return;
    }
    expect(replacement.creationFileTime).not.toBe(original.creationFileTime);
    const root = mkdtempSync(join(tmpdir(), "tradexa-java-reuse-"));
    const lockPath = join(root, "fetch.lock");
    writeRecord(lockPath, {
      version: 1,
      token: randomUUID(),
      phase: "child_running",
      runner: originalIdentity,
      child: { pid: secondProcess.pid, creationFileTime: original.creationFileTime },
    });
    const runner = requireRunner();
    const result = acquireFetchLock(lockPath, runner);
    expect(result.ok).toBe(true);
    expect(identifyProcess(secondProcess.pid)).toEqual(replacement);
  }, 60_000);

  it("fails closed when the child identity cannot be verified", async () => {
    const child = startIdle();
    const observed = identifyProcess(child.pid ?? 0);
    expect(observed.state).toBe("alive");
    if (observed.state !== "alive" || child.pid === undefined) {
      return;
    }
    const root = mkdtempSync(join(tmpdir(), "tradexa-java-unknown-"));
    const lockPath = join(root, "fetch.lock");
    writeRecord(lockPath, {
      version: 1,
      token: randomUUID(),
      phase: "child_running",
      runner: { pid: child.pid, creationFileTime: "130000000000000001" },
      child: { pid: child.pid, creationFileTime: observed.creationFileTime },
    });
    const runner = requireRunner();
    const unknown = acquireFetchLock(lockPath, runner, () => ({ state: "unknown" }));
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.reason).toBe("lock_unverified");
    }
    expect(readRecord(lockPath)?.child?.creationFileTime).toBe(observed.creationFileTime);
    expect(identifyProcess(child.pid)).toEqual(observed);
  }, 60_000);
});

async function exitParent(mode: "record" | "norecord", detached: boolean): Promise<ProcessIdentity & { recorded: boolean; lockPath: string }> {
  const root = mkdtempSync(join(tmpdir(), "tradexa-java-parent-"));
  const lockPath = join(root, "fetch.lock");
  const reportPath = join(root, "child.json");
  const parent = spawnSync(process.execPath, [
    TSX,
    "tests/helpers/java-lock-parent.ts",
    lockPath,
    reportPath,
    javaExecutable,
    classpath,
    mode,
    detached ? "detached" : "attached",
  ], {
    cwd: resolve("."),
    encoding: "utf8",
    timeout: 40_000,
  });
  expect(parent.status).toBe(0);
  const identity = JSON.parse(readFileSync(reportPath, "utf8")) as ProcessIdentity & { recorded: boolean };
  spawned.push({ pid: identity.pid, creationFileTime: identity.creationFileTime });
  return { ...identity, lockPath };
}

function startIdle(): ChildProcess {
  const child = spawn(javaExecutable, ["-cp", classpath, "IdleProcess"], { stdio: "ignore", windowsHide: true });
  if (child.pid !== undefined) {
    const durable = durableJavaIdentity(child.pid);
    if (durable !== null) {
      spawned.push(durable);
    }
  }
  return child;
}

async function waitForDurableChild(spawnedPid: number): Promise<ProcessIdentity> {
  const started = Date.now();
  let durable = durableJavaIdentity(spawnedPid);
  while ((durable === null || durable.pid === spawnedPid) && Date.now() - started < 8_000) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 200));
    durable = durableJavaIdentity(spawnedPid);
  }
  if (durable === null || durable.pid === spawnedPid) {
    throw new Error("jdk_child_not_visible");
  }
  return durable;
}

function classpathJavaPids(): number[] {
  if (classpath.length === 0) {
    return [];
  }
  const result = spawnSync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" | Where-Object { $_.CommandLine -like '*${classpath}*' } | ForEach-Object { $_.ProcessId }`,
  ], { encoding: "utf8", windowsHide: true });
  return (result.stdout ?? "").split(/\s+/).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0);
}

function requireRunner(): ProcessIdentity {
  const runner = currentProcessIdentity();
  expect(runner).not.toBeNull();
  if (runner === null) {
    throw new Error("runner_identity_unverified");
  }
  return runner;
}

function readRecord(lockPath: string): LockRecord | null {
  return JSON.parse(readFileSync(join(lockPath, LOCK_RECORD_FILE), "utf8")) as LockRecord;
}

function writeRecord(lockPath: string, record: LockRecord): void {
  mkdirSync(lockPath);
  writeFileSync(join(lockPath, LOCK_RECORD_FILE), `${JSON.stringify(record)}\n`);
}

function exitOf(child: ChildProcess): Promise<void> {
  return new Promise((resolvePromise) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolvePromise();
      return;
    }
    child.once("exit", () => resolvePromise());
  });
}

async function waitUntilChanged(identity: ProcessIdentity): Promise<ReturnType<typeof identifyProcess>> {
  const started = Date.now();
  let observed = identifyProcess(identity.pid);
  while (
    observed.state === "alive"
    && observed.creationFileTime === identity.creationFileTime
    && Date.now() - started < 15_000
  ) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
    observed = identifyProcess(identity.pid);
  }
  return observed;
}
