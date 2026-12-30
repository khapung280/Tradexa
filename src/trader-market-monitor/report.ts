import type { MarketMonitorState } from "./types.js";

export function reportMarketMonitor(state: MarketMonitorState): string[] {
  const lines = [
    "Trader Market Monitor — read-only US cash-session monitoring.",
    `Status ${state.status}. ${state.reason ?? "Monitoring cycle completed. This is not authorization."}`,
    `Session ${state.session.phase}. Cash open ${String(state.session.cash_session_open)}. New York ${state.session.time_ny}. ${state.session.reason}.`,
    `Worker running ${String(state.worker_running)}. Owner ${state.worker_owner ?? "none"}. Health ${state.health}.`,
    `Last poll ${state.last_poll_utc ?? "n/a"}. Last success ${state.last_success_utc ?? "n/a"}. Next poll ${state.next_poll_utc ?? "n/a"}. Interval ${state.poll_interval_ms} ms.`,
    `Watchlist ${state.symbols_scanned}/${state.watchlist_size}. Freshness ${state.data_freshness}. Latest completed candle ${state.latest_completed_candle_utc ?? "n/a"}.`,
    `Scanner ${state.scanner_status ?? "n/a"}. Provider ${state.provider}. Feed ${state.feed ?? "n/a"}. Credential source ${state.credential_source}.`,
    `Paper cash ${state.account.cash ?? "n/a"}. Equity ${state.account.equity ?? "n/a"}. Buying power ${state.account.buying_power ?? "n/a"}. Exposure ${state.account.existing_exposure ?? "n/a"}. Positions ${state.account.positions_count}. Open orders ${state.account.open_orders_count}.`,
  ];
  for (const candidate of state.candidates) {
    lines.push(`Candidate ${candidate.symbol} ${candidate.setup_type} ${candidate.status}${candidate.duplicate ? " duplicate" : ""}${candidate.reason ? ` — ${candidate.reason}` : ""}`);
    for (const stage of candidate.stages) {
      lines.push(`  ${stage.name}: ${stage.status}${stage.reason ? ` — ${stage.reason}` : ""}`);
    }
  }
  for (const error of state.errors) lines.push(`Error: ${error}`);
  lines.push(state.note);
  lines.push("Orders false. Execution false. Live false. Order authorized false. Submission enabled false. Submitted false.");
  return lines;
}
