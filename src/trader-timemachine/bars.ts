import { gunzipSync } from "node:zlib";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { sessionTimes } from "../trader-entry/calendar.js";
import { TraderTimemachineError } from "./errors.js";
import { INTERVAL, OPEN_MIN, SESSION_BARS, nyMinutes } from "./clock.js";
import type { TmBar, TmDropped } from "./types.js";

export type ParsedChart = {
  readonly symbol: string;
  readonly granularity: string | null;
  readonly dataTimeMs: number | null;
  readonly bars: readonly TmBar[];
  readonly dropped: TmDropped;
  readonly source: string;
  readonly feed: string;
  readonly unofficial: boolean;
};

export function readOfflineChart(path: string, symbol: string): { text: string; path: string } {
  let file = path;
  if (existsSync(path) && statSync(path).isDirectory()) {
    const names = [`${symbol.toUpperCase()}-60d5m.json`, `${symbol.toUpperCase()}-60d5m.json.gz`];
    const found = names.map((name) => join(path, name)).find((candidate) => existsSync(candidate));
    if (found === undefined) throw new TraderTimemachineError(`no ${symbol.toUpperCase()}-60d5m.json(.gz) in ${path}`);
    file = found;
  }
  if (!existsSync(file)) throw new TraderTimemachineError(`no offline chart file ${file}`);
  try {
    const raw = readFileSync(file);
    const text = file.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
    return { text, path: file };
  } catch (error) {
    throw new TraderTimemachineError(`could not read ${file}: ${error instanceof Error ? error.message : "read failed"}`);
  }
}

export function parseChartText(text: string, symbol: string, nowMs: number, source: string, feed: string, unofficial: boolean): ParsedChart {
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    throw new TraderTimemachineError(`Yahoo returned something that is not JSON for ${symbol.toUpperCase()}`);
  }
  if (data !== null && typeof data === "object" && "bars" in data && Array.isArray((data as { bars: unknown }).bars)) {
    return parseAlpacaCache(data as { symbol?: unknown; bars: unknown[]; source?: unknown; feed?: unknown }, symbol, nowMs);
  }
  return parseYahooChart(text, symbol, nowMs, source, feed, unofficial);
}

export function parseYahooChart(text: string, symbol: string, nowMs: number, source: string, feed: string, unofficial: boolean): ParsedChart {
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    throw new TraderTimemachineError(`Yahoo returned something that is not JSON for ${symbol.toUpperCase()}`);
  }
  if (data === null || typeof data !== "object" || !("chart" in data) || data.chart === null || typeof data.chart !== "object") {
    throw new TraderTimemachineError(`Yahoo returned something unexpected for ${symbol.toUpperCase()}`);
  }
  const chart = data.chart as { result?: unknown; error?: { description?: string } };
  if (!Array.isArray(chart.result) || chart.result.length === 0) {
    throw new TraderTimemachineError(`Yahoo has no data for ${symbol.toUpperCase()}: ${chart.error?.description ?? "unknown ticker"}`);
  }
  const result = chart.result[0];
  if (result === null || typeof result !== "object") {
    throw new TraderTimemachineError(`Yahoo returned something unexpected for ${symbol.toUpperCase()}`);
  }
  const row = result as {
    meta?: Record<string, unknown>;
    timestamp?: unknown;
    indicators?: { quote?: Array<Record<string, unknown>> };
  };
  const meta = row.meta ?? {};
  const stamps = Array.isArray(row.timestamp) ? row.timestamp : [];
  const quote = row.indicators?.quote?.[0] ?? {};
  const dataTime = typeof meta.regularMarketTime === "number" ? meta.regularMarketTime * 1000 : null;
  const asOf = dataTime !== null && dataTime < nowMs ? dataTime : nowMs;
  const dropped = { no_price: 0, off_grid: 0, not_complete: 0, outside_hours: 0 };
  const bars = new Map<number, TmBar>();
  for (let i = 0; i < stamps.length; i += 1) {
    const ts = stamps[i];
    const o = numberAt(quote.open, i);
    const h = numberAt(quote.high, i);
    const l = numberAt(quote.low, i);
    const c = numberAt(quote.close, i);
    const v = numberAt(quote.volume, i);
    if (typeof ts !== "number" || o === null || h === null || l === null || c === null) {
      dropped.no_price += 1;
      continue;
    }
    const t = Math.trunc(ts);
    if (t % INTERVAL !== 0) {
      dropped.off_grid += 1;
      continue;
    }
    const local = nyMinutes(t * 1000);
    const mins = local.minutes - OPEN_MIN;
    if (mins < 0 || mins >= SESSION_BARS * 5) {
      dropped.outside_hours += 1;
      continue;
    }
    if (t * 1000 + INTERVAL * 1000 > asOf) {
      dropped.not_complete += 1;
      continue;
    }
    bars.set(t, {
      date: local.date,
      slot: Math.floor(mins / 5),
      start: local.start,
      o,
      h,
      l,
      c,
      v: v ?? 0,
    });
  }
  return {
    symbol: String(meta.symbol ?? symbol).toUpperCase(),
    granularity: typeof meta.dataGranularity === "string" ? meta.dataGranularity : null,
    dataTimeMs: dataTime,
    bars: [...bars.keys()].sort((a, b) => a - b).map((key) => bars.get(key)!),
    dropped,
    source,
    feed,
    unofficial,
  };
}

export function barsFromAlpaca(input: {
  readonly symbol: string;
  readonly bars: readonly { t: number; o: number; h: number; l: number; c: number; v: number | null }[];
  readonly nowMs: number;
}): ParsedChart {
  const dropped = { no_price: 0, off_grid: 0, not_complete: 0, outside_hours: 0 };
  const out = new Map<number, TmBar>();
  for (const bar of input.bars) {
    if (![bar.o, bar.h, bar.l, bar.c].every((value) => Number.isFinite(value))) {
      dropped.no_price += 1;
      continue;
    }
    if (bar.t % INTERVAL !== 0) {
      dropped.off_grid += 1;
      continue;
    }
    const local = nyMinutes(bar.t * 1000);
    const mins = local.minutes - OPEN_MIN;
    if (mins < 0 || mins >= SESSION_BARS * 5) {
      dropped.outside_hours += 1;
      continue;
    }
    if (bar.t * 1000 + INTERVAL * 1000 > input.nowMs) {
      dropped.not_complete += 1;
      continue;
    }
    out.set(bar.t, {
      date: local.date,
      slot: Math.floor(mins / 5),
      start: local.start,
      o: bar.o,
      h: bar.h,
      l: bar.l,
      c: bar.c,
      v: bar.v ?? 0,
    });
  }
  const stamps = [...out.keys()].sort((a, b) => a - b);
  const bars = stamps.map((key) => out.get(key)!);
  const lastStamp = stamps[stamps.length - 1];
  return {
    symbol: input.symbol.toUpperCase(),
    granularity: "5m",
    dataTimeMs: lastStamp === undefined ? null : (lastStamp + INTERVAL) * 1000,
    bars,
    dropped,
    source: "alpaca_iex",
    feed: "iex",
    unofficial: false,
  };
}

export function splitSessions(bars: readonly TmBar[]): Map<string, Map<number, TmBar>> {
  const days = new Map<string, Map<number, TmBar>>();
  for (const bar of bars) {
    const day = days.get(bar.date) ?? new Map<number, TmBar>();
    day.set(bar.slot, bar);
    days.set(bar.date, day);
  }
  return days;
}

export function fullSessions(days: Map<string, Map<number, TmBar>>, before: string): {
  full: Array<{ date: string; bars: TmBar[] }>;
  short: Array<{ date: string; bars: number }>;
} {
  const full: Array<{ date: string; bars: TmBar[] }> = [];
  const short: Array<{ date: string; bars: number }> = [];
  for (const date of [...days.keys()].sort()) {
    if (date >= before) continue;
    const session = days.get(date);
    if (session === undefined) continue;
    if (session.size === SESSION_BARS && [...Array(SESSION_BARS).keys()].every((slot) => session.has(slot))) {
      full.push({ date, bars: [...Array(SESSION_BARS).keys()].map((slot) => session.get(slot)!) });
    } else {
      short.push({ date, bars: session.size });
    }
  }
  return { full, short };
}

export function buildPool(sessions: readonly { date: string; bars: TmBar[] }[]): number[][][] {
  const pool: number[][][] = Array.from({ length: SESSION_BARS }, () => []);
  for (const session of sessions) {
    for (let i = 1; i < SESSION_BARS; i += 1) {
      const prev = session.bars[i - 1];
      const bar = session.bars[i];
      if (prev === undefined || bar === undefined || prev.c === 0) {
        throw new TraderTimemachineError(`incomplete session ${session.date} cannot enter the pool`);
      }
      pool[i]!.push([bar.o / prev.c, bar.h / prev.c, bar.l / prev.c, bar.c / prev.c]);
    }
  }
  return pool;
}

export function isEarlyClose(dateKey: string): boolean {
  return sessionTimes(dateKey)?.earlyClose !== null && sessionTimes(dateKey) !== null;
}

function parseAlpacaCache(
  data: { symbol?: unknown; bars: unknown[]; source?: unknown; feed?: unknown },
  symbol: string,
  nowMs: number,
): ParsedChart {
  const bars = data.bars.map((row) => {
    if (row === null || typeof row !== "object") throw new TraderTimemachineError("offline Alpaca cache has an invalid bar");
    const bar = row as Record<string, unknown>;
    if (typeof bar.t !== "number" || typeof bar.o !== "number" || typeof bar.h !== "number" || typeof bar.l !== "number" || typeof bar.c !== "number") {
      throw new TraderTimemachineError("offline Alpaca cache has an invalid bar");
    }
    return { t: bar.t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: typeof bar.v === "number" ? bar.v : null };
  });
  const parsed = barsFromAlpaca({ symbol: String(data.symbol ?? symbol), bars, nowMs });
  if (parsed.symbol !== symbol.toUpperCase() && parsed.symbol !== symbol.toUpperCase().replace(".", "-")) {
    throw new TraderTimemachineError(`the data is for ${parsed.symbol} but the plan is for ${symbol.toUpperCase()}`);
  }
  return parsed;
}

function numberAt(value: unknown, index: number): number | null {
  if (!Array.isArray(value) || index >= value.length) return null;
  const item = value[index];
  return typeof item === "number" && Number.isFinite(item) ? item : null;
}
