import { selectSessionBars, sessionCloseMs, sessionOpenMs, type SlottedBar } from "../candles.js";
import { sessionTimes } from "../calendar.js";
import { readTraderEntryConfig } from "../config.js";
import { evaluateTraderEntry } from "../evaluate.js";
import { newYorkStamp } from "../time.js";
import {
  INTERVAL_SECONDS,
  type TraderEntryBar,
  type TraderEntryChart,
  type TraderEntryConfig,
  type TraderEntryInterval,
  type TraderEntrySetup,
} from "../types.js";
import { measureHorizons, type HorizonOutcome } from "./outcomes.js";
import { sessionBars } from "./sessions.js";

export type ReplayTrigger = {
  readonly symbol: string;
  readonly date: string;
  readonly setup: TraderEntrySetup;
  readonly interval: TraderEntryInterval;
  readonly source: "alpaca_iex" | "fixture";
  readonly feed: "iex" | "fixture";
  readonly triggerBarStart: string;
  readonly triggerCloseTime: string;
  readonly triggerBarIndex: number;
  readonly triggerClose: number;
  readonly level: number;
  readonly pctOver: number;
  readonly followUpBars: number;
  readonly horizons: readonly HorizonOutcome[];
};

export type SessionReplay = {
  readonly symbol: string;
  readonly date: string;
  readonly setup: TraderEntrySetup;
  readonly interval: TraderEntryInterval;
  readonly evaluated: boolean;
  readonly skipReason: string | null;
  readonly trigger: ReplayTrigger | null;
};

export function replaySession(input: {
  readonly symbol: string;
  readonly date: string;
  readonly bars: readonly TraderEntryBar[];
  readonly interval: TraderEntryInterval;
  readonly setup: TraderEntrySetup;
  readonly level?: number | null;
  readonly cfg?: TraderEntryConfig;
  readonly source?: "alpaca_iex" | "fixture";
  readonly feed?: "iex" | "fixture";
}): SessionReplay {
  const session = sessionTimes(input.date);
  if (session === null) {
    return empty(input, "market_closed");
  }
  if (input.setup === "level" && (input.level === null || input.level === undefined || !(input.level > 0))) {
    return empty(input, "missing_level");
  }
  const dayBars = sessionBars(input.bars, input.date, input.interval);
  const openMs = sessionOpenMs(input.date);
  const closeMs = sessionCloseMs(input.date, session.closeHour, session.closeMinute);
  const step = INTERVAL_SECONDS[input.interval];
  const cfg = input.cfg ?? readTraderEntryConfig();
  let triggerResult: ReturnType<typeof evaluateTraderEntry> | null = null;
  let triggerNow = 0;
  for (let closeMsCursor = openMs + step * 1000; closeMsCursor <= closeMs; closeMsCursor += step * 1000) {
    const visible = dayBars.filter((bar) => (bar.t + step) * 1000 <= closeMsCursor);
    const chart = chartOf(input, visible, closeMsCursor);
    const result = evaluateTraderEntry(chart, closeMsCursor, {
      setup: input.setup,
      interval: input.interval,
      level: input.level ?? null,
      cfg,
    });
    if (result.status === "triggered" && result.trigger !== null) {
      triggerResult = result;
      triggerNow = closeMsCursor;
      break;
    }
    if (result.status === "expired" || result.status === "no-data") break;
  }
  if (triggerResult === null || triggerResult.trigger === null || triggerResult.level === null) {
    return {
      symbol: input.symbol,
      date: input.date,
      setup: input.setup,
      interval: input.interval,
      evaluated: true,
      skipReason: null,
      trigger: null,
    };
  }
  const selected = selectSessionBars({
    bars: dayBars,
    interval: input.interval,
    dateKey: input.date,
    openMs,
    closeMs,
    nowMs: closeMs,
    dataTime: Math.floor(closeMs / 1000),
  });
  const followUp = selected.closed.filter((bar) => bar.slot > triggerResult.trigger!.barIndex);
  const triggerBar = selected.closed.find((bar) => bar.slot === triggerResult.trigger!.barIndex);
  const triggerClose = triggerBar?.c ?? triggerResult.trigger.close;
  return {
    symbol: input.symbol,
    date: input.date,
    setup: input.setup,
    interval: input.interval,
    evaluated: true,
    skipReason: null,
    trigger: {
      symbol: input.symbol,
      date: input.date,
      setup: input.setup,
      interval: input.interval,
      source: input.source ?? "alpaca_iex",
      feed: input.feed ?? "iex",
      triggerBarStart: triggerResult.trigger.barStart,
      triggerCloseTime: triggerResult.trigger.time,
      triggerBarIndex: triggerResult.trigger.barIndex,
      triggerClose,
      level: triggerResult.level,
      pctOver: triggerResult.trigger.pctOver,
      followUpBars: followUp.length,
      horizons: measureHorizons({
        triggerClose,
        level: triggerResult.level,
        followUp,
      }),
    },
  };
}

export function replayHasLookahead(input: {
  readonly bars: readonly TraderEntryBar[];
  readonly date: string;
  readonly interval: TraderEntryInterval;
  readonly triggerNowMs: number;
}): boolean {
  const step = INTERVAL_SECONDS[input.interval];
  return input.bars.some((bar) => (bar.t + step) * 1000 > input.triggerNowMs && bar.t * 1000 < input.triggerNowMs);
}

function chartOf(
  input: { symbol: string; interval: TraderEntryInterval; source?: "alpaca_iex" | "fixture"; feed?: "iex" | "fixture" },
  bars: readonly TraderEntryBar[],
  nowMs: number,
): TraderEntryChart {
  return {
    symbol: input.symbol,
    bars,
    prevClose: null,
    dataTime: Math.floor(nowMs / 1000),
    source: input.source ?? "alpaca_iex",
    feed: input.feed ?? "iex",
    unofficial: false,
    granularity: input.interval,
  };
}

function empty(
  input: { symbol: string; date: string; setup: TraderEntrySetup; interval: TraderEntryInterval },
  reason: string,
): SessionReplay {
  return {
    symbol: input.symbol,
    date: input.date,
    setup: input.setup,
    interval: input.interval,
    evaluated: false,
    skipReason: reason,
    trigger: null,
  };
}

export function visibleBarsAt(bars: readonly TraderEntryBar[], nowMs: number, interval: TraderEntryInterval): TraderEntryBar[] {
  const step = INTERVAL_SECONDS[interval];
  return bars.filter((bar) => (bar.t + step) * 1000 <= nowMs);
}

export function stampNy(ms: number): string {
  const stamp = newYorkStamp(ms);
  return stamp === null ? "" : `${stamp.dateKey} ${stamp.hour}:${String(stamp.minute).padStart(2, "0")}`;
}

export type { SlottedBar };
