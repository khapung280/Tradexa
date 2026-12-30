import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { selectPaperIexEnv } from "../trader-alpaca-auth/run.js";
import { inspectPaperBudgetConfig } from "../trader-budget/paperConfig.js";
import { readEntryDocument } from "../trader-entry/persist.js";
import { isoUtc, parseNow } from "../trader-entry/time.js";
import { fetchFreshPaperAccount } from "../trader-papervalidation/account.js";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../trader-paperbroker/types.js";
import type { PaperBrokerHttpTransport } from "../trader-paperbroker/types.js";
import { runTraderPaperReadiness } from "../trader-paperreadiness/run.js";
import type { PaperReadinessStage, PaperReadinessState } from "../trader-paperreadiness/types.js";
import type { PaperValidationState } from "../trader-papervalidation/types.js";
import { recordObservationFromMonitor, type ObservationCandidateInput } from "../trader-observation/record.js";
import { observationPaths } from "../trader-observation/paths.js";
import { readHistory } from "../trader-observation/persist.js";
import { createFixtureTraderScannerProvider } from "../trader-scanner/provider/fixture.js";
import { selectTraderScannerProvider } from "../trader-scanner/provider/select.js";
import type { TraderScannerHttpTransport } from "../trader-scanner/provider/alpaca.js";
import type { TraderScannerDataProvider } from "../trader-scanner/provider/contract.js";
import type { TraderEntryBar } from "../trader-entry/types.js";
import { readMarketSession } from "./calendar.js";
import { runTraderScanner } from "../trader-scanner/scan.js";
import type { TraderScannerCandle, TraderScannerScan } from "../trader-scanner/types.js";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../trader-scanner/universe.js";
import { inspectCandidateRequiredData } from "./candidateData.js";
import { expirePaperTradeProposal } from "../trader-observation/proposal.js";
import { buildWatchlistSnapshot, emptyWatchlist } from "./watchlist.js";
import { TraderMarketMonitorError } from "./errors.js";
import { marketMonitorPaths, type MarketMonitorPaths } from "./paths.js";
import { readMarketMonitorState, writeMarketMonitorState } from "./persist.js";
import {
  CANDIDATE_HISTORY_LIMIT,
  DEFAULT_CLOSED_POLL_MS,
  DEFAULT_SESSION_POLL_MS,
  MARKET_MONITOR_NOTE,
  MIN_POLL_MS,
  RATE_LIMIT_BACKOFF_MS,
  type MarketMonitorAccountSnapshot,
  type MarketMonitorCandidate,
  type MarketMonitorScannerRow,
  type MarketMonitorState,
  type MarketMonitorStatus,
} from "./types.js";

export type MarketMonitorCycleRequest = {
  readonly workDir?: string;
  readonly nowText?: string | null;
  readonly nowMs?: number;
  readonly write?: boolean;
  readonly liveEvaluation?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly pollIntervalMs?: number;
  readonly closedPollIntervalMs?: number;
  readonly workerRunning?: boolean;
  readonly workerOwner?: string | null;
  readonly scannerFixturePath?: string | null;
  readonly entryOfflinePath?: string | null;
  readonly timemachineOfflinePath?: string | null;
  readonly scannerProvider?: TraderScannerDataProvider;
  readonly scannerTransport?: TraderScannerHttpTransport;
  readonly transport?: PaperBrokerHttpTransport;
  readonly enforceCandidateData?: boolean;
  readonly candidateChartBars?: readonly TraderEntryBar[];
  readonly stop?: string | null;
  readonly target?: string | null;
  readonly symbol?: string | null;
  readonly paths?: Partial<MarketMonitorPaths>;
};

export async function runMarketMonitorCycle(request: MarketMonitorCycleRequest = {}): Promise<MarketMonitorState> {
  if (TRADER_PAPER_ORDER_SUBMISSION_ENABLED) {
    throw new TraderMarketMonitorError("PaperBroker submission is enabled. Market monitoring refuses to run.");
  }
  const paths = marketMonitorPaths({
    ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
    ...request.paths,
  });
  mkdirSync(paths.dir, { recursive: true });
  const nowMs = request.nowMs ?? parseNow(request.nowText);
  const prior = readMarketMonitorState(paths.state);
  const session = readMarketSession(nowMs);
  const liveEvaluation = request.liveEvaluation === true;
  const fixturePath = request.scannerFixturePath ?? null;
  if (liveEvaluation && fixturePath !== null) {
    return finishAndObserve(paths, request, prior, blocked(nowMs, session, liveEvaluation, request, "Fixture candidates cannot be used as live candidates.", "DATA_UNAVAILABLE"), nowMs);
  }
  if (!liveEvaluation && fixturePath === null && request.scannerProvider === undefined) {
    return finishAndObserve(paths, request, prior, blocked(nowMs, session, liveEvaluation, request, "explicit data sources are required: --scanner-fixture FILE or --network. No market data was invented.", "DATA_UNAVAILABLE"), nowMs);
  }

  const env = liveEvaluation ? selectPaperIexEnv(request.env ?? process.env) : (request.env ?? process.env);
  const budget = inspectPaperBudgetConfig(paths.config);
  if (budget.status !== "VALID") {
    return finishAndObserve(paths, request, prior, blocked(nowMs, session, liveEvaluation, request, budget.blockers[0] ?? "paper budget configuration is missing or invalid", "DATA_UNAVAILABLE"), nowMs);
  }

  let provider = request.scannerProvider;
  if (provider === undefined && fixturePath !== null) provider = fixtureProvider(fixturePath);
  if (provider === undefined && liveEvaluation) {
    provider = selectTraderScannerProvider({
      env,
      allowNetwork: true,
      ...(request.scannerTransport !== undefined ? { transport: request.scannerTransport } : {}),
    });
  }
  if (provider === undefined) {
    return finishAndObserve(paths, request, prior, blocked(nowMs, session, liveEvaluation, request, "scanner provider is unavailable. No candle was invented.", "DATA_UNAVAILABLE"), nowMs);
  }

  const scan = await runTraderScanner({
    provider,
    nowMs,
    symbol: request.symbol ?? null,
  });
  const forming = await formingCandleBlock(provider, scan, nowMs, request.symbol ?? null);
  const account = await readAccount(request, env, paths, nowMs);
  const errors = [
    ...scan.issues.map((item) => item.detail),
    ...(forming === null ? [] : [forming]),
    ...(account.error === null ? [] : [account.error]),
  ];
  const rateLimited = scan.issues.some((item) => item.code === "rate_limited") || /rate_limited|429/.test(errors.join(" "));
  const dataOk = scan.providerAvailable && scan.symbolsScanned > 0 && forming === null && scan.scanStatus !== "DATA_UNAVAILABLE";
  const liveCoverageOk = !liveEvaluation || (scan.symbolsScanned === DEFAULT_TRADER_SCANNER_UNIVERSE.length && scan.provider === "alpaca_iex" && scan.feed === "iex");
  const scannerRows = compactRows(scan);

  let status: MarketMonitorStatus = "MONITORING";
  let reason: string | null = null;
  let candidates: MarketMonitorCandidate[] = [];
  let observationInputs: ObservationCandidateInput[] = [];

  if (!dataOk || !liveCoverageOk || scan.freshness === "stale") {
    status = "DATA_UNAVAILABLE";
    reason = forming ?? scan.issues[0]?.detail ?? scan.providerReason ?? "market data is unavailable or stale. No candle was invented.";
  } else if (!session.cash_session_open) {
    status = "MARKET_CLOSED";
    reason = session.reason;
  } else if (scan.scanStatus === "NO_SETUP_FOUND") {
    status = "NO_SETUP_FOUND";
    reason = "no genuine scanner setup. No candidate was manufactured.";
  } else {
    const evaluated = await evaluateCandidates({
      request,
      paths,
      nowMs,
      env,
      liveEvaluation,
      scan,
      prior,
      accountStale: account.snapshot.stale,
      provider,
      session,
    });
    candidates = evaluated.candidates;
    observationInputs = evaluated.observations;
    status = evaluated.status;
    reason = evaluated.reason;
  }

  if (account.snapshot.stale && status !== "DATA_UNAVAILABLE" && status !== "MARKET_CLOSED") {
    status = "DATA_UNAVAILABLE";
    reason = "paper account snapshot is stale. An old snapshot was not reused.";
  }

  const history = mergeHistory(prior?.candidate_history ?? [], candidates);
  const pollMs = nextPollMs(request, session.cash_session_open, rateLimited);
  const success = status !== "DATA_UNAVAILABLE";
  const watchlist = await buildWatchlistSnapshot({
    provider,
    scan,
    session,
    nowMs,
    candidates: observationInputs.map((item) => ({
      symbol: item.monitor.symbol,
      setup_type: item.monitor.setup_type,
      status: item.monitor.status,
      stages: item.monitor.stages,
    })),
    env,
    ...(request.scannerTransport !== undefined ? { transport: request.scannerTransport } : {}),
  });
  const written = finish(paths, request, prior, {
    status,
    reason,
    live_evaluation: liveEvaluation,
    worker_running: request.workerRunning === true,
    worker_owner: request.workerOwner ?? null,
    session,
    last_poll_utc: isoUtc(nowMs),
    last_success_utc: success ? isoUtc(nowMs) : prior?.last_success_utc ?? null,
    next_poll_utc: isoUtc(nowMs + pollMs),
    poll_interval_ms: pollMs,
    watchlist_size: DEFAULT_TRADER_SCANNER_UNIVERSE.length,
    symbols_scanned: scan.symbolsScanned,
    symbols_with_candles: scan.symbolsFetched,
    data_freshness: scan.freshness,
    latest_completed_candle_utc: scan.latestCompletedCandleUtc,
    scanner_status: scan.scanStatus,
    scanner_rows: scannerRows,
    watchlist,
    candidates,
    candidate_history: history,
    account: account.snapshot,
    errors: unique(errors),
    health: status === "DATA_UNAVAILABLE" ? "error" : "ok",
    credential_source: liveEvaluation ? "paper" : scan.provider === "fixture" ? "fixture" : "unavailable",
    provider: scan.provider,
    feed: scan.feed,
  });
  recordCycleObservation({
    request,
    nowMs,
    monitor: written,
    candidates: observationInputs,
    scan,
  });
  return written;
}

/**
 * Live stages fetch prices seconds after the cycle starts, and later candidates wait on earlier ones.
 * Each live candidate is judged on the current clock so a fresh price is not rejected as future-dated.
 * A clock pinned by the caller is always kept.
 */
export function candidateClockMs(
  request: MarketMonitorCycleRequest,
  cycleNowMs: number,
  clock: () => number = Date.now,
): number {
  const pinned = request.nowMs !== undefined || (request.nowText ?? "").trim() !== "";
  return request.liveEvaluation === true && !pinned ? clock() : cycleNowMs;
}

/**
 * A brief quote or 5-minute gap is not a strategy rejection.
 * The same completed-candle setup may be evaluated again once fresh data is available.
 * Entry, Exit, Risk, and other rule blocks stay one-shot for that candle.
 */
export function isTransientCandidateDataBlock(reason: string | null): boolean {
  if (reason === null || reason.trim() === "") return false;
  return (
    /candidate quote is (unavailable|stale)\b/i.test(reason)
    || /required 5-minute candles are (unavailable|stale|incomplete)\b/i.test(reason)
    || /paper account snapshot is stale/i.test(reason)
  );
}

async function evaluateCandidates(input: {
  readonly request: MarketMonitorCycleRequest;
  readonly paths: MarketMonitorPaths;
  readonly nowMs: number;
  readonly env: NodeJS.ProcessEnv;
  readonly liveEvaluation: boolean;
  readonly scan: TraderScannerScan;
  readonly prior: MarketMonitorState | null;
  readonly accountStale: boolean;
  readonly provider: TraderScannerDataProvider;
  readonly session: MarketMonitorState["session"];
}): Promise<{ candidates: MarketMonitorCandidate[]; observations: ObservationCandidateInput[]; status: MarketMonitorStatus; reason: string | null }> {
  const seen = new Set((input.prior?.candidate_history ?? []).map((item) => item.fingerprint));
  const priorObservations = readHistory(observationPaths({ workDir: input.paths.workDir }).history).records;
  const candidates: MarketMonitorCandidate[] = [];
  const observations: ObservationCandidateInput[] = [];
  for (const result of input.scan.results) {
    const fingerprint = `${result.symbol}|${result.setupType}|${result.latestCompletedCandleUtc}`;
    const priorObservation = [...priorObservations].reverse().find((item) => item.symbol === result.symbol && item.setup_type === result.setupType && item.candle_timestamp_utc === result.latestCompletedCandleUtc);
    const priorCandidate = input.prior?.candidate_history.find((item) => item.fingerprint === fingerprint);
    const waitingRetry = priorObservation?.status === "CANDIDATE_WAITING";
    const dataRetry = priorCandidate?.status === "CANDIDATE_BLOCKED" && isTransientCandidateDataBlock(priorCandidate.reason);
    const duplicate = seen.has(fingerprint) && !waitingRetry && !dataRetry;
    if (result.direction !== "bullish") {
      const blockedCandidate = candidate({
        fingerprint,
        result,
        nowMs: input.nowMs,
        duplicate,
        status: "CANDIDATE_BLOCKED",
        reason: "later stages are long-only. The bearish setup was not promoted.",
        stages: [],
        verdict: null,
      });
      candidates.push(blockedCandidate);
      observations.push(observationInput(blockedCandidate, result, input.scan, [], null, "none", input.paths.workDir));
      continue;
    }
    if (duplicate) {
      const previous = input.prior?.candidate_history.find((item) => item.fingerprint === fingerprint);
      const expired = expirePaperTradeProposal(priorObservation?.proposal ?? null, input.nowMs)?.status === "EXPIRED";
      const duplicateCandidate = candidate({
        fingerprint,
        result,
        nowMs: input.nowMs,
        duplicate: true,
        status: !expired && previous?.status === "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION" ? "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION" : "CANDIDATE_BLOCKED",
        reason: expired
          ? "paper trade proposal expired. It is not authorization."
          : "duplicate signal. The earlier completed-candle candidate was not treated as new.",
        stages: previous?.stages ?? [],
        verdict: previous?.paper_readiness_verdict ?? null,
      });
      candidates.push(duplicateCandidate);
      observations.push(observationInput(duplicateCandidate, result, input.scan, previous?.stages ?? [], null, priorObservation?.trigger ?? "none", input.paths.workDir));
      continue;
    }
    if (input.accountStale) {
      const staleCandidate = candidate({
        fingerprint,
        result,
        nowMs: input.nowMs,
        duplicate: false,
        status: "CANDIDATE_BLOCKED",
        reason: "paper account snapshot is stale",
        stages: [],
        verdict: null,
      });
      candidates.push(staleCandidate);
      observations.push(observationInput(staleCandidate, result, input.scan, [], null, "none", input.paths.workDir));
      continue;
    }
    const candidateNowMs = candidateClockMs(input.request, input.nowMs);
    if (input.liveEvaluation || input.request.enforceCandidateData === true) {
      const required = await inspectCandidateRequiredData({
        symbol: result.symbol,
        nowMs: candidateNowMs,
        session: input.session,
        provider: input.provider,
        liveEvaluation: input.liveEvaluation,
        env: input.env,
        workDir: input.paths.workDir,
        ...(input.request.candidateChartBars !== undefined ? { fixtureBars: input.request.candidateChartBars } : {}),
        ...(input.request.scannerTransport !== undefined ? { transport: input.request.scannerTransport } : {}),
      });
      if (!required.ok) {
        const blockedCandidate = candidate({
          fingerprint,
          result,
          nowMs: input.nowMs,
          duplicate: false,
          status: "CANDIDATE_BLOCKED",
          reason: required.reason,
          stages: [],
          verdict: null,
        });
        candidates.push(blockedCandidate);
        observations.push(observationInput(blockedCandidate, result, input.scan, [], null, "none", input.paths.workDir, required.quote_status));
        continue;
      }
    }
    const readiness = await runTraderPaperReadiness({
      workDir: input.paths.workDir,
      nowMs: candidateNowMs,
      write: input.request.write !== false,
      allowNetwork: input.liveEvaluation,
      env: input.env,
      ...(input.liveEvaluation ? { credentialSource: "paper" as const } : {}),
      scannerFixturePath: input.liveEvaluation ? null : input.request.scannerFixturePath ?? null,
      entryOfflinePath: input.request.entryOfflinePath ?? null,
      timemachineOfflinePath: input.request.timemachineOfflinePath ?? null,
      symbol: result.symbol,
      stop: input.request.stop ?? "or-mid",
      target: input.request.target ?? "1R",
      ...(input.request.scannerProvider !== undefined ? { scannerProvider: input.request.scannerProvider } : {}),
      ...(input.request.transport !== undefined ? { transport: input.request.transport } : {}),
      ...(input.request.scannerTransport !== undefined ? { scannerTransport: input.request.scannerTransport } : {}),
    });
    const mapped = mapReadiness(readiness.verdict, readiness.reason, readiness.stages);
    const evaluatedCandidate = candidate({
      fingerprint,
      result,
      nowMs: input.nowMs,
      duplicate: false,
      status: mapped.status,
      reason: mapped.reason,
      stages: readiness.stages,
      verdict: readiness.verdict,
    });
    candidates.push(evaluatedCandidate);
    observations.push(observationInput(
      evaluatedCandidate,
      result,
      input.scan,
      readiness.stages,
      readiness.paper_validation,
      triggerFrom(readiness),
      input.paths.workDir,
    ));
  }
  if (candidates.some((item) => item.status === "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION" && !item.duplicate)) {
    return { candidates, observations, status: "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION", reason: null };
  }
  if (candidates.some((item) => item.status === "CANDIDATE_BLOCKED")) {
    return { candidates, observations, status: "CANDIDATE_BLOCKED", reason: candidates.find((item) => item.status === "CANDIDATE_BLOCKED")?.reason ?? "candidate blocked" };
  }
  if (candidates.length > 0) {
    return { candidates, observations, status: "CANDIDATE_DETECTED", reason: "genuine scanner setup detected. Downstream stages are recorded separately." };
  }
  return { candidates, observations, status: "NO_SETUP_FOUND", reason: "no genuine scanner setup. No candidate was manufactured." };
}

function mapReadiness(
  verdict: "BLOCK" | "NO_CANDIDATE" | "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION",
  reason: string | null,
  stages: readonly PaperReadinessStage[],
): { status: MarketMonitorStatus; reason: string | null } {
  if (verdict === "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION") {
    return { status: "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION", reason: null };
  }
  const failed = stages.find((item) => item.status === "blocked");
  return {
    status: "CANDIDATE_BLOCKED",
    reason: failed?.reason ?? reason ?? "candidate blocked",
  };
}

async function formingCandleBlock(
  provider: TraderScannerDataProvider,
  scan: TraderScannerScan,
  nowMs: number,
  symbol: string | null,
): Promise<string | null> {
  const symbols = symbol !== null ? [symbol.trim().toUpperCase()] : provider.listUniverse().map((item) => item.symbol);
  for (const item of symbols) {
    const batch = await provider.getDailyCandles(item, nowMs);
    if ("error" in batch) continue;
    if (batch.candles.some((candle) => candle.completion !== "complete" || Date.parse(candle.timestampUtc) > nowMs)) {
      return "A forming candle was present. Incomplete candles are not evaluated as completed signals.";
    }
  }
  if (scan.latestCompletedCandleUtc !== null && Date.parse(scan.latestCompletedCandleUtc) > nowMs) {
    return "The latest scanner candle timestamp is in the future. No forming candle was treated as complete.";
  }
  return null;
}

async function readAccount(
  request: MarketMonitorCycleRequest,
  env: NodeJS.ProcessEnv,
  paths: MarketMonitorPaths,
  nowMs: number,
): Promise<{ snapshot: MarketMonitorAccountSnapshot; error: string | null }> {
  const empty: MarketMonitorAccountSnapshot = {
    retrieved_at: null,
    cash: null,
    equity: null,
    buying_power: null,
    positions_count: 0,
    open_orders_count: 0,
    existing_exposure: null,
    stale: true,
  };
  if (request.liveEvaluation !== true && request.transport === undefined) {
    return { snapshot: { ...empty, stale: false }, error: null };
  }
  try {
    const fresh = await fetchFreshPaperAccount({
      nowMs,
      env: request.env ?? process.env,
      configPath: paths.paperbrokerConfig,
      ...(request.transport !== undefined ? { transport: request.transport } : {}),
    });
    const age = nowMs - Date.parse(fresh.syncedAt);
    return {
      snapshot: {
        retrieved_at: fresh.syncedAt,
        cash: fresh.account.cash,
        equity: fresh.account.equity,
        buying_power: fresh.account.buying_power,
        positions_count: fresh.positions.length,
        open_orders_count: fresh.openOrders.length,
        existing_exposure: fresh.positions.reduce((sum, item) => sum + Math.abs(item.market_value ?? 0), 0),
        stale: !Number.isFinite(age) || age > 60_000,
      },
      error: null,
    };
  } catch (error) {
    return { snapshot: empty, error: error instanceof Error ? error.message : "paper account GET failed" };
  }
}

function fixtureProvider(path: string): TraderScannerDataProvider {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderMarketMonitorError(`${path} is not a scanner fixture: ${error instanceof Error ? error.message : "invalid JSON"}`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderMarketMonitorError(`${path} is not a scanner fixture`);
  }
  const candles = (raw as { candles?: unknown }).candles;
  const quotes = (raw as { quotes?: unknown }).quotes;
  if (candles === null || typeof candles !== "object" || Array.isArray(candles)) {
    throw new TraderMarketMonitorError(`${path} is missing fixture candles`);
  }
  return createFixtureTraderScannerProvider({
    candles: candles as Record<string, readonly TraderScannerCandle[]>,
    ...(quotes !== null && typeof quotes === "object" && !Array.isArray(quotes)
      ? { quotes: quotes as Record<string, import("../trader-scanner/types.js").TraderScannerQuote> }
      : {}),
  });
}

function compactRows(scan: TraderScannerScan): MarketMonitorScannerRow[] {
  return scan.evaluations.map((item) => ({
    symbol: item.symbol,
    setup_type: item.setupType,
    matched: item.matched,
    timestamp_utc: item.detectionTimestampUtc,
    rejection_reason: item.rejectionReason,
  }));
}

function candidate(input: {
  readonly fingerprint: string;
  readonly result: TraderScannerScan["results"][number];
  readonly nowMs: number;
  readonly duplicate: boolean;
  readonly status: MarketMonitorStatus;
  readonly reason: string | null;
  readonly stages: readonly PaperReadinessStage[];
  readonly verdict: MarketMonitorCandidate["paper_readiness_verdict"];
}): MarketMonitorCandidate {
  return {
    fingerprint: input.fingerprint,
    symbol: input.result.symbol,
    setup_type: input.result.setupType,
    detected_at_utc: isoUtc(input.nowMs),
    candle_timestamp_utc: input.result.latestCompletedCandleUtc,
    duplicate: input.duplicate,
    status: input.status,
    reason: input.reason,
    stages: input.stages,
    paper_readiness_verdict: input.verdict,
  };
}

function mergeHistory(prior: readonly MarketMonitorCandidate[], current: readonly MarketMonitorCandidate[]): MarketMonitorCandidate[] {
  const next = [...current.filter((item) => !item.duplicate), ...prior];
  const seen = new Set<string>();
  const uniqueHistory: MarketMonitorCandidate[] = [];
  for (const item of next) {
    if (seen.has(item.fingerprint)) continue;
    seen.add(item.fingerprint);
    uniqueHistory.push(item);
  }
  return uniqueHistory.slice(0, CANDIDATE_HISTORY_LIMIT);
}

function nextPollMs(request: MarketMonitorCycleRequest, cashOpen: boolean, rateLimited: boolean): number {
  const base = cashOpen
    ? (request.pollIntervalMs ?? DEFAULT_SESSION_POLL_MS)
    : (request.closedPollIntervalMs ?? DEFAULT_CLOSED_POLL_MS);
  const bounded = Math.max(MIN_POLL_MS, base);
  return rateLimited ? Math.max(bounded, RATE_LIMIT_BACKOFF_MS) : bounded;
}

function blocked(
  nowMs: number,
  session: MarketMonitorState["session"],
  liveEvaluation: boolean,
  request: MarketMonitorCycleRequest,
  reason: string,
  status: MarketMonitorStatus,
): Omit<MarketMonitorState, "checksum" | "schema" | "created_by" | "submitted" | "ordersEnabled" | "executionAvailable" | "liveTrading" | "orderAuthorized" | "submissionEnabled" | "note"> {
  const pollMs = nextPollMs(request, session.cash_session_open, false);
  return {
    status,
    reason,
    live_evaluation: liveEvaluation,
    worker_running: request.workerRunning === true,
    worker_owner: request.workerOwner ?? null,
    session,
    last_poll_utc: isoUtc(nowMs),
    last_success_utc: null,
    next_poll_utc: isoUtc(nowMs + pollMs),
    poll_interval_ms: pollMs,
    watchlist_size: DEFAULT_TRADER_SCANNER_UNIVERSE.length,
    symbols_scanned: 0,
    symbols_with_candles: 0,
    data_freshness: "unavailable",
    latest_completed_candle_utc: null,
    scanner_status: "DATA_UNAVAILABLE",
    scanner_rows: [],
    watchlist: emptyWatchlist(status === "MARKET_CLOSED" ? "MARKET CLOSED" : "DATA UNAVAILABLE"),
    candidates: [],
    candidate_history: [],
    account: {
      retrieved_at: null,
      cash: null,
      equity: null,
      buying_power: null,
      positions_count: 0,
      open_orders_count: 0,
      existing_exposure: null,
      stale: true,
    },
    errors: [reason],
    health: "error",
    credential_source: liveEvaluation ? "paper" : "unavailable",
    provider: "unavailable",
    feed: null,
  };
}

function finishAndObserve(
  paths: MarketMonitorPaths,
  request: MarketMonitorCycleRequest,
  prior: MarketMonitorState | null,
  state: Omit<MarketMonitorState, "checksum" | "schema" | "created_by" | "submitted" | "ordersEnabled" | "executionAvailable" | "liveTrading" | "orderAuthorized" | "submissionEnabled" | "note">,
  nowMs: number,
): MarketMonitorState {
  const written = finish(paths, request, prior, state);
  recordCycleObservation({
    request,
    nowMs,
    monitor: written,
    candidates: [],
    scan: null,
  });
  return written;
}

function recordCycleObservation(input: {
  readonly request: MarketMonitorCycleRequest;
  readonly nowMs: number;
  readonly monitor: MarketMonitorState;
  readonly candidates: readonly ObservationCandidateInput[];
  readonly scan: TraderScannerScan | null;
}): void {
  recordObservationFromMonitor({
    nowMs: input.nowMs,
    monitor: input.monitor,
    candidates: input.candidates,
    write: input.request.write !== false,
    ...(input.request.workDir !== undefined ? { workDir: input.request.workDir } : {}),
    reconciliationStatus: input.candidates.find((item) => item.validation !== null)?.validation?.reconciliation_status ?? null,
  });
}

function observationInput(
  monitor: MarketMonitorCandidate,
  result: TraderScannerScan["results"][number],
  scan: TraderScannerScan,
  stages: readonly PaperReadinessStage[],
  validation: PaperValidationState | null,
  trigger: string,
  workDir: string,
  quoteStatus: string | null = null,
): ObservationCandidateInput {
  return {
    monitor,
    readinessStages: stages,
    validation,
    setupScore: result.setupScore,
    source: result.dataSource || scan.provider,
    feed: scan.feed,
    trigger,
    triggerPrice: triggerPriceFrom(workDir, result.symbol),
    quoteStatus,
  };
}

function triggerPriceFrom(workDir: string, symbol: string): number | null {
  const entry = readEntryDocument(join(workDir, "entry.json"));
  if (entry === null || entry.symbol !== symbol || entry.status !== "triggered") return null;
  return typeof entry.price === "number" && Number.isFinite(entry.price) ? entry.price : null;
}

function triggerFrom(readiness: PaperReadinessState): string {
  const entry = readiness.paper_validation?.integration?.candidates[0]?.stages.find((item) => item.name === "entry");
  if (entry?.status === "passed" && entry.dataTimestamp !== null) return entry.dataTimestamp;
  return "none";
}

function finish(
  paths: MarketMonitorPaths,
  request: MarketMonitorCycleRequest,
  prior: MarketMonitorState | null,
  state: Omit<MarketMonitorState, "checksum" | "schema" | "created_by" | "submitted" | "ordersEnabled" | "executionAvailable" | "liveTrading" | "orderAuthorized" | "submissionEnabled" | "note">,
): MarketMonitorState {
  const next = {
    schema: 1 as const,
    created_by: "trader-market-monitor" as const,
    ...state,
    candidate_history: state.candidate_history.length > 0 ? state.candidate_history : prior?.candidate_history ?? [],
    submitted: false as const,
    ordersEnabled: false as const,
    executionAvailable: false as const,
    liveTrading: false as const,
    orderAuthorized: false as const,
    submissionEnabled: false as const,
    note: MARKET_MONITOR_NOTE,
  };
  if (request.write === false) return { ...next, checksum: "" };
  return writeMarketMonitorState(paths.state, next);
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter((item) => item.trim() !== ""))];
}
