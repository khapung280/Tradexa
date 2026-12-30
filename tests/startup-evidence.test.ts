import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { createJforexDemoClient, type AdapterProcess } from "../src/jforex/demoClient.ts";
import { runAuthorizedDemoCollection } from "../src/jforex/demoCollectionRun.ts";
import { runDemoCollectionSupervisor } from "../src/jforex/demoCollectionSupervisor.ts";
import {
  classifyStartupFailure,
  collectionExitRecord,
  formatNepalTime,
  openStartupLogs,
  STARTUP_LOG_LIMIT_BYTES,
  STDOUT_LOG_NAME,
  STDERR_LOG_NAME,
  type StartupReport,
} from "../src/jforex/startupEvidence.ts";

const PASSWORD = "demo-secret-value";
const USERNAME = "demo-user";
const ACCOUNT = "ab".repeat(32);
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-startup-"));
  tempDirs.push(dir);
  return dir;
}

function authorized(runId: string): NodeJS.ProcessEnv {
  return {
    TRADEXA_DEMO_COLLECTION_AUTHORIZED: "true",
    TRADEXA_DEMO_COLLECTION_RUN_ID: runId,
    TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
    TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
    JFOREX_DEMO_USERNAME: USERNAME,
    JFOREX_DEMO_PASSWORD: PASSWORD,
  };
}

function harness() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let text = "";
  const exits: Array<(code: number | null) => void> = [];
  stdin.setEncoding("utf8");
  stdin.on("data", (chunk: string) => {
    text += chunk;
  });
  const process: AdapterProcess = {
    stdin,
    stdout,
    stderr,
    kill() {
      for (const listener of exits) listener(0);
    },
    onExit(listener) {
      exits.push(listener);
    },
  };
  return {
    process,
    stderr,
    crash(code = 1) {
      for (const listener of exits) listener(code);
    },
    reply(message: Record<string, unknown>) {
      stdout.write(`${JSON.stringify(message)}\n`);
    },
    requests() {
      return text.trim().split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line) as { id?: string; op?: string });
    },
  };
}

async function waitFor(check: () => boolean): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 2_000) {
      throw new Error("timed out waiting for the adapter request");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function exitOf(directory: string, runId: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(directory, runId, "exit.json"), "utf8")) as Record<string, unknown>;
}

describe("startup failure classification", () => {
  it("formats Nepal Time from the same instant as UTC", () => {
    expect(formatNepalTime(new Date("2026-12-05T07:51:02.234Z"))).toBe("2026-12-05 13:36:02.234 NPT");
  });

  it("does not treat a missing connection as a broker rejection", () => {
    expect(classifyStartupFailure({
      ok: false,
      code: "disconnect",
      connection: "disconnected",
      responseReceived: true,
      processLaunched: true,
      javaProcessExitCode: null,
      exitedDuringStart: false,
    })).toBe("BROKER_START_FAILURE_UNKNOWN");
    expect(classifyStartupFailure({
      ok: false,
      code: "timeout",
      connection: "connecting",
      responseReceived: false,
      processLaunched: true,
      javaProcessExitCode: null,
      exitedDuringStart: false,
    })).toBe("BROKER_START_FAILURE_UNKNOWN");
    expect(classifyStartupFailure({
      ok: false,
      code: "timeout",
      connection: "failed",
      responseReceived: true,
      processLaunched: true,
      javaProcessExitCode: null,
      exitedDuringStart: false,
    })).toBe("BROKER_CONNECTION_TIMEOUT");
    expect(classifyStartupFailure({
      ok: false,
      code: "authentication_failed",
      connection: "failed",
      responseReceived: true,
      processLaunched: true,
      javaProcessExitCode: null,
      exitedDuringStart: false,
    })).toBe("BROKER_AUTHENTICATION_FAILURE");
    expect(classifyStartupFailure({
      ok: false,
      code: "connection_failed",
      connection: "failed",
      responseReceived: true,
      processLaunched: true,
      javaProcessExitCode: null,
      exitedDuringStart: false,
      exceptionMessage: "Account locked. Error: 823",
    })).toBe("BROKER_ACCOUNT_STATUS_REJECTED");
    expect(classifyStartupFailure({
      ok: false,
      code: "connection_failed",
      connection: "failed",
      responseReceived: true,
      processLaunched: true,
      javaProcessExitCode: null,
      exitedDuringStart: false,
      exceptionMessage: "AuthServerResponse responseCode=823",
    })).toBe("BROKER_ACCOUNT_STATUS_REJECTED");
    expect(classifyStartupFailure({
      ok: false,
      code: "connection_failed",
      connection: "failed",
      responseReceived: true,
      processLaunched: true,
      javaProcessExitCode: null,
      exitedDuringStart: false,
      exceptionMessage: "Account is expired",
    })).toBe("BROKER_START_FAILURE_UNKNOWN");
    expect(classifyStartupFailure({
      ok: false,
      code: "connection_failed",
      connection: "failed",
      responseReceived: true,
      processLaunched: true,
      javaProcessExitCode: null,
      exitedDuringStart: false,
      exceptionMessage: "connection reset",
    })).toBe("BROKER_START_FAILURE_UNKNOWN");
    expect(classifyStartupFailure({
      ok: false,
      code: "adapter_not_built",
      connection: "failed",
      responseReceived: false,
      processLaunched: false,
      javaProcessExitCode: null,
      exitedDuringStart: false,
    })).toBe("JAVA_LAUNCH_FAILED");
    expect(classifyStartupFailure({
      ok: false,
      code: "crashed",
      connection: "crashed",
      responseReceived: false,
      processLaunched: true,
      javaProcessExitCode: 1,
      exitedDuringStart: true,
    })).toBe("ADAPTER_EXITED_EARLY");
    expect(classifyStartupFailure({
      ok: true,
      code: "connected",
      connection: "connected",
      responseReceived: true,
      processLaunched: true,
      javaProcessExitCode: null,
      exitedDuringStart: false,
    })).toBeNull();
  });

  it("keeps the old exit fields and records an account-identification failure separately", () => {
    const at = new Date("2026-12-05T07:53:05.461Z");
    const report = {
      processLaunched: true,
      responseReceived: true,
      observedCode: "connected",
      observedConnection: "connected",
      adapterCode: "connected",
      adapterConnection: "connected",
      exceptionClass: null,
      exceptionMessage: `rejected ${PASSWORD}`,
      javaProcessExitCode: null,
      exitedDuringStart: false,
      javaPid: 42,
      startupPhase: "connected:connected",
      lastCompletedPhase: "connected",
      phases: ["connecting:connecting", "connected:connected"],
      timeoutSource: null,
      startTimeoutMs: 110_000,
      startupDurationMs: 20,
      stdoutName: "java-stdout.jsonl",
      stderrName: "java-stderr.jsonl",
      logStatus: "open" as const,
      logTruncated: false,
    } satisfies StartupReport;
    const record = collectionExitRecord({
      reason: "identity_rejected",
      code: 3,
      at,
      runId: "run-identity",
      jnlp: "http://platform.dukascopy.com/demo_3/jforex_3.jnlp",
      connectTimeoutMs: 30_000,
      connectTimeoutSource: "default",
      accountFingerprintMasked: null,
      secrets: [USERNAME, PASSWORD],
      report,
    });
    expect(record.reason).toBe("identity_rejected");
    expect(record.code).toBe(3);
    expect(record.accountFingerprintMasked).toBeNull();
    expect(record.ordersEnabled).toBe(false);
    expect(record.startupCategory).toBe("DEMO_ACCOUNT_IDENTIFICATION_FAILED");
    expect(record.accountIdentified).toBe(false);
    expect(record.exceptionMessage).toBe("rejected [redacted]");
    expect(JSON.stringify(record)).not.toContain(PASSWORD);
    expect(JSON.stringify(record)).not.toContain(USERNAME);
    expect(JSON.stringify(record)).not.toContain(ACCOUNT);
  });
});

describe("startup logs", () => {
  it("bounds each stream and does not append to an existing file", () => {
    const directory = root();
    const historical = join(directory, STDOUT_LOG_NAME);
    writeFileSync(historical, "historical-run\n");
    const refused = openStartupLogs(directory, "later-run", [PASSWORD]);
    expect(refused.status).toBe("log_exists");
    expect(readFileSync(historical, "utf8")).toBe("historical-run\n");

    const firstDir = root();
    const secondDir = root();
    const first = openStartupLogs(firstDir, "run-a", [PASSWORD, USERNAME]);
    const second = openStartupLogs(secondDir, "run-b", [PASSWORD]);
    expect(first.status).toBe("open");
    expect(second.status).toBe("open");
    first.stderr?.append(`failure ${PASSWORD} for ${USERNAME}`);
    second.stderr?.append("other-run");
    const chunk = "x".repeat(3_000);
    let writes = 0;
    while (writes < 40 && first.stdout?.truncated !== true) {
      first.stdout?.append(chunk);
      writes += 1;
    }
    expect(first.stdout?.truncated).toBe(true);
    const stdoutPath = join(firstDir, STDOUT_LOG_NAME);
    const stderrPath = join(firstDir, STDERR_LOG_NAME);
    expect(statSync(stdoutPath).size).toBeLessThanOrEqual(STARTUP_LOG_LIMIT_BYTES);
    expect(readFileSync(stdoutPath, "utf8")).toContain("[truncated]");
    const stderr = readFileSync(stderrPath, "utf8");
    expect(stderr).toContain("run-a");
    expect(stderr).toContain("NPT");
    expect(stderr).toContain("[redacted]");
    expect(stderr).not.toContain(PASSWORD);
    expect(stderr).not.toContain(USERNAME);
    expect(stderr).not.toContain("other-run");
    expect(readFileSync(join(secondDir, STDERR_LOG_NAME), "utf8")).toContain("run-b");
    expect(readFileSync(join(secondDir, STDERR_LOG_NAME), "utf8")).not.toContain("run-a");
  });
});

describe("collector startup evidence", () => {
  async function collect(runId: string, options: {
    respond?: (id: string, reply: (message: Record<string, unknown>) => void) => void;
    crash?: boolean;
    throwOnSpawn?: Error;
    stderr?: string;
  }): Promise<{ directory: string; code: number }> {
    const directory = root();
    const io = harness();
    let stopPump = false;
    const pump = (async () => {
      const seen = new Set<string>();
      while (!stopPump) {
        for (const request of io.requests()) {
          if (request.id === undefined || seen.has(request.id)) continue;
          seen.add(request.id);
          if (request.op === "start" && options.respond !== undefined) {
            options.respond(request.id, io.reply);
          } else if (request.op === "stop") {
            io.reply({ v: 1, kind: "response", id: request.id, ok: true, code: "stopped", connection: "stopped" });
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    })();
    try {
      const pending = runAuthorizedDemoCollection({
        env: authorized(runId),
        outputRoot: directory,
        storePath: join(directory, "store.jsonl"),
        maxPolls: 1,
        sleep: async () => undefined,
        log() {
          return undefined;
        },
        startClient: (_env, paths) => {
          const client = createJforexDemoClient({
            env: authorized(runId),
            diagnosticDirectory: paths.runDirectory,
            runId,
            spawnProcess: () => {
              if (options.throwOnSpawn !== undefined) throw options.throwOnSpawn;
              return io.process;
            },
            requestTimeoutMs: 40,
            startTimeoutMs: 80,
            stopTimeoutMs: 300,
          });
          return Promise.resolve(client);
        },
      });
      if (options.crash === true) {
        await waitFor(() => io.requests().some((request) => request.op === "start"));
        io.crash(7);
      }
      if (options.stderr !== undefined) {
        await waitFor(() => io.requests().some((request) => request.op === "start"));
        io.stderr.write(options.stderr);
      }
      const code = await pending;
      return { directory, code };
    } finally {
      stopPump = true;
      await pump;
    }
  }

  it("records a connected start without a failure category", async () => {
    const { directory, code } = await collect("run-connected", {
      respond(id, reply) {
        reply({ v: 1, kind: "event", eventId: "e1", name: "status", connection: "connecting", code: "connecting" });
        reply({ v: 1, kind: "event", eventId: "e2", name: "status", connection: "connected", code: "connected", accountType: "DEMO", global: false });
        reply({ v: 1, kind: "response", id, ok: true, code: "connected", connection: "connected" });
      },
    });
    // The account request is answered by a second pass. Reply from the pump is start-only,
    // so answer account and status here by reading the exit after the runner finishes.
    expect(code).toBe(0);
    const exit = exitOf(directory, "run-connected");
    expect(exit.reason).toBe("poll_limit");
    expect(exit.startupCategory).toBeNull();
    expect(exit.lastCompletedPhase).toBe("connected");
    expect(exit.accountIdentified).toBe(false);
    expect(exit.ordersEnabled).toBe(false);
    expect(JSON.stringify(exit)).not.toContain(PASSWORD);
  });

  it("preserves an adapter disconnect without calling it a rejection", async () => {
    const { directory, code } = await collect("run-disconnected", {
      respond(id, reply) {
        reply({ v: 1, kind: "event", eventId: "e1", name: "status", connection: "connecting", code: "connecting" });
        reply({
          v: 1,
          kind: "response",
          id,
          ok: false,
          code: "disconnect",
          connection: "disconnected",
        });
      },
    });
    expect(code).toBe(3);
    const exit = exitOf(directory, "run-disconnected");
    expect(exit.reason).toBe("start_failed");
    expect(exit.code).toBe(3);
    expect(exit.accountFingerprintMasked).toBeNull();
    expect(exit.accountIdentified).toBe(false);
    expect(exit.observedCode).toBe("disconnect");
    expect(exit.adapterCode).toBe("disconnect");
    expect(exit.adapterConnection).toBe("disconnected");
    expect(exit.startupCategory).toBe("BROKER_START_FAILURE_UNKNOWN");
    expect(exit.lastCompletedPhase).toBe("connecting");
    expect(exit.responseReceived).toBe(true);
    expect(exit.exceptionClass).toBeNull();
    expect(exit.exceptionMessage).toBeNull();
    const evidence = readFileSync(join(directory, "run-disconnected", "startup-evidence.json"), "utf8");
    expect(evidence).toContain("start_failed");
    expect(evidence).not.toContain(PASSWORD);
  });

  it("records a Java launch failure before a process exists", async () => {
    const { directory, code } = await collect("run-launch", { throwOnSpawn: new Error("adapter_not_built") });
    expect(code).toBe(3);
    const exit = exitOf(directory, "run-launch");
    expect(exit.reason).toBe("start_failed");
    expect(exit.startupCategory).toBe("JAVA_LAUNCH_FAILED");
    expect(exit.observedCode).toBe("adapter_not_built");
    expect(exit.responseReceived).toBe(false);
    expect(exit.javaPid).toBeNull();
    expect(exit.javaProcessExitCode).toBeNull();
    expect(exit.diagnosticLogs).toBeNull();
  });

  it("records an adapter timeout separately from a missing response", async () => {
    const timed = await collect("run-timeout", {
      respond(id, reply) {
        reply({ v: 1, kind: "response", id, ok: false, code: "timeout", connection: "failed" });
      },
    });
    const timeoutExit = exitOf(timed.directory, "run-timeout");
    expect(timeoutExit.startupCategory).toBe("BROKER_CONNECTION_TIMEOUT");
    expect(timeoutExit.adapterCode).toBe("timeout");
    expect(timeoutExit.timeoutSource).toBe("adapter");
    expect(timeoutExit.responseReceived).toBe(true);

    const missing = await collect("run-missing", {});
    const missingExit = exitOf(missing.directory, "run-missing");
    expect(missingExit.reason).toBe("start_failed");
    expect(missingExit.startupCategory).toBe("BROKER_START_FAILURE_UNKNOWN");
    expect(missingExit.observedCode).toBe("timeout");
    expect(missingExit.adapterCode).toBeNull();
    expect(missingExit.responseReceived).toBe(false);
    expect(missingExit.timeoutSource).toBe("node");
    expect(missingExit.exceptionClass).toBeNull();
  });

  it("keeps an authentication code and redacts the exception text", async () => {
    const { directory } = await collect("run-auth", {
      respond(id, reply) {
        reply({ v: 1, kind: "event", eventId: "e1", name: "status", connection: "connecting", code: "connecting" });
        reply({
          v: 1,
          kind: "event",
          eventId: "e2",
          name: "status",
          connection: "failed",
          code: "authentication_failed",
          exceptionClass: "JFAuthenticationException",
          exceptionMessage: `login ${USERNAME} ${PASSWORD}`,
        });
        reply({
          v: 1,
          kind: "response",
          id,
          ok: false,
          code: "authentication_failed",
          connection: "failed",
          exceptionClass: "JFAuthenticationException",
          exceptionMessage: `login ${USERNAME} ${PASSWORD}`,
        });
      },
      stderr: `stderr ${PASSWORD}\n`,
    });
    const exit = exitOf(directory, "run-auth");
    expect(exit.startupCategory).toBe("BROKER_AUTHENTICATION_FAILURE");
    expect(exit.adapterCode).toBe("authentication_failed");
    expect(exit.exceptionClass).toBe("JFAuthenticationException");
    expect(exit.exceptionMessage).toBe("login [redacted] [redacted]");
    expect(exit.reason).toBe("start_failed");
    expect(exit.lastCompletedPhase).toBe("connecting");
    const stderr = readFileSync(join(directory, "run-auth", "java-stderr.jsonl"), "utf8");
    const stdout = readFileSync(join(directory, "run-auth", "java-stdout.jsonl"), "utf8");
    expect(stderr).toContain("[redacted]");
    expect(stderr).not.toContain(PASSWORD);
    expect(stdout).not.toContain(PASSWORD);
    expect(stdout).not.toContain(USERNAME);
    expect(JSON.stringify(exit)).not.toContain(PASSWORD);
    expect(stdout).toContain("run-auth");
    expect(stdout).toContain("NPT");
  });

  it("classifies broker error 823 without retrying or naming a remedy", async () => {
    const { directory, code } = await collect("run-823", {
      respond(id, reply) {
        reply({ v: 1, kind: "event", eventId: "e1", name: "status", connection: "connecting", code: "connecting" });
        reply({
          v: 1,
          kind: "response",
          id,
          ok: false,
          code: "connection_failed",
          connection: "failed",
          exceptionClass: "JFException",
          exceptionMessage: "Account locked. Error: 823",
        });
      },
    });
    expect(code).toBe(3);
    const exit = exitOf(directory, "run-823");
    expect(exit.reason).toBe("BROKER_ACCOUNT_STATUS_REJECTED");
    expect(exit.startupCategory).toBe("BROKER_ACCOUNT_STATUS_REJECTED");
    expect(exit.observedCode).toBe("connection_failed");
    expect(exit.adapterCode).toBe("connection_failed");
    expect(exit.exceptionClass).toBe("JFException");
    expect(exit.exceptionMessage).toBe("Account locked. Error: 823");
    expect(exit.accountFingerprintMasked).toBeNull();
    expect(exit.ordersEnabled).toBe(false);
  });

  it("records an early process exit and its exit code", async () => {
    const { directory, code } = await collect("run-early", { crash: true });
    expect(code).toBe(3);
    const exit = exitOf(directory, "run-early");
    expect(exit.reason).toBe("start_failed");
    expect(exit.startupCategory).toBe("ADAPTER_EXITED_EARLY");
    expect(exit.observedCode).toBe("crashed");
    expect(exit.javaProcessExitCode).toBe(7);
    expect(exit.responseReceived).toBe(false);
    expect(exit.adapterCode).toBeNull();
    const stderr = readFileSync(join(directory, "run-early", "java-stderr.jsonl"), "utf8");
    expect(stderr).toContain("\"event\":\"process_exit\"");
    expect(stderr).toContain("\"exitCode\":7");
  });

  it("keeps start_failed when a test double does not supply adapter detail", async () => {
    const directory = root();
    const code = await runAuthorizedDemoCollection({
      env: authorized("run-compat"),
      outputRoot: directory,
      storePath: join(directory, "store.jsonl"),
      log() {
        return undefined;
      },
      startClient: async () => ({
        async start() {
          return { ok: false, connection: "failed", code: "connection_failed" };
        },
        async stop() {
          return undefined;
        },
        async getStatus() {
          return { connection: "failed" };
        },
        async getAccountSnapshot() {
          return null;
        },
        observedBars() {
          return { hourly: 0, fourHour: 0 };
        },
        sessionDiagnostics() {
          return { h1Callbacks: 0, h4Callbacks: 0, h1Accepted: 0, h4Accepted: 0, lastRejection: null };
        },
        evaluateObservedSignal() {
          return { verdict: "NO VALID SIGNAL", reason: "missing_bars" };
        },
      }),
    });
    expect(code).toBe(3);
    const exit = exitOf(directory, "run-compat");
    expect(exit.reason).toBe("start_failed");
    expect(exit.code).toBe(3);
    expect(exit.accountFingerprintMasked).toBeNull();
    expect(exit.ordersEnabled).toBe(false);
    expect(exit.observedCode).toBe("connection_failed");
    expect(exit.startupCategory).toBe("BROKER_START_FAILURE_UNKNOWN");
    expect(JSON.stringify(exit)).not.toContain(PASSWORD);
  });
});

describe("supervisor hold", () => {
  it("refuses a startup while the hold flag is active and does not spawn", async () => {
    const directory = root();
    let spawned = false;
    const result = await runDemoCollectionSupervisor({
      outputRoot: directory,
      storePath: join(directory, "store.jsonl"),
      env: authorized("not-used"),
      holdActive: true,
      collectors: () => [],
      probe: () => ({ state: "dead" }),
      spawn: () => {
        spawned = true;
        throw new Error("spawned");
      },
      log() {
        return undefined;
      },
      sleep: async () => undefined,
      now: () => Date.now(),
    });
    expect(spawned).toBe(false);
    expect(result.alert).toBe("supervisor_hold_active");
    expect(result.ordersEnabled).toBe(false);
    expect(result.liveTradingEnabled).toBe(false);
    expect(readFileSync("src/jforex/startupEvidence.ts", "utf8")).not.toContain("unlink");
    expect(readFileSync("scripts/demo-collection-supervisor.ts", "utf8")).toContain("--clear-hold");
  });
});
