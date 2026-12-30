import type { PaperValidationState } from "./types.js";

export function reportPaperValidation(state: PaperValidationState): string[] {
  const account = state.account;
  const lines = [
    "Trader PaperValidation — ALPACA PAPER dry-run only.",
    `Verdict ${state.verdict}. ${state.reason ?? "Dry-run checks passed. This is not authorization."}`,
  ];
  if (account === null) {
    lines.push("No fresh paper account snapshot.");
  } else {
    lines.push(`Environment ${account.environment}. Status ${account.status}. Paper verified ${String(account.paper_verified)}. Fresh ${String(state.snapshot_fresh)}.`);
    lines.push(`Cash ${money(account.cash)}. Equity ${money(account.equity)}. Buying power ${money(account.buying_power)}.`);
    lines.push(`Positions ${state.positions.length}. Open orders ${state.open_orders.length}. Recent orders ${state.recent_orders.length}.`);
  }
  lines.push(`Reconciliation ${state.reconciliation_status}. Discrepancies ${state.discrepancies.length}. Last sync ${state.last_successful_sync ?? "n/a"}.`);
  for (const item of state.stages) {
    lines.push(`  ${item.name}: ${item.status}${item.reason ? ` — ${item.reason}` : ""}`);
  }
  for (const item of state.discrepancies) {
    lines.push(`  ${item.kind}: ${item.detail}`);
  }
  if (state.buying_power !== null) {
    lines.push(`Buying power check ${state.buying_power.ok ? "passed" : "blocked"}. Proposed notional ${state.buying_power.proposed_notional ?? "n/a"}.`);
  }
  lines.push(state.note);
  lines.push("Orders false. Execution false. Live false. Order authorized false. Submission enabled false. Submitted false.");
  return lines;
}

function money(value: number): string {
  return value.toFixed(2);
}
