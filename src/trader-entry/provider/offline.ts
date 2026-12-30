import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { TraderEntryError } from "../errors.js";
import type { TraderEntryChart, TraderEntryInterval } from "../types.js";
import type { TraderEntryChartProvider, TraderEntryProviderDescription } from "./contract.js";
import { assertChartInterval, parseYahooChart, yahooSymbol } from "./yahooParse.js";

export function readOfflineChart(path: string, symbol: string, interval: TraderEntryInterval): TraderEntryChart {
  const file = offlineFile(path, symbol);
  let text: string;
  try {
    const raw = readFileSync(file);
    text = file.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
  } catch (error) {
    throw new TraderEntryError(`could not read ${file}: ${error instanceof Error ? error.message : "read failed"}`);
  }
  const chart = parseYahooChart(text, symbol, "offline", "offline");
  if (chart.symbol !== yahooSymbol(symbol) && chart.symbol !== symbol.toUpperCase()) {
    throw new TraderEntryError(`the chart file holds ${chart.symbol}, not ${symbol.toUpperCase()}`);
  }
  assertChartInterval(chart, interval, symbol.toUpperCase());
  return { ...chart, source: "offline", feed: "offline", unofficial: false };
}

export function createOfflineTraderEntryProvider(path: string): TraderEntryChartProvider {
  return {
    describe(): TraderEntryProviderDescription {
      return {
        providerId: "offline",
        feed: "offline",
        available: true,
        reason: null,
        unofficial: false,
        note: "Offline replay uses a saved chart file. It is not a live provider.",
      };
    },
    async getChart(symbol, interval) {
      return readOfflineChart(path, symbol, interval);
    },
  };
}

function offlineFile(path: string, symbol: string): string {
  if (existsSync(path) && statSync(path).isDirectory()) {
    for (const name of [`${symbol.toUpperCase()}.json`, `${symbol.toUpperCase()}.json.gz`, `${yahooSymbol(symbol)}.json`, `${yahooSymbol(symbol)}.json.gz`]) {
      const candidate = join(path, name);
      if (existsSync(candidate)) return candidate;
    }
    throw new TraderEntryError(`no offline file for ${symbol.toUpperCase()} in ${path} (want ${symbol.toUpperCase()}.json)`);
  }
  if (!existsSync(path)) throw new TraderEntryError(`no offline file ${path}`);
  return path;
}
