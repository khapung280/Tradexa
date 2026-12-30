export const COLLECTOR_HEARTBEAT_INTERVAL_MS = 30_000;
export const COLLECTOR_HEARTBEAT_STALE_MS = 90_000;

export type ProcessSight = "alive" | "stopped" | "unknown";
export type WatchdogSeverity = "CRITICAL" | "WARNING" | "SUCCESS" | "INFORMATION";

export type WatchdogObservation = {
  nowMs: number;
  hostReachable: boolean;
  collectorProcess: ProcessSight;
  brokerProcess: ProcessSight;
  loggedConnection: string | null;
  heartbeatAgeMs: number | null;
  collectionHealth: string | null;
  supervisorTaskRegistered: boolean | null;
  supervisorTaskState: string | null;
  taskLastResult: number | null;
  storeStatus: string | null;
  h1Continuity: string | null;
  h4Continuity: string | null;
  h1LatestCloseMs: number | null;
  h4LatestCloseMs: number | null;
  recoveryState: string | null;
  signalState: string | null;
  acceptedCandleKey: string | null;
};

export type WatchdogEvent = {
  kind: string;
  severity: WatchdogSeverity;
  atMs: number;
  timeframe: "H1" | "H4" | null;
  observed: string;
  explanation: string;
  nextAction: string;
  signature: string;
};

export type WatchdogTrack = { consecutive: number; active: boolean; signature: string | null };

export type WatchdogMemory = {
  tracks: Record<string, WatchdogTrack>;
  seenCandleKey: string | null;
  seenSignalKey: string | null;
  primed: boolean;
};

export type WatchdogConfig = {
  heartbeatStaleMs: number;
  consecutiveMisses: number;
  collectionDelayGraceMs: number;
  h1DurationMs: number;
  h4DurationMs: number;
};

export const DEFAULT_WATCHDOG_CONFIG: WatchdogConfig = {
  heartbeatStaleMs: COLLECTOR_HEARTBEAT_STALE_MS,
  consecutiveMisses: 2,
  collectionDelayGraceMs: COLLECTOR_HEARTBEAT_STALE_MS,
  h1DurationMs: 3_600_000,
  h4DurationMs: 14_400_000,
};

const SAFE_ACTION = "Open the Tradexa health screen and read the observed state. This alert does not start, stop, or restart any process.";
const FAILURE_TRACKS = new Set([
  "HOST_UNREACHABLE",
  "COLLECTOR_DISCONNECTED",
  "HEARTBEAT_STALE",
  "JAVA_ADAPTER_MISSING",
  "OWNERSHIP_UNCERTAIN",
  "BROKER_DISCONNECTED",
  "H1_COLLECTION_DELAYED",
  "H4_COLLECTION_DELAYED",
  "CONTINUITY_H1",
  "CONTINUITY_H4",
  "SUPERVISOR_UNAVAILABLE",
  "SCHEDULED_TASK_DISABLED",
  "SCHEDULED_TASK_FAILING",
  "CANDLE_STORE_ERROR",
  "COLLECTOR_RECOVERY_REFUSED",
]);

export function emptyWatchdogMemory(): WatchdogMemory {
  return { tracks: {}, seenCandleKey: null, seenSignalKey: null, primed: false };
}

type Notice = { kind: string; severity: WatchdogSeverity; timeframe: "H1" | "H4" | null; observed: string; explanation: string };

export function evaluateWatchdog(
  memory: WatchdogMemory,
  observation: WatchdogObservation,
  config: WatchdogConfig = DEFAULT_WATCHDOG_CONFIG,
): { memory: WatchdogMemory; events: WatchdogEvent[] } {
  const next = cloneMemory(memory);
  const events: WatchdogEvent[] = [];
  const failureWasActive = Object.entries(memory.tracks).some(([key, track]) => track.active && FAILURE_TRACKS.has(key));
  if (!observation.hostReachable) {
    raise(next, events, observation, config, "HOST_UNREACHABLE", {
      kind: "HOST_UNREACHABLE",
      severity: "CRITICAL",
      timeframe: null,
      observed: "No current local watchdog report.",
      explanation: "An external monitor missed the laptop check-in. A powered-off Windows host cannot send this alert itself.",
    });
    return { memory: next, events };
  }
  settle(next, "HOST_UNREACHABLE");
  const collectorAlive = observation.collectorProcess === "alive";
  const collectorStopped = observation.collectorProcess === "stopped";
  const brokerAlive = observation.brokerProcess === "alive";
  const brokerStopped = observation.brokerProcess === "stopped";
  const verified = collectorAlive && brokerAlive && observation.loggedConnection === "connected" && freshHeartbeat(observation, config);
  const orphan = brokerAlive && !collectorAlive;
  const ownershipUnknown = observation.collectorProcess === "unknown" || observation.brokerProcess === "unknown" || orphan;
  if (collectorStopped && brokerStopped) {
    raise(next, events, observation, config, "COLLECTOR_DISCONNECTED", notice("COLLECTOR_DISCONNECTED", "CRITICAL", null, "Collector process stopped. Java adapter process stopped.", "The collector process was observed stopped. This is not a stale heartbeat on a running process."));
  } else if (memory.tracks.COLLECTOR_DISCONNECTED?.active === true && verified) {
    events.push(make(observation, notice("COLLECTOR_RECOVERY_SUCCEEDED", "SUCCESS", null, "Collector process alive, Java adapter alive, broker connected, and heartbeat current.", "Recovery is reported only after the process, session, and heartbeat all agree.")));
    settle(next, "COLLECTOR_DISCONNECTED");
  } else if (!collectorStopped && verified) {
    settle(next, "COLLECTOR_DISCONNECTED");
  }
  if (ownershipUnknown) {
    raise(next, events, observation, config, "OWNERSHIP_UNCERTAIN", notice("OWNERSHIP_UNCERTAIN", "WARNING", null, `Collector ${observation.collectorProcess}. Java adapter ${observation.brokerProcess}.`, "Process ownership is uncertain. An orphaned Java adapter is not treated as a normal collector stop."));
  } else settle(next, "OWNERSHIP_UNCERTAIN");
  if (collectorAlive && brokerStopped) {
    raise(next, events, observation, config, "JAVA_ADAPTER_MISSING", notice("JAVA_ADAPTER_MISSING", "CRITICAL", null, "Collector process alive. Java adapter process stopped.", "The collector is running without the Java adapter."));
  } else settle(next, "JAVA_ADAPTER_MISSING");
  if (collectorAlive && freshHeartbeat(observation, config) === false && observation.heartbeatAgeMs !== null && observation.heartbeatAgeMs > config.heartbeatStaleMs) {
    raise(next, events, observation, config, "HEARTBEAT_STALE", notice("HEARTBEAT_STALE", "WARNING", null, `Collector process alive. Heartbeat age ${observation.heartbeatAgeMs} ms.`, "The process is still running. The heartbeat is older than three 30-second collector polls."));
  } else settle(next, "HEARTBEAT_STALE");
  if (collectorAlive && observation.loggedConnection !== null && observation.loggedConnection !== "connected") {
    raise(next, events, observation, config, "BROKER_DISCONNECTED", notice("BROKER_DISCONNECTED", "CRITICAL", null, `Logged broker connection ${observation.loggedConnection}.`, "The collector is alive, and the logged broker session is not connected."));
  } else settle(next, "BROKER_DISCONNECTED");
  raiseDelay(next, events, observation, config, "H1", observation.h1LatestCloseMs, config.h1DurationMs);
  raiseDelay(next, events, observation, config, "H4", observation.h4LatestCloseMs, config.h4DurationMs);
  raiseContinuity(next, events, observation, config, "H1", observation.h1Continuity);
  raiseContinuity(next, events, observation, config, "H4", observation.h4Continuity);
  if (observation.supervisorTaskRegistered === false || observation.supervisorTaskState === "not_registered" || observation.supervisorTaskState === "unknown") {
    raise(next, events, observation, config, "SUPERVISOR_UNAVAILABLE", notice("SUPERVISOR_UNAVAILABLE", "WARNING", null, `Scheduled task ${observation.supervisorTaskState ?? "missing"}.`, "The scheduled task is missing or unknown. A stopped supervisor process between checks is not this event."));
  } else settle(next, "SUPERVISOR_UNAVAILABLE");
  if (observation.supervisorTaskState === "disabled") {
    raise(next, events, observation, config, "SCHEDULED_TASK_DISABLED", notice("SCHEDULED_TASK_DISABLED", "WARNING", null, "Scheduled task disabled.", "The supervisor task is registered and disabled."));
  } else settle(next, "SCHEDULED_TASK_DISABLED");
  if (observation.taskLastResult !== null && observation.taskLastResult !== 0) {
    raise(next, events, observation, config, "SCHEDULED_TASK_FAILING", notice("SCHEDULED_TASK_FAILING", "WARNING", null, `Scheduled task last result ${observation.taskLastResult}.`, "The last scheduled task result was not zero."));
  } else settle(next, "SCHEDULED_TASK_FAILING");
  if (storeFailed(observation.storeStatus)) {
    raise(next, events, observation, config, "CANDLE_STORE_ERROR", notice("CANDLE_STORE_ERROR", "CRITICAL", null, `Candle store ${observation.storeStatus}.`, "The candle store could not be read as a valid record file."));
  } else settle(next, "CANDLE_STORE_ERROR");
  if (observation.recoveryState === "WAITING_FOR_SUPERVISOR") {
    raise(next, events, observation, config, "COLLECTOR_RECOVERY_REQUESTED", notice("COLLECTOR_RECOVERY_REQUESTED", "INFORMATION", null, "Recovery state WAITING_FOR_SUPERVISOR.", "A resume request is pending. The supervisor still decides whether to launch."));
  } else settle(next, "COLLECTOR_RECOVERY_REQUESTED");
  if (observation.recoveryState === "RECOVERY_REFUSED" || observation.recoveryState === "RECOVERY_FAILED") {
    raise(next, events, observation, config, "COLLECTOR_RECOVERY_REFUSED", notice("COLLECTOR_RECOVERY_REFUSED", "WARNING", null, `Recovery state ${observation.recoveryState}.`, "The existing supervisor rules refused or failed the resume request. This alert does not change those rules."));
  } else settle(next, "COLLECTOR_RECOVERY_REFUSED");
  if (verified && observation.collectionHealth === "COLLECTING" && failureWasActive && next.tracks.COLLECTION_RESUMED?.active !== true) {
    events.push(make(observation, notice("COLLECTION_RESUMED", "SUCCESS", null, "Collection health COLLECTING.", "The collector, broker session, and heartbeat all support active collection.")));
    next.tracks.COLLECTION_RESUMED = { consecutive: config.consecutiveMisses, active: true, signature: "COLLECTION_RESUMED" };
  }
  if (!verified || observation.collectionHealth !== "COLLECTING") settle(next, "COLLECTION_RESUMED");
  if (memory.primed && (observation.signalState === "BUY_CANDIDATE" || observation.signalState === "SELL_CANDIDATE") && observation.signalState !== memory.seenSignalKey) {
    events.push(make(observation, notice("SIGNAL_AVAILABLE", "SUCCESS", null, `Signal state ${observation.signalState}.`, "The dashboard reported an existing candidate. This alert did not calculate a new signal.")));
  }
  if (observation.signalState !== null) next.seenSignalKey = observation.signalState;
  if (memory.primed && observation.acceptedCandleKey !== null && observation.acceptedCandleKey !== memory.seenCandleKey) {
    events.push(make(observation, notice("CANDLE_ACCEPTED", "INFORMATION", null, `Accepted candle ${observation.acceptedCandleKey}.`, "The store accepted a newer candle. This is not a predicted close.")));
  }
  if (observation.acceptedCandleKey !== null) next.seenCandleKey = observation.acceptedCandleKey;
  next.primed = true;
  return { memory: next, events };
}

function raise(memory: WatchdogMemory, events: WatchdogEvent[], observation: WatchdogObservation, config: WatchdogConfig, key: string, item: Notice): void {
  const prior = memory.tracks[key] ?? { consecutive: 0, active: false, signature: null };
  const consecutive = prior.signature === item.kind ? prior.consecutive + 1 : 1;
  const emit = consecutive >= config.consecutiveMisses && !prior.active;
  memory.tracks[key] = { consecutive, active: emit || prior.active, signature: item.kind };
  if (emit) events.push(make(observation, item));
}

function settle(memory: WatchdogMemory, key: string): void {
  memory.tracks[key] = { consecutive: 0, active: false, signature: null };
}

function raiseDelay(memory: WatchdogMemory, events: WatchdogEvent[], observation: WatchdogObservation, config: WatchdogConfig, timeframe: "H1" | "H4", latestCloseMs: number | null, durationMs: number): void {
  const key = timeframe === "H1" ? "H1_COLLECTION_DELAYED" : "H4_COLLECTION_DELAYED";
  if (observation.collectorProcess !== "alive" || !freshHeartbeat(observation, config) || latestCloseMs === null) {
    settle(memory, key);
    return;
  }
  const delay = observation.nowMs - (latestCloseMs + durationMs);
  if (delay <= config.collectionDelayGraceMs) {
    settle(memory, key);
    return;
  }
  raise(memory, events, observation, config, key, notice(key, "WARNING", timeframe, `${timeframe} is ${delay} ms past the next expected close.`, "The last accepted candle is still the previous one after the grace period. No candle was invented."));
}

function raiseContinuity(memory: WatchdogMemory, events: WatchdogEvent[], observation: WatchdogObservation, config: WatchdogConfig, timeframe: "H1" | "H4", continuity: string | null): void {
  const key = timeframe === "H1" ? "CONTINUITY_H1" : "CONTINUITY_H4";
  if (continuity !== "gap" && continuity !== "restarted_after_gap") {
    settle(memory, key);
    return;
  }
  raise(memory, events, observation, config, key, notice("CONTINUITY_FAILURE", "WARNING", timeframe, `${timeframe} continuity ${continuity}.`, "The stored series reported a continuity gap. Archived candles were not stitched into the active epoch."));
}

function freshHeartbeat(observation: WatchdogObservation, config: WatchdogConfig): boolean {
  return observation.heartbeatAgeMs !== null && observation.heartbeatAgeMs <= config.heartbeatStaleMs;
}

function storeFailed(status: string | null): boolean {
  if (status === null || status === "ok" || status === "missing") return false;
  return status.includes("corrupt") || status.includes("error") || status.includes("unreadable");
}

function notice(kind: string, severity: WatchdogSeverity, timeframe: "H1" | "H4" | null, observed: string, explanation: string): Notice {
  return { kind, severity, timeframe, observed, explanation };
}

function make(observation: WatchdogObservation, item: Notice): WatchdogEvent {
  return { ...item, atMs: observation.nowMs, nextAction: SAFE_ACTION, signature: item.timeframe === null ? item.kind : `${item.kind}:${item.timeframe}` };
}

function cloneMemory(memory: WatchdogMemory): WatchdogMemory {
  return {
    tracks: Object.fromEntries(Object.entries(memory.tracks).map(([key, track]) => [key, { ...track }])),
    seenCandleKey: memory.seenCandleKey,
    seenSignalKey: memory.seenSignalKey,
    primed: memory.primed,
  };
}
