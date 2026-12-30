import { sessionTimes, tradingDay } from "../trader-entry/calendar.js";
import { newYorkStamp } from "../trader-entry/time.js";
import { TraderRiskError } from "./errors.js";
import type { RiskConfig } from "./types.js";

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export function hhmm(value: unknown, key: string): { hour: number; minute: number } | null {
  if (value === null || value === undefined || value === "" || value === false) return null;
  const match = HHMM.exec(String(value).trim());
  if (match === null) throw new TraderRiskError(`${key} must be a New York time like "09:45", got ${JSON.stringify(value)}`);
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function windowCheck(nowMs: number, cfg: RiskConfig): { reasons: string[]; warnings: string[] } {
  const before = hhmm(cfg.no_entries_before, "no_entries_before");
  const after0 = hhmm(cfg.no_entries_after, "no_entries_after");
  if (before === null && after0 === null) return { reasons: [], warnings: [] };
  const stamp = newYorkStamp(nowMs);
  if (stamp === null) throw new TraderRiskError("Could not read the New York clock.");
  const warnings: string[] = [];
  const day = tradingDay(stamp.dateKey);
  const clock = `${stamp.weekday} ${stamp.dateKey} ${pad(stamp.hour)}:${pad(stamp.minute)}`;
  if (!day.open) {
    return { reasons: [`window: the market is closed today (${day.reason}, ${clock} New York)`], warnings };
  }
  const session = sessionTimes(stamp.dateKey);
  const closeHour = session?.closeHour ?? 16;
  const closeMinute = session?.closeMinute ?? 0;
  const minutes = stamp.hour * 60 + stamp.minute;
  const closeMinutes = closeHour * 60 + closeMinute;
  const closedByClock = minutes < 9 * 60 + 30
    || stamp.hour > closeHour
    || (stamp.hour === closeHour && stamp.minute > closeMinute)
    || (stamp.hour === closeHour && stamp.minute === closeMinute && stamp.second >= 0);
  if (closedByClock || minutes >= closeMinutes) {
    return {
      reasons: [`window: the market is closed (${clock} New York; the session is 09:30 to ${pad(closeHour)}:${pad(closeMinute)})`],
      warnings,
    };
  }
  let after = after0;
  if (session?.earlyClose && after !== null) {
    const shifted = after.hour * 60 + after.minute - 180;
    after = { hour: Math.floor(shifted / 60), minute: ((shifted % 60) + 60) % 60 };
    warnings.push(`early close at 1:00 p.m. today (${session.earlyClose}): no new entries after ${pad(after.hour)}:${pad(after.minute)}`);
  }
  if (before !== null && minutes < before.hour * 60 + before.minute) {
    return {
      reasons: [`window: no new entries before ${pad(before.hour)}:${pad(before.minute)} New York (it is ${pad(stamp.hour)}:${pad(stamp.minute)})`],
      warnings,
    };
  }
  if (after !== null && minutes > after.hour * 60 + after.minute) {
    return {
      reasons: [`window: no new entries after ${pad(after.hour)}:${pad(after.minute)} New York (it is ${pad(stamp.hour)}:${pad(stamp.minute)})`],
      warnings,
    };
  }
  return { reasons: [], warnings };
}

export function businessDays(today: string, n = 5): string[] {
  const out: string[] = [];
  let cursor = today;
  for (let i = 0; i < 40; i += 1) {
    if (tradingDay(cursor).open) {
      out.push(cursor);
      if (out.length === n) break;
    }
    cursor = previousDate(cursor);
  }
  return out;
}

function previousDate(dateKey: string): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
