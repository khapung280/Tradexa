import { selectSessionBars, sessionCloseMs, sessionOpenMs } from "../candles.js";
import { sessionTimes, tradingDay } from "../calendar.js";
import { newYorkStamp } from "../time.js";
import { INTERVAL_SECONDS, type TraderEntryBar, type TraderEntryInterval } from "../types.js";
import { researchSessionStatus } from "./nyseCalendar.js";

export function groupBarsByNyDate(bars: readonly TraderEntryBar[]): Map<string, TraderEntryBar[]> {
  const grouped = new Map<string, TraderEntryBar[]>();
  for (const bar of bars) {
    const stamp = newYorkStamp(bar.t * 1000);
    if (stamp === null) continue;
    const existing = grouped.get(stamp.dateKey);
    if (existing === undefined) grouped.set(stamp.dateKey, [bar]);
    else existing.push(bar);
  }
  return grouped;
}

export function barsOnDate(
  grouped: ReadonlyMap<string, readonly TraderEntryBar[]>,
  dateKey: string,
): readonly TraderEntryBar[] {
  return grouped.get(dateKey) ?? [];
}

export type SessionQuality = {
  readonly date: string;
  readonly expectedBars: number;
  readonly receivedBars: number;
  readonly missingBars: number;
  readonly duplicates: number;
  readonly outOfOrder: number;
  readonly offGrid: number;
  readonly missingVolume: number;
  readonly incompleteSession: boolean;
  readonly reason: string | null;
};

export function listTradingDays(startDate: string, endDate: string): string[] {
  const days: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    if (tradingDay(cursor).open) days.push(cursor);
    cursor = nextDate(cursor);
  }
  return days;
}

export function previousTradingDay(dateKey: string): string | null {
  let cursor = previousDate(dateKey);
  for (let i = 0; i < 15; i += 1) {
    if (tradingDay(cursor).open) return cursor;
    cursor = previousDate(cursor);
  }
  return null;
}

export function sessionBars(bars: readonly TraderEntryBar[], dateKey: string, interval: TraderEntryInterval): TraderEntryBar[] {
  const session = sessionTimes(dateKey);
  if (session === null) return [];
  const openMs = sessionOpenMs(dateKey);
  const closeMs = sessionCloseMs(dateKey, session.closeHour, session.closeMinute);
  return bars.filter((bar) => {
    const stamp = newYorkStamp(bar.t * 1000);
    return stamp !== null && stamp.dateKey === dateKey && bar.t * 1000 >= openMs && bar.t * 1000 < closeMs;
  });
}

export function measureSessionQuality(
  bars: readonly TraderEntryBar[],
  dateKey: string,
  interval: TraderEntryInterval,
): SessionQuality {
  const session = sessionTimes(dateKey);
  if (session === null) {
    return {
      date: dateKey,
      expectedBars: 0,
      receivedBars: 0,
      missingBars: 0,
      duplicates: 0,
      outOfOrder: 0,
      offGrid: 0,
      missingVolume: 0,
      incompleteSession: true,
      reason: tradingDay(dateKey).reason || "closed",
    };
  }
  const step = INTERVAL_SECONDS[interval];
  const openMs = sessionOpenMs(dateKey);
  const closeMs = sessionCloseMs(dateKey, session.closeHour, session.closeMinute);
  const expectedBars = Math.round((closeMs - openMs) / (step * 1000));
  const dayBars = sessionBars(bars, dateKey, interval);
  let outOfOrder = 0;
  let missingVolume = 0;
  let prev = -Infinity;
  for (const bar of dayBars) {
    if (bar.t < prev) outOfOrder += 1;
    if (bar.v === null) missingVolume += 1;
    prev = bar.t;
  }
  const selected = selectSessionBars({
    bars: dayBars,
    interval,
    dateKey,
    openMs,
    closeMs,
    nowMs: closeMs,
    dataTime: Math.floor(closeMs / 1000),
  });
  const missingBars = Math.max(0, expectedBars - selected.closed.length);
  const incompleteSession = selected.closed.length < expectedBars || selected.closed[0]?.slot !== 0;
  return {
    date: dateKey,
    expectedBars,
    receivedBars: selected.closed.length,
    missingBars,
    duplicates: selected.duplicates,
    outOfOrder,
    offGrid: selected.offGrid,
    missingVolume,
    incompleteSession,
    reason: incompleteSession ? "missing_session_bars" : null,
  };
}

export function sessionHigh(bars: readonly TraderEntryBar[], dateKey: string, interval: TraderEntryInterval): number | null {
  const dayBars = sessionBars(bars, dateKey, interval).filter((bar) => bar.t % INTERVAL_SECONDS[interval] === 0);
  if (dayBars.length === 0) return null;
  return Math.max(...dayBars.map((bar) => bar.h));
}

export function researchSessionBars(bars: readonly TraderEntryBar[], dateKey: string, interval: TraderEntryInterval): TraderEntryBar[] {
  const session = researchSessionStatus(dateKey);
  if (session.kind !== "open") return [];
  const openMs = sessionOpenMs(dateKey);
  const closeMs = sessionCloseMs(dateKey, session.closeHour, session.closeMinute);
  return bars.filter((bar) => {
    const stamp = newYorkStamp(bar.t * 1000);
    return stamp !== null && stamp.dateKey === dateKey && bar.t * 1000 >= openMs && bar.t * 1000 < closeMs;
  });
}

export function measureResearchSessionQuality(
  bars: readonly TraderEntryBar[],
  dateKey: string,
  interval: TraderEntryInterval,
): SessionQuality {
  const session = researchSessionStatus(dateKey);
  if (session.kind !== "open") {
    return {
      date: dateKey,
      expectedBars: 0,
      receivedBars: 0,
      missingBars: 0,
      duplicates: 0,
      outOfOrder: 0,
      offGrid: 0,
      missingVolume: 0,
      incompleteSession: true,
      reason: session.kind === "uncertain" ? session.reason : session.reason,
    };
  }
  const step = INTERVAL_SECONDS[interval];
  const openMs = sessionOpenMs(dateKey);
  const closeMs = sessionCloseMs(dateKey, session.closeHour, session.closeMinute);
  const expectedBars = Math.round((closeMs - openMs) / (step * 1000));
  const dayBars = researchSessionBars(bars, dateKey, interval);
  let outOfOrder = 0;
  let missingVolume = 0;
  let prev = -Infinity;
  for (const bar of dayBars) {
    if (bar.t < prev) outOfOrder += 1;
    if (bar.v === null) missingVolume += 1;
    prev = bar.t;
  }
  const selected = selectSessionBars({
    bars: dayBars,
    interval,
    dateKey,
    openMs,
    closeMs,
    nowMs: closeMs,
    dataTime: Math.floor(closeMs / 1000),
  });
  const missingBars = Math.max(0, expectedBars - selected.closed.length);
  const incompleteSession = selected.closed.length < expectedBars || selected.closed[0]?.slot !== 0;
  return {
    date: dateKey,
    expectedBars,
    receivedBars: selected.closed.length,
    missingBars,
    duplicates: selected.duplicates,
    outOfOrder,
    offGrid: selected.offGrid,
    missingVolume,
    incompleteSession,
    reason: incompleteSession ? "missing_session_bars" : null,
  };
}

export function researchSessionHigh(bars: readonly TraderEntryBar[], dateKey: string, interval: TraderEntryInterval): number | null {
  const dayBars = researchSessionBars(bars, dateKey, interval).filter((bar) => bar.t % INTERVAL_SECONDS[interval] === 0);
  if (dayBars.length === 0) return null;
  return Math.max(...dayBars.map((bar) => bar.h));
}

function nextDate(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const next = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

function previousDate(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const prev = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) - 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}-${String(prev.getUTCDate()).padStart(2, "0")}`;
}
