import type { ObservationCandidate, ObservationState } from "./types.js";

export function reportObservation(state: ObservationState, history: readonly ObservationCandidate[] = state.candidates): string[] {
  const lines = [
    "Trader Observation — read-only live candidate evidence.",
    `Status ${state.status}. ${state.reason ?? "Observation cycle completed. This is not authorization."}`,
    `Session ${state.session.phase}. Cash open ${String(state.session.cash_session_open)}. New York ${state.session.time_ny}.`,
    `Last poll ${state.last_poll_utc ?? "n/a"} / ${state.last_poll_ny ?? "n/a"}. Last success ${state.last_success_utc ?? "n/a"}.`,
    `Watchlist ${state.symbols_scanned}/${state.watchlist_size}. Freshness ${state.data_freshness}. Provider ${state.provider}. Feed ${state.feed ?? "n/a"}.`,
    `Scanner ${state.scanner_status ?? "n/a"}. Candidates ${state.candidate_count}. History ${state.history_count}. Live evaluation ${String(state.live_evaluation)}.`,
    `Paper cash ${state.account_cash ?? "n/a"}. Equity ${state.account_equity ?? "n/a"}. Buying power ${state.buying_power ?? "n/a"}. Reconciliation ${state.reconciliation_status ?? "n/a"}.`,
  ];
  for (const candidate of history) {
    lines.push(`Candidate ${candidate.symbol} ${candidate.setup_type} ${candidate.status} trigger ${candidate.trigger}${candidate.reason ? ` — ${candidate.reason}` : ""}`);
    for (const stage of candidate.stages) {
      lines.push(`  ${stage.name}: ${stage.status} ${stage.executed_at_utc} / ${stage.executed_at_ny}${stage.reason ? ` — ${stage.reason}` : ""}`);
    }
  }
  for (const event of state.events.slice(-20)) {
    lines.push(`Event ${event.kind} ${event.at_utc}: ${event.detail}`);
  }
  for (const error of state.errors) lines.push(`Error: ${error}`);
  lines.push(state.note);
  lines.push("Orders false. Execution false. Live false. Order authorized false. Submission enabled false. Signal eligible false.");
  return lines;
}
