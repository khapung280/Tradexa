import type { TraderEntryChart, TraderEntryInterval } from "../types.js";
import type { TraderEntryChartProvider, TraderEntryProviderDescription } from "./contract.js";
import { TraderEntryError } from "../errors.js";

export function createFixtureTraderEntryProvider(input: {
  readonly charts: Readonly<Record<string, TraderEntryChart>>;
  readonly source?: string;
  readonly feed?: string;
}): TraderEntryChartProvider {
  const source = input.source ?? "fixture";
  const feed = input.feed ?? "fixture";
  return {
    describe(): TraderEntryProviderDescription {
      return {
        providerId: source,
        feed,
        available: true,
        reason: null,
        unofficial: false,
        note: "Fixture bars are test data. They are not live market data.",
      };
    },
    async getChart(symbol: string, interval: TraderEntryInterval): Promise<TraderEntryChart> {
      const chart = input.charts[symbol.toUpperCase()];
      if (chart === undefined) throw new TraderEntryError(`no fixture chart for ${symbol.toUpperCase()}`);
      if (chart.granularity !== null && chart.granularity !== interval) {
        throw new TraderEntryError(`${symbol.toUpperCase()} has ${chart.granularity} bars, not ${interval}: use --interval ${chart.granularity}`);
      }
      return { ...chart, source, feed, unofficial: false };
    },
  };
}
