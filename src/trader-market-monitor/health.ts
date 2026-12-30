import { HEARTBEAT_STALE_MS } from "./types.js";

export type MonitorHealthSnapshot = {
  readonly health: "ok" | "stale" | "stopped" | "error";
  readonly worker_stale: boolean;
  readonly poll_stale: boolean;
  readonly data_stale: boolean;
  readonly heartbeat_age_ms: number | null;
  readonly poll_age_ms: number | null;
  readonly heartbeat_stale_after_ms: number;
  readonly poll_stale_after_ms: number;
};

export function heartbeatStaleAfterMs(pollIntervalMs: number): number {
  return Math.max(HEARTBEAT_STALE_MS, pollIntervalMs + 60_000);
}

export function pollStaleAfterMs(pollIntervalMs: number): number {
  return Math.max(HEARTBEAT_STALE_MS, pollIntervalMs * 3);
}

export function evaluateMonitorHealth(input: {
  readonly workerRunning: boolean;
  readonly heartbeatUtc: string | null;
  readonly lastSuccessUtc: string | null;
  readonly pollIntervalMs: number;
  readonly nowMs: number;
  readonly stateHealth?: "ok" | "stale" | "stopped" | "error" | null;
  readonly dataFreshness?: string | null;
  readonly quoteStale?: boolean;
}): MonitorHealthSnapshot {
  const heartbeatMs = input.heartbeatUtc === null ? NaN : Date.parse(input.heartbeatUtc);
  const heartbeatAge = Number.isFinite(heartbeatMs) ? input.nowMs - heartbeatMs : null;
  const successMs = input.lastSuccessUtc === null ? NaN : Date.parse(input.lastSuccessUtc);
  const pollAge = Number.isFinite(successMs) ? input.nowMs - successMs : null;
  const heartbeatLimit = heartbeatStaleAfterMs(input.pollIntervalMs);
  const pollLimit = pollStaleAfterMs(input.pollIntervalMs);
  const workerStale = !input.workerRunning || heartbeatAge === null || heartbeatAge > heartbeatLimit;
  const pollStale = pollAge === null || pollAge > pollLimit;
  const dataStale = pollStale || input.dataFreshness === "stale" || input.dataFreshness === "unavailable" || input.quoteStale === true;
  const health = !input.workerRunning
    ? "stopped"
    : input.stateHealth === "error"
      ? "error"
      : workerStale
        ? "stale"
        : "ok";
  return {
    health,
    worker_stale: workerStale && input.workerRunning,
    poll_stale: pollStale,
    data_stale: dataStale,
    heartbeat_age_ms: heartbeatAge,
    poll_age_ms: pollAge,
    heartbeat_stale_after_ms: heartbeatLimit,
    poll_stale_after_ms: pollLimit,
  };
}
