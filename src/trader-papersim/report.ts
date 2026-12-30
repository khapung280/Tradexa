import type { PaperSimPerformance, PaperSimRunResult } from "./types.js";

export function reportPaperSim(result: PaperSimRunResult): string[] {
  const perf = result.performance;
  const lines = [
    "Trader PaperSim — simulated results only.",
    `Cash ${money(result.state.cash)}. Equity ${money(result.state.equity)}. Realized ${money(result.state.realized_pnl)}. Unrealized ${money(result.state.unrealized_pnl)}.`,
    `Open positions ${result.state.positions.length}. Pending ${result.state.pending.length}. Closed ${result.state.closed.filter((trade) => trade.status === "CLOSED").length}.`,
    `Updated ${result.state.updated_at}. Provider ${result.state.provider ?? "n/a"} / ${result.state.feed ?? "n/a"}.`,
    ...performanceLines(perf),
  ];
  for (const trade of result.state.ledger) {
    lines.push(`${trade.id} ${trade.status} ${trade.side} ${trade.symbol} filled ${trade.qty_filled}/${trade.qty_ordered} fingerprint ${trade.order_fingerprint}`);
    if (trade.entry_fill_price !== null) lines.push(`  simulated entry ${trade.entry_fill_price} at ${trade.entry_at}`);
    if (trade.exit_fill_price !== null) lines.push(`  simulated exit ${trade.exit_fill_price} at ${trade.exit_at} (${trade.exit_reason}) net ${trade.net_pnl}`);
    if (trade.reject_reason) lines.push(`  ${trade.reject_reason}`);
  }
  lines.push(result.note);
  lines.push("Orders false. Execution false. Live false. Order authorized false.");
  return lines;
}

export function performanceLines(perf: PaperSimPerformance): string[] {
  return [
    `Trades ${perf.total_trades}. Wins ${perf.winning_trades}. Losses ${perf.losing_trades}. Win rate ${pct(perf.win_rate)}.`,
    `Gross profit ${money(perf.gross_profit)}. Gross loss ${money(perf.gross_loss)}. Net P&L ${money(perf.net_pnl)}. Profit factor ${num(perf.profit_factor)}.`,
    `Average win ${num(perf.average_win)}. Average loss ${num(perf.average_loss)}. Expectancy ${num(perf.expectancy)}. Max drawdown ${money(perf.max_drawdown)}.`,
    `Fees ${money(perf.total_fees)}. Slippage ${money(perf.total_slippage)}.`,
    perf.note,
  ];
}

function money(value: number): string {
  return value.toFixed(2);
}

function num(value: number | null): string {
  return value === null ? "n/a" : String(value);
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}
