import { selectSessionBars, sessionCloseMs, sessionOpenMs, type SlottedBar } from "./candles.js";
import { calendarKnown, nextOpen, sessionTimes, tradingDay } from "./calendar.js";
import { TraderEntryError } from "./errors.js";
import { closeAboveLevel, requireLevel } from "./level.js";
import { buildOpeningRange, openingRangeHigh } from "./orb.js";
import {
  ampm,
  formatNy,
  hm,
  newYorkLocalToUtcMs,
  newYorkStamp,
  parseHhmm,
  r2,
  shortHm,
} from "./time.js";
import {
  DEFAULT_ENTRY_CONFIG,
  INTERVAL_SECONDS,
  type TraderEntryChart,
  type TraderEntryContractStatus,
  type TraderEntryDisplayStatus,
  type TraderEntryOptions,
  type TraderEntryPhase,
  type TraderEntryResult,
} from "./types.js";
import { confirmBreakoutVolume } from "./volume.js";

export function evaluateTraderEntry(
  chart: TraderEntryChart,
  nowMs: number,
  options: Partial<TraderEntryOptions> = {},
): TraderEntryResult {
  const setup = options.setup ?? "orb";
  const orMinutes = options.orMinutes ?? 15;
  const interval = options.interval ?? "5m";
  const level = options.level ?? null;
  const minVolumeX = options.minVolumeX ?? null;
  const cfg = options.cfg ?? DEFAULT_ENTRY_CONFIG;
  if (interval !== "1m" && interval !== "5m") throw new TraderEntryError("--interval is 5m or 1m");
  const step = INTERVAL_SECONDS[interval];
  if (!(orMinutes > 0) || (orMinutes * 60) % step !== 0) {
    throw new TraderEntryError(`--or-minutes must be a whole number of ${interval} bars`);
  }
  if (setup !== "orb" && setup !== "level") throw new TraderEntryError("--setup is orb or level");
  if (setup === "level") requireLevel(level);
  const nOr = (orMinutes * 60) / step;
  const local = newYorkStamp(nowMs);
  if (local === null) throw new TraderEntryError("Could not convert the clock to America/New_York.");
  const day = local.dateKey;
  const dataTime = chart.dataTime === null ? null : formatNy(chart.dataTime * 1000);
  const base = {
    symbol: chart.symbol,
    setup,
    side: "buy" as const,
    date: day,
    interval,
    orMinutes,
    now: formatNy(nowMs),
    minVolumeX,
    prevClose: chart.prevClose,
    calendarKnown: calendarKnown(local.year),
    dataTime,
    source: chart.source,
    feed: chart.feed,
    unofficial: chart.unofficial,
    ordersEnabled: false as const,
    executionAvailable: false as const,
    liveTrading: false as const,
  };

  const dayStatus = tradingDay(day);
  if (!dayStatus.open) {
    return finish({
      ...base,
      status: "no-data",
      displayStatus: "MARKET_CLOSED",
      phase: "closed",
      reason: `the NYSE is closed today (${dayStatus.reason})`,
      openingRange: null,
      level: null,
      trigger: null,
      last: null,
      forming: null,
      barsClosed: 0,
      lagNote: null,
      dataNote: null,
      minutesSince: null,
      nextOpen: nextOpen(day),
      opens: null,
      closes: null,
      earlyClose: null,
      noEntriesBefore: null,
      noEntriesAfter: null,
    });
  }

  const session = sessionTimes(day);
  if (session === null) {
    return finish({
      ...base,
      status: "no-data",
      displayStatus: "MARKET_CLOSED",
      phase: "closed",
      reason: "the NYSE is closed today",
      openingRange: null,
      level: null,
      trigger: null,
      last: null,
      forming: null,
      barsClosed: 0,
      lagNote: null,
      dataNote: null,
      minutesSince: null,
      nextOpen: nextOpen(day),
      opens: null,
      closes: null,
      earlyClose: null,
      noEntriesBefore: null,
      noEntriesAfter: null,
    });
  }

  const openMs = sessionOpenMs(day);
  const closeMs = sessionCloseMs(day, session.closeHour, session.closeMinute);
  const before = parseHhmm(cfg.noEntriesBefore, "no_entries_before");
  const after = parseHhmm(cfg.noEntriesAfter, "no_entries_after");
  const cutoff = earlyCutoff(day, after, session.closeHour, session.closeMinute);
  const orEndMs = openMs + orMinutes * 60_000;
  const selected = selectSessionBars({
    bars: chart.bars,
    interval,
    dateKey: day,
    openMs,
    closeMs,
    nowMs,
    dataTime: chart.dataTime,
  });
  const bars = selected.closed;
  const forming = selected.forming === null && selected.pending === null
    ? null
    : {
        barStart: hm((selected.forming ?? selected.pending)!.etHour, (selected.forming ?? selected.pending)!.etMinute),
        closes: ampm((selected.forming ?? selected.pending)!.endHour, (selected.forming ?? selected.pending)!.endMinute),
        price: r2((selected.forming ?? selected.pending)!.c) ?? 0,
      };

  const shared = {
    ...base,
    openingRange: null as TraderEntryResult["openingRange"],
    level: null as number | null,
    trigger: null as TraderEntryResult["trigger"],
    last: null as TraderEntryResult["last"],
    forming,
    barsClosed: bars.length,
    lagNote: selected.lagNote,
    dataNote: null as string | null,
    minutesSince: null as number | null,
    nextOpen: null as string | null,
    opens: hm(session.openHour, session.openMinute),
    closes: hm(session.closeHour, session.closeMinute),
    earlyClose: session.earlyClose,
    noEntriesBefore: hm(before.hour, before.minute),
    noEntriesAfter: hm(cutoff.hour, cutoff.minute),
  };

  if (nowMs < openMs) {
    return finish({
      ...shared,
      status: "waiting",
      displayStatus: "NOT_OPEN_YET",
      phase: "pre-open",
      reason: setup === "orb"
        ? `the NYSE opens at 9:30 and the ${orMinutes}-minute range is set at ${shortHm(newYorkStamp(orEndMs)?.hour ?? 9, newYorkStamp(orEndMs)?.minute ?? 45)}`
        : "the NYSE opens at 9:30",
    });
  }

  const rangeComplete = nowMs >= orEndMs;
  const openingRange = buildOpeningRange(bars, nOr, orMinutes, rangeComplete);
  shared.openingRange = openingRange;
  if (setup === "orb") {
    if (!rangeComplete) {
      const rangeBars = bars.filter((bar) => bar.slot < nOr).length;
      return finish({
        ...shared,
        status: "waiting",
        displayStatus: "RANGE_FORMING",
        phase: "forming",
        reason: `${rangeBars} of ${nOr} range bars closed; the range is set at ${shortHm(newYorkStamp(orEndMs)?.hour ?? 9, newYorkStamp(orEndMs)?.minute ?? 45)}`,
      });
    }
    if (openingRange === null) {
      return finish({
        ...shared,
        status: "no-data",
        displayStatus: "NO_DATA",
        phase: "open",
        reason: "No bars were available for the opening range. No candle was invented.",
      });
    }
  }

  const rawLevel = setup === "orb" ? openingRangeHigh(bars, nOr) : requireLevel(level);
  if (rawLevel === null) {
    return finish({
      ...shared,
      status: "no-data",
      displayStatus: "NO_DATA",
      phase: "open",
      reason: "No entry level was available. No price was invented.",
    });
  }
  const roundedLevel = r2(rawLevel);
  shared.level = roundedLevel;

  const firstSlot = setup === "orb" ? nOr : 0;
  const beforeMs = newYorkLocalToUtcMs(day, before.hour, before.minute, 0);
  const cutoffMs = newYorkLocalToUtcMs(day, cutoff.hour, cutoff.minute, 0);
  const avgVol = averageVolume(bars.filter((bar) => bar.slot < nOr));
  let triggerBar: SlottedBar | null = null;
  const thin: SlottedBar[] = [];
  for (const bar of bars) {
    if (bar.slot < firstSlot || bar.endMs < beforeMs || bar.endMs > cutoffMs) continue;
    if (!closeAboveLevel(bar.c, rawLevel)) continue;
    const volume = confirmBreakoutVolume({
      volume: bar.v,
      averageRangeVolume: avgVol,
      minVolumeX,
    });
    if (!volume.ok) {
      thin.push(bar);
      continue;
    }
    triggerBar = bar;
    break;
  }

  const lastBar = bars.length === 0 ? null : bars[bars.length - 1] ?? null;
  if (lastBar !== null && roundedLevel !== null) {
    shared.last = {
      barStart: hm(lastBar.etHour, lastBar.etMinute),
      close: r2(lastBar.c) ?? lastBar.c,
      vsLevelPct: r2(100 * (lastBar.c / rawLevel - 1)) ?? 0,
      dollarDistance: r2(rawLevel - lastBar.c) ?? 0,
    };
  }

  if (triggerBar !== null && roundedLevel !== null) {
    const volume = confirmBreakoutVolume({
      volume: triggerBar.v,
      averageRangeVolume: avgVol,
      minVolumeX,
    });
    const minutesSince = Math.floor((nowMs - triggerBar.endMs) / 60_000);
    const late = minutesSince > step / 60;
    let dataNote: string | null = null;
    if (chart.dataTime !== null && chart.dataTime * 1000 < triggerBar.endMs) {
      const trade = newYorkStamp(chart.dataTime * 1000);
      dataNote = trade === null
        ? null
        : `Last trade is ${hm(trade.hour, trade.minute)}:${String(trade.second).padStart(2, "0")}, before this bar closed: its close can still move a cent or two`;
    }
    return finish({
      ...shared,
      status: "triggered",
      displayStatus: "TRIGGERED",
      phase: nowMs < closeMs ? "open" : "after-close",
      reason: `the ${shortHm(triggerBar.etHour, triggerBar.etMinute)} bar closed above ${setup === "orb" ? "the range high" : "the level"}`,
      trigger: {
        time: ampm(triggerBar.endHour, triggerBar.endMinute),
        closeTime: hm(triggerBar.endHour, triggerBar.endMinute),
        barStart: hm(triggerBar.etHour, triggerBar.etMinute),
        barIndex: triggerBar.slot,
        price: r2(triggerBar.c) ?? triggerBar.c,
        close: triggerBar.c,
        volume: triggerBar.v,
        volumeX: r2(volume.ratio),
        pctOver: r2(100 * (triggerBar.c / rawLevel - 1)) ?? 0,
        late,
      },
      dataNote,
      minutesSince,
    });
  }

  if (bars.length === 0) {
    return finish({
      ...shared,
      status: "no-data",
      displayStatus: "NO_DATA",
      phase: "open",
      reason: `No bars were available for ${day} yet. No candle was invented.`,
    });
  }

  const what = setup === "orb" ? `close above the range high $${rawLevel.toFixed(2)}` : `close above $${rawLevel.toFixed(2)}`;
  const pendingBlocksExpiry = selected.pending !== null && selected.pending.endMs <= cutoffMs;
  if (nowMs >= cutoffMs && !pendingBlocksExpiry) {
    return finish({
      ...shared,
      status: "expired",
      displayStatus: "EXPIRED",
      phase: nowMs >= closeMs ? "after-close" : "after-cutoff",
      reason: `no ${what} by ${shortHm(cutoff.hour, cutoff.minute)}, the last time for a new entry${session.earlyClose ? " (1:00 p.m. early close today)" : ""}`,
    });
  }

  let reason: string;
  if (lastBar !== null && closeAboveLevel(lastBar.c, rawLevel) && thin.includes(lastBar)) {
    const ratio = avgVol && lastBar.v !== null ? lastBar.v / avgVol : 0;
    reason = lastBar.v === null
      ? `the ${shortHm(lastBar.etHour, lastBar.etMinute)} bar closed above at $${lastBar.c.toFixed(2)} but volume is missing. Volume confirmation was not assumed.`
      : `the ${shortHm(lastBar.etHour, lastBar.etMinute)} bar closed above at $${lastBar.c.toFixed(2)} but on ${ratio.toFixed(2)}x the range's volume, under your ${(minVolumeX ?? 0).toFixed(2)}x`;
  } else if (lastBar !== null && closeAboveLevel(lastBar.c, rawLevel) && lastBar.endMs < beforeMs) {
    reason = `the ${shortHm(lastBar.etHour, lastBar.etMinute)} bar closed above at $${lastBar.c.toFixed(2)}, but no entries before ${shortHm(before.hour, before.minute)} (config)`;
  } else if (lastBar !== null) {
    const gap = rawLevel - lastBar.c;
    reason = `last close $${lastBar.c.toFixed(2)} (${shortHm(lastBar.etHour, lastBar.etMinute)} bar), $${Math.abs(gap).toFixed(2)} ${gap >= 0 ? "under" : "over"} ${setup === "orb" ? `the range high $${rawLevel.toFixed(2)}` : `the level $${rawLevel.toFixed(2)}`} (${(100 * (lastBar.c / rawLevel - 1) >= 0 ? "+" : "")}${(100 * (lastBar.c / rawLevel - 1)).toFixed(2)}%)`;
  } else {
    reason = "waiting for a completed close above the entry level";
  }

  return finish({
    ...shared,
    status: "waiting",
    displayStatus: "WAITING",
    phase: "open",
    reason,
  });
}

export function unavailableResult(input: {
  readonly symbol: string;
  readonly setup: TraderEntryOptions["setup"];
  readonly interval: TraderEntryOptions["interval"];
  readonly orMinutes: number;
  readonly nowMs: number;
  readonly reason: string;
  readonly source: string;
  readonly feed: string;
}): TraderEntryResult {
  const local = newYorkStamp(input.nowMs);
  return finish({
    symbol: input.symbol,
    setup: input.setup,
    side: "buy",
    date: local?.dateKey ?? "",
    interval: input.interval,
    orMinutes: input.orMinutes,
    now: formatNy(input.nowMs),
    status: "no-data",
    displayStatus: "DATA_UNAVAILABLE",
    phase: "",
    reason: input.reason,
    openingRange: null,
    level: null,
    trigger: null,
    last: null,
    forming: null,
    minVolumeX: null,
    prevClose: null,
    calendarKnown: local === null ? false : calendarKnown(local.year),
    dataTime: null,
    barsClosed: 0,
    source: input.source,
    feed: input.feed,
    unofficial: input.source === "yahoo",
    lagNote: null,
    dataNote: null,
    minutesSince: null,
    nextOpen: null,
    opens: null,
    closes: null,
    earlyClose: null,
    noEntriesBefore: null,
    noEntriesAfter: null,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
  });
}

function earlyCutoff(
  day: string,
  cutoff: { hour: number; minute: number },
  closeHour: number,
  closeMinute: number,
): { hour: number; minute: number } {
  const cutoffMs = newYorkLocalToUtcMs(day, cutoff.hour, cutoff.minute, 0);
  const closeMs = newYorkLocalToUtcMs(day, closeHour, closeMinute, 0);
  if (cutoffMs < closeMs) return cutoff;
  const regularCloseMs = newYorkLocalToUtcMs(day, 16, 0, 0);
  const moved = cutoffMs - (regularCloseMs - closeMs);
  const openMs = newYorkLocalToUtcMs(day, 9, 30, 0);
  const chosen = moved > openMs ? moved : closeMs;
  const stamp = newYorkStamp(chosen);
  return stamp === null ? cutoff : { hour: stamp.hour, minute: stamp.minute };
}

function averageVolume(bars: readonly SlottedBar[]): number | null {
  if (bars.length === 0) return null;
  if (bars.some((bar) => bar.v === null)) return null;
  return bars.reduce((sum, bar) => sum + (bar.v ?? 0), 0) / bars.length;
}

function finish(result: TraderEntryResult): TraderEntryResult {
  return result;
}

export function displayStatusFrom(status: TraderEntryContractStatus, phase: TraderEntryPhase): TraderEntryDisplayStatus {
  if (phase === "closed") return "MARKET_CLOSED";
  if (phase === "pre-open") return "NOT_OPEN_YET";
  if (phase === "forming") return "RANGE_FORMING";
  if (status === "triggered") return "TRIGGERED";
  if (status === "expired") return "EXPIRED";
  if (status === "no-data") return "NO_DATA";
  return "WAITING";
}
