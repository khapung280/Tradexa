import { observationPaths } from "./paths.js";
import { readEvents, readHistory, readObservationState } from "./persist.js";
import { expirePaperTradeProposal } from "./proposal.js";
import { OBSERVATION_NOTE, type ObservationCandidate, type ObservationEvent, type ObservationState } from "./types.js";

export type TraderObservationDashboard = {
  readonly state: ObservationState | null;
  readonly history: readonly ObservationCandidate[];
  readonly events: readonly ObservationEvent[];
  readonly error: string | null;
  readonly live_evaluation: boolean;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly liveTradingEnabled: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly signalEligible: false;
  readonly practiceOrderNetworkEnabled: false;
  readonly note: string;
};

const NOTE = "Read-only live candidate observation. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not authorization. This page cannot approve, submit, execute, cancel, or modify an order.";

export function loadTraderObservationDashboard(input: {
  readonly workDir?: string;
  readonly statePath?: string;
  readonly historyPath?: string;
  readonly eventsPath?: string;
  readonly nowMs?: number;
} = {}): TraderObservationDashboard {
  const paths = observationPaths(input.workDir !== undefined ? { workDir: input.workDir } : {});
  const statePath = input.statePath ?? paths.state;
  const historyPath = input.historyPath ?? paths.history;
  const eventsPath = input.eventsPath ?? paths.events;
  const nowMs = input.nowMs ?? Date.now();
  try {
    const state = overlayObservation(readObservationState(statePath), nowMs);
    const history = readHistory(historyPath);
    const events = readEvents(eventsPath);
    const live = state?.live_evaluation === true;
    const visibleHistory = (live
      ? history.records.filter((item) => item.live_evaluation)
      : history.records).map((item) => overlayCandidate(item, nowMs));
    const error = history.corrupt + events.corrupt > 0
      ? `Skipped ${history.corrupt + events.corrupt} corrupted observation record(s). Earlier valid evidence was preserved.`
      : null;
    if (state === null) {
      return empty(`No observation state at ${statePath} yet.`, visibleHistory, events.events, error);
    }
    return {
      state,
      history: visibleHistory.slice(-50).reverse(),
      events: events.events.slice(-50).reverse(),
      error,
      live_evaluation: state.live_evaluation,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      liveTradingEnabled: false,
      orderAuthorized: false,
      submissionEnabled: false,
      signalEligible: false,
      practiceOrderNetworkEnabled: false,
      note: `${NOTE} ${OBSERVATION_NOTE}`,
    };
  } catch (error) {
    return empty(error instanceof Error ? error.message : "trader-observation failed", [], [], error instanceof Error ? error.message : "trader-observation failed");
  }
}

function overlayObservation(state: ObservationState | null, nowMs: number): ObservationState | null {
  if (state === null) return null;
  const candidates = state.candidates.map((item) => overlayCandidate(item, nowMs));
  const expiredReady = candidates.some((item) => item.proposal?.status === "EXPIRED");
  return {
    ...state,
    candidates,
    status: expiredReady && state.status === "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION" ? "CANDIDATE_BLOCKED" : state.status,
    reason: expiredReady && state.status === "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION"
      ? "paper trade proposal expired. It is not authorization."
      : state.reason,
  };
}

function overlayCandidate(candidate: ObservationCandidate, nowMs: number): ObservationCandidate {
  const proposal = expirePaperTradeProposal(candidate.proposal ?? null, nowMs);
  if (proposal?.status !== "EXPIRED") return { ...candidate, proposal: proposal ?? candidate.proposal ?? null };
  return {
    ...candidate,
    proposal,
    status: "CANDIDATE_BLOCKED",
    reason: "paper trade proposal expired. It is not authorization.",
    orderAuthorized: false,
    submitted: false,
  };
}

function empty(
  error: string,
  history: readonly ObservationCandidate[],
  events: readonly ObservationEvent[],
  extra: string | null,
): TraderObservationDashboard {
  return {
    state: null,
    history,
    events,
    error: extra ?? error,
    live_evaluation: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    liveTradingEnabled: false,
    orderAuthorized: false,
    submissionEnabled: false,
    signalEligible: false,
    practiceOrderNetworkEnabled: false,
    note: `${NOTE} ${OBSERVATION_NOTE}`,
  };
}
