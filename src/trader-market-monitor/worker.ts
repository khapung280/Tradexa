import { mkdirSync } from "node:fs";
import { isoUtc } from "../trader-entry/time.js";
import { recordObservationEvent } from "../trader-observation/record.js";
import { runMarketMonitorCycle, type MarketMonitorCycleRequest } from "./cycle.js";
import { marketMonitorPaths } from "./paths.js";
import {
  clearMarketMonitorLock,
  clearMarketMonitorStop,
  marketMonitorStopRequested,
  pidAlive,
  readMarketMonitorLock,
  readMarketMonitorState,
  requestMarketMonitorStop,
  writeMarketMonitorLock,
  writeMarketMonitorState,
} from "./persist.js";
import { HEARTBEAT_WRITE_MS, type MarketMonitorState } from "./types.js";

export type MarketMonitorWorkerHandle = {
  readonly started: boolean;
  readonly reason: string | null;
  readonly stop: () => void;
};

let activeStop: (() => void) | null = null;

export function startMarketMonitorWorker(request: MarketMonitorCycleRequest & {
  readonly owner?: string;
  readonly once?: boolean;
} = {}): MarketMonitorWorkerHandle {
  const paths = marketMonitorPaths({
    ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
    ...request.paths,
  });
  mkdirSync(paths.dir, { recursive: true });
  const existing = readMarketMonitorLock(paths.lock);
  if (existing !== null && pidAlive(existing.pid)) {
    return { started: false, reason: `market monitor worker already running as pid ${existing.pid}`, stop: () => undefined };
  }
  clearMarketMonitorStop(paths.stop);
  const owner = request.owner ?? "cli";
  const priorLock = existing;
  recordObservationEvent({
    ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
    kind: priorLock !== null ? "worker_restart" : "worker_restart",
    detail: priorLock !== null
      ? `Market monitor worker restarted after pid ${priorLock.pid} was no longer running. Owner ${owner}.`
      : `Market monitor worker started. Owner ${owner}.`,
  });
  if (priorLock !== null) {
    recordObservationEvent({
      ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
      kind: "interruption",
      detail: `Monitoring interruption recorded. Previous worker pid ${priorLock.pid} was not alive.`,
    });
  }
  writeMarketMonitorLock(paths.lock, {
    pid: process.pid,
    owner,
    started_at_utc: isoUtc(Date.now()),
    heartbeat_utc: isoUtc(Date.now()),
  });

  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  activeStop = stop;

  const loop = async () => {
    try {
      while (!stopped && !marketMonitorStopRequested(paths.stop)) {
        writeMarketMonitorLock(paths.lock, {
          pid: process.pid,
          owner,
          started_at_utc: readMarketMonitorLock(paths.lock)?.started_at_utc ?? isoUtc(Date.now()),
          heartbeat_utc: isoUtc(Date.now()),
        });
        const state = await runMarketMonitorCycle({
          ...request,
          workerRunning: true,
          workerOwner: owner,
        });
        if (request.once === true) break;
        const parsed = Date.parse(state.next_poll_utc ?? "");
        const waitMs = Number.isFinite(parsed) ? Math.max(1_000, parsed - Date.now()) : state.poll_interval_ms;
        await sleep(waitMs, () => stopped || marketMonitorStopRequested(paths.stop), () => {
          writeMarketMonitorLock(paths.lock, {
            pid: process.pid,
            owner,
            started_at_utc: readMarketMonitorLock(paths.lock)?.started_at_utc ?? isoUtc(Date.now()),
            heartbeat_utc: isoUtc(Date.now()),
          });
        });
      }
    } catch (error) {
      recordObservationEvent({
        ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
        kind: "interruption",
        detail: error instanceof Error ? error.message : "market monitor worker failed",
      });
      const prior = safeRead(paths.state);
      if (prior !== null) {
        const { checksum: _checksum, ...rest } = prior;
        writeMarketMonitorState(paths.state, {
          ...rest,
          worker_running: false,
          health: "error",
          errors: [...prior.errors, error instanceof Error ? error.message : "market monitor worker failed"],
          reason: error instanceof Error ? error.message : "market monitor worker failed",
        });
      }
    } finally {
      const prior = safeRead(paths.state);
      if (prior !== null) {
        const { checksum: _checksum, ...rest } = prior;
        writeMarketMonitorState(paths.state, {
          ...rest,
          worker_running: false,
          health: prior.health === "error" ? "error" : "stopped",
        });
      }
      recordObservationEvent({
        ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
        kind: "worker_stop",
        detail: "Market monitor worker stopped. No order was sent.",
      });
      const lock = readMarketMonitorLock(paths.lock);
      if (lock !== null && lock.pid === process.pid) clearMarketMonitorLock(paths.lock);
      if (activeStop === stop) activeStop = null;
    }
  };

  void loop();
  return { started: true, reason: null, stop };
}

export function stopMarketMonitorWorker(workDir?: string): void {
  const paths = marketMonitorPaths(workDir === undefined ? {} : { workDir });
  requestMarketMonitorStop(paths.stop);
  if (activeStop !== null) activeStop();
}

export function startDashboardMarketMonitor(): MarketMonitorWorkerHandle {
  return startMarketMonitorWorker({
    liveEvaluation: true,
    owner: "dashboard",
    env: process.env,
  });
}

async function sleep(ms: number, shouldStop: () => boolean, onHeartbeat?: () => void): Promise<void> {
  const end = Date.now() + ms;
  let lastBeat = Date.now();
  while (Date.now() < end) {
    if (shouldStop()) return;
    if (onHeartbeat !== undefined && Date.now() - lastBeat >= HEARTBEAT_WRITE_MS) {
      onHeartbeat();
      lastBeat = Date.now();
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(250, Math.max(0, end - Date.now()))));
  }
}

function safeRead(path: string): MarketMonitorState | null {
  try {
    return readMarketMonitorState(path);
  } catch {
    return null;
  }
}
