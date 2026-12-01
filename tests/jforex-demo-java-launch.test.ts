import { spawn, spawnSync, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  adaptJavaChild,
  adapterLaunchCommand,
  createJforexDemoClient,
  spawnJava,
  type AdapterProcess,
} from "../src/jforex/demoClient.js";
import {
  durableJavaIdentity,
  identifyProcess,
  identifyProcessWithin,
  resolveJavaExecutable,
  terminateProcessTree,
  verifiedJdkExecutable,
  type ProcessIdentity,
  type ProcessObservation,
} from "../src/jforex/processIdentity.js";

const ENABLED = {
  TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
  TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
  JFOREX_DEMO_USERNAME: "demo-user",
  JFOREX_DEMO_PASSWORD: "demo-secret",
};
const SOURCE = resolve("tests/helpers/IdleProcess.java");
const spawned: ProcessIdentity[] = [];
let scratch = "";
let idleClasspath = "";

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), "tradexa-demo-launch-"));
  idleClasspath = mkdtempSync(join(tmpdir(), "tradexa-demo-idle-"));
  const compiled = spawnSync("javac", ["-d", idleClasspath, SOURCE], { encoding: "utf8", windowsHide: true });
  expect(compiled.status).toBe(0);
});

afterEach(async () => {
  for (const identity of spawned.splice(0)) {
    const observed = identifyProcess(identity.pid);
    if (observed.state === "alive" && observed.creationFileTime === identity.creationFileTime) {
      terminateProcessTree(identity.pid);
      await waitUntilGone(identity);
    }
  }
});

describe("DEMO adapter java launch", () => {
  it("selects java.home's java.exe and keeps the adapter arguments", () => {
    const command = adapterLaunchCommand();
    expect(command.executable).toBe(resolveJavaExecutable());
    expect(isAbsolute(command.executable)).toBe(true);
    expect(statSync(command.executable).isFile()).toBe(true);
    const settings = spawnSync(command.executable, ["-XshowSettings:properties", "-version"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
    });
    const home = /^[ \t]*java\.home[ \t]*=[ \t]*(.+)$/m.exec(`${settings.stdout}\n${settings.stderr}`)?.[1]?.trim();
    expect(home).toBeDefined();
    expect(command.executable.toLowerCase()).toBe(join(home ?? "", "bin", "java.exe").toLowerCase());

    const classes = resolve("services/dukascopy-demo-adapter/target/classes");
    const dependencies = readFileSync(resolve("services/dukascopy-demo-adapter/target/classpath.txt"), "utf8").trim();
    expect(command.args).toEqual([
      "--add-exports", "java.base/sun.net.www.protocol.http=ALL-UNNAMED",
      "--add-exports", "java.base/sun.net.www.protocol.https=ALL-UNNAMED",
      "-cp",
      `${classes}${delimiter}${dependencies}`,
      "com.tradexa.jforexdemo.DemoAdapterMain",
    ]);
  }, 60_000);

  it("does not select the javapath shim, even when the resolver returns it", () => {
    const command = adapterLaunchCommand();
    expect(command.executable.toLowerCase().split(/[\\/]+/)).not.toContain("javapath");

    const fakeShim = join(scratch, "Oracle", "Java", "javapath", "java.exe");
    const fakeShimBin = join(scratch, "Oracle", "Java", "javapath", "bin", "java.exe");
    mkdirSync(join(scratch, "Oracle", "Java", "javapath", "bin"), { recursive: true });
    writeFileSync(fakeShim, "");
    writeFileSync(fakeShimBin, "");
    const shims = [fakeShim, fakeShimBin, ...pathJava().filter((path) => /[\\/]javapath[\\/]/i.test(path))];
    for (const shim of shims) {
      expect(statSync(shim).isFile()).toBe(true);
      expect(verifiedJdkExecutable(shim)).toBeNull();
      expect(command.executable.toLowerCase()).not.toBe(shim.toLowerCase());
      expect(() => adapterLaunchCommand(() => shim)).toThrow("java_executable_unverified");
      expect(() => spawnJava({}, () => shim)).toThrow("java_executable_unverified");
    }
  }, 60_000);

  it("fails safely when the JDK executable is missing or invalid", () => {
    const directory = join(scratch, "as-directory", "bin", "java.exe");
    mkdirSync(directory, { recursive: true });
    const wrongName = join(scratch, "wrong-name", "bin", "javaw.exe");
    mkdirSync(join(scratch, "wrong-name", "bin"), { recursive: true });
    writeFileSync(wrongName, "");
    const notInBin = join(scratch, "not-in-bin", "java.exe");
    mkdirSync(join(scratch, "not-in-bin"), { recursive: true });
    writeFileSync(notInBin, "");
    const invalid: Array<string | null> = [
      null,
      "",
      "java",
      "java.exe",
      join("bin", "java.exe"),
      join(scratch, "missing-jdk", "bin", "java.exe"),
      directory,
      wrongName,
      notInBin,
    ];
    for (const candidate of invalid) {
      expect(verifiedJdkExecutable(candidate)).toBeNull();
      expect(() => adapterLaunchCommand(() => candidate)).toThrow("java_executable_unverified");
      expect(() => spawnJava({}, () => candidate)).toThrow("java_executable_unverified");
    }
  });

  it("reports an unresolved JDK through the client without starting a process", async () => {
    let attempts = 0;
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: (env) => {
        attempts += 1;
        return spawnJava(env, () => null);
      },
    });
    await expect(client.start()).resolves.toEqual({ ok: false, code: "java_executable_unverified", connection: "failed" });
    expect(attempts).toBe(1);
    await expect(client.getStatus()).resolves.toMatchObject({ connection: "failed", code: "java_executable_unverified" });
    await expect(client.getAccountSnapshot()).resolves.toBeNull();
    await expect(client.subscribeQuotes(() => undefined)).resolves.toMatchObject({ ok: false, code: "demo_identity_required" });

    const other = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => {
        throw new Error("spawn EPERM");
      },
    });
    await expect(other.start()).resolves.toEqual({ ok: false, code: "process_failed", connection: "failed" });
    const unbuilt = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => {
        throw new Error("adapter_not_built");
      },
    });
    await expect(unbuilt.start()).resolves.toEqual({ ok: false, code: "adapter_not_built", connection: "failed" });
  });

  it("kills the JVM itself when the adapter's process handle is killed", async () => {
    const executable = adapterLaunchCommand().executable;
    const child = spawn(executable, ["-cp", idleClasspath, "IdleProcess"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    expect(child.pid).toBeDefined();
    const jvm = durableJavaIdentity(child.pid ?? 0);
    expect(jvm).not.toBeNull();
    if (jvm === null) {
      return;
    }
    spawned.push(jvm);
    expect(jvm.pid).toBe(child.pid);
    child.kill();
    await exitOf(child);
    const after = await waitUntilGone(jvm);
    expect(after.state === "alive" && after.creationFileTime === jvm.creationFileTime).toBe(false);
    expect(idleJvmPids()).toEqual([]);
  }, 60_000);
});

describe("DEMO adapter launch identity", () => {
  it("refuses to start when the creation time cannot be read, and leaves no JVM running", async () => {
    const answers: ProcessObservation[] = [{ state: "unknown" }, { state: "dead" }];
    for (const answer of answers) {
      const jvm = startIdle();
      const sent: string[] = [];
      const killedByPid: number[] = [];
      const handle: AdapterProcess = { ...jvm.handle, stdin: { write: (chunk) => sent.push(chunk) } };
      const client = createJforexDemoClient({
        env: ENABLED,
        spawnProcess: () => handle,
        requestTimeoutMs: 300,
        identifyProcess: async () => answer,
        terminateProcessTree: async (pid) => {
          killedByPid.push(pid);
        },
      });

      await expect(client.start()).resolves.toEqual({ ok: false, code: "process_identity_unverified", connection: "failed" });

      expect(sent).toEqual([]);
      expect(killedByPid).toEqual([]);
      expect(hasExited(jvm.child)).toBe(true);
      expect(isGone(identifyProcess(jvm.identity.pid), jvm.identity)).toBe(true);
      await expect(client.getStatus()).resolves.toMatchObject({ connection: "failed", code: "process_identity_unverified" });
      await expect(client.getAccountSnapshot()).resolves.toBeNull();
      await expect(client.subscribeQuotes(() => undefined)).resolves.toMatchObject({ ok: false, code: "demo_identity_required" });
      await expect(client.stop()).resolves.toBeUndefined();
    }
    expect(idleJvmPids()).toEqual([]);
  }, 60_000);

  it("refuses a launch whose identity lookup hangs, within the launch budget", async () => {
    const jvm = startIdle();
    const sent: string[] = [];
    const handle: AdapterProcess = { ...jvm.handle, stdin: { write: (chunk) => sent.push(chunk) } };
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => handle,
      requestTimeoutMs: 300,
      launchIdentityTimeoutMs: 400,
      identifyProcess: () => new Promise<ProcessObservation>(() => undefined),
    });

    const began = performance.now();
    await expect(client.start()).resolves.toEqual({ ok: false, code: "process_identity_unverified", connection: "failed" });

    expect(performance.now() - began).toBeLessThan(3_000);
    expect(sent).toEqual([]);
    expect(hasExited(jvm.child)).toBe(true);
    expect(isGone(identifyProcess(jvm.identity.pid), jvm.identity)).toBe(true);
    expect(idleJvmPids()).toEqual([]);
  }, 60_000);

  it("sends nothing to the JVM until its pid and creation time are verified", async () => {
    const jvm = startIdle();
    const order: string[] = [];
    const seen: ProcessObservation[] = [];
    const handle: AdapterProcess = {
      ...jvm.handle,
      stdin: {
        write: (chunk) => {
          order.push(chunk.includes('"op":"start"') ? "start_sent" : "other_sent");
          jvm.handle.stdin.write(chunk);
        },
      },
    };
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => handle,
      requestTimeoutMs: 300,
      identifyProcess: async (pid, timeoutMs) => {
        const observed = await identifyProcessWithin(pid, timeoutMs);
        if (order.length === 0) {
          seen.push(observed);
          order.push("identified");
        }
        return observed;
      },
    });

    const starting = client.start();
    expect(order).toEqual([]);
    await expect(starting).resolves.toMatchObject({ ok: false, code: "timeout" });

    expect(order).toEqual(["identified", "start_sent"]);
    expect(seen).toEqual([{ state: "alive", creationFileTime: jvm.identity.creationFileTime }]);
    await expect(client.stop()).resolves.toBeUndefined();
    expect(hasExited(jvm.child)).toBe(true);
    expect(isGone(identifyProcess(jvm.identity.pid), jvm.identity)).toBe(true);
  }, 60_000);

  it("keeps the crash result for a JVM that exits before it is identified", async () => {
    const child = spawn(adapterLaunchCommand().executable, ["-cp", idleClasspath, "NoSuchClass"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const sent: string[] = [];
    const handle: AdapterProcess = { ...adaptJavaChild(child), stdin: { write: (chunk) => sent.push(chunk) } };
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => handle,
      requestTimeoutMs: 300,
      identifyProcess: async () => {
        await exitOf(child);
        await new Promise((done) => setTimeout(done, 50));
        return { state: "dead" };
      },
    });

    await expect(client.start()).resolves.toEqual({ ok: false, code: "crashed", connection: "crashed" });

    expect(sent).toEqual([]);
    await expect(client.getStatus()).resolves.toMatchObject({ connection: "crashed", code: "crashed" });
    await expect(client.stop()).resolves.toBeUndefined();
  }, 60_000);

  it("keeps tracking an unidentified process it could not kill, and never kills it by pid", async () => {
    const jvm = startIdle();
    const killedByPid: number[] = [];
    let handleKills = 0;
    let spawns = 0;
    const stuck: AdapterProcess = {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill() {
        handleKills += 1;
      },
      onExit() {
        // Never exits.
      },
      pid: jvm.identity.pid,
    };
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => {
        spawns += 1;
        return stuck;
      },
      requestTimeoutMs: 300,
      stopTimeoutMs: 1_000,
      identifyProcess: async () => ({ state: "unknown" }),
      terminateProcessTree: async (pid) => {
        killedByPid.push(pid);
      },
    });

    await expect(client.start()).resolves.toEqual({ ok: false, code: "process_identity_unverified", connection: "failed" });
    await expect(client.start()).resolves.toEqual({ ok: false, code: "process_identity_unverified", connection: "failed" });
    expect(spawns).toBe(1);
    expect(handleKills).toBe(1);

    await expect(client.stop()).rejects.toThrow("shutdown_timeout");
    expect(handleKills).toBe(2);
    expect(killedByPid).toEqual([]);
    expect(identifyProcess(jvm.identity.pid)).toEqual({ state: "alive", creationFileTime: jvm.identity.creationFileTime });
    expect(hasExited(jvm.child)).toBe(false);
  }, 60_000);
});

/** A real idle JVM started with the JDK executable and wrapped the way the adapter wraps its own. */
function startIdle(): { child: ChildProcessWithoutNullStreams; handle: AdapterProcess; identity: ProcessIdentity } {
  const child = spawn(adapterLaunchCommand().executable, ["-cp", idleClasspath, "IdleProcess"], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const handle = adaptJavaChild(child);
  const observed = identifyProcess(child.pid ?? 0);
  if (handle.pid === undefined || observed.state !== "alive") {
    child.kill();
    throw new Error("idle_jvm_not_identified");
  }
  const identity = { pid: handle.pid, creationFileTime: observed.creationFileTime };
  spawned.push(identity);
  return { child, handle, identity };
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function isGone(observed: ProcessObservation, identity: ProcessIdentity): boolean {
  return observed.state === "dead" || (observed.state === "alive" && observed.creationFileTime !== identity.creationFileTime);
}

function pathJava(): string[] {
  const found = spawnSync("where.exe", ["java"], { encoding: "utf8", windowsHide: true });
  return (found.stdout ?? "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
}

function idleJvmPids(): number[] {
  const result = spawnSync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" | Where-Object { $_.CommandLine -like '*${idleClasspath}*' } | ForEach-Object { $_.ProcessId }`,
  ], { encoding: "utf8", windowsHide: true });
  return (result.stdout ?? "").split(/\s+/).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0);
}

function exitOf(child: ChildProcess): Promise<void> {
  return new Promise((done) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      done();
      return;
    }
    child.once("exit", () => done());
  });
}

async function waitUntilGone(identity: ProcessIdentity): Promise<ReturnType<typeof identifyProcess>> {
  const started = Date.now();
  let observed = identifyProcess(identity.pid);
  while (
    observed.state === "alive"
    && observed.creationFileTime === identity.creationFileTime
    && Date.now() - started < 15_000
  ) {
    await new Promise((done) => setTimeout(done, 300));
    observed = identifyProcess(identity.pid);
  }
  return observed;
}
