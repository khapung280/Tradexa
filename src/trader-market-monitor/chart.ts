import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { selectSessionBars } from "../trader-entry/candles.js";
import { sessionTimes, tradingDay } from "../trader-entry/calendar.js";
import { newYorkLocalToUtcMs, newYorkStamp } from "../trader-entry/time.js";
import { createAlpacaTraderEntryProvider, createTraderEntryFetchTransport, type TraderEntryHttpTransport } from "../trader-entry/provider/alpaca.js";
import { fetchAlpacaIexHistory } from "../trader-entry/research/history.js";
import type { TraderEntryChartProvider } from "../trader-entry/provider/contract.js";
import { INTERVAL_SECONDS, type TraderEntryBar, type TraderEntryInterval } from "../trader-entry/types.js";
import { DEFAULT_TRADER_SCANNER_UNIVERSE, normalizeTraderScannerSymbol } from "../trader-scanner/universe.js";
import { selectPaperIexEnv } from "../trader-alpaca-auth/run.js";
import { ALPACA_DATA_ORIGIN, readStockMarketDataConfig } from "../stocks/config/alpaca.js";
import { readMarketSession } from "./calendar.js";
import { marketMonitorPaths } from "./paths.js";

export type MonitorChartBar = {
  readonly time_utc: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
  readonly completion: "complete";
};

export type MonitorChartFormingBar = {
  readonly time_utc: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
  readonly completion: "forming";
};

export type MonitorChartSnapshot = {
  readonly symbol: string;
  readonly interval: TraderEntryInterval;
  readonly session_date: string | null;
  readonly market_status: "LIVE" | "MARKET CLOSED" | "STALE" | "DATA UNAVAILABLE";
  readonly provider: string;
  readonly feed: string | null;
  readonly mixed_sources: false;
  readonly last_completed_candle_utc: string | null;
  readonly bars: readonly MonitorChartBar[];
  readonly forming_bar: MonitorChartFormingBar | null;
  readonly forming_excluded: true;
  readonly cached: boolean;
  readonly retrieved_at_utc: string;
  readonly reason: string | null;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
};

const CACHE_OPEN_MS = 4_000;
const CACHE_CLOSED_MS = 60_000;

export async function loadTraderMonitorChart(input: {
  readonly symbol: string;
  readonly interval: string;
  readonly nowMs: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly workDir?: string;
  readonly cacheDir?: string;
  readonly allowNetwork?: boolean;
  readonly provider?: TraderEntryChartProvider;
  readonly transport?: TraderEntryHttpTransport;
  readonly fixtureBars?: readonly TraderEntryBar[];
  readonly latestTrade?: { readonly price: number; readonly timeMs: number } | null;
}): Promise<MonitorChartSnapshot> {
  const symbol = normalizeTraderScannerSymbol(input.symbol);
  const interval = input.interval === "1m" || input.interval === "5m" ? input.interval : null;
  const retrieved = new Date(input.nowMs).toISOString().replace(/\.\d{3}Z$/, "Z");
  if (symbol === null || !DEFAULT_TRADER_SCANNER_UNIVERSE.some((item) => item.symbol === symbol) || interval === null) {
    return emptyChart(input.symbol, input.interval === "1m" ? "1m" : "5m", retrieved, "DATA UNAVAILABLE", "Symbol or interval is not in the monitoring universe.");
  }
  const session = readMarketSession(input.nowMs);
  const cacheDir = input.cacheDir ?? join(marketMonitorPaths(input.workDir !== undefined ? { workDir: input.workDir } : {}).dir, "charts");
  const cachePath = join(cacheDir, `${symbol}-${interval}.json`);
  const cached = readCache(cachePath);
  const ttl = session.cash_session_open ? CACHE_OPEN_MS : CACHE_CLOSED_MS;
  if (cached !== null && input.nowMs - Date.parse(cached.retrieved_at_utc) <= ttl && cached.symbol === symbol && cached.interval === interval) {
    return overlayLiveTrade({ ...cached, forming_bar: cached.forming_bar ?? null, cached: true }, input, session.cash_session_open);
  }

  const sessionDate = chartSessionDate(input.nowMs);
  if (sessionDate === null) {
    return emptyChart(symbol, interval, retrieved, session.cash_session_open ? "DATA UNAVAILABLE" : "MARKET CLOSED", "No completed cash session is available for intraday candles.");
  }

  try {
    const bars = await loadBars({
      symbol,
      interval,
      nowMs: input.nowMs,
      sessionDate,
      env: input.env ?? process.env,
      allowNetwork: input.allowNetwork === true,
      ...(input.provider !== undefined ? { provider: input.provider } : {}),
      ...(input.transport !== undefined ? { transport: input.transport } : {}),
      ...(input.fixtureBars !== undefined ? { fixtureBars: input.fixtureBars } : {}),
    });
    const times = sessionTimes(sessionDate);
    if (times === null) {
      return emptyChart(symbol, interval, retrieved, "DATA UNAVAILABLE", "Cash session times are unavailable.");
    }
    const openMs = newYorkLocalToUtcMs(sessionDate, times.openHour, times.openMinute);
    const closeMs = newYorkLocalToUtcMs(sessionDate, times.closeHour, times.closeMinute);
    const selected = selectSessionBars({
      bars,
      interval,
      dateKey: sessionDate,
      openMs,
      closeMs,
      nowMs: input.nowMs,
      dataTime: Math.floor(input.nowMs / 1000),
    });
    const completed = selected.closed.map((bar) => chartBar(bar, "complete"));
    const formingBar = selected.forming === null ? null : chartBar(selected.forming, "forming");
    const last = completed.at(-1) ?? null;
    const snapshot: MonitorChartSnapshot = {
      symbol,
      interval,
      session_date: sessionDate,
      market_status: completed.length === 0 && formingBar === null
        ? (session.cash_session_open ? "DATA UNAVAILABLE" : "MARKET CLOSED")
        : session.cash_session_open ? "LIVE" : "MARKET CLOSED",
      provider: input.provider?.describe().providerId ?? (input.fixtureBars !== undefined ? "fixture" : "alpaca_iex"),
      feed: input.provider?.describe().feed ?? (input.fixtureBars !== undefined ? "fixture" : "iex"),
      mixed_sources: false,
      last_completed_candle_utc: last?.time_utc ?? null,
      bars: completed,
      forming_bar: formingBar,
      forming_excluded: true,
      cached: false,
      retrieved_at_utc: retrieved,
      reason: completed.length === 0 && formingBar === null
        ? (session.cash_session_open ? "No completed intraday candles were available. Daily candles were not substituted." : "Market closed. Completed intraday candles from the last cash session were unavailable.")
        : formingBar !== null ? `Live forming candle ${formingBar.time_utc} is updating and is not treated as completed.` : null,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      orderAuthorized: false,
      submissionEnabled: false,
    };
    const live = await overlayLiveTrade(snapshot, input, session.cash_session_open);
    mkdirSync(cacheDir, { recursive: true });
    atomicWriteJson(cachePath, live);
    return live;
  } catch (error) {
    if (cached !== null) {
      return {
        ...cached,
        forming_bar: cached.forming_bar ?? null,
        cached: true,
        market_status: "STALE",
        reason: error instanceof Error ? error.message : "chart refresh failed. Cached completed candles were labeled stale.",
      };
    }
    return emptyChart(symbol, interval, retrieved, session.cash_session_open ? "DATA UNAVAILABLE" : "MARKET CLOSED", error instanceof Error ? error.message : "intraday chart data is unavailable");
  }
}

async function loadBars(input: {
  readonly symbol: string;
  readonly interval: TraderEntryInterval;
  readonly nowMs: number;
  readonly sessionDate: string;
  readonly env: NodeJS.ProcessEnv;
  readonly allowNetwork: boolean;
  readonly provider?: TraderEntryChartProvider;
  readonly transport?: TraderEntryHttpTransport;
  readonly fixtureBars?: readonly TraderEntryBar[];
}): Promise<readonly TraderEntryBar[]> {
  if (input.fixtureBars !== undefined) return input.fixtureBars;
  if (input.provider !== undefined) {
    const chart = await input.provider.getChart(input.symbol, input.interval, input.nowMs);
    if (chart.source.toLowerCase().includes("yahoo") || chart.feed.toLowerCase().includes("yahoo")) {
      throw new Error("Yahoo bars were rejected. Monitoring charts use Alpaca IEX only.");
    }
    return chart.bars;
  }
  if (!input.allowNetwork) throw new Error("Live chart data requires the existing Alpaca IEX provider. No candle was invented.");
  const env = selectPaperIexEnv(input.env);
  const today = newYorkStamp(input.nowMs)?.dateKey ?? input.sessionDate;
  if (input.sessionDate === today) {
    const provider = createAlpacaTraderEntryProvider({
      env,
      transport: input.transport ?? createTraderEntryFetchTransport(),
    });
    const chart = await provider.getChart(input.symbol, input.interval, input.nowMs);
    return chart.bars;
  }
  const times = sessionTimes(input.sessionDate);
  if (times === null) throw new Error("Cash session times are unavailable.");
  const start = new Date(newYorkLocalToUtcMs(input.sessionDate, times.openHour, times.openMinute)).toISOString();
  const end = new Date(newYorkLocalToUtcMs(input.sessionDate, times.closeHour, times.closeMinute)).toISOString();
  const history = await fetchAlpacaIexHistory({
    env,
    symbol: input.symbol,
    interval: input.interval,
    startUtc: start,
    endUtc: end,
    ...(input.transport !== undefined ? { transport: input.transport } : {}),
  });
  return history.bars;
}

function chartSessionDate(nowMs: number): string | null {
  const stamp = newYorkStamp(nowMs);
  if (stamp === null) return null;
  const session = readMarketSession(nowMs);
  if (session.cash_session_open) return stamp.dateKey;
  const today = tradingDay(stamp.dateKey);
  const minutes = stamp.hour * 60 + stamp.minute;
  const times = sessionTimes(stamp.dateKey);
  if (today.open && times !== null && minutes >= times.closeHour * 60 + times.closeMinute) return stamp.dateKey;
  let cursor = Date.parse(`${stamp.dateKey}T12:00:00.000Z`);
  for (let i = 0; i < 10; i += 1) {
    cursor -= 24 * 60 * 60 * 1000;
    const key = new Date(cursor).toISOString().slice(0, 10);
    if (tradingDay(key).open) return key;
  }
  return null;
}

async function overlayLiveTrade(
  snapshot: MonitorChartSnapshot,
  input: {
    readonly symbol: string;
    readonly interval: string;
    readonly nowMs: number;
    readonly env?: NodeJS.ProcessEnv;
    readonly allowNetwork?: boolean;
    readonly provider?: TraderEntryChartProvider;
    readonly fixtureBars?: readonly TraderEntryBar[];
    readonly latestTrade?: { readonly price: number; readonly timeMs: number } | null;
  },
  cashSessionOpen: boolean,
): Promise<MonitorChartSnapshot> {
  if (!cashSessionOpen || (snapshot.interval !== "1m" && snapshot.interval !== "5m")) return snapshot;
  const liveEnabled = input.latestTrade !== undefined || (input.allowNetwork === true && input.fixtureBars === undefined && input.provider === undefined);
  if (!liveEnabled) return snapshot;
  const trade = input.latestTrade !== undefined ? input.latestTrade : await fetchLatestIexTrade(snapshot.symbol, input.env ?? process.env);
  if (trade === null || !(trade.price > 0) || !Number.isFinite(trade.timeMs) || trade.timeMs > input.nowMs + 2_000) return snapshot;
  const stepMs = INTERVAL_SECONDS[snapshot.interval] * 1000;
  const slotStart = Math.floor(input.nowMs / stepMs) * stepMs;
  if (trade.timeMs < slotStart) return snapshot;
  const timeUtc = new Date(slotStart).toISOString().replace(/\.\d{3}Z$/, "Z");
  const current = snapshot.forming_bar !== null && snapshot.forming_bar.time_utc === timeUtc ? snapshot.forming_bar : null;
  const forming: MonitorChartFormingBar = current === null
    ? { time_utc: timeUtc, open: trade.price, high: trade.price, low: trade.price, close: trade.price, volume: null, completion: "forming" }
    : {
        ...current,
        high: Math.max(current.high, trade.price),
        low: Math.min(current.low, trade.price),
        close: trade.price,
      };
  return {
    ...snapshot,
    forming_bar: forming,
    market_status: snapshot.market_status === "DATA UNAVAILABLE" ? "LIVE" : snapshot.market_status,
    reason: `Live forming candle ${forming.time_utc} is updating from the latest IEX trade and is not treated as completed.`,
  };
}

async function fetchLatestIexTrade(symbol: string, env: NodeJS.ProcessEnv): Promise<{ price: number; timeMs: number } | null> {
  const config = readStockMarketDataConfig(selectPaperIexEnv(env));
  if (!config.ok) return null;
  const url = `${ALPACA_DATA_ORIGIN}/v2/stocks/${symbol}/trades/latest?feed=iex`;
  if (!latestTradeUrlAllowed(url, symbol)) return null;
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "APCA-API-KEY-ID": config.keyId,
        "APCA-API-SECRET-KEY": config.secretKey,
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const body = JSON.parse(await response.text()) as { symbol?: unknown; trade?: { p?: unknown; t?: unknown } };
    if (typeof body.symbol === "string" && body.symbol.toUpperCase() !== symbol) return null;
    const price = typeof body.trade?.p === "number" && Number.isFinite(body.trade.p) && body.trade.p > 0 ? body.trade.p : null;
    const timeMs = typeof body.trade?.t === "string" ? Date.parse(body.trade.t) : Number.NaN;
    if (price === null || !Number.isFinite(timeMs)) return null;
    return { price, timeMs };
  } catch {
    return null;
  }
}

function latestTradeUrlAllowed(urlText: string, symbol: string): boolean {
  try {
    const url = new URL(urlText);
    return url.origin === ALPACA_DATA_ORIGIN && url.protocol === "https:" && url.pathname === `/v2/stocks/${symbol}/trades/latest` && url.searchParams.get("feed") === "iex";
  } catch {
    return false;
  }
}

function chartBar(bar: { t: number; o: number; h: number; l: number; c: number; v: number | null }, completion: "complete"): MonitorChartBar;
function chartBar(bar: { t: number; o: number; h: number; l: number; c: number; v: number | null }, completion: "forming"): MonitorChartFormingBar;
function chartBar(
  bar: { t: number; o: number; h: number; l: number; c: number; v: number | null },
  completion: "complete" | "forming",
): MonitorChartBar | MonitorChartFormingBar {
  return {
    time_utc: new Date(bar.t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    open: bar.o,
    high: bar.h,
    low: bar.l,
    close: bar.c,
    volume: bar.v,
    completion,
  };
}

function readCache(path: string): MonitorChartSnapshot | null {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as MonitorChartSnapshot;
    if (!Array.isArray(parsed.bars) || parsed.forming_excluded !== true) return null;
    return { ...parsed, forming_bar: parsed.forming_bar ?? null };
  } catch {
    return null;
  }
}

function emptyChart(
  symbol: string,
  interval: TraderEntryInterval,
  retrieved: string,
  status: MonitorChartSnapshot["market_status"],
  reason: string,
): MonitorChartSnapshot {
  return {
    symbol,
    interval,
    session_date: null,
    market_status: status,
    provider: "unavailable",
    feed: null,
    mixed_sources: false,
    last_completed_candle_utc: null,
    bars: [],
    forming_bar: null,
    forming_excluded: true,
    cached: false,
    retrieved_at_utc: retrieved,
    reason,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
  };
}
