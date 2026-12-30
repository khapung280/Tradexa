import { consecutiveLosses, maxDrawdown } from "./metrics.js";
import type { StockHistoricalTrade, StockMonteCarloResult, StockTimeMachineConfig } from "./types.js";

export function runSeededMonteCarlo(
  trades: readonly StockHistoricalTrade[],
  config: StockTimeMachineConfig,
  sourceWindow: string,
): StockMonteCarloResult {
  const filled = trades.filter((trade) => trade.fillStatus === "filled" && trade.netRAfterCosts !== null);
  const sessions = groupBySession(filled);
  if (sessions.length < config.minSessions || filled.length < config.minTrades) {
    return {
      status: "INSUFFICIENT_DATA",
      seed: config.seed,
      replays: 0,
      sourceWindow,
      eligibleSessions: sessions.length,
      eligibleTrades: filled.length,
      expectancyP05: null,
      expectancyMedian: null,
      expectancyP95: null,
      maxDrawdownP05: null,
      maxDrawdownMedian: null,
      maxDrawdownP95: null,
      losingStreakP05: null,
      losingStreakMedian: null,
      losingStreakP95: null,
      note: "Monte Carlo was not run because the historical sample is below the minimum session or trade requirement. Simulated percentages are not probabilities of future performance.",
    };
  }
  const rng = mulberry32(config.seed);
  const expectancies: number[] = [];
  const drawdowns: number[] = [];
  const streaks: number[] = [];
  for (let replay = 0; replay < config.monteCarloReplays; replay += 1) {
    const path: number[] = [];
    for (let index = 0; index < sessions.length; index += 1) {
      const picked = sessions[Math.floor(rng() * sessions.length)];
      if (picked !== undefined) {
        path.push(...picked);
      }
    }
    expectancies.push(path.reduce((sum, value) => sum + value, 0) / path.length);
    drawdowns.push(maxDrawdown(path));
    streaks.push(consecutiveLosses(path));
  }
  return {
    status: "COMPLETED",
    seed: config.seed,
    replays: config.monteCarloReplays,
    sourceWindow,
    eligibleSessions: sessions.length,
    eligibleTrades: filled.length,
    expectancyP05: percentile(expectancies, 0.05),
    expectancyMedian: percentile(expectancies, 0.5),
    expectancyP95: percentile(expectancies, 0.95),
    maxDrawdownP05: percentile(drawdowns, 0.05),
    maxDrawdownMedian: percentile(drawdowns, 0.5),
    maxDrawdownP95: percentile(drawdowns, 0.95),
    losingStreakP05: percentile(streaks, 0.05),
    losingStreakMedian: percentile(streaks, 0.5),
    losingStreakP95: percentile(streaks, 0.95),
    note: "Monte Carlo resamples complete historical session blocks with a recorded seed. These scenario results are not guaranteed probabilities or expected future performance, and they are not broker paper fills.",
  };
}

function groupBySession(trades: readonly StockHistoricalTrade[]): number[][] {
  const groups = new Map<string, number[]>();
  for (const trade of trades) {
    const key = trade.fillTimestampUtc?.slice(0, 10) ?? trade.triggerCandleTimestampUtc.slice(0, 10);
    const current = groups.get(key) ?? [];
    current.push(trade.netRAfterCosts ?? 0);
    groups.set(key, current);
  }
  return [...groups.values()];
}

function percentile(values: readonly number[], quantile: number): number {
  const ordered = [...values].sort((left, right) => left - right);
  const index = Math.min(ordered.length - 1, Math.max(0, Math.floor(quantile * (ordered.length - 1))));
  return ordered[index] ?? 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let next = state;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}
