import { createHash } from "node:crypto";
import { formatNy, isoUtc } from "../trader-entry/time.js";
import type { MarketMonitorCandidate, MarketMonitorState } from "../trader-market-monitor/types.js";
import type { PaperReadinessStage } from "../trader-paperreadiness/types.js";
import type { PaperValidationState } from "../trader-papervalidation/types.js";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../trader-paperbroker/types.js";
import { TraderObservationError } from "./errors.js";
import { observationPaths, type ObservationPaths } from "./paths.js";
import {
  appendEvent,
  appendHistory,
  ensureObservationDir,
  readEvents,
  readFingerprintIndex,
  readHistory,
  readObservationState,
  writeFingerprintIndex,
  writeObservationState,
} from "./persist.js";
import { buildPaperTradeProposal } from "./proposal.js";
import { buildObservationStages, candidateStatusFromStages } from "./stages.js";
import {
  OBSERVATION_EVENT_LIMIT,
  OBSERVATION_HISTORY_LIMIT,
  OBSERVATION_NOTE,
  type ObservationCandidate,
  type ObservationEvent,
  type ObservationState,
} from "./types.js";

export type ObservationCandidateInput = {
  readonly monitor: MarketMonitorCandidate;
  readonly readinessStages: readonly PaperReadinessStage[];
  readonly validation: PaperValidationState | null;
  readonly setupScore: number | null;
  readonly source: string;
  readonly feed: string | null;
  readonly trigger: string;
  readonly triggerPrice: number | null;
  readonly quoteStatus?: string | null;
};

export function observationFingerprint(symbol: string, setup: string, candle: string, trigger: string): string {
  return `${symbol}|${setup}|${candle}|${trigger}`;
}

export function recordObservationFromMonitor(input: {
  readonly workDir?: string;
  readonly nowMs: number;
  readonly monitor: MarketMonitorState;
  readonly candidates?: readonly ObservationCandidateInput[];
  readonly reconciliationStatus?: string | null;
  readonly write?: boolean;
}): ObservationState {
  if (TRADER_PAPER_ORDER_SUBMISSION_ENABLED) {
    throw new TraderObservationError("PaperBroker submission is enabled. Observation refuses to run.");
  }
  const paths = observationPaths(input.workDir !== undefined ? { workDir: input.workDir } : {});
  if (input.write !== false) ensureObservationDir(paths);
  const prior = input.write === false ? null : safeReadState(paths.state);
  const fingerprints = input.write === false ? new Set<string>() : safeIndex(paths);
  const history = input.write === false ? { records: [] as ObservationCandidate[], corrupt: 0 } : readHistory(paths.history);
  const eventsRead = input.write === false ? { events: [] as ObservationEvent[], corrupt: 0 } : readEvents(paths.events);
  const recorded: ObservationCandidate[] = [];
  const newEvents: ObservationEvent[] = [];

  if (history.corrupt > 0 || eventsRead.corrupt > 0) {
    newEvents.push(event(input.nowMs, "corrupt_record", `Skipped ${history.corrupt + eventsRead.corrupt} corrupted observation record(s). Earlier valid evidence was preserved.`));
  }

  classifyMonitorEvents(input.nowMs, input.monitor, newEvents);

  for (const item of input.candidates ?? []) {
    const fingerprint = observationFingerprint(
      item.monitor.symbol,
      item.monitor.setup_type,
      item.monitor.candle_timestamp_utc,
      item.trigger,
    );
    if (item.monitor.duplicate || (fingerprints.has(fingerprint) && item.monitor.status !== "CANDIDATE_BLOCKED")) {
      newEvents.push(event(input.nowMs, "duplicate_suppressed", `Duplicate observation suppressed for ${item.monitor.symbol} ${item.monitor.setup_type}.`));
      const previous = history.records.find((row) => row.fingerprint === fingerprint)
        ?? prior?.candidates.find((row) => row.fingerprint === fingerprint);
      if (previous !== undefined) recorded.push(previous);
      continue;
    }
    const stages = item.monitor.stages.length === 0
      ? buildObservationStages({
        nowMs: input.nowMs,
        readinessStages: [],
        validation: null,
        freshness: input.monitor.data_freshness,
        candleTimestampUtc: item.monitor.candle_timestamp_utc,
        blockedReason: item.monitor.reason ?? "candidate blocked before later stages ran",
      })
      : buildObservationStages({
        nowMs: input.nowMs,
        readinessStages: item.readinessStages.length > 0 ? item.readinessStages : item.monitor.stages,
        validation: item.validation,
        freshness: input.monitor.data_freshness,
        candleTimestampUtc: item.monitor.candle_timestamp_utc,
      });
    const mapped = candidateStatusFromStages(stages);
    const candidate: ObservationCandidate = {
      observation_id: createHash("sha256").update(`${fingerprint}|${isoUtc(input.nowMs)}`, "utf8").digest("hex").slice(0, 16),
      fingerprint,
      symbol: item.monitor.symbol,
      setup_type: item.monitor.setup_type,
      detected_at_utc: isoUtc(input.nowMs),
      detected_at_ny: formatNy(input.nowMs),
      candle_timestamp_utc: item.monitor.candle_timestamp_utc,
      trigger: item.trigger,
      trigger_price: item.triggerPrice,
      source: item.source,
      feed: item.feed,
      setup_score: item.setupScore,
      live_evaluation: input.monitor.live_evaluation,
      status: mapped.status,
      reason: mapped.reason ?? item.monitor.reason,
      stages,
      proposal: buildPaperTradeProposal({
        nowMs: input.nowMs,
        workDir: paths.workDir,
        symbol: item.monitor.symbol,
        setup: item.monitor.setup_type,
        candidateStatus: mapped.status,
        validation: item.validation,
        dataFreshness: input.monitor.data_freshness,
        quoteStatus: item.quoteStatus ?? null,
        liveEvaluation: input.monitor.live_evaluation,
      }),
      orderAuthorized: false,
      submitted: false,
    };
    recorded.push(candidate);
    fingerprints.add(fingerprint);
    if (input.write !== false) appendHistory(paths.history, candidate);
  }

  if (input.write !== false) {
    for (const item of newEvents) appendEvent(paths.events, item);
    writeFingerprintIndex(paths.index, fingerprints);
  }

  const allHistory = input.write === false ? recorded : readHistory(paths.history).records;
  const allEvents = input.write === false ? newEvents : readEvents(paths.events).events;
  const next = assemble({
    nowMs: input.nowMs,
    monitor: input.monitor,
    candidates: recorded,
    historyCount: allHistory.length,
    events: allEvents.slice(-OBSERVATION_EVENT_LIMIT),
    prior,
    reconciliationStatus: input.reconciliationStatus ?? input.candidates?.find((item) => item.validation !== null)?.validation?.reconciliation_status ?? prior?.reconciliation_status ?? null,
  });
  if (input.write === false) return { ...next, checksum: "" };
  return writeObservationState(paths.state, next);
}

export function recordObservationEvent(input: {
  readonly workDir?: string;
  readonly nowMs?: number;
  readonly kind: ObservationEvent["kind"];
  readonly detail: string;
}): void {
  const paths = observationPaths(input.workDir !== undefined ? { workDir: input.workDir } : {});
  ensureObservationDir(paths);
  appendEvent(paths.events, event(input.nowMs ?? Date.now(), input.kind, input.detail));
}

function classifyMonitorEvents(nowMs: number, monitor: MarketMonitorState, events: ObservationEvent[]): void {
  events.push(event(nowMs, "poll", `Poll ${monitor.status}. Watchlist ${monitor.symbols_scanned}/${monitor.watchlist_size}.`));
  const joined = `${monitor.reason ?? ""} ${monitor.errors.join(" ")}`;
  if (/rate_limited|429/.test(joined)) {
    events.push(event(nowMs, "rate_limit", monitor.reason ?? "market-data rate limit"));
  } else if (monitor.data_freshness === "stale" || /stale/.test(joined)) {
    events.push(event(nowMs, "stale_data", monitor.errors.find((item) => /stale/i.test(item)) ?? monitor.reason ?? "market data is stale"));
  } else if (monitor.status === "DATA_UNAVAILABLE") {
    events.push(event(nowMs, "data_failure", monitor.reason ?? "market data unavailable"));
  }
  if (monitor.errors.some((item) => /GET failed|API|401|403|provider/i.test(item))) {
    events.push(event(nowMs, "api_error", monitor.errors.find((item) => /GET failed|API|401|403|provider/i.test(item)) ?? "API error"));
  }
}

function assemble(input: {
  readonly nowMs: number;
  readonly monitor: MarketMonitorState;
  readonly candidates: readonly ObservationCandidate[];
  readonly historyCount: number;
  readonly events: readonly ObservationEvent[];
  readonly prior: ObservationState | null;
  readonly reconciliationStatus: string | null;
}): Omit<ObservationState, "checksum"> {
  return {
    schema: 1,
    created_by: "trader-observation",
    live_evaluation: input.monitor.live_evaluation,
    status: input.monitor.status,
    reason: input.monitor.reason,
    session: input.monitor.session,
    last_poll_utc: input.monitor.last_poll_utc,
    last_poll_ny: input.monitor.last_poll_utc === null ? null : formatNy(Date.parse(input.monitor.last_poll_utc)),
    last_success_utc: input.monitor.last_success_utc,
    watchlist_size: input.monitor.watchlist_size,
    symbols_scanned: input.monitor.symbols_scanned,
    data_freshness: input.monitor.data_freshness,
    provider: input.monitor.provider,
    feed: input.monitor.feed,
    credential_source: input.monitor.credential_source,
    scanner_status: input.monitor.scanner_status,
    candidate_count: input.candidates.length,
    candidates: input.candidates.slice(0, OBSERVATION_HISTORY_LIMIT),
    history_count: input.historyCount,
    events: input.events,
    account_cash: input.monitor.account.cash,
    account_equity: input.monitor.account.equity,
    buying_power: input.monitor.account.buying_power,
    exposure: input.monitor.account.existing_exposure,
    positions_count: input.monitor.account.positions_count,
    open_orders_count: input.monitor.account.open_orders_count,
    reconciliation_status: input.reconciliationStatus,
    errors: input.monitor.errors,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    liveTradingEnabled: false,
    orderAuthorized: false,
    submissionEnabled: false,
    signalEligible: false,
    practiceOrderNetworkEnabled: false,
    note: OBSERVATION_NOTE,
  };
}

function event(nowMs: number, kind: ObservationEvent["kind"], detail: string): ObservationEvent {
  return {
    event_id: createHash("sha256").update(`${kind}|${isoUtc(nowMs)}|${detail}|${Math.random()}`, "utf8").digest("hex").slice(0, 16),
    kind,
    at_utc: isoUtc(nowMs),
    at_ny: formatNy(nowMs),
    detail,
  };
}

function safeReadState(path: string): ObservationState | null {
  try {
    return readObservationState(path);
  } catch (error) {
    throw error instanceof TraderObservationError ? error : new TraderObservationError("observation state could not be read");
  }
}

function safeIndex(paths: ObservationPaths): Set<string> {
  return readFingerprintIndex(paths.index);
}
