import type { PaperSimPerformance, PaperSimState } from "./types.js";
import { PERFORMANCE_NOTE } from "./types.js";

export function paperSimPerformance(state: PaperSimState): PaperSimPerformance {
  const closed = state.closed.filter((trade) => trade.status === "CLOSED" && trade.net_pnl !== null);
  const wins = closed.filter((trade) => (trade.net_pnl ?? 0) > 0);
  const losses = closed.filter((trade) => (trade.net_pnl ?? 0) < 0);
  const grossProfit = wins.reduce((sum, trade) => sum + (trade.gross_pnl ?? 0), 0);
  const grossLossAbs = Math.abs(losses.reduce((sum, trade) => sum + (trade.gross_pnl ?? 0), 0));
  const net = closed.reduce((sum, trade) => sum + (trade.net_pnl ?? 0), 0);
  const fees = state.ledger.reduce((sum, trade) => sum + trade.fees, 0);
  const slippage = state.ledger.reduce((sum, trade) => sum + trade.slippage, 0);
  return {
    simulated: true,
    total_trades: closed.length,
    winning_trades: wins.length,
    losing_trades: losses.length,
    win_rate: closed.length === 0 ? null : wins.length / closed.length,
    gross_profit: round2(grossProfit),
    gross_loss: round2(grossLossAbs),
    net_pnl: round2(net),
    profit_factor: closed.length === 0 || grossLossAbs === 0 ? null : round2(grossProfit / grossLossAbs),
    average_win: wins.length === 0 ? null : round2(wins.reduce((sum, trade) => sum + (trade.net_pnl ?? 0), 0) / wins.length),
    average_loss: losses.length === 0 ? null : round2(losses.reduce((sum, trade) => sum + (trade.net_pnl ?? 0), 0) / losses.length),
    expectancy: closed.length === 0 ? null : round2(net / closed.length),
    max_drawdown: maxDrawdown(state.equity_curve.map((point) => point.equity), state.initial_cash),
    total_fees: round2(fees),
    total_slippage: round2(slippage),
    open_positions: state.positions.length,
    equity_curve: state.equity_curve,
    note: PERFORMANCE_NOTE,
  };
}

function maxDrawdown(equity: readonly number[], initial: number): number {
  let peak = initial;
  let maxDd = 0;
  for (const value of [initial, ...equity]) {
    if (value > peak) peak = value;
    const dd = peak - value;
    if (dd > maxDd) maxDd = dd;
  }
  return round2(maxDd);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
