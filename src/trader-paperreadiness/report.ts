import type { PaperReadinessState } from "./types.js";

export function reportPaperReadiness(state: PaperReadinessState): string[] {
  const lines = [
    "Trader PaperReadiness — ALPACA PAPER readiness only.",
    `Verdict ${state.verdict}. ${state.reason ?? "Readiness checks passed. This is not authorization."}`,
    `Live evaluation ${String(state.live_evaluation)}. Provider ${state.market_data.provider}. Feed ${state.market_data.feed ?? "n/a"}.`,
    `Historical retrieval ${state.market_data.retrieval_ok ? "passed" : "failed"}. Symbols with candles ${state.market_data.symbols_with_candles}/${state.market_data.symbols_requested}. Completed candles ${state.market_data.completed_candle_count}. Latest ${state.market_data.latest_completed_candle_utc ?? "n/a"}. Freshness ${state.market_data.freshness}.`,
  ];
  for (const item of state.market_data.checks) {
    lines.push(`  data ${item.name}: ${item.ok ? "passed" : "blocked"}${item.detail ? ` — ${item.detail}` : ""}`);
  }
  if (state.scanner !== null) {
    lines.push(`Scanner ${state.scanner.scanStatus}. Symbols scanned ${state.scanner.symbolsScanned}. Setups ${state.scanner.validSetups}.`);
  }
  lines.push(`Paper snapshot ${state.account_snapshot_utc ?? "n/a"}. Buying power ${state.buying_power ?? "n/a"}. Exposure ${state.existing_exposure ?? "n/a"}. Positions ${state.positions_count}. Open orders ${state.open_orders_count}.`);
  for (const item of state.stages) {
    lines.push(`  ${item.name}: ${item.status}${item.reason ? ` — ${item.reason}` : ""}`);
  }
  for (const blocker of state.blockers) {
    lines.push(`  blocker: ${blocker}`);
  }
  lines.push(state.note);
  lines.push("Orders false. Execution false. Live false. Order authorized false. Submission enabled false. Submitted false.");
  return lines;
}
