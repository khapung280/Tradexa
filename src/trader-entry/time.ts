import { TraderEntryError } from "./errors.js";

export type NewYorkStamp = {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly weekday: string;
  readonly dateKey: string;
};

const NEW_YORK_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  weekday: "short",
  hourCycle: "h23",
});

export function newYorkStamp(ms: number): NewYorkStamp | null {
  if (!Number.isFinite(ms)) return null;
  const parts = NEW_YORK_FORMAT.formatToParts(new Date(ms));
  const read = (type: Intl.DateTimeFormatPartTypes): string => parts.find((part) => part.type === type)?.value ?? "";
  const year = Number(read("year"));
  const month = Number(read("month"));
  const day = Number(read("day"));
  const hour = Number(read("hour"));
  const minute = Number(read("minute"));
  const second = Number(read("second"));
  if (![year, month, day, hour, minute, second].every((item) => Number.isInteger(item))) return null;
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday: read("weekday"),
    dateKey: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

export function utcNowMs(): number {
  return Math.floor(Date.now() / 1000) * 1000;
}

export function unixSeconds(ms: number): number {
  return Math.floor(ms / 1000);
}

export function msFromUnix(seconds: number): number {
  return seconds * 1000;
}

export function isoUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function hm(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function shortHm(hour: number, minute: number): string {
  return `${hour}:${String(minute).padStart(2, "0")}`;
}

export function ampm(hour: number, minute: number): string {
  const h = hour % 12 || 12;
  return `${h}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

export function parseHhmm(text: string, what: string): { hour: number; minute: number } {
  const match = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(text));
  if (match === null) throw new TraderEntryError(`${what} wants a New York time like 15:30, not ${JSON.stringify(text)}`);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new TraderEntryError(`${what} wants a New York time like 15:30, not ${JSON.stringify(text)}`);
  return { hour, minute };
}

export function newYorkLocalToUtcMs(dateKey: string, hour: number, minute: number, second = 0): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (match === null) throw new TraderEntryError(`Invalid New York date ${dateKey}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  let guess = Date.UTC(year, month - 1, day, hour + 5, minute, second);
  for (let i = 0; i < 4; i += 1) {
    const parts = newYorkStamp(guess);
    if (parts === null) break;
    const wanted = Date.UTC(year, month - 1, day, hour, minute, second);
    const got = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const delta = wanted - got;
    if (delta === 0) return guess;
    guess += delta;
  }
  return guess;
}

export function parseNow(text: string | null | undefined, nowMs = utcNowMs()): number {
  if (text === null || text === undefined || text.trim() === "") return nowMs;
  let value = text.trim();
  if (value.toUpperCase().endsWith(" ET")) value = value.slice(0, -3).trim();
  if (/^\d{1,2}:\d{2}$/.test(value)) {
    const today = newYorkStamp(nowMs);
    if (today === null) throw new TraderEntryError("Could not read the New York clock.");
    value = `${today.dateKey} ${value.padStart(5, "0")}`;
  }
  const zulu = value.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(value);
  if (zulu) {
    const parsed = Date.parse(value.replace(" ", "T"));
    if (!Number.isFinite(parsed)) {
      throw new TraderEntryError('--now wants a New York time like "2026-10-19 10:15" (or ...Z for UTC)');
    }
    return parsed;
  }
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (local === null) {
    throw new TraderEntryError('--now wants a New York time like "2026-10-19 10:15" (or ...Z for UTC)');
  }
  return newYorkLocalToUtcMs(local[1] ?? "", Number(local[2]), Number(local[3]), Number(local[4] ?? "0"));
}

export function r2(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

export function formatNy(ms: number): string {
  const parts = newYorkStamp(ms);
  if (parts === null) return "";
  return `${parts.dateKey} ${hm(parts.hour, parts.minute)}:${String(parts.second).padStart(2, "0")}`;
}
