import { fetchAlpacaIexHistory } from "../trader-entry/research/history.js";
import { yahooGet, createYahooFetchTransport } from "../trader-entry/provider/yahoo.js";
import { yahooSymbol } from "../trader-entry/provider/yahooParse.js";
import { TraderEntryError } from "../trader-entry/errors.js";
import { TraderTimemachineError } from "./errors.js";
import { barsFromAlpaca, parseYahooChart, readOfflineChart, type ParsedChart } from "./bars.js";
import { nyDate } from "./clock.js";

export type TmSource = "alpaca" | "yahoo" | "offline";

export async function loadTimemachineChart(input: {
  readonly symbol: string;
  readonly nowMs: number;
  readonly planDate: string;
  readonly offline: string | null;
  readonly provider: string | null;
  readonly env: NodeJS.ProcessEnv;
  readonly allowNetwork: boolean;
}): Promise<ParsedChart> {
  if (input.offline !== null && input.provider !== null) {
    throw new TraderTimemachineError("use --offline or --provider, not both: Alpaca and Yahoo candles are never mixed");
  }
  if (input.offline !== null) {
    const file = readOfflineChart(input.offline, input.symbol);
    return parseChartOffline(file.text, input.symbol, input.nowMs);
  }
  const provider = normalizeProvider(input.provider);
  if (provider === null) {
    throw new TraderTimemachineError("the time machine needs an explicit data source: --offline FILE, or --provider alpaca|yahoo");
  }
  if (!input.allowNetwork) throw new TraderTimemachineError("time-machine network reads are disabled");
  if (provider === "yahoo") {
    try {
      const text = await yahooGet(`/v8/finance/chart/${yahooSymbol(input.symbol)}?range=60d&interval=5m`, createYahooFetchTransport());
      return parseYahooChart(text, input.symbol, input.nowMs, "yahoo", "yahoo", true);
    } catch (error) {
      if (error instanceof TraderTimemachineError) throw error;
      if (error instanceof TraderEntryError) throw new TraderTimemachineError(error.message);
      throw new TraderTimemachineError(error instanceof Error ? error.message : "Yahoo chart read failed");
    }
  }
  const end = new Date(input.nowMs);
  const start = new Date(input.nowMs - 70 * 86_400_000);
  try {
    const history = await fetchAlpacaIexHistory({
      env: input.env,
      symbol: input.symbol,
      interval: "5m",
      startUtc: start.toISOString(),
      endUtc: end.toISOString(),
    });
    return barsFromAlpaca({ symbol: history.symbol, bars: history.bars, nowMs: input.nowMs });
  } catch (error) {
    if (error instanceof TraderEntryError) throw new TraderTimemachineError(error.message);
    throw new TraderTimemachineError(error instanceof Error ? error.message : "Alpaca IEX history read failed");
  }
}

function parseChartOffline(text: string, symbol: string, nowMs: number): ParsedChart {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") && trimmed.includes("\"chart\"")) {
    return parseYahooChart(text, symbol, nowMs, "offline", "offline", false);
  }
  try {
    const data = JSON.parse(text) as { bars?: unknown; source?: unknown; feed?: unknown; symbol?: unknown };
    if (Array.isArray(data.bars)) {
      if (data.source !== undefined && data.source !== "alpaca_iex") {
        throw new TraderTimemachineError("offline Alpaca cache must be alpaca_iex; Yahoo candles are not mixed in");
      }
      return parseChartTextCache(data, symbol, nowMs);
    }
  } catch (error) {
    if (error instanceof TraderTimemachineError) throw error;
  }
  return parseYahooChart(text, symbol, nowMs, "offline", "offline", false);
}

function parseChartTextCache(
  data: { bars?: unknown; source?: unknown; feed?: unknown; symbol?: unknown },
  symbol: string,
  nowMs: number,
): ParsedChart {
  if (!Array.isArray(data.bars)) throw new TraderTimemachineError("offline chart is not a Yahoo chart or Alpaca cache");
  const bars = data.bars.map((row) => {
    if (row === null || typeof row !== "object") throw new TraderTimemachineError("offline Alpaca cache has an invalid bar");
    const bar = row as Record<string, unknown>;
    if (typeof bar.t !== "number" || typeof bar.o !== "number" || typeof bar.h !== "number" || typeof bar.l !== "number" || typeof bar.c !== "number") {
      throw new TraderTimemachineError("offline Alpaca cache has an invalid bar");
    }
    return { t: bar.t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: typeof bar.v === "number" ? bar.v : null };
  });
  return barsFromAlpaca({ symbol: String(data.symbol ?? symbol), bars, nowMs });
}

function normalizeProvider(value: string | null): "alpaca" | "yahoo" | null {
  if (value === null) return null;
  const text = value.trim().toLowerCase();
  if (text === "alpaca" || text === "alpaca_iex" || text === "iex") return "alpaca";
  if (text === "yahoo") return "yahoo";
  throw new TraderTimemachineError("--provider is alpaca or yahoo");
}

export function unusedPlanDate(date: string): string {
  return date || nyDate(Date.now());
}
