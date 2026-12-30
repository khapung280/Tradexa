import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendDemoCandle, type DemoCandleDraft } from "../src/jforex/demoCandleStore.ts";
import {
  acquireCollectorLock,
  parseCollectorSightings,
  collectionResumeAllowed,
  decideCollectionRecovery,
  releaseCollectorLock,
  runDemoCollectionSupervisor,
  supervisorProcessEnvironment,
  type SpawnCollection,
  type SupervisorRunHandle,
} from "../src/jforex/demoCollectionSupervisor.ts";
import type { ProcessObservation } from "../src/jforex/processIdentity.ts";
import type { LiveCandle } from "../src/jforex/liveCandles.ts";

const ACCOUNT = "ab".repeat(32);
const PASSWORD = "demo-secret-value";
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 3, 3, 0, 0);
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-supervisor-"));
  tempDirs.push(dir);
  return dir;
}

function env(): NodeJS.ProcessEnv {
  return {
    TRADEXA_DEMO_COLLECTION_AUTHORIZED: "true",
    TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
    TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
    JFOREX_DEMO_USERNAME: "demo-user",
    JFOREX_DEMO_PASSWORD: PASSWORD,
    JFOREX_PASSWORD: "legacy-secret",
    JFOREX_LIVE_PASSWORD: "live-secret",
  };
}

function candle(timeMs: number): LiveCandle {
  return { timeMs, open: 1.1, high: 1.101, low: 1.099, close: 1.1, volume: 1 };
}

function draft(bar: LiveCandle, period: "H1" | "H4" = "H1"): DemoCandleDraft {
  return {
    period,
    timeMs: bar.timeMs,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    origin: period === "H1" ? "on_bar" : "bar_feed",
    accountFingerprint: ACCOUNT,
    acceptedAtMs: NOW,
  };
}

function writeCorrupt(path: string): void {
  writeFileSync(path, "{");
}

function alive(pid: number): ProcessObservation {
  return pid === process.pid ? { state: "alive", creationFileTime: "100" } : { state: "dead" };
}

function scripted(results: { reason: string; code: number | null }[]): { spawn: SpawnCollection; calls: { runId: string; env: NodeJS.ProcessEnv }[] } {
  const calls: { runId: string; env: NodeJS.ProcessEnv }[] = [];
  const spawn: SpawnCollection = (request) => {
    calls.push({ runId: request.runId, env: request.env });
    const next = results.shift() ?? { reason: "operator_stop", code: 0 };
    let release = (): void => undefined;
    const stopped = new Promise<void>((resolve) => {
      release = resolve;
    });
    const handle: SupervisorRunHandle = {
      pid: 4242,
      poll: () => ({ exited: true, code: next.code, reason: next.reason }),
      heartbeatAtMs: () => null,
      requestStop: () => release(),
      stopped: () => {
        release();
        return stopped;
      },
    };
    return handle;
  };
  return { spawn, calls };
}

describe("collector process sightings", () => {
  it("reads pid and command separated by a pipe", () => {
    const rows = parseCollectorSightings("33648|node scripts/demo-collection-20261130.ts\n23680|java DemoAdapterMain\n\nnot-a-row\n");
    expect(rows.map((row) => row.pid)).toEqual([33648, 23680]);
    expect(rows[0]?.command).toContain("demo-collection-20261130.ts");
  });
});

describe("DEMO collection recovery decisions", () => {
  it("restarts after a continuity break without treating the epochs as one series", () => {
    expect(decideCollectionRecovery("h1_continuity_failure")).toEqual({
      action: "restart",
      alert: "continuity_break_old_epoch_preserved",
    });
    expect(decideCollectionRecovery("h4_continuity_failure").action).toBe("restart");
    expect(decideCollectionRecovery("session_not_connected").action).toBe("restart");
    expect(decideCollectionRecovery("missing_exit").action).toBe("restart");
    expect(decideCollectionRecovery("heartbeat_stale").action).toBe("restart");
    expect(decideCollectionRecovery("identity_rejected").action).toBe("stop");
    expect(decideCollectionRecovery("BROKER_ACCOUNT_STATUS_REJECTED")).toEqual({
      action: "stop",
      alert: "BROKER_ACCOUNT_STATUS_REJECTED",
    });
    expect(decideCollectionRecovery("start_failed").action).toBe("restart");
    expect(decideCollectionRecovery("operator_stop").action).toBe("stop");
    expect(decideCollectionRecovery("store_corrupt:store_incomplete_line").action).toBe("stop");
  });

  it("refuses a resume when DEMO configuration is absent and strips unclassified secrets", () => {
    expect(collectionResumeAllowed({}, join(root(), "candles.jsonl")).ok).toBe(false);
    const child = supervisorProcessEnvironment(env(), "sup-1");
    expect(child.TRADEXA_DEMO_COLLECTION_RUN_ID).toBe("sup-1");
    expect(child.JFOREX_DEMO_PASSWORD).toBe(PASSWORD);
    expect(child.JFOREX_PASSWORD).toBeUndefined();
    expect(child.JFOREX_LIVE_PASSWORD).toBeUndefined();
    expect(child.TRADEXA_JFOREX_CONNECT_TIMEOUT_MS).toBeUndefined();
  });
});

describe("DEMO collection supervisor", () => {
  it("does not start a second collector while one is already running", async () => {
    const directory = root();
    let spawned = false;
    const result = await runDemoCollectionSupervisor({
      outputRoot: join(directory, "runs"),
      storePath: join(directory, "candles.jsonl"),
      env: env(),
      collectors: () => [{ pid: 99, command: "node scripts/demo-collection-20261130.ts" }],
      spawn: () => {
        spawned = true;
        throw new Error("spawned");
      },
      log: () => undefined,
    });
    expect(result.alert).toBe("collector_already_running");
    expect(result.ordersEnabled).toBe(false);
    expect(result.liveTradingEnabled).toBe(false);
    expect(result.epochsStitched).toBe(false);
    expect(spawned).toBe(false);
  });

  it("keeps the lock exclusive and will not take an unverified lock", () => {
    const outputRoot = join(root(), "runs");
    const first = acquireCollectorLock(outputRoot, alive, 10);
    expect(first.ok).toBe(true);
    if (!first.ok) {
      return;
    }
    expect(acquireCollectorLock(outputRoot, alive, 11)).toEqual({ ok: false, reason: "duplicate_collector" });
    expect(acquireCollectorLock(outputRoot, () => ({ state: "unknown" }), 12)).toEqual({ ok: false, reason: "lock_unverified" });
    const replaced = acquireCollectorLock(outputRoot, () => ({ state: "dead" }), 13);
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      releaseCollectorLock(replaced.directory, replaced.token, 14);
    }
  });

  it("restarts after an unexpected exit and does not create candles", async () => {
    const directory = root();
    const storePath = join(directory, "candles.jsonl");
    const planned = scripted([
      { reason: "missing_exit", code: null },
      { reason: "operator_stop", code: 0 },
    ]);
    const result = await runDemoCollectionSupervisor({
      outputRoot: join(directory, "runs"),
      storePath,
      env: env(),
      collectors: () => [],
      probe: alive,
      spawn: planned.spawn,
      maxRestarts: 2,
      restartDelayMs: 0,
      log: () => undefined,
    });
    expect(result.exitCode).toBe(0);
    expect(result.restarts).toBe(1);
    expect(planned.calls).toHaveLength(2);
    expect(planned.calls[0]?.runId).not.toBe(planned.calls[1]?.runId);
    expect(planned.calls[0]?.env.JFOREX_LIVE_PASSWORD).toBeUndefined();
    expect(readFileSync(join(directory, "runs", "supervisor.jsonl"), "utf8")).toContain("\"ordersEnabled\":false");
    expect(readFileSync(join(directory, "runs", "supervisor.jsonl"), "utf8")).not.toContain(PASSWORD);
    expect(() => readFileSync(storePath)).toThrow();
  });

  it("restarts after a dropped connection", async () => {
    const directory = root();
    const planned = scripted([
      { reason: "session_not_connected", code: 3 },
      { reason: "operator_stop", code: 0 },
    ]);
    const result = await runDemoCollectionSupervisor({
      outputRoot: join(directory, "runs"),
      storePath: join(directory, "candles.jsonl"),
      env: env(),
      collectors: () => [],
      probe: alive,
      spawn: planned.spawn,
      maxRestarts: 2,
      restartDelayMs: 0,
      log: () => undefined,
    });
    expect(result.restarts).toBe(1);
    expect(planned.calls).toHaveLength(2);
  });

  it("stops a stale heartbeat and starts one replacement run", async () => {
    const directory = root();
    let clock = 1_000;
    let stopped = false;
    const calls: string[] = [];
    const result = await runDemoCollectionSupervisor({
      outputRoot: join(directory, "runs"),
      storePath: join(directory, "candles.jsonl"),
      env: env(),
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      collectors: () => [],
      probe: alive,
      staleMs: 1_000,
      startupGraceMs: 5_000,
      pollMs: 1_001,
      maxRestarts: 1,
      restartDelayMs: 0,
      log: () => undefined,
      spawn: (request) => {
        calls.push(request.runId);
        if (calls.length > 1) {
          let release = (): void => undefined;
          const done = new Promise<void>((resolve) => {
            release = resolve;
          });
          return {
            pid: 7,
            poll: () => ({ exited: true, code: 0, reason: "operator_stop" }),
            heartbeatAtMs: () => null,
            requestStop: () => release(),
            stopped: () => {
              release();
              return done;
            },
          };
        }
        let release = (): void => undefined;
        const done = new Promise<void>((resolve) => {
          release = resolve;
        });
        return {
          pid: 7,
          poll: () => (stopped ? { exited: true, code: 3, reason: "heartbeat_stale" } : { exited: false }),
          heartbeatAtMs: () => 1_000,
          requestStop: () => {
            stopped = true;
            release();
          },
          stopped: () => done,
        };
      },
    });
    expect(stopped).toBe(true);
    expect(calls).toHaveLength(2);
    expect(result.restarts).toBe(1);
    expect(readFileSync(join(directory, "runs", "supervisor.jsonl"), "utf8")).toContain("heartbeat_stale");
  });

  it("preserves both epochs when continuity fails and does not stitch them", async () => {
    const directory = root();
    const storePath = join(directory, "candles.jsonl");
    expect(appendDemoCandle(storePath, draft(candle(NOW))).ok).toBe(true);
    expect(appendDemoCandle(storePath, draft(candle(NOW + 5 * HOUR))).ok).toBe(true);
    const before = createHash("sha256").update(readFileSync(storePath)).digest("hex");
    const planned = scripted([
      { reason: "h1_continuity_failure", code: 3 },
      { reason: "operator_stop", code: 0 },
    ]);
    const result = await runDemoCollectionSupervisor({
      outputRoot: join(directory, "runs"),
      storePath,
      env: env(),
      collectors: () => [],
      probe: alive,
      spawn: planned.spawn,
      maxRestarts: 2,
      restartDelayMs: 0,
      log: () => undefined,
    });
    expect(result.epochsStitched).toBe(false);
    expect(result.ordersEnabled).toBe(false);
    expect(planned.calls).toHaveLength(2);
    expect(createHash("sha256").update(readFileSync(storePath)).digest("hex")).toBe(before);
    const alerts = readFileSync(join(directory, "runs", "supervisor.jsonl"), "utf8");
    expect(alerts).toContain("continuity_break_old_epoch_preserved");
    expect(alerts).toContain("\"epochsStitched\":false");
    expect(alerts).toContain("\"storeModified\":false");
    expect(alerts).not.toContain(PASSWORD);
  });

  it("does not spawn when the candle store is corrupt or has two account fingerprints", async () => {
    const directory = root();
    const corruptPath = join(directory, "corrupt.jsonl");
    writeCorrupt(corruptPath);
    let spawned = false;
    const corrupt = await runDemoCollectionSupervisor({
      outputRoot: join(directory, "runs"),
      storePath: corruptPath,
      env: env(),
      collectors: () => [],
      probe: alive,
      spawn: () => {
        spawned = true;
        throw new Error("spawned");
      },
      log: () => undefined,
    });
    expect(corrupt.alert).toContain("store_corrupt");
    expect(spawned).toBe(false);

    const mixedPath = join(directory, "mixed.jsonl");
    expect(appendDemoCandle(mixedPath, draft(candle(NOW))).ok).toBe(true);
    expect(appendDemoCandle(mixedPath, { ...draft(candle(NOW)), accountFingerprint: "cd".repeat(32) }).ok).toBe(true);
    const mixed = await runDemoCollectionSupervisor({
      outputRoot: join(directory, "runs-mixed"),
      storePath: mixedPath,
      env: env(),
      collectors: () => [],
      probe: alive,
      spawn: () => {
        spawned = true;
        throw new Error("spawned");
      },
      log: () => undefined,
    });
    expect(mixed.alert).toBe("multiple_account_fingerprints");
    expect(mixed.ordersEnabled).toBe(false);
    expect(spawned).toBe(false);
  });

  it("stops after the restart limit instead of looping forever", async () => {
    const directory = root();
    const planned = scripted([
      { reason: "runner_failed", code: 3 },
      { reason: "runner_failed", code: 3 },
      { reason: "runner_failed", code: 3 },
    ]);
    const result = await runDemoCollectionSupervisor({
      outputRoot: join(directory, "runs"),
      storePath: join(directory, "candles.jsonl"),
      env: env(),
      collectors: () => [],
      probe: alive,
      spawn: planned.spawn,
      maxRestarts: 1,
      restartDelayMs: 0,
      log: () => undefined,
    });
    expect(planned.calls).toHaveLength(2);
    expect(result.alert).toBe("restart_limit");
    expect(result.exitCode).toBe(3);
  });
});
