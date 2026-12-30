import { dirname } from "node:path";
import { isoUtc } from "../trader-entry/time.js";
import { loadTraderObservationDashboard, type TraderObservationDashboard } from "../trader-observation/dashboard.js";
import { readMarketSession } from "./calendar.js";
import { evaluateMonitorHealth } from "./health.js";
import { marketMonitorPaths } from "./paths.js";
import { pidAlive, readMarketMonitorLock, readMarketMonitorState } from "./persist.js";
import { emptyWatchlist } from "./watchlist.js";
import {
  DASHBOARD_REFRESH_MS,
  DEFAULT_MARKET_MONITOR_STATE,
  MARKET_MONITOR_NOTE,
  type MarketMonitorState,
} from "./types.js";

export type TraderMarketMonitorDashboard = {
  readonly state: MarketMonitorState | null;
  readonly error: string | null;
  readonly session: MarketMonitorState["session"];
  readonly worker_running: boolean;
  readonly worker_owner: string | null;
  readonly health: MarketMonitorState["health"];
  readonly stale: boolean;
  readonly data_stale: boolean;
  readonly worker_stale: boolean;
  readonly heartbeat_age_ms: number | null;
  readonly poll_age_ms: number | null;
  readonly last_market_data_utc: string | null;
  readonly refresh_interval_ms: number;
  readonly credentialSource: "paper";
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly liveTradingEnabled: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly signalEligible: false;
  readonly practiceOrderNetworkEnabled: false;
  readonly observation: TraderObservationDashboard;
  readonly note: string;
};

const NOTE = "Read-only market-session monitor. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not authorization. This page cannot approve, submit, execute, cancel, or modify an order. Monitoring stops when the local Tradexa backend or computer is stopped.";

export function loadTraderMarketMonitorDashboard(input: {
  readonly statePath?: string;
  readonly lockPath?: string;
  readonly observationStatePath?: string;
  readonly observationHistoryPath?: string;
  readonly observationEventsPath?: string;
  readonly nowMs?: number;
} = {}): TraderMarketMonitorDashboard {
  const paths = marketMonitorPaths();
  const statePath = input.statePath ?? DEFAULT_MARKET_MONITOR_STATE;
  const lockPath = input.lockPath ?? paths.lock;
  const nowMs = input.nowMs ?? Date.now();
  const session = readMarketSession(nowMs);
  const observation = loadTraderObservationDashboard({
    workDir: dirname(dirname(statePath)),
    ...(input.observationStatePath !== undefined ? { statePath: input.observationStatePath } : {}),
    ...(input.observationHistoryPath !== undefined ? { historyPath: input.observationHistoryPath } : {}),
    ...(input.observationEventsPath !== undefined ? { eventsPath: input.observationEventsPath } : {}),
    nowMs,
  });
  try {
    const raw = readMarketMonitorState(statePath);
    const lock = readMarketMonitorLock(lockPath);
    const workerRunning = lock !== null && pidAlive(lock.pid);
    const pollInterval = raw?.poll_interval_ms ?? 60_000;
    const quoteStale = (raw?.watchlist ?? []).some((item) => item.quote_status === "STALE" || item.quote_status === "DATA UNAVAILABLE");
    const diagnostics = evaluateMonitorHealth({
      workerRunning,
      heartbeatUtc: lock?.heartbeat_utc ?? null,
      lastSuccessUtc: raw?.last_success_utc ?? null,
      pollIntervalMs: pollInterval,
      nowMs,
      stateHealth: raw?.health ?? null,
      dataFreshness: raw?.data_freshness ?? null,
      quoteStale: session.cash_session_open ? quoteStale : false,
    });
    if (raw === null) {
      return empty(`No market monitor state at ${statePath} yet.`, session, workerRunning, lock?.owner ?? null, diagnostics, observation);
    }
    const state: MarketMonitorState = {
      ...raw,
      watchlist: raw.watchlist ?? emptyWatchlist(session.cash_session_open ? "DATA UNAVAILABLE" : "MARKET CLOSED"),
      worker_running: workerRunning,
      worker_owner: workerRunning ? (lock?.owner ?? raw.worker_owner) : null,
      health: diagnostics.health,
      session: raw.session.date_ny === session.date_ny ? { ...raw.session, time_ny: session.time_ny } : session,
    };
    return {
      state,
      error: null,
      session,
      worker_running: workerRunning,
      worker_owner: workerRunning ? (lock?.owner ?? null) : null,
      health: diagnostics.health,
      stale: diagnostics.data_stale,
      data_stale: diagnostics.data_stale,
      worker_stale: diagnostics.worker_stale,
      heartbeat_age_ms: diagnostics.heartbeat_age_ms,
      poll_age_ms: diagnostics.poll_age_ms,
      last_market_data_utc: raw.last_success_utc,
      refresh_interval_ms: DASHBOARD_REFRESH_MS,
      credentialSource: "paper",
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      liveTradingEnabled: false,
      orderAuthorized: false,
      submissionEnabled: false,
      signalEligible: false,
      practiceOrderNetworkEnabled: false,
      observation,
      note: NOTE,
    };
  } catch (error) {
    return empty(error instanceof Error ? error.message : "trader-market-monitor failed", session, false, null, evaluateMonitorHealth({
      workerRunning: false,
      heartbeatUtc: null,
      lastSuccessUtc: null,
      pollIntervalMs: 60_000,
      nowMs,
      stateHealth: "error",
    }), observation);
  }
}

function empty(
  error: string,
  session: MarketMonitorState["session"],
  workerRunning: boolean,
  owner: string | null,
  diagnostics: ReturnType<typeof evaluateMonitorHealth>,
  observation: TraderObservationDashboard,
): TraderMarketMonitorDashboard {
  return {
    state: null,
    error,
    session,
    worker_running: workerRunning,
    worker_owner: owner,
    health: diagnostics.health,
    stale: true,
    data_stale: true,
    worker_stale: diagnostics.worker_stale,
    heartbeat_age_ms: diagnostics.heartbeat_age_ms,
    poll_age_ms: diagnostics.poll_age_ms,
    last_market_data_utc: null,
    refresh_interval_ms: DASHBOARD_REFRESH_MS,
    credentialSource: "paper",
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    liveTradingEnabled: false,
    orderAuthorized: false,
    submissionEnabled: false,
    signalEligible: false,
    practiceOrderNetworkEnabled: false,
    observation,
    note: `${NOTE} ${MARKET_MONITOR_NOTE} Last checked ${isoUtc(Date.now())}.`,
  };
}
