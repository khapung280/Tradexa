import { TraderEntryError } from "../errors.js";
import type { TraderEntryBar, TraderEntryChart, TraderEntryInterval } from "../types.js";

export function yahooSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replaceAll(".", "-");
}

export function parseYahooChart(text: string, symbol: string, source = "yahoo", feed = "yahoo"): TraderEntryChart {
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    throw new TraderEntryError(`Yahoo returned something unexpected for ${symbol}`);
  }
  if (data === null || typeof data !== "object" || !("chart" in data) || data.chart === null || typeof data.chart !== "object") {
    throw new TraderEntryError(`Yahoo returned something unexpected for ${symbol}`);
  }
  const chart = data.chart as { result?: unknown; error?: { description?: string } };
  if (!Array.isArray(chart.result) || chart.result.length === 0) {
    throw new TraderEntryError(`Yahoo has no data for ${symbol}: ${chart.error?.description ?? "unknown ticker"}`);
  }
  const result = chart.result[0];
  if (result === null || typeof result !== "object") {
    throw new TraderEntryError(`Yahoo returned something unexpected for ${symbol}`);
  }
  const row = result as {
    meta?: Record<string, unknown>;
    timestamp?: unknown;
    indicators?: { quote?: Array<Record<string, unknown>> };
  };
  const meta = row.meta ?? {};
  const quote = row.indicators?.quote?.[0] ?? {};
  const timestamps = Array.isArray(row.timestamp) ? row.timestamp : [];
  const bars: TraderEntryBar[] = [];
  for (let i = 0; i < timestamps.length; i += 1) {
    const t = timestamps[i];
    const close = numberAt(quote.close, i);
    if (typeof t !== "number" || close === null) continue;
    const open = numberAt(quote.open, i);
    const high = numberAt(quote.high, i);
    const low = numberAt(quote.low, i);
    bars.push({
      t: Math.trunc(t),
      o: open ?? close,
      h: high ?? close,
      l: low ?? close,
      c: close,
      v: volumeAt(quote.volume, i),
    });
  }
  const granularity = meta.dataGranularity === "1m" || meta.dataGranularity === "5m" ? meta.dataGranularity : null;
  const prev = numberOf(meta.previousClose) ?? numberOf(meta.chartPreviousClose);
  const dataTime = typeof meta.regularMarketTime === "number" ? Math.trunc(meta.regularMarketTime) : null;
  return {
    symbol: String(meta.symbol ?? symbol).toUpperCase(),
    bars,
    prevClose: prev,
    dataTime,
    source,
    feed,
    unofficial: source === "yahoo",
    granularity,
  };
}

function numberAt(value: unknown, index: number): number | null {
  if (!Array.isArray(value) || index >= value.length) return null;
  return numberOf(value[index]);
}

function volumeAt(value: unknown, index: number): number | null {
  if (!Array.isArray(value) || index >= value.length) return null;
  const item = value[index];
  if (item === null || item === undefined) return null;
  return typeof item === "number" && Number.isFinite(item) ? item : null;
}

function numberOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function assertChartInterval(chart: TraderEntryChart, interval: TraderEntryInterval, symbol: string): void {
  if (chart.granularity !== null && chart.granularity !== interval) {
    throw new TraderEntryError(`${symbol} has ${chart.granularity} bars, not ${interval}: use --interval ${chart.granularity}`);
  }
}
