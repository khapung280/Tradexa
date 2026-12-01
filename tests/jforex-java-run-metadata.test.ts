import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CONNECT_TIMEOUT_MS, childEnvironment } from "../src/jforex/demoProtocol.js";
import { FetchGate, HARD_PROCESS_DEADLINE_MS, SHUTDOWN_WAIT_MS, superviseChild, type IsolatedChild } from "../src/jforex/fetchIsolation.js";
import {
  JAVA_OVERALL_BUDGET_MS,
  connectTimeoutSelection,
  deadlineCoordination,
  javaExecutableIdentity,
  javaRunMetadata,
} from "../src/jforex/javaRunMetadata.js";

const FETCH_SOURCE = resolve("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/HistoricalM1Fetch.java");
const CONFIG_SOURCE = resolve("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/DemoConfig.java");
const SECRETS = {
  JFOREX_DEMO_USERNAME: "demo-user-secret",
  JFOREX_DEMO_PASSWORD: "pw-secret-value",
  TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
  TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
};

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tradexa-java-run-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("connect timeout passed to Java", () => {
  it("uses the default when no override is set", () => {
    expect(connectTimeoutSelection({})).toEqual({ timeoutMs: 30_000, source: "default" });
    expect(connectTimeoutSelection({ TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "   " })).toEqual({ timeoutMs: 30_000, source: "default" });
  });

  it("uses a valid override exactly as DemoConfig parses it", () => {
    expect(connectTimeoutSelection({ TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "90000" })).toEqual({ timeoutMs: 90_000, source: "environment" });
    expect(connectTimeoutSelection({ TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: " 45000 " })).toEqual({ timeoutMs: 45_000, source: "environment" });
    expect(connectTimeoutSelection({ TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "+45000" })).toEqual({ timeoutMs: 45_000, source: "environment" });
  });

  it("reports an override Java rejects as invalid and falls back to the default", () => {
    for (const raw of ["0", "-5", "abc", "90000ms", "1.5", "1e5", "9223372036854775808"]) {
      expect(connectTimeoutSelection({ TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: raw }), raw).toEqual({ timeoutMs: 30_000, source: "environment_invalid" });
    }
  });

  it("reads the value from the environment Java actually receives", () => {
    const child = childEnvironment({ ...SECRETS, TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "90000" });
    expect(connectTimeoutSelection(child)).toEqual({ timeoutMs: 90_000, source: "environment" });
    expect(connectTimeoutSelection(childEnvironment({ ...SECRETS, TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "" }))).toEqual({ timeoutMs: 30_000, source: "default" });
  });

  it("mirrors the Java default and overall budget", () => {
    const config = readFileSync(CONFIG_SOURCE, "utf8");
    const fetch = readFileSync(FETCH_SOURCE, "utf8");
    expect(/DEFAULT_CONNECT_TIMEOUT_MS = ([\d_]+)L;/.exec(config)?.[1]?.replaceAll("_", "")).toBe(String(DEFAULT_CONNECT_TIMEOUT_MS));
    expect(/OVERALL_BUDGET_MS = ([\d_]+)L;/.exec(fetch)?.[1]?.replaceAll("_", "")).toBe(String(JAVA_OVERALL_BUDGET_MS));
  });
});

describe("Node and Java deadline coordination", () => {
  it("keeps every connect wait inside the Java budget, and the Java budget before the Node kill point", () => {
    for (const timeoutMs of [30_000, 90_000, 170_000, 1_000_000_000]) {
      const plan = deadlineCoordination(timeoutMs);
      expect(plan.connectWaitMaxMs).toBe(Math.min(timeoutMs, JAVA_OVERALL_BUDGET_MS));
      expect(plan.connectWaitMaxMs).toBeLessThanOrEqual(plan.javaOverallBudgetMs);
      expect(plan.javaOverallBudgetMs).toBeLessThan(plan.nodeKillAfterMs);
      expect(plan.nodeKillAfterMs).toBeLessThan(plan.nodeHardDeadlineMs);
    }
    expect(deadlineCoordination(30_000)).toEqual({
      connectWaitMaxMs: 30_000,
      javaOverallBudgetMs: 170_000,
      nodeKillAfterMs: 175_000,
      nodeHardDeadlineMs: 180_000,
      javaMarginBeforeKillMs: 5_000,
    });
  });

  it("lets a Java child that stops at its own budget exit without a Node kill", async () => {
    let now = 0;
    const child = scriptedChild(() => now);
    const javaStartupMs = 2_000;
    const result = await superviseChild({
      start: () => child,
      gate: new FetchGate(),
      deadlineMs: HARD_PROCESS_DEADLINE_MS,
      shutdownWaitMs: SHUTDOWN_WAIT_MS,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
        if (now >= javaStartupMs + JAVA_OVERALL_BUDGET_MS) {
          child.exit(1);
        }
      },
    });
    expect(result).toMatchObject({ started: true, exited: true, code: 1, terminated: false, reason: null });
    expect(child.kills).toBe(0);
    expect(now).toBeLessThan(HARD_PROCESS_DEADLINE_MS - SHUTDOWN_WAIT_MS);
  });

  it("kills a Java child that outlives its budget at the Node kill point", async () => {
    let now = 0;
    const child = scriptedChild(() => now);
    const result = await superviseChild({
      start: () => child,
      gate: new FetchGate(),
      deadlineMs: HARD_PROCESS_DEADLINE_MS,
      shutdownWaitMs: SHUTDOWN_WAIT_MS,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
        if (child.kills > 0) {
          child.exit(null);
        }
      },
    });
    expect(result).toMatchObject({ exited: true, terminated: true, reason: "overall_fetch_timeout" });
    expect(child.killedAtMs).toBe(HARD_PROCESS_DEADLINE_MS - SHUTDOWN_WAIT_MS);
    expect(child.killedAtMs).toBeGreaterThan(JAVA_OVERALL_BUDGET_MS);
  });
});

describe("Java run metadata", () => {
  it("identifies the Java executable by path, size, and SHA-256", () => {
    const path = join(root, "java.exe");
    const bytes = Buffer.from("not a real jvm");
    writeFileSync(path, bytes);
    expect(javaExecutableIdentity(path)).toEqual({
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sizeBytes: bytes.length,
    });
    expect(javaExecutableIdentity(join(root, "missing.exe"))).toEqual({ path: join(root, "missing.exe"), sha256: null, sizeBytes: null });
  });

  it("records spawn and exit times, exit code, and the timeout without any environment value", () => {
    const env = childEnvironment({ ...SECRETS, TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "90000" });
    const metadata = javaRunMetadata({
      executable: { path: "C:\\jdk\\bin\\java.exe", sha256: "a".repeat(64), sizeBytes: 10 },
      spawnedAtMs: Date.UTC(2026, 10, 28, 3, 34, 34, 500),
      exitedAtMs: Date.UTC(2026, 10, 28, 3, 35, 18, 200),
      exitCode: 1,
      exitSignal: null,
      timeout: connectTimeoutSelection(env),
    });
    expect(metadata).toEqual({
      executable: { path: "C:\\jdk\\bin\\java.exe", sha256: "a".repeat(64), sizeBytes: 10 },
      spawnedAtMs: Date.UTC(2026, 10, 28, 3, 34, 34, 500),
      spawnedAt: "2026-11-28T03:34:34.500Z",
      exitedAtMs: Date.UTC(2026, 10, 28, 3, 35, 18, 200),
      exitedAt: "2026-11-28T03:35:18.200Z",
      runMs: 43_700,
      exitCode: 1,
      exitSignal: null,
      connectTimeoutMs: 90_000,
      connectTimeoutSource: "environment",
      deadlines: deadlineCoordination(90_000),
    });
    const text = JSON.stringify(metadata);
    expect(text).not.toContain(SECRETS.JFOREX_DEMO_USERNAME);
    expect(text).not.toContain(SECRETS.JFOREX_DEMO_PASSWORD);
    expect(text).not.toContain("JFOREX_DEMO");
    expect(text).not.toContain("TRADEXA_JFOREX");
  });

  it("never echoes a rejected override and keeps unknown times null", () => {
    const metadata = javaRunMetadata({
      executable: { path: "C:\\jdk\\bin\\java.exe", sha256: null, sizeBytes: null },
      spawnedAtMs: null,
      exitedAtMs: null,
      exitCode: null,
      exitSignal: "SIGKILL",
      timeout: connectTimeoutSelection({ TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "pw-secret-value" }),
    });
    expect(metadata.connectTimeoutMs).toBe(30_000);
    expect(metadata.connectTimeoutSource).toBe("environment_invalid");
    expect(metadata.spawnedAt).toBeNull();
    expect(metadata.exitedAt).toBeNull();
    expect(metadata.runMs).toBeNull();
    expect(JSON.stringify(metadata)).not.toContain("pw-secret-value");
  });
});

type ScriptedChild = IsolatedChild & { kills: number; killedAtMs: number | null; exit(code: number | null): void };

function scriptedChild(clock: () => number): ScriptedChild {
  let listener: ((code: number | null, signal: NodeJS.Signals | null) => void) | undefined;
  let exited = false;
  const child: ScriptedChild = {
    pid: undefined,
    kills: 0,
    killedAtMs: null,
    kill() {
      child.kills += 1;
      child.killedAtMs ??= clock();
      return true;
    },
    once(_event, next) {
      listener = next;
      return this;
    },
    exit(code) {
      if (!exited) {
        exited = true;
        listener?.(code, code === null ? "SIGKILL" : null);
      }
    },
  };
  return child;
}
