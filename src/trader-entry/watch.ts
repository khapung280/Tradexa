import { selectSessionBars, sessionCloseMs, sessionOpenMs } from "./candles.js";
import { sessionTimes, tradingDay } from "./calendar.js";
import { describeTraderEntry } from "./describe.js";
import { evaluateTraderEntry } from "./evaluate.js";
import { TraderEntryError } from "./errors.js";
import { alreadyTriggered, DEFAULT_ENTRY_PATH, entryDocument, writeEntryDocument } from "./persist.js";
import { ampm, hm, newYorkLocalToUtcMs, newYorkStamp, parseHhmm, shortHm } from "./time.js";
import {
  INTERVAL_SECONDS,
  WATCH_GRACE_SECONDS,
  WATCH_POLL_SECONDS,
  type TraderEntryChart,
  type TraderEntryOptions,
  type TraderEntryResult,
} from "./types.js";
import type { SlottedBar } from "./candles.js";

export type WatchClock = {
  now(): number;
  sleep(seconds: number): Promise<void> | void;
};

export class SimClock implements WatchClock {
  t: number;
  constructor(startMs: number) {
    this.t = startMs;
  }
  now(): number {
    return this.t;
  }
  sleep(seconds: number): void {
    this.t += Math.max(1, Math.round(seconds)) * 1000;
  }
}

export async function watchTraderEntry(input: {
  readonly symbol: string;
  readonly options: TraderEntryOptions;
  readonly provider: (nowMs: number) => Promise<TraderEntryChart>;
  readonly clock: WatchClock;
  readonly emit: (line: string) => void;
  readonly every?: number;
  readonly until?: string | null;
  readonly maxErrors?: number;
  readonly writePath?: string;
  readonly recover?: boolean;
}): Promise<{ code: 0 | 1; result: TraderEntryResult | null; lines: string[] }> {
  const every = input.every ?? WATCH_POLL_SECONDS;
  if (!(every > 0)) throw new TraderEntryError("--every must be above 0 seconds");
  const maxErrors = input.maxErrors ?? 5;
  const step = INTERVAL_SECONDS[input.options.interval];
  const lines: string[] = [];
  const emit = (line: string) => {
    lines.push(line);
    input.emit(line);
  };
  let printed = -1;
  let errors = 0;
  let saidPreopen = false;
  let first = true;
  let nextFetch: number | null = null;

  while (true) {
    const nowMs = input.clock.now();
    if (nextFetch !== null && nowMs < nextFetch) {
      await input.clock.sleep(Math.max(1, Math.min(every, (nextFetch - nowMs) / 1000)));
      continue;
    }
    const local = newYorkStamp(nowMs);
    if (local === null) throw new TraderEntryError("Could not convert the clock to America/New_York.");
    const day = local.dateKey;
    const session = sessionTimes(day);
    if (session === null) {
      emit(`${day}: market closed today (${tradingDay(day).reason}). Nothing to watch.`);
      return { code: 1, result: null, lines };
    }
    if (input.recover !== false) {
      const prior = alreadyTriggered({
        path: input.writePath ?? DEFAULT_ENTRY_PATH,
        symbol: input.symbol,
        setup: input.options.setup,
        date: day,
      });
      if (prior !== null) {
        emit(`A trigger for ${input.symbol} ${input.options.setup} on ${day} is already recorded at ${prior.time ?? "the first close"}. Monitoring will not create a duplicate trigger.`);
        return { code: 0, result: null, lines };
      }
    }
    const openMs = sessionOpenMs(day);
    const closeMs = sessionCloseMs(day, session.closeHour, session.closeMinute);
    if (nowMs < openMs + step * 1000) {
      if (!saidPreopen) {
        const firstClose = newYorkStamp(openMs + step * 1000);
        emit(`${hm(local.hour, local.minute)} ET  ${nowMs < openMs ? "not open yet" : "open, no bar closed yet"}: watching from the first bar's close at ${firstClose === null ? "9:35" : shortHm(firstClose.hour, firstClose.minute)}.`);
        saidPreopen = true;
      }
      nextFetch = openMs + (step + WATCH_GRACE_SECONDS) * 1000;
      continue;
    }
    let chart: TraderEntryChart;
    try {
      chart = await input.provider(nowMs);
      errors = 0;
    } catch (error) {
      errors += 1;
      emit(`${hm(local.hour, local.minute)}:${String(local.second).padStart(2, "0")} ET  could not read bars: ${error instanceof Error ? error.message : "provider_error"}`);
      if (errors >= maxErrors) {
        emit(`Stopping after ${errors} failed reads in a row.`);
        return { code: 1, result: null, lines };
      }
      nextFetch = nowMs + every * 1000;
      continue;
    }
    const result = evaluateTraderEntry(chart, nowMs, input.options);
    const selected = selectSessionBars({
      bars: chart.bars,
      interval: input.options.interval,
      dateKey: day,
      openMs,
      closeMs,
      nowMs,
      dataTime: chart.dataTime,
    });
    const bars = selected.closed;
    const described = describeTraderEntry(result);
    const fresh = first;
    if (first) {
      emit(described[0] ?? `${input.symbol}`);
      if (described[1]?.startsWith("Opening range")) emit(described[1]);
      const last = bars[bars.length - 1];
      if (last !== undefined && result.trigger === null) emit(barLine(last, result, bars));
      printed = last?.slot ?? -1;
      first = false;
    } else {
      for (const bar of bars) {
        if (bar.slot > printed) {
          emit(barLine(bar, result, bars));
          printed = bar.slot;
        }
      }
    }
    if (result.status === "triggered") {
      for (const line of described.slice(1)) {
        if (line.startsWith("Opening range") || (line.startsWith("TRIGGERED") && !fresh)) continue;
        emit(line);
      }
      writeEntryDocument(input.writePath ?? DEFAULT_ENTRY_PATH, entryDocument(result, nowMs));
      emit("Monitoring pauses if the computer or dashboard process stops. Nothing was placed.");
      return { code: 0, result, lines };
    }
    if (result.status === "expired" || nowMs >= closeMs) {
      emit(`EXPIRED  ${result.reason || "the market closed without a trigger"}.`);
      return { code: 1, result, lines };
    }
    if (input.until) {
      const until = parseHhmm(input.until, "--until");
      const untilMs = newYorkLocalToUtcMs(day, until.hour, until.minute, 0);
      if (nowMs >= untilMs) {
        emit(`Stopped at --until ${shortHm(until.hour, until.minute)} without a trigger. ${result.reason}.`);
        return { code: 1, result, lines };
      }
    }
    const curSlot = Math.floor((nowMs - openMs) / (step * 1000));
    const expectedLast = curSlot - 1;
    const last = bars[bars.length - 1];
    const behind = last === undefined || last.slot < expectedLast;
    let wait = behind ? every : ((openMs + ((curSlot + 1) * step + WATCH_GRACE_SECONDS) * 1000) - nowMs) / 1000;
    const cutoff = parseHhmm(result.noEntriesAfter ?? "15:30", "cutoff");
    const stops = [
      input.until ? newYorkLocalToUtcMs(day, parseHhmm(input.until, "--until").hour, parseHhmm(input.until, "--until").minute, 0) : null,
      newYorkLocalToUtcMs(day, cutoff.hour, cutoff.minute, 0),
      closeMs,
    ];
    for (const stopAt of stops) {
      if (stopAt !== null && stopAt > nowMs) wait = Math.min(wait, (stopAt - nowMs) / 1000);
    }
    nextFetch = nowMs + Math.max(1, wait) * 1000;
  }
}

function barLine(bar: SlottedBar, result: TraderEntryResult, bars: readonly SlottedBar[]): string {
  const start = shortHm(bar.etHour, bar.etMinute);
  const range = result.openingRange;
  const level = result.level;
  const trigger = result.trigger;
  const rangeCount = range?.of ?? 0;
  let note = "";
  if (result.setup === "orb" && bar.slot < rangeCount) {
    const seen = bars.filter((item) => item.slot <= bar.slot);
    note = `range so far $${Math.min(...seen.map((item) => item.l)).toFixed(2)} to $${Math.max(...seen.map((item) => item.h)).toFixed(2)}`;
    if (bar.slot === rangeCount - 1 && range !== null) {
      note = `opening range set: high $${range.high.toFixed(2)}, low $${range.low.toFixed(2)}`;
    }
  } else if (trigger !== null && trigger.barIndex === bar.slot) {
    note = `TRIGGERED: closed above $${(level ?? 0).toFixed(2)} (${trigger.pctOver >= 0 ? "+" : ""}${trigger.pctOver.toFixed(2)}%). ${trigger.time}, $${trigger.price.toFixed(2)}`;
  } else if (level === null) {
    note = "";
  } else if (bar.c > level) {
    note = `above $${level.toFixed(2)}`;
    if (result.setup === "level" || bar.slot >= rangeCount) {
      const avg = range?.avgVolume;
      if (result.minVolumeX !== null && avg) {
        const ratio = bar.v === null ? null : bar.v / avg;
        note += ratio === null
          ? ", but volume is missing"
          : `, but volume ${ratio.toFixed(2)}x is under ${result.minVolumeX.toFixed(2)}x`;
      } else if (result.noEntriesBefore !== null) {
        const before = parseHhmm(result.noEntriesBefore, "no_entries_before");
        const beforeMs = newYorkLocalToUtcMs(result.date, before.hour, before.minute, 0);
        if (bar.endMs < beforeMs) note += `, but no entries before ${result.noEntriesBefore}`;
      }
    }
  } else {
    note = `$${(level - bar.c).toFixed(2)} under $${level.toFixed(2)}`;
  }
  return `${start.padStart(5, " ")} bar  closed $${bar.c.toFixed(2)}  ${note}`;
}

export function liveClock(): WatchClock {
  return {
    now: () => Math.floor(Date.now() / 1000) * 1000,
    sleep: (seconds) => new Promise((resolve) => {
      setTimeout(resolve, Math.max(1, seconds) * 1000);
    }),
  };
}

export { ampm };
