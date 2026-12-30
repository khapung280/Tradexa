import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { STRATEGY_IDS } from "../backtest/types.js";
import { DEMO_COLLECTION_OUTPUT_ROOT } from "../jforex/demoCollectionRun.js";
import { SUPERVISOR_TASK_NAME } from "../jforex/demoCollectionSchedule.js";
import { queryCollectorSightings, assessCollectionHealth } from "../jforex/demoCollectionSupervisor.js";
import { observeCollectorControl } from "../jforex/collectorResume.js";
import { describeContinuityStep, readDemoCandleStore, readDemoRejections, type DemoCandleRecord } from "../jforex/demoCandleStore.js";
import { activeDemoSeries } from "../jforex/demoCandleStore.js";
import { DEFAULT_DEMO_CANDLE_STORE_PATH, readDemoSignalPanel } from "../jforex/demoSignalPanel.js";
import { DEFAULT_DEMO_DATABASE_PATH, readEmergencyHalt } from "../jforex/emergencyHalt.js";
import { LAST_READ_ONLY_DEMO_OBSERVATION, lastObservationFreshness } from "../jforex/lastReadOnlyObservation.js";
import { evaluateClosedCandleStrategies, MINIMUM_BARS } from "../jforex/liveCandles.js";
import { createLiveQuoteProvider } from "../market/liveQuote.js";
import { DEFAULT_RISK_LIMITS, type RiskLimits } from "../risk/limits.js";

const HOUR_MS = 3_600_000;
const FOUR_HOUR_MS = 14_400_000;
const COLLECTOR_MARKERS = ["demo-collection-20261130.ts", "com.tradexa.jforexdemo.DemoAdapterMain"];
const SUPERVISOR_MARKERS = ["demo-collection-supervisor.ts"];

export type ProcessSighting = { pid: number; command: string };
export type TaskView = {
  registered: boolean;
  state: "ready" | "running" | "disabled" | "not_registered" | "unknown";
  statusText: string | null;
  lastResult?: number | null;
};

export type OperationsInput = {
  nowMs: number;
  storePath?: string;
  outputRoot?: string;
  riskLimits?: RiskLimits;
  collectors?: () => ProcessSighting[] | "unknown";
  task?: () => TaskView;
};

export async function readOperationalOverview(input: OperationsInput) {
  const storePath = input.storePath ?? DEFAULT_DEMO_CANDLE_STORE_PATH;
  const outputRoot = input.outputRoot ?? DEMO_COLLECTION_OUTPUT_ROOT;
  const limits = input.riskLimits ?? DEFAULT_RISK_LIMITS;
  const panel = readDemoSignalPanel(storePath, input.nowMs);
  const store = readDemoCandleStore(storePath);
  const rejections = readDemoRejections(storePath);
  const snapshotFreshness = lastObservationFreshness(input.nowMs);
  const quote = await createLiveQuoteProvider().quote("EURUSD", input.nowMs);
  const processes = safeProbe(input.collectors ?? defaultCollectors);
  const task = safeTask(input.task ?? defaultTask);
  const runs = listRuns(outputRoot);
  const activeRun = runs[0] ?? null;
  const collectorAlive = sightingState(processes, COLLECTOR_MARKERS);
  const brokerAlive = sightingState(processes, ["com.tradexa.jforexdemo.DemoAdapterMain"]);
  const supervisorAlive = sightingState(processes, SUPERVISOR_MARKERS);
  const progress = activeRun === null ? null : lastProgress(activeRun.progressPath);
  const heartbeatAt = typeof progress?.at === "string" ? progress.at : null;
  const heartbeatAgeMs = heartbeatAt === null ? null : input.nowMs - Date.parse(heartbeatAt);
  const heartbeat = heartbeatAt === null
    ? "unavailable"
    : heartbeatAgeMs !== null && heartbeatAgeMs > 90_000
      ? "stale"
      : "current";
  const loggedConnection = typeof progress?.connection === "string" ? progress.connection : null;
  const series = store.status === "ok" ? activeSeries(store.records) : null;
  const evaluated = series === null
    ? null
    : evaluateClosedCandleStrategies({ hourly: series.hourly, fourHour: series.fourHour, nowMs: input.nowMs });
  const exit = latestExit(runs);
  const sessionAccepted = sessionAcceptedFrom(progress);
  const health = assessCollectionHealth({
    collectorProcess: collectorAlive,
    brokerProcess: brokerAlive,
    loggedConnection,
    heartbeatAgeMs: heartbeatAgeMs !== null && Number.isFinite(heartbeatAgeMs) ? heartbeatAgeMs : null,
    latestExitReason: exit?.reason ?? null,
    sessionAccepted,
  });
  const liveAccepted = quote.ok;
  return {
    generatedAtMs: input.nowMs,
    api: { ok: true as const, mode: "read_only" as const },
    ordersEnabled: false as const,
    orderAuthorized: false as const,
    executionAvailable: false as const,
    manualDemoExecutionEnabled: false as const,
    liveTradingEnabled: false as const,
    system: {
      demoConnection: collectorAlive === "alive" ? (loggedConnection ?? "unknown") : collectorAlive === "stopped" ? "stopped" : "unknown",
      collectorProcess: collectorAlive,
      brokerAdapterProcess: brokerAlive,
      collectorRunId: collectorAlive === "alive" ? activeRun?.runId ?? null : null,
      lastRecordedRunId: activeRun?.runId ?? null,
      heartbeat,
      heartbeatAt,
      heartbeatAgeMs: heartbeatAgeMs !== null && Number.isFinite(heartbeatAgeMs) ? heartbeatAgeMs : null,
      collectionHealth: health,
      lastCandleAcceptedAt: panel.lastAcceptedAtUtc,
      supervisorTask: task,
      supervisorProcess: supervisorAlive,
      latestExit: exit,
      dashboardApi: "ok" as const,
      sessionState: typeof progress?.sessionState === "string" ? progress.sessionState : null,
      consecutiveSessionFailures: typeof progress?.consecutiveSessionFailures === "number" ? progress.consecutiveSessionFailures : null,
    },
    collectorControl: observeCollectorControl({
      nowMs: input.nowMs,
      outputRoot,
      storePath,
      sightings: processes,
      health,
      runId: collectorAlive === "alive" ? activeRun?.runId ?? null : activeRun?.runId ?? null,
      heartbeatAt,
      h1EpochId: panel.h1EpochId,
      h4EpochId: panel.h4EpochId,
      h1AcceptedAt: panel.h1LatestOpenUtc,
      h4AcceptedAt: panel.h4LatestOpenUtc,
      continuityStatus: panel.continuityStatus,
    }),
    collection: {
      required: MINIMUM_BARS,
      storedRecords: store.status === "ok" ? store.records.length : null,
      storeStatus: store.status === "ok" ? "ok" : store.status === "missing" ? "missing" : store.reason,
      accountFingerprintMasked: panel.accountFingerprintMasked,
      h1: timeframeView("H1", series, panel, rejections, HOUR_MS),
      h4: timeframeView("H4", series, panel, rejections, FOUR_HOUR_MS),
      continuityStatus: panel.continuityStatus,
      continuity: store.status === "ok" ? { h1: continuityWatch(store.records, "H1"), h4: continuityWatch(store.records, "H4") } : null,
      rejectionLog: {
        status: rejections.status,
        reason: rejections.status === "corrupt" ? rejections.reason : null,
        count: rejections.status === "ok" ? rejections.records.length : null,
        latest: rejections.status === "ok" ? rejections.records[rejections.records.length - 1] ?? null : null,
      },
      signalState: panel.panelState,
      activity: store.status === "ok" ? candleActivity(store.records, rejections) : [],
    },
    market: {
      symbol: "EURUSD" as const,
      live: liveAccepted
        ? {
            classification: "LIVE_QUOTE" as const,
            source: quote.quote.source,
            bid: quote.quote.bid,
            ask: quote.quote.ask,
            spreadPips: quote.quote.spreadPips,
            quotedAtMs: quote.quote.quotedAtMs,
            freshness: "accepted" as const,
          }
        : {
            classification: "UNAVAILABLE" as const,
            source: null,
            bid: null,
            ask: null,
            spreadPips: null,
            quotedAtMs: null,
            freshness: quote.ok ? "accepted" : quote.code,
          },
      historical: {
        classification: "HISTORICAL_CSV" as const,
        source: "Dukascopy native bid CSV. Not a live feed. Not the DEMO strategy series.",
        note: "Shown on the Market page. Not used as DEMO collection progress.",
      },
      recordedSnapshot: {
        classification: "STALE_RECORDED_SNAPSHOT" as const,
        source: LAST_READ_ONLY_DEMO_OBSERVATION.source,
        observedAt: LAST_READ_ONLY_DEMO_OBSERVATION.eurusdBrokerTimestamp,
        bid: LAST_READ_ONLY_DEMO_OBSERVATION.eurusdBid,
        ask: LAST_READ_ONLY_DEMO_OBSERVATION.eurusdAsk,
        freshness: snapshotFreshness.eurusd,
        usableForCurrentPreflight: false as const,
      },
    },
    strategies: {
      ids: STRATEGY_IDS,
      verdict: evaluated?.verdict ?? panel.consensus,
      hourlyStatus: evaluated?.hourlyStatus ?? panel.hourlyStatus,
      fourHourStatus: evaluated?.fourHourStatus ?? panel.fourHourStatus,
      rows: strategyRows(evaluated),
      evaluatedAtMs: input.nowMs,
    },
    signal: {
      state: panel.panelState,
      detail: panel.detail,
      h1Readiness: panel.hourlyStatus,
      h4Readiness: panel.fourHourStatus,
      consensus: panel.consensus,
      warmupEligible: panel.warmupEligible,
      candidate: panel.candidate === null ? null : { direction: panel.candidate.direction, evidenceReference: panel.candidate.evidenceReference },
      reason: panel.detail,
      evaluatedAtMs: input.nowMs,
    },
    safety: {
      mode: "DEMO_PLANNING_AND_TESTING_ONLY" as const,
      ordersEnabled: false as const,
      orderAuthorized: false as const,
      executionAvailable: false as const,
      manualDemoExecutionEnabled: false as const,
      liveTradingEnabled: false as const,
      emergencyHalt: readEmergencyHalt(DEFAULT_DEMO_DATABASE_PATH),
      maxRiskPercent: limits.maxRiskPercent,
      maxLots: limits.maxLots,
      maxDailyLoss: limits.maxDailyLoss,
      orderLifecycle: "NO_ORDER_SUBMISSION" as const,
      executionStatus: "NOT_AUTHORIZED" as const,
    },
    events: eventsFrom(outputRoot, runs, rejections, input.nowMs),
  };
}

function timeframeView(
  period: "H1" | "H4",
  series: ReturnType<typeof activeSeries>,
  panel: ReturnType<typeof readDemoSignalPanel>,
  rejections: ReturnType<typeof readDemoRejections>,
  durationMs: number,
) {
  if (series === null) {
    return emptyTimeframe();
  }
  const candles = period === "H1" ? series.hourly : series.fourHour;
  const latest = candles[candles.length - 1];
  const epochId = period === "H1" ? series.hourlyEpochId : series.fourHourEpochId;
  const inventory = candleInventory(series.records, period, epochId);
  const epochRecords = series.records.filter((record) => record.period === period && record.epochId === epochId);
  const acceptedAt = epochRecords.reduce<number | null>((latestAt, record) => latestAt === null || record.acceptedAtMs > latestAt ? record.acceptedAtMs : latestAt, null);
  const rejected = rejectionSummary(rejections, period);
  const count = inventory === null ? null : candles.length;
  return {
    accepted: count,
    stored: inventory?.stored ?? null,
    archived: inventory?.archived ?? null,
    epochCount: inventory?.epochCount ?? null,
    inventoryStatus: inventory?.status ?? "unavailable",
    required: MINIMUM_BARS,
    progressPercent: count === null ? null : Number(((count / MINIMUM_BARS) * 100).toFixed(1)),
    storedProgressPercent: inventory === null ? null : Number(((inventory.stored / MINIMUM_BARS) * 100).toFixed(1)),
    epochId: period === "H1" ? panel.h1EpochId : panel.h4EpochId,
    latestOpenUtc: latest === undefined ? null : new Date(latest.timeMs).toISOString(),
    latestCloseUtc: latest === undefined ? null : new Date(latest.timeMs + durationMs).toISOString(),
    lastAcceptedAtUtc: acceptedAt === null ? null : new Date(acceptedAt).toISOString(),
    continuity: epochRecords[epochRecords.length - 1]?.continuity ?? "none",
    rejectedCount: rejected.count,
    latestRejection: rejected.reason,
  };
}

function candleInventory(
  records: readonly DemoCandleRecord[],
  period: "H1" | "H4",
  activeEpochId: string | null,
): { stored: number; archived: number; epochCount: number; status: "ok" } | null {
  const mine = records.filter((record) => record.period === period);
  const fingerprints = new Set(mine.map((record) => record.accountFingerprint));
  if (fingerprints.size > 1) {
    return null;
  }
  const opens = new Set<number>();
  for (const record of mine) {
    if (opens.has(record.timeMs)) {
      return null;
    }
    opens.add(record.timeMs);
  }
  const epochs = new Set(mine.map((record) => record.epochId));
  const active = activeEpochId === null ? 0 : mine.filter((record) => record.epochId === activeEpochId).length;
  return {
    stored: mine.length,
    archived: mine.length - active,
    epochCount: epochs.size,
    status: "ok",
  };
}

function candleActivity(
  records: readonly DemoCandleRecord[],
  rejections: ReturnType<typeof readDemoRejections>,
) {
  const accepted = [...records].sort((left, right) => left.acceptedAtMs - right.acceptedAtMs || left.timeMs - right.timeMs);
  const seen = new Set<string>();
  const totals = { H1: 0, H4: 0 };
  const rows: {
    id: string;
    status: "accepted" | "rejected";
    timeframe: "H1" | "H4" | null;
    openMs: number | null;
    closeMs: number | null;
    acceptedAtMs: number | null;
    epochId: string | null;
    totalStoredAfter: number | null;
    reason: string | null;
  }[] = [];
  for (const record of accepted) {
    const id = `${record.period}:${record.epochId}:${record.timeMs}`;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    totals[record.period] += 1;
    const duration = record.period === "H1" ? HOUR_MS : FOUR_HOUR_MS;
    rows.push({
      id,
      status: "accepted",
      timeframe: record.period,
      openMs: record.timeMs,
      closeMs: record.timeMs + duration,
      acceptedAtMs: record.acceptedAtMs,
      epochId: record.epochId,
      totalStoredAfter: totals[record.period],
      reason: null,
    });
  }
  if (rejections.status === "ok") {
    for (const record of rejections.records) {
      const id = `rejected:${record.timeframe ?? "unknown"}:${record.timeMs ?? "none"}:${record.recordedAtMs}:${record.reason}`;
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      rows.push({
        id,
        status: "rejected",
        timeframe: record.timeframe,
        openMs: record.timeMs,
        closeMs: null,
        acceptedAtMs: record.recordedAtMs,
        epochId: record.epochId,
        totalStoredAfter: null,
        reason: record.reason,
      });
    }
  }
  return rows.sort((left, right) => (right.acceptedAtMs ?? 0) - (left.acceptedAtMs ?? 0) || (right.closeMs ?? 0) - (left.closeMs ?? 0) || (right.openMs ?? 0) - (left.openMs ?? 0)).slice(0, 40);
}

function emptyTimeframe() {
  return {
    accepted: null,
    stored: null,
    archived: null,
    epochCount: null,
    inventoryStatus: "unavailable",
    required: MINIMUM_BARS,
    progressPercent: null,
    storedProgressPercent: null,
    epochId: null,
    latestOpenUtc: null,
    latestCloseUtc: null,
    lastAcceptedAtUtc: null,
    continuity: "unavailable",
    rejectedCount: null,
    latestRejection: null,
  };
}

function activeSeries(records: readonly DemoCandleRecord[]) {
  const fingerprint = records[0]?.accountFingerprint;
  if (fingerprint === undefined) {
    return null;
  }
  const series = activeDemoSeries(records, fingerprint);
  if (series.status !== "ok") {
    return null;
  }
  return { ...series, records };
}

function sessionAcceptedFrom(progress: Record<string, unknown> | null): boolean | null {
  if (progress === null) {
    return null;
  }
  const hourly = progress.h1Accepted;
  const fourHour = progress.h4Accepted;
  if (typeof hourly !== "number" && typeof fourHour !== "number") {
    return null;
  }
  return (typeof hourly === "number" ? hourly : 0) + (typeof fourHour === "number" ? fourHour : 0) > 0;
}

function continuityWatch(records: readonly DemoCandleRecord[], period: "H1" | "H4") {
  const mine = records.filter((record) => record.period === period);
  if (mine.length === 0) {
    return { status: "unavailable" as const, latest: null, latestGap: null };
  }
  let latestGap: (ReturnType<typeof describeContinuityStep> & { previousEpochId: string; currentEpochId: string }) | null = null;
  for (let index = 1; index < mine.length; index += 1) {
    const previous = mine[index - 1];
    const current = mine[index];
    if (previous === undefined || current === undefined) {
      continue;
    }
    const step = describeContinuityStep(previous.timeMs, current.timeMs, period);
    if (step.step === "gap") {
      latestGap = { ...step, previousEpochId: previous.epochId, currentEpochId: current.epochId };
    }
  }
  const last = mine[mine.length - 1];
  const before = mine.length < 2 ? null : mine[mine.length - 2] ?? null;
  if (last === undefined) {
    return { status: "unavailable" as const, latest: null, latestGap };
  }
  return {
    status: "ok" as const,
    latest: {
      ...describeContinuityStep(before?.timeMs ?? null, last.timeMs, period),
      previousEpochId: before?.epochId ?? null,
      currentEpochId: last.epochId,
    },
    latestGap,
  };
}

function rejectionSummary(rejections: ReturnType<typeof readDemoRejections>, period: "H1" | "H4"): { count: number | null; reason: string | null } {
  if (rejections.status === "missing") {
    return { count: null, reason: null };
  }
  if (rejections.status === "corrupt") {
    return { count: null, reason: rejections.reason };
  }
  const rows = rejections.records.filter((record) => record.timeframe === period);
  return { count: rows.length, reason: rows[rows.length - 1]?.reason ?? null };
}

function strategyRows(evaluated: ReturnType<typeof evaluateClosedCandleStrategies> | null) {
  return (["H1", "H4"] as const).flatMap((timeframe) => STRATEGY_IDS.map((id) => {
    const found = evaluated?.decisions.find((item) => item.timeframe === timeframe && item.id === id);
    const status = timeframe === "H1" ? evaluated?.hourlyStatus : evaluated?.fourHourStatus;
    if (found === undefined) {
      return {
        id,
        timeframe,
        decision: null,
        evaluationStatus: "not_evaluated" as const,
        reason: status ?? "unavailable",
      };
    }
    return {
      id,
      timeframe,
      decision: found.decision,
      evaluationStatus: "evaluated" as const,
      reason: null,
    };
  }));
}

function sightingState(processes: ProcessSighting[] | "unknown", markers: readonly string[]): "alive" | "stopped" | "unknown" {
  if (processes === "unknown") {
    return "unknown";
  }
  return processes.some((row) => markers.some((marker) => row.command.includes(marker))) ? "alive" : "stopped";
}

function safeProbe(probe: () => ProcessSighting[] | "unknown"): ProcessSighting[] | "unknown" {
  try {
    return probe();
  } catch {
    return "unknown";
  }
}

function safeTask(probe: () => TaskView): TaskView {
  try {
    return probe();
  } catch {
    return { registered: false, state: "unknown", statusText: null };
  }
}

type RunFile = { runId: string; progressPath: string; exitPath: string; progressMtimeMs: number };

function listRuns(outputRoot: string): RunFile[] {
  let names: string[] = [];
  try {
    names = readdirSync(outputRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith("collector.lock")).map((entry) => entry.name);
  } catch {
    return [];
  }
  const runs: RunFile[] = [];
  for (const runId of names) {
    const progressPath = join(outputRoot, runId, "progress.jsonl");
    if (!existsSync(progressPath)) {
      continue;
    }
    try {
      runs.push({ runId, progressPath, exitPath: join(outputRoot, runId, "exit.json"), progressMtimeMs: statSync(progressPath).mtimeMs });
    } catch {
      continue;
    }
  }
  return runs.sort((left, right) => right.progressMtimeMs - left.progressMtimeMs).slice(0, 4);
}

function lastProgress(path: string): Record<string, unknown> | null {
  const text = readTail(path);
  if (text === null) {
    return null;
  }
  const lines = text.split(/\n/).filter((line) => line.startsWith("{") && line.endsWith("}"));
  const last = lines[lines.length - 1];
  if (last === undefined) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(last);
    return parsed !== null && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function latestExit(runs: readonly RunFile[]): { runId: string; reason: string; at: string | null } | null {
  for (const run of runs) {
    if (!existsSync(run.exitPath)) {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(readFileSync(run.exitPath, "utf8"));
      if (parsed !== null && typeof parsed === "object" && "reason" in parsed && typeof parsed.reason === "string") {
        const at = "at" in parsed && typeof parsed.at === "string" ? parsed.at : null;
        return { runId: run.runId, reason: parsed.reason, at };
      }
    } catch {
      return { runId: run.runId, reason: "exit_unreadable", at: null };
    }
  }
  return null;
}

function eventsFrom(outputRoot: string, runs: readonly RunFile[], rejections: ReturnType<typeof readDemoRejections>, nowMs: number) {
  const events: { at: string | null; category: string; timeframe: "H1" | "H4" | null; text: string }[] = [];
  for (const run of runs) {
    const progress = lastProgress(run.progressPath);
    if (progress !== null && typeof progress.at === "string") {
      events.push({
        at: progress.at,
        category: "connection",
        timeframe: null,
        text: `Run ${run.runId} heartbeat ${String(progress.connection ?? "unknown")}`,
      });
    }
    if (existsSync(run.exitPath)) {
      const exit = latestExit([run]);
      if (exit !== null) {
        events.push({ at: exit.at, category: exit.reason.includes("continuity") ? "continuity" : "collector", timeframe: null, text: `Run ${exit.runId} exited ${exit.reason}` });
      }
    }
  }
  const supervisorLog = join(outputRoot, "supervisor.jsonl");
  const supervisorText = readTail(supervisorLog);
  if (supervisorText !== null) {
    for (const line of supervisorText.split(/\n/).filter((item) => item.startsWith("{"))) {
      try {
        const parsed: unknown = JSON.parse(line);
        if (parsed !== null && typeof parsed === "object" && "alert" in parsed && typeof parsed.alert === "string") {
          const at = "at" in parsed && typeof parsed.at === "string" ? parsed.at : null;
          events.push({ at, category: "supervisor", timeframe: null, text: `Supervisor ${parsed.alert}` });
        }
      } catch {
        continue;
      }
    }
  }
  if (rejections.status === "ok") {
    for (const record of rejections.records.slice(-8)) {
      events.push({
        at: new Date(record.recordedAtMs).toISOString(),
        category: "candle",
        timeframe: record.timeframe,
        text: `Rejected ${record.timeframe ?? "candle"} ${record.reason}`,
      });
    }
  }
  events.push({ at: new Date(nowMs).toISOString(), category: "api", timeframe: null, text: "Operations overview read completed" });
  return events.slice(-40);
}

function readTail(path: string): string | null {
  let fd: number | null = null;
  try {
    const size = statSync(path).size;
    const start = Math.max(0, size - 48_000);
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(size - start);
    readSync(fd, buffer, 0, buffer.length, start);
    return buffer.toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      closeSync(fd);
    }
  }
}

function defaultCollectors(): ProcessSighting[] | "unknown" {
  return queryCollectorSightings();
}

function defaultTask(): TaskView {
  if (process.platform !== "win32") {
    return { registered: false, state: "unknown", statusText: null };
  }
  try {
    const output = execFileSync("schtasks.exe", ["/query", "/tn", SUPERVISOR_TASK_NAME, "/fo", "LIST", "/v"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 8_000,
    });
    const status = /Status:\s+(.+)/i.exec(output)?.[1]?.trim().toLowerCase() ?? "";
    const stateText = /Scheduled Task State:\s+(.+)/i.exec(output)?.[1]?.trim().toLowerCase() ?? "";
    const lastResultText = /Last Result:\s+(-?\d+)/i.exec(output)?.[1];
    const lastResult = lastResultText === undefined ? null : Number(lastResultText);
    if (stateText.includes("disabled")) {
      return { registered: true, state: "disabled", statusText: status || stateText, lastResult };
    }
    if (status === "running") {
      return { registered: true, state: "running", statusText: status, lastResult };
    }
    if (status === "ready") {
      return { registered: true, state: "ready", statusText: status, lastResult };
    }
    return { registered: true, state: "unknown", statusText: status || null, lastResult };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.toLowerCase().includes("cannot find")) {
      return { registered: false, state: "not_registered", statusText: null };
    }
    return { registered: false, state: "unknown", statusText: null };
  }
}
