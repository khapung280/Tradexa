import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_STOP_TIMEOUT_MS,
  adaptJavaChild,
  createJforexDemoClient,
  type AdapterProcess,
} from "../src/jforex/demoClient.js";
import {
  identifyProcess,
  identifyProcessWithin,
  resolveJavaExecutable,
  terminateProcessTree,
  terminateProcessTreeWithin,
  type ProcessIdentity,
  type ProcessObservation,
} from "../src/jforex/processIdentity.js";

const ENABLED = {
  TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
  TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
  JFOREX_DEMO_USERNAME: "demo-user",
  JFOREX_DEMO_PASSWORD: "demo-secret",
};
const SOURCES = [resolve("tests/helpers/IdleProcess.java"), resolve("tests/helpers/StopReplyProcess.java")];
const NEVER = new Promise<ProcessObservation>(() => undefined);
const started: ProcessIdentity[] = [];
let classpath = "";
let jdk = "";

beforeAll(() => {
  classpath = mkdtempSync(join(tmpdir(), "tradexa-demo-stop-"));
  const compiled = spawnSync("javac", ["-d", classpath, ...SOURCES], { encoding: "utf8", windowsHide: true });
  expect(compiled.status).toBe(0);
  const resolved = resolveJavaExecutable();
  expect(resolved).not.toBeNull();
  jdk = resolved ?? "";
});

afterEach(async () => {
  for (const identity of started.splice(0)) {
    const observed = identifyProcess(identity.pid);
    if (observed.state === "alive" && observed.creationFileTime === identity.creationFileTime) {
      terminateProcessTree(identity.pid);
      await waitUntilGone(identity);
    }
  }
});

describe("DEMO adapter stop", () => {
  it("terminates a real JDK JVM and confirms its identity is gone, inside the deadline", async () => {
    const jvm = startJvm();
    const io = instrument(jvm.handle);
    const client = clientFor(io.handle);
    await expect(client.start()).resolves.toMatchObject({ ok: false, code: "timeout" });
    expect(identifyProcess(jvm.identity.pid)).toEqual({ state: "alive", creationFileTime: jvm.identity.creationFileTime });

    const began = performance.now();
    await expect(client.stop()).resolves.toBeUndefined();

    expect(performance.now() - began).toBeLessThan(DEFAULT_STOP_TIMEOUT_MS);
    expect(hasExited(jvm.child)).toBe(true);
    expect(isGone(identifyProcess(jvm.identity.pid), jvm.identity)).toBe(true);
    expect(javaPids()).toEqual([]);
    expect(io.kills()).toBe(1);
    expect(io.stopRequests()).toBe(1);
    await expect(client.getStatus()).resolves.toMatchObject({ connection: "stopped", code: "stopped" });
  }, 60_000);

  it("sends the stop request, gets its answer, then kills and confirms the JVM", async () => {
    const jvm = startJvm("StopReplyProcess");
    const order: string[] = [];
    jvm.handle.stdout.on("data", (chunk: Buffer | string) => {
      if (String(chunk).includes('"code":"stopped"')) {
        order.push("stop_answered");
      }
    });
    const io = instrument(jvm.handle, 0, () => order.push("handle_killed"));
    const client = clientFor(io.handle, { requestTimeoutMs: 5_000, startTimeoutMs: 300 });
    await expect(client.start()).resolves.toMatchObject({ ok: false, code: "timeout" });

    const began = performance.now();
    await expect(client.stop()).resolves.toBeUndefined();

    expect(performance.now() - began).toBeLessThan(5_000);
    expect(order).toEqual(["stop_answered", "handle_killed"]);
    expect(io.stopRequests()).toBe(1);
    expect(hasExited(jvm.child)).toBe(true);
    expect(isGone(identifyProcess(jvm.identity.pid), jvm.identity)).toBe(true);
    await expect(client.getStatus()).resolves.toMatchObject({ connection: "stopped", code: "stopped" });
  }, 60_000);

  it("does not resolve until the JVM exit has been seen and its identity checked", async () => {
    const jvm = startJvm();
    const io = instrument(jvm.handle, 1_500);
    const checks: string[] = [];
    let stopping = false;
    const client = clientFor(io.handle, {
      identifyProcess: (pid, timeoutMs) => {
        if (stopping) {
          checks.push(hasExited(jvm.child) ? "after_exit" : "before_exit");
        }
        return identifyProcessWithin(pid, timeoutMs);
      },
    });
    await client.start();

    let settled = false;
    stopping = true;
    const stopped = client.stop().then(() => {
      settled = true;
    });
    await sleep(700);
    expect(io.kills()).toBe(1);
    expect(settled).toBe(false);
    expect(identifyProcess(jvm.identity.pid)).toEqual({ state: "alive", creationFileTime: jvm.identity.creationFileTime });
    await sleep(0);
    expect(settled).toBe(false);

    await stopped;
    expect(hasExited(jvm.child)).toBe(true);
    expect(checks.length).toBeGreaterThan(0);
    expect(checks.every((entry) => entry === "after_exit")).toBe(true);
    expect(isGone(identifyProcess(jvm.identity.pid), jvm.identity)).toBe(true);
  }, 60_000);

  it("accepts repeated stop calls without touching the process again", async () => {
    const jvm = startJvm();
    const io = instrument(jvm.handle);
    const client = clientFor(io.handle);
    await client.start();
    await client.stop();
    await expect(client.stop()).resolves.toBeUndefined();
    await expect(client.stop()).resolves.toBeUndefined();
    expect(io.kills()).toBe(1);
    expect(io.stopRequests()).toBe(1);
    await expect(client.getStatus()).resolves.toMatchObject({ connection: "stopped", code: "stopped" });

    let spawns = 0;
    const idle = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => {
        spawns += 1;
        return io.handle;
      },
    });
    await expect(idle.stop()).resolves.toBeUndefined();
    await expect(idle.stop()).resolves.toBeUndefined();
    expect(spawns).toBe(0);
  }, 60_000);

  it("runs one shutdown for concurrent stop calls", async () => {
    const jvm = startJvm();
    const io = instrument(jvm.handle);
    let lookups = 0;
    let stopping = false;
    const client = clientFor(io.handle, {
      identifyProcess: (pid, timeoutMs) => {
        lookups += stopping ? 1 : 0;
        return identifyProcessWithin(pid, timeoutMs);
      },
    });
    await client.start();

    stopping = true;
    const results = await Promise.allSettled([client.stop(), client.stop(), client.stop()]);

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    expect(io.kills()).toBe(1);
    expect(io.stopRequests()).toBe(1);
    expect(lookups).toBeGreaterThan(0);
    expect(lookups).toBeLessThan(3);
    expect(hasExited(jvm.child)).toBe(true);
    expect(isGone(identifyProcess(jvm.identity.pid), jvm.identity)).toBe(true);
  }, 60_000);

  it("confirms a JVM that had already exited without killing anything", async () => {
    const jvm = startJvm();
    const io = instrument(jvm.handle);
    const checked: number[] = [];
    const killedByPid: number[] = [];
    const client = clientFor(io.handle, {
      identifyProcess: (pid, timeoutMs) => {
        checked.push(pid);
        return identifyProcessWithin(pid, timeoutMs);
      },
      terminateProcessTree: async (pid) => {
        killedByPid.push(pid);
      },
    });
    await client.start();
    checked.length = 0;
    jvm.child.kill();
    await exitOf(jvm.child);

    await expect(client.stop()).resolves.toBeUndefined();

    expect(io.kills()).toBe(0);
    expect(io.stopRequests()).toBe(0);
    expect(killedByPid).toEqual([]);
    expect(checked).toContain(jvm.identity.pid);
    expect(isGone(identifyProcess(jvm.identity.pid), jvm.identity)).toBe(true);
    await expect(client.getStatus()).resolves.toMatchObject({ connection: "stopped", code: "stopped" });
  }, 60_000);

  it("rejects with shutdown_timeout before the deadline when the process never exits", async () => {
    const jvm = startJvm();
    const stuck = inertDouble(jvm.identity.pid);
    const killedByPid: number[] = [];
    const client = clientFor(stuck.handle, {
      stopTimeoutMs: 8_000,
      terminateProcessTree: async (pid) => {
        killedByPid.push(pid);
      },
    });
    await client.start();

    const began = performance.now();
    await expect(client.stop()).rejects.toThrow("shutdown_timeout");
    const elapsed = performance.now() - began;

    expect(elapsed).toBeLessThan(8_000);
    expect(elapsed).toBeGreaterThan(5_000);
    expect(stuck.kills()).toBe(1);
    expect(killedByPid).toEqual([jvm.identity.pid]);
    const after = await client.getStatus();
    expect(after.code).toBe("shutdown_timeout");
    expect(after.connection).not.toBe("stopped");
    expect(identifyProcess(jvm.identity.pid)).toEqual({ state: "alive", creationFileTime: jvm.identity.creationFileTime });
  }, 60_000);

  it("rejects with shutdown_unverified when the identity cannot be checked", async () => {
    const jvm = startJvm();
    const killedByPid: number[] = [];
    let stopping = false;
    const client = clientFor(jvm.handle, {
      identifyProcess: (pid, timeoutMs) => (stopping ? Promise.resolve({ state: "unknown" }) : identifyProcessWithin(pid, timeoutMs)),
      terminateProcessTree: async (pid) => {
        killedByPid.push(pid);
      },
    });
    await client.start();
    stopping = true;

    await expect(client.stop()).rejects.toThrow("shutdown_unverified");

    expect(hasExited(jvm.child)).toBe(true);
    expect(killedByPid).toEqual([]);
    await expect(client.getStatus()).resolves.toMatchObject({ connection: "failed", code: "shutdown_unverified" });
    await expect(client.stop()).rejects.toThrow("shutdown_unverified");
    stopping = false;
    await expect(client.stop()).resolves.toBeUndefined();
    await expect(client.getStatus()).resolves.toMatchObject({ connection: "stopped", code: "stopped" });
  }, 60_000);

  it("cannot be held past the deadline by an identity lookup that hangs", async () => {
    const jvm = startJvm();
    let stopping = false;
    const client = clientFor(jvm.handle, {
      stopTimeoutMs: 2_000,
      identifyProcess: (pid, timeoutMs) => (stopping ? NEVER : identifyProcessWithin(pid, timeoutMs)),
    });
    await client.start();
    stopping = true;

    let began = performance.now();
    await expect(client.stop()).rejects.toThrow("shutdown_unverified");
    let elapsed = performance.now() - began;
    expect(elapsed).toBeGreaterThan(1_500);
    expect(elapsed).toBeLessThan(2_500);
    expect(hasExited(jvm.child)).toBe(true);
    await expect(client.getStatus()).resolves.toMatchObject({ connection: "failed", code: "shutdown_unverified" });

    const live = startJvm();
    const stuck = inertDouble(live.identity.pid);
    const killedByPid: number[] = [];
    let hang = false;
    const second = clientFor(stuck.handle, {
      stopTimeoutMs: 2_000,
      identifyProcess: (pid, timeoutMs) => (hang ? NEVER : identifyProcessWithin(pid, timeoutMs)),
      terminateProcessTree: async (pid) => {
        killedByPid.push(pid);
      },
    });
    await second.start();
    hang = true;

    began = performance.now();
    await expect(second.stop()).rejects.toThrow("shutdown_timeout");
    elapsed = performance.now() - began;
    expect(elapsed).toBeLessThan(2_500);
    expect(killedByPid).toEqual([]);
    expect(identifyProcess(live.identity.pid)).toEqual({ state: "alive", creationFileTime: live.identity.creationFileTime });
  }, 60_000);

  it("rejects when the real identity lookup cannot finish inside the deadline", async () => {
    const jvm = startJvm();
    const client = clientFor(jvm.handle, { stopTimeoutMs: 150 });
    await client.start();

    const began = performance.now();
    await expect(client.stop()).rejects.toThrow(/^shutdown_(unverified|timeout)$/);

    expect(performance.now() - began).toBeLessThan(1_000);
    const after = await client.getStatus();
    expect(after.connection).not.toBe("stopped");
    expect(after.code).toMatch(/^shutdown_(unverified|timeout)$/);
  }, 60_000);

  it("bounds the real lookup and the real tree kill by their timeouts", async () => {
    const began = performance.now();
    await expect(identifyProcessWithin(process.pid, 30)).resolves.toEqual({ state: "unknown" });
    await expect(identifyProcessWithin(process.pid, 0)).resolves.toEqual({ state: "unknown" });
    await expect(terminateProcessTreeWithin(process.pid, 0)).resolves.toEqual({ invoked: false, status: null });
    expect(performance.now() - began).toBeLessThan(1_000);

    await expect(identifyProcessWithin(process.pid, 20_000)).resolves.toEqual(identifyProcess(process.pid));
  }, 60_000);

  it("never terminates a different process that holds the recorded pid", async () => {
    const original = startJvm();
    original.child.kill();
    await exitOf(original.child);
    await waitUntilGone(original.identity);
    const other = startJvm();
    expect(other.identity.creationFileTime).not.toBe(original.identity.creationFileTime);

    const stale = inertDouble(other.identity.pid);
    const killedByPid: number[] = [];
    let launching = true;
    const client = clientFor(stale.handle, {
      stopTimeoutMs: 8_000,
      identifyProcess: (pid, timeoutMs) => (
        launching
          ? Promise.resolve({ state: "alive", creationFileTime: original.identity.creationFileTime })
          : identifyProcessWithin(pid, timeoutMs)
      ),
      terminateProcessTree: (pid, timeoutMs) => {
        killedByPid.push(pid);
        return terminateProcessTreeWithin(pid, timeoutMs);
      },
    });
    await client.start();
    launching = false;

    await expect(client.stop()).rejects.toThrow("shutdown_timeout");

    expect(killedByPid).toEqual([]);
    expect(identifyProcess(other.identity.pid)).toEqual({ state: "alive", creationFileTime: other.identity.creationFileTime });
    expect(hasExited(other.child)).toBe(false);
  }, 60_000);

  it("kills the tree by pid when the handle kill fails and the creation time still matches", async () => {
    const jvm = startJvm();
    const io = instrument(jvm.handle, null);
    const killedByPid: number[] = [];
    const client = clientFor(io.handle, {
      terminateProcessTree: (pid, timeoutMs) => {
        killedByPid.push(pid);
        return terminateProcessTreeWithin(pid, timeoutMs);
      },
    });
    await client.start();

    const began = performance.now();
    await expect(client.stop()).resolves.toBeUndefined();

    expect(performance.now() - began).toBeLessThan(DEFAULT_STOP_TIMEOUT_MS);
    expect(io.kills()).toBe(1);
    expect(killedByPid).toEqual([jvm.identity.pid]);
    expect(hasExited(jvm.child)).toBe(true);
    expect(isGone(identifyProcess(jvm.identity.pid), jvm.identity)).toBe(true);
  }, 60_000);
});

function clientFor(handle: AdapterProcess, extra: Partial<Parameters<typeof createJforexDemoClient>[0]> = {}) {
  return createJforexDemoClient({
    env: ENABLED,
    spawnProcess: () => handle,
    requestTimeoutMs: 300,
    ...extra,
  });
}

/** A real helper JVM started with the JDK executable and wrapped the way the adapter wraps its own. */
function startJvm(mainClass = "IdleProcess"): { child: ChildProcessWithoutNullStreams; handle: AdapterProcess; identity: ProcessIdentity } {
  const child = spawn(jdk, ["-cp", classpath, mainClass], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const handle = adaptJavaChild(child);
  const observed = identifyProcess(child.pid ?? 0);
  if (handle.pid === undefined || observed.state !== "alive") {
    child.kill();
    throw new Error("helper_jvm_not_identified");
  }
  expect(handle.pid).toBe(child.pid);
  const identity = { pid: handle.pid, creationFileTime: observed.creationFileTime };
  started.push(identity);
  return { child, handle, identity };
}

/** Counts kills and stop requests. killDelayMs null swallows the kill; a number delays it. */
function instrument(inner: AdapterProcess, killDelayMs: number | null = 0, onKill: () => void = () => undefined) {
  let kills = 0;
  let stopRequests = 0;
  const handle: AdapterProcess = {
    ...inner,
    stdin: {
      write(chunk: string) {
        if (chunk.includes('"op":"stop"')) {
          stopRequests += 1;
        }
        inner.stdin.write(chunk);
      },
    },
    kill() {
      kills += 1;
      onKill();
      if (killDelayMs === null) {
        return;
      }
      if (killDelayMs === 0) {
        inner.kill();
        return;
      }
      setTimeout(() => inner.kill(), killDelayMs);
    },
  };
  return { handle, kills: () => kills, stopRequests: () => stopRequests };
}

/** A handle with a real pid whose kill does nothing and whose exit event never fires. */
function inertDouble(pid: number) {
  let kills = 0;
  const handle: AdapterProcess = {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill() {
      kills += 1;
    },
    onExit() {
      // Never exits.
    },
    pid,
  };
  return { handle, kills: () => kills };
}

function hasExited(child: ChildProcessWithoutNullStreams): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function isGone(observed: ProcessObservation, identity: ProcessIdentity): boolean {
  return observed.state === "dead" || (observed.state === "alive" && observed.creationFileTime !== identity.creationFileTime);
}

function javaPids(): number[] {
  const result = spawnSync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" | Where-Object { $_.CommandLine -like '*${classpath}*' } | ForEach-Object { $_.ProcessId }`,
  ], { encoding: "utf8", windowsHide: true });
  return (result.stdout ?? "").split(/\s+/).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0);
}

function exitOf(child: ChildProcessWithoutNullStreams): Promise<void> {
  return new Promise((done) => {
    if (hasExited(child)) {
      done();
      return;
    }
    child.once("exit", () => done());
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

async function waitUntilGone(identity: ProcessIdentity): Promise<ProcessObservation> {
  const begun = Date.now();
  let observed = identifyProcess(identity.pid);
  while (!isGone(observed, identity) && Date.now() - begun < 15_000) {
    await sleep(300);
    observed = identifyProcess(identity.pid);
  }
  return observed;
}
