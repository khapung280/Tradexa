import { newYorkLocalToUtcMs, newYorkStamp, unixSeconds } from "./time.js";
import { INTERVAL_SECONDS, SETTLE_SECONDS, type TraderEntryBar, type TraderEntryInterval } from "./types.js";

export type SlottedBar = TraderEntryBar & {
  readonly etHour: number;
  readonly etMinute: number;
  readonly endHour: number;
  readonly endMinute: number;
  readonly endMs: number;
  readonly slot: number;
};

export type SessionBars = {
  readonly closed: readonly SlottedBar[];
  readonly forming: SlottedBar | null;
  readonly pending: SlottedBar | null;
  readonly duplicates: number;
  readonly offGrid: number;
  readonly lagNote: string | null;
};

export function intervalSeconds(interval: TraderEntryInterval): number {
  return INTERVAL_SECONDS[interval];
}

export function selectSessionBars(input: {
  readonly bars: readonly TraderEntryBar[];
  readonly interval: TraderEntryInterval;
  readonly dateKey: string;
  readonly openMs: number;
  readonly closeMs: number;
  readonly nowMs: number;
  readonly dataTime: number | null;
}): SessionBars {
  const step = intervalSeconds(input.interval);
  const bySlot = new Map<number, TraderEntryBar>();
  let duplicates = 0;
  let offGrid = 0;
  for (const bar of input.bars) {
    if (bar.t % step !== 0) {
      offGrid += 1;
      continue;
    }
    const stamp = newYorkStamp(bar.t * 1000);
    if (stamp === null || stamp.dateKey !== input.dateKey) continue;
    const startMs = bar.t * 1000;
    if (startMs < input.openMs || startMs >= input.closeMs) continue;
    const slot = Math.floor((startMs - input.openMs) / (step * 1000));
    if (bySlot.has(slot)) duplicates += 1;
    bySlot.set(slot, bar);
  }
  const closed: SlottedBar[] = [];
  let forming: SlottedBar | null = null;
  let pending: SlottedBar | null = null;
  let lagNote: string | null = null;
  const nowTs = unixSeconds(input.nowMs);
  const slots = [...bySlot.keys()].sort((left, right) => left - right);
  const top = slots.length === 0 ? -1 : (slots[slots.length - 1] ?? -1);
  for (const slot of slots) {
    const bar = bySlot.get(slot);
    if (bar === undefined) continue;
    const slotted = slotBar(bar, slot, step);
    if (slotted === null) continue;
    const endTs = bar.t + step;
    if (endTs <= nowTs) {
      const caughtUp = input.dataTime === null || input.dataTime >= endTs || slot < top || nowTs >= endTs + SETTLE_SECONDS;
      if (caughtUp) closed.push(slotted);
      else {
        pending = slotted;
        const lastTrade = input.dataTime === null ? null : newYorkStamp(input.dataTime * 1000);
        lagNote = lastTrade === null
          ? null
          : `Last trade is ${String(lastTrade.hour).padStart(2, "0")}:${String(lastTrade.minute).padStart(2, "0")}:${String(lastTrade.second).padStart(2, "0")}, before the ${slotted.etHour}:${String(slotted.etMinute).padStart(2, "0")} bar's close: it counts once the provider catches up (a minute at most)`;
      }
    } else if (bar.t * 1000 <= input.nowMs) {
      forming = slotted;
    }
  }
  return { closed, forming, pending, duplicates, offGrid, lagNote };
}

function slotBar(bar: TraderEntryBar, slot: number, step: number): SlottedBar | null {
  const start = newYorkStamp(bar.t * 1000);
  const end = newYorkStamp((bar.t + step) * 1000);
  if (start === null || end === null) return null;
  return {
    ...bar,
    etHour: start.hour,
    etMinute: start.minute,
    endHour: end.hour,
    endMinute: end.minute,
    endMs: (bar.t + step) * 1000,
    slot,
  };
}

export function sessionOpenMs(dateKey: string): number {
  return newYorkLocalToUtcMs(dateKey, 9, 30, 0);
}

export function sessionCloseMs(dateKey: string, closeHour: number, closeMinute: number): number {
  return newYorkLocalToUtcMs(dateKey, closeHour, closeMinute, 0);
}
