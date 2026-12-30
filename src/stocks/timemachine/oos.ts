import type { StockHistoricalTrade, StockOutOfSampleResult, StockTimeMachineConfig, StockWalkForwardBlock } from "./types.js";

export function evaluateOutOfSample(
  trades: readonly StockHistoricalTrade[],
  config: StockTimeMachineConfig,
): StockOutOfSampleResult {
  const filled = trades
    .filter((trade) => trade.fillStatus === "filled" && trade.netRAfterCosts !== null && trade.fillTimestampUtc !== null)
    .sort((left, right) => Date.parse(left.fillTimestampUtc ?? "") - Date.parse(right.fillTimestampUtc ?? ""));
  if (filled.length < config.minTrades) {
    return {
      inSampleTrades: 0,
      outOfSampleTrades: 0,
      inSampleExpectancyR: null,
      outOfSampleExpectancyR: null,
      walkForward: [],
      winRateInterval: null,
      expectancyInterval: null,
      status: "INSUFFICIENT_EVIDENCE",
    };
  }
  const split = Math.max(1, Math.floor(filled.length * config.inSampleFraction));
  const inSample = filled.slice(0, split);
  const outOfSample = filled.slice(split);
  return {
    inSampleTrades: inSample.length,
    outOfSampleTrades: outOfSample.length,
    inSampleExpectancyR: expectancy(inSample),
    outOfSampleExpectancyR: expectancy(outOfSample),
    walkForward: walkForward(filled, config.walkForwardBlocks),
    winRateInterval: wilson(filled.filter((trade) => (trade.netRAfterCosts ?? 0) > 0).length, filled.length),
    expectancyInterval: expectancyInterval(filled),
    status: outOfSample.length === 0 ? "INSUFFICIENT_EVIDENCE" : "COMPLETED",
  };
}

function walkForward(trades: readonly StockHistoricalTrade[], blocks: number): StockWalkForwardBlock[] {
  if (blocks < 2 || trades.length < blocks) {
    return [];
  }
  const size = Math.floor(trades.length / blocks);
  const result: StockWalkForwardBlock[] = [];
  for (let index = 0; index < blocks; index += 1) {
    const start = index * size;
    const end = index === blocks - 1 ? trades.length : start + size;
    const slice = trades.slice(start, end);
    const first = slice[0];
    const last = slice[slice.length - 1];
    if (first?.fillTimestampUtc == null || last?.fillTimestampUtc == null) {
      continue;
    }
    result.push({
      blockId: `wf-${index + 1}`,
      startUtc: first.fillTimestampUtc,
      endUtc: last.fillTimestampUtc,
      tradeCount: slice.length,
      expectancyR: expectancy(slice),
    });
  }
  return result;
}

function expectancy(trades: readonly StockHistoricalTrade[]): number | null {
  if (trades.length === 0) {
    return null;
  }
  return trades.reduce((sum, trade) => sum + (trade.netRAfterCosts ?? 0), 0) / trades.length;
}

function wilson(wins: number, total: number): { low: number; high: number } | null {
  if (total === 0) {
    return null;
  }
  const z = 1.96;
  const phat = wins / total;
  const denom = 1 + (z * z) / total;
  const center = phat + (z * z) / (2 * total);
  const margin = z * Math.sqrt((phat * (1 - phat) + (z * z) / (4 * total)) / total);
  return { low: Math.max(0, (center - margin) / denom), high: Math.min(1, (center + margin) / denom) };
}

function expectancyInterval(trades: readonly StockHistoricalTrade[]): { low: number; high: number } | null {
  if (trades.length < 2) {
    return null;
  }
  const values = trades.map((trade) => trade.netRAfterCosts ?? 0);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
  const margin = 1.96 * Math.sqrt(variance / values.length);
  return { low: mean - margin, high: mean + margin };
}
