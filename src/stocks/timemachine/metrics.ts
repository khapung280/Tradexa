import type { StockSetupType } from "../scanner/types.js";
import type { StockHistoricalTrade, StockSetupMetrics } from "./types.js";

export function metricsFor(
  setupType: StockSetupType | "combined",
  trades: readonly StockHistoricalTrade[],
  detections: number,
  confirmedTriggers: number,
): StockSetupMetrics {
  const scoped = setupType === "combined" ? trades : trades.filter((trade) => trade.setupType === setupType);
  const filled = scoped.filter((trade) => trade.fillStatus === "filled" && trade.netRAfterCosts !== null);
  const wins = filled.filter((trade) => (trade.netRAfterCosts ?? 0) > 0);
  const losses = filled.filter((trade) => (trade.netRAfterCosts ?? 0) <= 0);
  const net = filled.map((trade) => trade.netRAfterCosts ?? 0);
  const grossWins = wins.reduce((sum, trade) => sum + (trade.netRAfterCosts ?? 0), 0);
  const grossLosses = Math.abs(losses.reduce((sum, trade) => sum + (trade.netRAfterCosts ?? 0), 0));
  return {
    setupType,
    detections,
    confirmedTriggers,
    filledTrades: filled.length,
    unfilledOpportunities: scoped.filter((trade) => trade.fillStatus === "unfilled").length,
    stopFirst: filled.filter((trade) => trade.exitReason === "stop").length,
    targetFirst: filled.filter((trade) => trade.exitReason === "target").length,
    timeExits: filled.filter((trade) => trade.exitReason === "time").length,
    winRate: filled.length === 0 ? null : wins.length / filled.length,
    averageWinningR: wins.length === 0 ? null : grossWins / wins.length,
    averageLosingR: losses.length === 0 ? null : losses.reduce((sum, trade) => sum + (trade.netRAfterCosts ?? 0), 0) / losses.length,
    expectancyR: filled.length === 0 ? null : net.reduce((sum, value) => sum + value, 0) / filled.length,
    profitFactor: grossLosses === 0 ? (grossWins > 0 ? Number.POSITIVE_INFINITY : null) : grossWins / grossLosses,
    netRAfterCosts: filled.length === 0 ? null : net.reduce((sum, value) => sum + value, 0),
    maxDrawdownR: filled.length === 0 ? null : maxDrawdown(net),
    maxConsecutiveLosses: consecutiveLosses(net),
    averageHoldingMs: average(filled.map((trade) => trade.holdingMs).filter((value): value is number => value !== null)),
    averageMfe: average(filled.map((trade) => trade.mfe).filter((value): value is number => value !== null)),
    averageMae: average(filled.map((trade) => trade.mae).filter((value): value is number => value !== null)),
    sampleSize: filled.length,
  };
}

export function maxDrawdown(returns: readonly number[]): number {
  let equity = 0;
  let peak = 0;
  let drawdown = 0;
  for (const value of returns) {
    equity += value;
    peak = Math.max(peak, equity);
    drawdown = Math.max(drawdown, peak - equity);
  }
  return drawdown;
}

export function consecutiveLosses(returns: readonly number[]): number {
  let current = 0;
  let longest = 0;
  for (const value of returns) {
    if (value <= 0) {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }
  return longest;
}

function average(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
