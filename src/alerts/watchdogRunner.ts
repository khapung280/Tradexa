import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO_COLLECTION_OUTPUT_ROOT } from "../jforex/demoCollectionRun.js";
import { readOperationalOverview } from "../web/operations.js";
import { createPushTransport } from "./pushTransport.js";
import { notifyRegistrations } from "./pushRegistry.js";
import { emptyWatchdogMemory, evaluateWatchdog, type WatchdogMemory, type WatchdogObservation } from "./watchdog.js";

const STATE_FILE = "watchdog-state.json";
const EVENT_FILE = "watchdog-events.jsonl";

export function startWatchdog(env: NodeJS.ProcessEnv, outputRoot = DEMO_COLLECTION_OUTPUT_ROOT): { stop: () => void } | null {
  if (env.TRADEXA_WATCHDOG_ENABLED !== "true") return null;
  let memory = readMemory(join(outputRoot, STATE_FILE));
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      const view = await readOperationalOverview({ nowMs: Date.now() });
      const evaluated = evaluateWatchdog(memory, observationFromOverview(view));
      memory = evaluated.memory;
      mkdirSync(outputRoot, { recursive: true });
      writeFileSync(join(outputRoot, STATE_FILE), `${JSON.stringify(memory)}\n`);
      const transport = createPushTransport(env);
      for (const item of evaluated.events) {
        const deliveries = transport.status() === "CONFIGURED"
          ? await notifyRegistrations(outputRoot, transport, {
              title: item.kind,
              body: item.observed,
              data: { kind: item.kind, severity: item.severity, observed: item.observed, explanation: item.explanation, nextAction: item.nextAction, atMs: String(item.atMs), timeframe: item.timeframe ?? "" },
            })
          : [];
        appendFileSync(join(outputRoot, EVENT_FILE), `${JSON.stringify({ atMs: item.atMs, kind: item.kind, severity: item.severity, push: transport.status(), deliveries: deliveries.length > 0 ? deliveries : ["NOT_CONFIGURED"] })}\n`);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.name : "error";
      console.error(`Tradexa watchdog check failed: ${reason}`);
    }
  };
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
  return { stop: () => { stopped = true; clearInterval(timer); } };
}

export function observationFromOverview(view: {
  generatedAtMs: number;
  system: {
    collectorProcess: "alive" | "stopped" | "unknown";
    brokerAdapterProcess: "alive" | "stopped" | "unknown";
    demoConnection: string;
    heartbeatAgeMs: number | null;
    collectionHealth: string;
    supervisorTask: { registered: boolean; state: string; lastResult?: number | null };
  };
  collection: {
    storeStatus: string;
    signalState: string | null;
    h1: { continuity: string | null; latestCloseUtc: string | null; latestOpenUtc: string | null };
    h4: { continuity: string | null; latestCloseUtc: string | null; latestOpenUtc: string | null };
  };
  collectorControl: { state: string };
}, hostReachable = true): WatchdogObservation {
  const h1Open = view.collection.h1.latestOpenUtc;
  const h4Open = view.collection.h4.latestOpenUtc;
  return {
    nowMs: view.generatedAtMs,
    hostReachable,
    collectorProcess: view.system.collectorProcess,
    brokerProcess: view.system.brokerAdapterProcess,
    loggedConnection: view.system.collectorProcess === "alive" ? view.system.demoConnection : null,
    heartbeatAgeMs: view.system.heartbeatAgeMs,
    collectionHealth: view.system.collectionHealth,
    supervisorTaskRegistered: view.system.supervisorTask.registered,
    supervisorTaskState: view.system.supervisorTask.state,
    taskLastResult: view.system.supervisorTask.lastResult ?? null,
    storeStatus: view.collection.storeStatus,
    h1Continuity: view.collection.h1.continuity,
    h4Continuity: view.collection.h4.continuity,
    h1LatestCloseMs: parseTime(view.collection.h1.latestCloseUtc),
    h4LatestCloseMs: parseTime(view.collection.h4.latestCloseUtc),
    recoveryState: view.collectorControl.state,
    signalState: view.collection.signalState,
    acceptedCandleKey: h1Open === null && h4Open === null ? null : `${h1Open ?? ""}|${h4Open ?? ""}`,
  };
}

function parseTime(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function readMemory(file: string): WatchdogMemory {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as WatchdogMemory;
    if (parsed.tracks === undefined || typeof parsed.primed !== "boolean") return emptyWatchdogMemory();
    return parsed;
  } catch {
    return emptyWatchdogMemory();
  }
}
