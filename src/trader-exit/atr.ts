import { sessionTimes } from "../trader-entry/calendar.js";
import { sessionCloseMs, sessionOpenMs } from "../trader-entry/candles.js";
import { newYorkStamp } from "../trader-entry/time.js";
import type { TraderEntryChart, TraderEntryInterval } from "../trader-entry/types.js";
import { INTERVAL_SECONDS } from "../trader-entry/types.js";
import { TraderExitError } from "./errors.js";
import { ATR_BARS } from "./types.js";

export type AtrBar = {
  readonly t: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
};

export function sessionBarsForAtr(input: {
  readonly chart: TraderEntryChart;
  readonly dateKey: string;
  readonly interval: TraderEntryInterval;
  readonly uptoSlot: number | null;
  readonly nowMs: number | null;
}): AtrBar[] {
  const session = sessionTimes(input.dateKey);
  if (session === null) return [];
  const step = INTERVAL_SECONDS[input.interval];
  const openMs = sessionOpenMs(input.dateKey);
  const closeMs = sessionCloseMs(input.dateKey, session.closeHour, session.closeMinute);
  const nowMs = input.nowMs ?? (input.chart.dataTime === null ? null : input.chart.dataTime * 1000);
  const bySlot = new Map<number, AtrBar>();
  for (const bar of input.chart.bars) {
    if (bar.t % step !== 0) continue;
    const stamp = newYorkStamp(bar.t * 1000);
    if (stamp === null || stamp.dateKey !== input.dateKey) continue;
    const startMs = bar.t * 1000;
    if (startMs < openMs || startMs >= closeMs) continue;
    if (nowMs !== null && startMs + step * 1000 > nowMs) continue;
    const slot = Math.floor((startMs - openMs) / (step * 1000));
    if (input.uptoSlot !== null && slot > input.uptoSlot) continue;
    bySlot.set(slot, { t: bar.t, h: bar.h, l: bar.l, c: bar.c });
  }
  return [...bySlot.keys()].sort((left, right) => left - right).map((slot) => {
    const bar = bySlot.get(slot);
    if (bar === undefined) throw new TraderExitError("missing session bar");
    return bar;
  });
}

export function atrOf(bars: readonly AtrBar[], n = ATR_BARS): { atr: number; bars: number } {
  if (bars.length === 0) throw new TraderExitError("an atr stop needs the session's bars");
  const ranges: number[] = [];
  let prev: number | null = null;
  for (const bar of bars) {
    let range = bar.h - bar.l;
    if (prev !== null) range = Math.max(range, Math.abs(bar.h - prev), Math.abs(bar.l - prev));
    ranges.push(range);
    prev = bar.c;
  }
  const use = ranges.slice(-n);
  const sum = use.reduce((total, item) => total + item, 0);
  return { atr: sum / use.length, bars: use.length };
}

export function chartNowMs(dateKey: string, nowMs: number): number {
  const stamp = newYorkStamp(nowMs);
  if (stamp !== null && stamp.dateKey === dateKey) return nowMs;
  const session = sessionTimes(dateKey);
  if (session === null) throw new TraderExitError(`${dateKey} is not a trading day`);
  return sessionCloseMs(dateKey, session.closeHour, session.closeMinute);
}

export function assertSameAtrSource(input: {
  readonly requested: string;
  readonly chartSource: string;
  readonly chartFeed: string;
}): void {
  const requested = input.requested;
  const source = input.chartSource;
  if (requested === "offline") {
    if (source !== "offline") throw new TraderExitError("ATR bars must come from the offline chart file only");
    return;
  }
  if (requested === "alpaca" || requested === "alpaca_iex") {
    if (source !== "alpaca_iex" || input.chartFeed !== "iex") {
      throw new TraderExitError("ATR bars must come from Alpaca IEX only; Yahoo candles are not mixed in");
    }
    return;
  }
  if (requested === "yahoo") {
    if (source !== "yahoo") throw new TraderExitError("ATR bars must come from Yahoo only; Alpaca candles are not mixed in");
    return;
  }
  throw new TraderExitError("ATR needs an explicit data source: --offline FILE, or --provider alpaca|yahoo");
}
