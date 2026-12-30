import { newYorkLocalToUtcMs, newYorkStamp, parseNow as parseEntryNow } from "../trader-entry/time.js";
import { TraderTimemachineError } from "./errors.js";

export const INTERVAL = 300;
export const SESSION_BARS = 78;
export const OPEN_MIN = 9 * 60 + 30;
export const CLOSE_MIN = 16 * 60;
export const EARLY_MIN = 13 * 60;
export const MIN_SESSIONS = 20;
export const SAMPLE_PATHS = 160;
export const BAND_PATHS = 2000;
export const BAND_Q = [0.05, 0.25, 0.5, 0.75, 0.95] as const;
export const HIST_BINS = 24;
export const COIN_FLIP = 0.05;
export const STRONG = 0.15;
export const MANY_NEITHER = 0.4;
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export function parseNow(text: string | null | undefined, nowMs = Date.now()): number {
  try {
    return parseEntryNow(text, nowMs);
  } catch {
    throw new TraderTimemachineError('--now wants a time like "2026-10-19 10:15" (New York) or ...Z (UTC)');
  }
}

export function parseClock(text: string, what: string): number {
  const match = /^\s*(\d{1,2}):(\d{2})\s*(?:([AaPp])\.?\s*[Mm]\.?)?\s*$/.exec(String(text ?? ""));
  if (match === null) throw new TraderTimemachineError(`${what} wants a New York time like 10:15 AM or 15:55, not ${JSON.stringify(text)}`);
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const ap = (match[3] ?? "").toLowerCase();
  if (minute > 59 || hour > 23 || (ap !== "" && (hour < 1 || hour > 12))) {
    throw new TraderTimemachineError(`${what} ${JSON.stringify(text)} is not a clock time`);
  }
  if (ap === "p" && hour !== 12) hour += 12;
  else if (ap === "a" && hour === 12) hour = 0;
  else if (ap === "" && hour >= 1 && hour <= 8) hour += 12;
  return hour * 60 + minute;
}

export function clock12(minutes: number): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

export function clock24(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function nyDate(ms: number): string {
  const stamp = newYorkStamp(ms);
  if (stamp === null) throw new TraderTimemachineError("Could not read the New York clock.");
  return stamp.dateKey;
}

export function nyMinutes(ms: number): { date: string; minutes: number; start: string } {
  const stamp = newYorkStamp(ms);
  if (stamp === null) throw new TraderTimemachineError("Could not read the New York clock.");
  return {
    date: stamp.dateKey,
    minutes: stamp.hour * 60 + stamp.minute,
    start: `${String(stamp.hour).padStart(2, "0")}:${String(stamp.minute).padStart(2, "0")}`,
  };
}

export function sessionEndMinutes(dateKey: string, earlyClose: boolean): number {
  return earlyClose ? EARLY_MIN : CLOSE_MIN;
}

export function utcMsForNy(dateKey: string, minutes: number): number {
  return newYorkLocalToUtcMs(dateKey, Math.floor(minutes / 60), minutes % 60, 0);
}
