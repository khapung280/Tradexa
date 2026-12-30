import { sessionTimes as productionSessionTimes, tradingDay as productionTradingDay } from "../calendar.js";

export type ResearchSessionStatus =
  | {
    readonly kind: "open";
    readonly date: string;
    readonly earlyClose: string | null;
    readonly closeHour: 13 | 16;
    readonly closeMinute: 0;
    readonly source: "nyse_official";
  }
  | {
    readonly kind: "closed";
    readonly date: string;
    readonly reason: string;
    readonly source: "nyse_official" | "weekend";
  }
  | {
    readonly kind: "uncertain";
    readonly date: string;
    readonly reason: string;
    readonly source: "unverified";
  };

const VERIFIED_YEARS = new Set([2024, 2025, 2026]);

/** Official NYSE cash-equity holidays for the verified research years. */
const OFFICIAL_HOLIDAYS: Readonly<Record<string, string>> = {
  "2024-01-01": "New Year's Day",
  "2024-01-15": "Martin Luther King, Jr. Day",
  "2024-02-19": "Washington's Birthday",
  "2024-03-29": "Good Friday",
  "2024-05-27": "Memorial Day",
  "2024-06-19": "Juneteenth National Independence Day",
  "2024-07-04": "Independence Day",
  "2024-09-02": "Labor Day",
  "2024-11-28": "Thanksgiving Day",
  "2024-12-25": "Christmas Day",
  "2025-01-01": "New Year's Day",
  "2025-01-20": "Martin Luther King, Jr. Day",
  "2025-02-17": "Washington's Birthday",
  "2025-04-18": "Good Friday",
  "2025-05-26": "Memorial Day",
  "2025-06-19": "Juneteenth National Independence Day",
  "2025-07-04": "Independence Day",
  "2025-09-01": "Labor Day",
  "2025-11-27": "Thanksgiving Day",
  "2025-12-25": "Christmas Day",
  "2026-01-01": "New Year's Day",
  "2026-01-19": "Martin Luther King, Jr. Day",
  "2026-02-16": "Washington's Birthday",
  "2026-04-03": "Good Friday",
  "2026-05-25": "Memorial Day",
  "2026-06-19": "Juneteenth National Independence Day",
  "2026-07-03": "Independence Day observed",
  "2026-09-07": "Labor Day",
  "2026-11-26": "Thanksgiving Day",
  "2026-12-25": "Christmas Day",
};

const OFFICIAL_EARLY_CLOSES: Readonly<Record<string, string>> = {
  "2024-07-03": "Independence Day eve",
  "2024-11-29": "day after Thanksgiving",
  "2024-12-24": "Christmas Eve",
  "2025-07-03": "Independence Day eve",
  "2025-11-28": "day after Thanksgiving",
  "2025-12-24": "Christmas Eve",
  "2026-11-27": "day after Thanksgiving",
  "2026-12-24": "Christmas Eve",
};

const UNSCHEDULED_CLOSURES: Readonly<Record<string, string>> = {
  "2025-01-09": "NYSE closed for the National Day of Mourning for President Jimmy Carter",
};

export const NYSE_CALENDAR_SOURCES = [
  "https://www.nyse.com/trade/hours-calendars",
  "https://ir.theice.com/press/news-details/2023/NYSE-Group-Announces-2024-2025-and-2026-Holiday-and-Early-Closings-Calendar/default.aspx",
  "https://ir.theice.com/press/news-details/2024/NYSE-Group-Announces-2025-2026-and-2027-Holiday-and-Early-Closings-Calendar/default.aspx",
  "https://ir.theice.com/press/news-details/2024/The-New-York-Stock-Exchange-Will-Close-Markets-on-January-9-to-Honor-the-Passing-of-Former-President-Jimmy-Carter-on-National-Day-of-Mourning/default.aspx",
] as const;

export function researchSessionStatus(dateKey: string): ResearchSessionStatus {
  const weekday = weekdayUtc(dateKey);
  if (weekday === 0 || weekday === 6) {
    return { kind: "closed", date: dateKey, reason: "weekend", source: "weekend" };
  }
  const year = Number(dateKey.slice(0, 4));
  if (!VERIFIED_YEARS.has(year)) {
    return {
      kind: "uncertain",
      date: dateKey,
      reason: `NYSE calendar is not verified for ${year}`,
      source: "unverified",
    };
  }
  const unscheduled = UNSCHEDULED_CLOSURES[dateKey];
  if (unscheduled !== undefined) {
    return { kind: "closed", date: dateKey, reason: unscheduled, source: "nyse_official" };
  }
  const holiday = OFFICIAL_HOLIDAYS[dateKey];
  if (holiday !== undefined) {
    return { kind: "closed", date: dateKey, reason: `NYSE holiday: ${holiday}`, source: "nyse_official" };
  }
  const early = OFFICIAL_EARLY_CLOSES[dateKey] ?? null;
  return {
    kind: "open",
    date: dateKey,
    earlyClose: early,
    closeHour: early === null ? 16 : 13,
    closeMinute: 0,
    source: "nyse_official",
  };
}

export function listOfficialTradingDays(startDate: string, endDate: string): string[] {
  const days: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    if (researchSessionStatus(cursor).kind === "open") days.push(cursor);
    cursor = nextDate(cursor);
  }
  return days;
}

export function listUncertainDates(startDate: string, endDate: string): string[] {
  const days: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    if (researchSessionStatus(cursor).kind === "uncertain") days.push(cursor);
    cursor = nextDate(cursor);
  }
  return days;
}

export function previousOfficialTradingDay(dateKey: string): string | null {
  let cursor = previousDate(dateKey);
  for (let i = 0; i < 15; i += 1) {
    if (researchSessionStatus(cursor).kind === "open") return cursor;
    cursor = previousDate(cursor);
  }
  return null;
}

export function productionCalendarMismatch(dateKey: string): string | null {
  const research = researchSessionStatus(dateKey);
  const productionOpen = productionTradingDay(dateKey).open;
  const productionSession = productionSessionTimes(dateKey);
  if (research.kind === "uncertain") return "research calendar uncertain";
  if (research.kind === "closed" && productionOpen) {
    return `research closed (${research.reason}) but production calendar is open`;
  }
  if (research.kind === "open" && !productionOpen) {
    return "research open but production calendar is closed";
  }
  if (research.kind === "open" && productionSession !== null) {
    if (productionSession.closeHour !== research.closeHour || (productionSession.earlyClose === null) !== (research.earlyClose === null)) {
      return "early-close mismatch between research and production calendars";
    }
  }
  return null;
}

function weekdayUtc(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1)).getUTCDay();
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
