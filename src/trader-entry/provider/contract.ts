import type { TraderEntryChart, TraderEntryInterval } from "../types.js";

export type TraderEntryProviderDescription = {
  readonly providerId: string;
  readonly feed: string;
  readonly available: boolean;
  readonly reason: string | null;
  readonly unofficial: boolean;
  readonly note: string;
};

export interface TraderEntryChartProvider {
  describe(): TraderEntryProviderDescription;
  getChart(symbol: string, interval: TraderEntryInterval, nowMs: number): Promise<TraderEntryChart>;
}
