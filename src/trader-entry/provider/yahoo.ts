import { TraderEntryError } from "../errors.js";
import { newYorkStamp } from "../time.js";
import type { TraderEntryChart, TraderEntryInterval } from "../types.js";
import type { TraderEntryChartProvider, TraderEntryProviderDescription } from "./contract.js";
import { assertChartInterval, parseYahooChart, yahooSymbol } from "./yahooParse.js";

export type YahooHttpTransport = (url: string) => Promise<{ status: number; body: string }>;

const HOSTS = ["query2", "query1"] as const;
const BACKOFF_MS = 5_000;

export function yahooChartPath(symbol: string, range: string, interval: TraderEntryInterval): string {
  return `/v8/finance/chart/${yahooSymbol(symbol)}?range=${range}&interval=${interval}`;
}

export function yahooChartRange(day: string, today: string, interval: TraderEntryInterval): string {
  const back = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  if (back <= 0) return "1d";
  if (back <= 6) return "5d";
  if (interval === "1m") throw new TraderEntryError(`Yahoo keeps 1-minute bars for about a week: use --interval 5m for ${day}`);
  if (back <= 28) return "1mo";
  if (back <= 58) return "60d";
  throw new TraderEntryError(`Yahoo keeps 5-minute bars for about 60 days: ${day} is too far back`);
}

export function createYahooFetchTransport(timeoutMs = 15_000): YahooHttpTransport {
  return async (url) => {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Tradexa-trader-entry/1.0)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: response.status, body: await response.text() };
  };
}

export async function yahooGet(
  path: string,
  transport: YahooHttpTransport,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): Promise<string> {
  let last = "no answer";
  for (const host of HOSTS) {
    const url = `https://${host}.finance.yahoo.com${path}`;
    for (const attempt of [0, 1]) {
      try {
        const response = await transport(url);
        if (response.status === 404) {
          if (response.body.trim() !== "") return response.body;
          throw new TraderEntryError(`Yahoo has no chart at ${url.split("?")[0]} (HTTP 404)`);
        }
        if (response.status === 200) return response.body;
        last = `HTTP ${response.status}`;
        if (response.status === 429 && attempt === 0) {
          await sleep(BACKOFF_MS);
          continue;
        }
        if (response.status === 429 || response.status >= 500) break;
        throw new TraderEntryError(`Yahoo answered HTTP ${response.status} for ${url.split("?")[0]}`);
      } catch (error) {
        if (error instanceof TraderEntryError) throw error;
        last = error instanceof Error ? error.message : "network error";
        break;
      }
    }
  }
  throw new TraderEntryError(`Yahoo did not answer (${last} on query2 and query1): wait a minute and try again`);
}

export function createYahooTraderEntryProvider(input: {
  transport?: YahooHttpTransport;
  sleep?: (ms: number) => Promise<void>;
} = {}): TraderEntryChartProvider {
  const transport = input.transport ?? createYahooFetchTransport();
  const sleep = input.sleep ?? defaultSleep;
  return {
    describe(): TraderEntryProviderDescription {
      return {
        providerId: "yahoo",
        feed: "yahoo",
        available: true,
        reason: null,
        unofficial: true,
        note: "Yahoo Finance chart bars are unofficial and may lag. They are not mixed with Alpaca bars.",
      };
    },
    async getChart(symbol, interval, nowMs): Promise<TraderEntryChart> {
      const stamp = newYorkStamp(nowMs);
      const day = stamp?.dateKey ?? new Date(nowMs).toISOString().slice(0, 10);
      const todayStamp = newYorkStamp(Date.now());
      const today = todayStamp?.dateKey ?? day;
      const text = await yahooGet(yahooChartPath(symbol, yahooChartRange(day, today, interval), interval), transport, sleep);
      const chart = parseYahooChart(text, symbol, "yahoo", "yahoo");
      if (chart.symbol !== yahooSymbol(symbol) && chart.symbol !== symbol.toUpperCase()) {
        throw new TraderEntryError(`the chart holds ${chart.symbol}, not ${symbol.toUpperCase()}`);
      }
      assertChartInterval(chart, interval, symbol.toUpperCase());
      return chart;
    },
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
