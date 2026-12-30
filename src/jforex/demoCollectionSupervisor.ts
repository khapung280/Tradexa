import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { settleResumeRequest, noteResumeOutcome } from "./collectorResume.js";
import { readDemoCandleStore } from "./demoCandleStore.js";
import { assessDemoConfiguration } from "./demoProtocol.js";
import { identifyProcess, terminateProcessTree, type ProcessObservation } from "./processIdentity.js";

/**
 * One DEMO candle collector at a time.
 * A restart follows the latest stored epoch. It does not write candles,
 * stitch a gap, or enable order execution.
 */
export const COLLECTOR_LOCK_NAME = "collector.lock";
export const SUPERVISOR_LOG_NAME = "supervisor.jsonl";
export const DEFAULT_HEARTBEAT_STALE_MS = 90_000;
export const DEFAULT_STARTUP_GRACE_MS = 120_000;
export const DEFAULT_MAX_RESTARTS = 8;
const COLLECTOR_MARKERS = ["demo-collection-20261130.ts", "com.tradexa.jforexdemo.DemoAdapterMain"];

export type RecoveryDecision = {
  action: "stop" | "restart";
  alert: string;
};

export type CollectorSighting = { pid: number; command: string };

export type SupervisorRunStatus =
  | { exited: false }
  | { exited: true; code: number | null; reason: string };

export type SupervisorRunHandle = {
  pid: number;
  poll: () => SupervisorRunStatus;
  heartbeatAtMs: () => number | null;
  requestStop: () => void;
  stopped: () => Promise<void>;
};

export type SpawnCollection = (request: {
  runId: string;
  env: NodeJS.ProcessEnv;
  outputRoot: string;
  storePath: string;
  cwd: string;
}) => SupervisorRunHandle;

export type SupervisorOptions = {
  outputRoot: string;
  storePath: string;
  env: NodeJS.ProcessEnv;
  cwd?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  probe?: (pid: number) => ProcessObservation;
  collectors?: () => CollectorSighting[] | "unknown";
  spawn?: SpawnCollection;
  maxRestarts?: number;
  staleMs?: number;
  startupGraceMs?: number;
  pollMs?: number;
  restartDelayMs?: number;
  log?: (line: string) => void;
  handleSignals?: boolean;
  holdActive?: boolean;
};

export type SupervisorResult = {
  exitCode: number;
  alert: string;
  restarts: number;
  ordersEnabled: false;
  liveTradingEnabled: false;
  epochsStitched: false;
};

type LockRecord = {
  v: 1;
  token: string;
  pid: number;
  runId: string | null;
  acquiredAtMs: number;
  ordersEnabled: false;
};

export function collectorLaunchDecision(input: {
  holdActive: boolean;
  sightings: CollectorSighting[] | "unknown";
  selfPid: number;
}): { launch: false; reason: string } | { launch: true; reason: "clear" } {
  if (input.holdActive) {
    return { launch: false, reason: "supervisor_hold_active" };
  }
  if (input.sightings === "unknown") {
    return { launch: false, reason: "collector_probe_unverified" };
  }
  const others = input.sightings.filter((sighting) => sighting.pid !== input.selfPid);
  const adapter = others.some((sighting) => sighting.command.includes("com.tradexa.jforexdemo.DemoAdapterMain"));
  const collector = others.some((sighting) => sighting.command.includes("demo-collection-20261130.ts"));
  if (adapter && !collector) {
    return { launch: false, reason: "collector_ownership_uncertain" };
  }
  if (adapter || collector) {
    return { launch: false, reason: "collector_already_running" };
  }
  return { launch: true, reason: "clear" };
}

export type CollectionHealth =
  | "CONNECTED"
  | "DISCONNECTED"
  | "STALE_HEARTBEAT"
  | "COLLECTING"
  | "CONTINUITY_FAILURE"
  | "DATA_UNAVAILABLE";

/** Process existence alone is not a healthy collection. */
export function assessCollectionHealth(input: {
  collectorProcess: "alive" | "stopped" | "unknown";
  brokerProcess: "alive" | "stopped" | "unknown";
  loggedConnection: string | null;
  heartbeatAgeMs: number | null;
  latestExitReason: string | null;
  sessionAccepted: boolean | null;
}): CollectionHealth {
  if (input.collectorProcess === "unknown" || (input.heartbeatAgeMs !== null && !Number.isFinite(input.heartbeatAgeMs))) {
    return "DATA_UNAVAILABLE";
  }
  if (input.collectorProcess === "stopped") {
    if (input.latestExitReason === "h1_continuity_failure" || input.latestExitReason === "h4_continuity_failure") {
      return "CONTINUITY_FAILURE";
    }
    return "DISCONNECTED";
  }
  if (input.brokerProcess !== "alive" || input.loggedConnection !== "connected") {
    return input.brokerProcess === "unknown" && input.loggedConnection === null ? "DATA_UNAVAILABLE" : "DISCONNECTED";
  }
  if (input.heartbeatAgeMs === null) {
    return "DATA_UNAVAILABLE";
  }
  if (input.heartbeatAgeMs > 90_000) {
    return "STALE_HEARTBEAT";
  }
  return input.sessionAccepted === true ? "COLLECTING" : "CONNECTED";
}

export function decideCollectionRecovery(reason: string): RecoveryDecision {
  if (reason === "h1_continuity_failure" || reason === "h4_continuity_failure") {
    return { action: "restart", alert: "continuity_break_old_epoch_preserved" };
  }
  if (
    reason === "operator_stop"
    || reason === "poll_limit"
    || reason === "identity_rejected"
    || reason === "account_fingerprint_mismatch"
    || reason === "multiple_account_fingerprints"
    || reason === "demo_collection_not_authorized"
    || reason === "run_id_rejected"
    || reason === "store_path_rejected"
    || reason === "run_directory_rejected"
    || reason === "run_directory_exists"
    || reason === "duplicate_collector"
    || reason === "lock_unverified"
    || reason === "collector_already_running"
    || reason === "collector_probe_unverified"
    || reason === "collector_ownership_uncertain"
    || reason === "supervisor_hold_active"
    || reason === "BROKER_ACCOUNT_STATUS_REJECTED"
    || reason.startsWith("configuration_not_ready")
    || reason.startsWith("store_corrupt")
  ) {
    return { action: "stop", alert: reason };
  }
  return { action: "restart", alert: reason === "" ? "unexpected_exit" : reason };
}

/** Read-only gate. A failed check does not change the candle store. */
export function collectionResumeAllowed(env: NodeJS.ProcessEnv, storePath: string): { ok: true } | { ok: false; reason: string } {
  if (env.TRADEXA_DEMO_COLLECTION_AUTHORIZED !== "true") {
    return { ok: false, reason: "demo_collection_not_authorized" };
  }
  const configuration = assessDemoConfiguration(env);
  if (!configuration.configurationReady) {
    return { ok: false, reason: `configuration_not_ready:${configuration.missing.join(",")}` };
  }
  const store = readDemoCandleStore(storePath);
  if (store.status === "corrupt") {
    return { ok: false, reason: `store_corrupt:${store.reason}` };
  }
  if (store.status === "ok") {
    const fingerprints = new Set(store.records.map((record) => record.accountFingerprint));
    if (fingerprints.size > 1) {
      return { ok: false, reason: "multiple_account_fingerprints" };
    }
  }
  return { ok: true };
}

export function supervisorProcessEnvironment(parent: NodeJS.ProcessEnv, runId: string): NodeJS.ProcessEnv {
  const child: NodeJS.ProcessEnv = { ...parent };
  child.TRADEXA_DEMO_COLLECTION_RUN_ID = runId;
  delete child.TRADEXA_JFOREX_CONNECT_TIMEOUT_MS;
  delete child.JFOREX_USERNAME;
  delete child.JFOREX_PASSWORD;
  delete child.JFOREX_LIVE_USERNAME;
  delete child.JFOREX_LIVE_PASSWORD;
  return child;
}

export function acquireCollectorLock(
  outputRoot: string,
  probe: (pid: number) => ProcessObservation,
  nowMs: number,
): { ok: true; token: string; directory: string } | { ok: false; reason: "duplicate_collector" | "lock_unverified" } {
  const directory = join(outputRoot, COLLECTOR_LOCK_NAME);
  mkdirSync(outputRoot, { recursive: true });
  if (existsSync(directory)) {
    const held = readLock(directory);
    if (held === null) {
      return { ok: false, reason: "lock_unverified" };
    }
    const seen = probe(held.pid);
    if (seen.state === "alive") {
      return { ok: false, reason: "duplicate_collector" };
    }
    if (seen.state !== "dead") {
      return { ok: false, reason: "lock_unverified" };
    }
    renameSync(directory, `${directory}.released-${held.pid}-${nowMs}`);
  }
  try {
    mkdirSync(directory);
  } catch {
    return { ok: false, reason: "duplicate_collector" };
  }
  const token = randomUUID();
  writeLock(directory, { v: 1, token, pid: process.pid, runId: null, acquiredAtMs: nowMs, ordersEnabled: false });
  return { ok: true, token, directory };
}

export function releaseCollectorLock(directory: string, token: string, nowMs: number): void {
  const held = readLock(directory);
  if (held === null || held.token !== token) {
    return;
  }
  renameSync(directory, `${directory}.released-${held.pid}-${nowMs}`);
}

export async function runDemoCollectionSupervisor(options: SupervisorOptions): Promise<SupervisorResult> {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const probe = options.probe ?? identifyProcess;
  const collectors = options.collectors ?? defaultCollectorProbe;
  const spawnRun = options.spawn ?? refuseUninjectedSpawn;
  const maxRestarts = options.maxRestarts ?? DEFAULT_MAX_RESTARTS;
  const staleMs = options.staleMs ?? DEFAULT_HEARTBEAT_STALE_MS;
  const startupGraceMs = options.startupGraceMs ?? DEFAULT_STARTUP_GRACE_MS;
  const pollMs = options.pollMs ?? 5_000;
  const restartDelayMs = options.restartDelayMs ?? 5_000;
  const log = options.log ?? ((line: string) => console.log(line));
  const cwd = options.cwd ?? process.cwd();
  let stopRequested = false;
  const onStop = (): void => {
    stopRequested = true;
  };
  if (options.handleSignals === true) {
    process.once("SIGINT", onStop);
    process.once("SIGTERM", onStop);
  }

  const finish = (exitCode: number, alert: string, restarts: number): SupervisorResult => {
    writeAlert(options.outputRoot, now(), { alert, runId: null, reason: alert, code: exitCode, restarts });
    log(alert);
    return { exitCode, alert, restarts, ordersEnabled: false, liveTradingEnabled: false, epochsStitched: false };
  };

  const allowed = collectionResumeAllowed(options.env, options.storePath);
  if (!allowed.ok) {
    return finish(2, allowed.reason, 0);
  }
  const sightings = collectors();
  const lockState = inspectCollectorLock(options.outputRoot, probe);
  const resume = settleResumeRequest(options.outputRoot, {
    nowMs: now(),
    holdActive: options.holdActive === true,
    sightings,
    selfPid: process.pid,
    lock: lockState,
    identityReady: true,
  });
  if (resume.blocked) {
    return finish(2, resume.alert, 0);
  }
  const launch = collectorLaunchDecision({ holdActive: options.holdActive === true, sightings, selfPid: process.pid });
  if (!launch.launch) {
    if (resume.consumed) noteResumeOutcome(options.outputRoot, { nowMs: now(), decision: launch.reason, resultRunId: null, connection: null, failed: true });
    return finish(2, launch.reason, 0);
  }
  const lock = acquireCollectorLock(options.outputRoot, probe, now());
  if (!lock.ok) {
    if (resume.consumed) noteResumeOutcome(options.outputRoot, { nowMs: now(), decision: lock.reason, resultRunId: null, connection: null, failed: true });
    return finish(2, lock.reason, 0);
  }

  let restarts = 0;
  try {
    while (!stopRequested) {
      const runId = `sup-${stamp(now())}-${restarts}`;
      if (existsSync(join(options.outputRoot, runId))) {
        return lockedFinish(3, "run_directory_exists", restarts);
      }
      const childEnv = supervisorProcessEnvironment(options.env, runId);
      if (resume.consumed) noteResumeOutcome(options.outputRoot, { nowMs: now(), decision: "starting_demo_collector", resultRunId: runId, connection: null, failed: false });
      const active = spawnRun({ runId, env: childEnv, outputRoot: options.outputRoot, storePath: options.storePath, cwd });
      rememberRun(lock.directory, lock.token, runId);
      const outcome = await watch(active, { now, sleep, pollMs, staleMs, startupGraceMs, stopRequested: () => stopRequested });
      if (stopRequested) {
        return lockedFinish(0, "operator_stop", restarts);
      }
      const decision = decideCollectionRecovery(outcome.reason);
      writeAlert(options.outputRoot, now(), { alert: decision.alert, runId, reason: outcome.reason, code: outcome.code, restarts });
      log(`${decision.alert} run=${runId} reason=${outcome.reason}`);
      if (decision.action === "stop") {
        return lockedFinish(outcome.reason === "operator_stop" ? 0 : 3, decision.alert, restarts);
      }
      restarts += 1;
      if (restarts > maxRestarts) {
        return lockedFinish(3, "restart_limit", restarts);
      }
      const again = collectionResumeAllowed(options.env, options.storePath);
      if (!again.ok) {
        return lockedFinish(3, again.reason, restarts);
      }
      const busy = collectors();
      const againLaunch = collectorLaunchDecision({ holdActive: options.holdActive === true, sightings: busy, selfPid: process.pid });
      if (!againLaunch.launch) {
        return lockedFinish(3, againLaunch.reason, restarts);
      }
      if (restartDelayMs > 0) {
        await sleep(restartDelayMs);
      }
    }
    return lockedFinish(0, "operator_stop", restarts);
  } finally {
    if (options.handleSignals === true) {
      process.removeListener("SIGINT", onStop);
      process.removeListener("SIGTERM", onStop);
    }
    releaseCollectorLock(lock.directory, lock.token, now());
  }

  function lockedFinish(exitCode: number, alert: string, doneRestarts: number): SupervisorResult {
    writeAlert(options.outputRoot, now(), { alert, runId: null, reason: alert, code: exitCode, restarts: doneRestarts });
    log(alert);
    return { exitCode, alert, restarts: doneRestarts, ordersEnabled: false, liveTradingEnabled: false, epochsStitched: false };
  }
}

export function spawnDemoCollectionProcess(request: {
  runId: string;
  env: NodeJS.ProcessEnv;
  outputRoot: string;
  cwd: string;
}): SupervisorRunHandle {
  const script = join(request.cwd, "scripts", "demo-collection-20261130.ts");
  const tsx = join(request.cwd, "node_modules", "tsx", "dist", "cli.mjs");
  const child = spawn(process.execPath, [tsx, script], {
    cwd: request.cwd,
    env: request.env,
    windowsHide: true,
    stdio: "inherit",
  });
  let exited = false;
  let code: number | null = null;
  let reason = "missing_exit";
  let release = (): void => undefined;
  const stopped = new Promise<void>((resolve) => {
    release = resolve;
  });
  child.once("exit", (exitCode) => {
    exited = true;
    code = exitCode;
    reason = readExitReason(join(request.outputRoot, request.runId, "exit.json")) ?? (exitCode === null ? "missing_exit" : "unexpected_exit");
    release();
  });
  const pid = child.pid ?? 0;
  return {
    pid,
    poll: () => (exited ? { exited: true, code, reason } : { exited: false }),
    heartbeatAtMs: () => heartbeatStamp(join(request.outputRoot, request.runId, "progress.jsonl")),
    requestStop: () => {
      child.kill();
      const seen = identifyProcess(pid);
      if (seen.state === "alive") {
        terminateProcessTree(pid);
      }
    },
    stopped: () => stopped,
  };
}

async function watch(
  handle: SupervisorRunHandle,
  clock: {
    now: () => number;
    sleep: (ms: number) => Promise<void>;
    pollMs: number;
    staleMs: number;
    startupGraceMs: number;
    stopRequested: () => boolean;
  },
): Promise<{ code: number | null; reason: string }> {
  const started = clock.now();
  while (!clock.stopRequested()) {
    const status = handle.poll();
    if (status.exited) {
      await handle.stopped();
      return { code: status.code, reason: status.reason };
    }
    const beat = handle.heartbeatAtMs();
    const age = beat === null ? clock.now() - started : clock.now() - beat;
    const limit = beat === null ? clock.startupGraceMs : clock.staleMs;
    if (age > limit) {
      handle.requestStop();
      await handle.stopped();
      return { code: 3, reason: "heartbeat_stale" };
    }
    await clock.sleep(clock.pollMs);
  }
  handle.requestStop();
  await handle.stopped();
  return { code: 0, reason: "operator_stop" };
}

function refuseUninjectedSpawn(): SupervisorRunHandle {
  throw new Error("collector_spawn_not_injected");
}

export function parseCollectorSightings(output: string): CollectorSighting[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const separator = line.indexOf("|");
    const pid = Number(line.slice(0, separator));
    if (separator <= 0 || !Number.isInteger(pid) || pid <= 0) {
      return [];
    }
    return [{ pid, command: line.slice(separator + 1) }];
  });
}

export function queryCollectorSightings(): CollectorSighting[] | "unknown" {
  if (process.platform !== "win32") {
    return "unknown";
  }
  try {
    const output = execFileSync("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and ($_.CommandLine -match 'demo-collection-20261130|demo-collection-supervisor|jforexdemo.DemoAdapterMain') } | ForEach-Object { $_.ProcessId.ToString() + '|' + (($_.CommandLine -replace '\\s+',' ')) }",
    ], { encoding: "utf8", windowsHide: true, timeout: 20_000 });
    return parseCollectorSightings(output);
  } catch {
    return "unknown";
  }
}

function defaultCollectorProbe(): CollectorSighting[] | "unknown" {
  return queryCollectorSightings();
}

function readExitReason(path: string): string | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (parsed !== null && typeof parsed === "object" && "reason" in parsed && typeof parsed.reason === "string") {
      return parsed.reason;
    }
  } catch {
    return null;
  }
  return null;
}

function heartbeatStamp(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

function writeAlert(
  outputRoot: string,
  nowMs: number,
  event: { alert: string; runId: string | null; reason: string | null; code: number | null; restarts: number },
): void {
  mkdirSync(outputRoot, { recursive: true });
  const line = JSON.stringify({
    at: new Date(nowMs).toISOString(),
    alert: event.alert,
    runId: event.runId,
    reason: event.reason,
    code: event.code,
    restarts: event.restarts,
    ordersEnabled: false,
    liveTradingEnabled: false,
    executionAvailable: false,
    epochsStitched: false,
    storeModified: false,
  });
  appendFileSync(join(outputRoot, SUPERVISOR_LOG_NAME), `${line}\n`);
}

function rememberRun(directory: string, token: string, runId: string): void {
  const current = readLock(directory);
  if (current === null || current.token !== token) {
    return;
  }
  writeLock(directory, { ...current, runId });
}

export function inspectCollectorLock(outputRoot: string, probe: (pid: number) => ProcessObservation): "absent" | "stale" | "live" | "unverified" {
  const directory = join(outputRoot, COLLECTOR_LOCK_NAME);
  if (!existsSync(directory)) return "absent";
  const held = readLock(directory);
  if (held === null) return "unverified";
  const seen = probe(held.pid);
  if (seen.state === "alive") return "live";
  if (seen.state === "dead") return "stale";
  return "unverified";
}

function readLock(directory: string): LockRecord | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(directory, "record.json"), "utf8"));
    if (parsed === null || typeof parsed !== "object") {
      return null;
    }
    const record = parsed as Partial<LockRecord>;
    if (record.v !== 1 || typeof record.token !== "string" || !Number.isInteger(record.pid) || record.ordersEnabled !== false) {
      return null;
    }
    return {
      v: 1,
      token: record.token,
      pid: record.pid as number,
      runId: typeof record.runId === "string" ? record.runId : null,
      acquiredAtMs: typeof record.acquiredAtMs === "number" ? record.acquiredAtMs : 0,
      ordersEnabled: false,
    };
  } catch {
    return null;
  }
}

function writeLock(directory: string, record: LockRecord): void {
  writeFileSync(join(directory, "record.json"), `${JSON.stringify(record)}\n`);
}

function stamp(nowMs: number): string {
  return new Date(nowMs).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}
