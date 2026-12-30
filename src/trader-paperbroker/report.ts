import type { PaperBrokerRunResult } from "./types.js";

export function reportPaperBroker(result: PaperBrokerRunResult): string[] {
  const account = result.state.account;
  const lines = [
    "Trader PaperBroker — ALPACA PAPER only.",
    `Action ${result.action}. Submission ${result.submissionStatus}. Submitted ${String(result.submitted)}.`,
  ];
  if (account === null) {
    lines.push("No verified paper account snapshot.");
  } else {
    lines.push(`Environment ${account.environment}. Status ${account.status}. Paper verified ${String(account.paper_verified)}.`);
    lines.push(`Cash ${money(account.cash)}. Buying power ${money(account.buying_power)}. Equity ${money(account.equity)}.`);
    lines.push(`Account blocked ${String(account.account_blocked)}. Trading blocked ${String(account.trading_blocked)}.`);
  }
  lines.push(`Positions ${result.state.positions.length}. Open orders ${result.state.open_orders.length}. Recent orders ${result.state.recent_orders.length}.`);
  lines.push(`Prepared ${result.prepared.length}. Ledger ${result.state.ledger.length}. Unknown ${result.state.unknown_outcomes.length}. Discrepancies ${result.state.discrepancies.length}.`);
  lines.push(`Last sync ${result.state.last_successful_sync ?? "n/a"}.`);
  for (const order of result.prepared) {
    lines.push(`prepared ${order.symbol} ${order.side} ${order.qty} ${order.type} client ${order.client_order_id} fingerprint ${order.order_fingerprint}`);
  }
  for (const item of result.state.ledger) {
    lines.push(`ledger ${item.client_order_id} ${item.status} filled ${item.filled_qty ?? "n/a"}/${item.qty ?? "n/a"} avg ${item.filled_avg_price ?? "n/a"} protection ${String(item.protection_confirmed)}`);
  }
  for (const reason of result.reasons) lines.push(reason);
  lines.push(result.note);
  lines.push("Orders false. Execution false. Live false. Order authorized false. Submission enabled false.");
  return lines;
}

function money(value: number): string {
  return value.toFixed(2);
}
