/**
 * NYSE cash-equity calendar. Holidays are computed from exchange rules so the
 * list does not silently expire after a hardcoded year. Early closes follow
 * the original trader-entry rule: 1:00 p.m. ET, with the entry cutoff moved up
 * by the same three hours as the close.
 */

export type SessionTimes = {
  readonly openHour: 9;
  readonly openMinute: 30;
  readonly closeHour: 13 | 16;
  readonly closeMinute: 0;
  readonly earlyClose: string | null;
};

function dateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function utcDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

function weekdayUtc(year: number, month: number, day: number): number {
  return utcDate(year, month, day).getUTCDay();
}

function addDays(year: number, month: number, day: number, delta: number): { year: number; month: number; day: number } {
  const next = utcDate(year, month, day);
  next.setUTCDate(next.getUTCDate() + delta);
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  const first = weekdayUtc(year, month, 1);
  const offset = (weekday - first + 7) % 7;
  return 1 + offset + (n - 1) * 7;
}

function lastWeekday(year: number, month: number, weekday: number): number {
  const lastDay = utcDate(year, month + 1, 0).getUTCDate();
  const last = weekdayUtc(year, month, lastDay);
  return lastDay - ((last - weekday + 7) % 7);
}

function observedFixed(year: number, month: number, day: number): string {
  const weekday = weekdayUtc(year, month, day);
  if (weekday === 6) {
    const prev = addDays(year, month, day, -1);
    return dateKey(prev.year, prev.month, prev.day);
  }
  if (weekday === 0) {
    const next = addDays(year, month, day, 1);
    return dateKey(next.year, next.month, next.day);
  }
  return dateKey(year, month, day);
}

/** Anonymous Gregorian algorithm. Returns month/day of Easter Sunday. */
function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function holidayMap(year: number): Map<string, string> {
  const holidays = new Map<string, string>();
  const add = (key: string, name: string) => {
    holidays.set(key, name);
  };
  add(observedFixed(year, 1, 1), "New Year's Day");
  add(dateKey(year, 1, nthWeekday(year, 1, 1, 3)), "Martin Luther King, Jr. Day");
  add(dateKey(year, 2, nthWeekday(year, 2, 1, 3)), "Washington's Birthday");
  const easter = easterSunday(year);
  const goodFriday = addDays(year, easter.month, easter.day, -2);
  add(dateKey(goodFriday.year, goodFriday.month, goodFriday.day), "Good Friday");
  add(dateKey(year, 5, lastWeekday(year, 5, 1)), "Memorial Day");
  add(observedFixed(year, 6, 19), "Juneteenth National Independence Day");
  add(observedFixed(year, 7, 4), "Independence Day");
  add(dateKey(year, 9, nthWeekday(year, 9, 1, 1)), "Labor Day");
  add(dateKey(year, 11, nthWeekday(year, 11, 4, 4)), "Thanksgiving Day");
  add(observedFixed(year, 12, 25), "Christmas Day");
  const nextNewYear = observedFixed(year + 1, 1, 1);
  if (nextNewYear.startsWith(`${year}-`)) add(nextNewYear, "New Year's Day");
  return holidays;
}

function earlyCloseName(dateKeyValue: string, holidays: Map<string, string>): string | null {
  if (holidays.has(dateKeyValue)) return null;
  const [yearText, monthText, dayText] = dateKeyValue.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const weekday = weekdayUtc(year, month, day);
  if (weekday === 0 || weekday === 6) return null;
  const thanksgiving = nthWeekday(year, 11, 4, 4);
  if (month === 11 && day === thanksgiving + 1) return "day after Thanksgiving";
  if (month === 12 && day === 24) return "Christmas Eve";
  if (month === 7 && day === 3) return "Independence Day eve";
  return null;
}

export function tradingDay(dateKeyValue: string): { open: boolean; reason: string } {
  const [yearText, monthText, dayText] = dateKeyValue.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const weekday = weekdayUtc(year, month, day);
  if (weekday === 0 || weekday === 6) return { open: false, reason: "weekend" };
  const holiday = holidayMap(year).get(dateKeyValue);
  if (holiday !== undefined) return { open: false, reason: `NYSE holiday: ${holiday}` };
  return { open: true, reason: "" };
}

export function sessionTimes(dateKeyValue: string): SessionTimes | null {
  if (!tradingDay(dateKeyValue).open) return null;
  const [yearText] = dateKeyValue.split("-");
  const early = earlyCloseName(dateKeyValue, holidayMap(Number(yearText)));
  return {
    openHour: 9,
    openMinute: 30,
    closeHour: early === null ? 16 : 13,
    closeMinute: 0,
    earlyClose: early,
  };
}

export function nextOpen(dateKeyValue: string): string | null {
  const [yearText, monthText, dayText] = dateKeyValue.split("-");
  let cursor = addDays(Number(yearText), Number(monthText), Number(dayText), 1);
  for (let i = 0; i < 15; i += 1) {
    const key = dateKey(cursor.year, cursor.month, cursor.day);
    if (sessionTimes(key) !== null) return `${key} 09:30`;
    cursor = addDays(cursor.year, cursor.month, cursor.day, 1);
  }
  return null;
}

export function calendarKnown(_year: number): boolean {
  return true;
}
