import { sessionTimes, tradingDay } from "../trader-entry/calendar.js";
import { formatNy, newYorkStamp } from "../trader-entry/time.js";
import { productionCalendarMismatch, researchSessionStatus } from "../trader-entry/research/nyseCalendar.js";
import type { MarketSessionSnapshot } from "./types.js";

const PRE_MARKET_START_MINUTES = 4 * 60;
const REGULAR_OPEN_MINUTES = 9 * 60 + 30;
const POST_MARKET_END_MINUTES = 20 * 60;

export function readMarketSession(nowMs: number): MarketSessionSnapshot {
  const stamp = newYorkStamp(nowMs);
  if (stamp === null) {
    return closedSnapshot("unavailable", "n/a", "n/a", "Could not read the America/New_York clock.");
  }
  const timeNy = formatNy(nowMs);
  const minutes = stamp.hour * 60 + stamp.minute;
  const mismatch = productionCalendarMismatch(stamp.dateKey);
  if (mismatch !== null && researchSessionStatus(stamp.dateKey).kind !== "uncertain") {
    return closedSnapshot(stamp.dateKey, timeNy, stamp.weekday, `NYSE calendar mismatch: ${mismatch}`);
  }
  const research = researchSessionStatus(stamp.dateKey);
  if (research.kind === "uncertain") {
    const production = tradingDay(stamp.dateKey);
    if (!production.open) {
      return closedSnapshot(stamp.dateKey, timeNy, stamp.weekday, production.reason || "market closed");
    }
  }
  if (research.kind === "closed") {
    return closedSnapshot(stamp.dateKey, timeNy, stamp.weekday, research.reason);
  }
  const day = tradingDay(stamp.dateKey);
  if (!day.open) {
    return closedSnapshot(stamp.dateKey, timeNy, stamp.weekday, day.reason || "market closed");
  }
  const times = sessionTimes(stamp.dateKey);
  if (times === null) {
    return closedSnapshot(stamp.dateKey, timeNy, stamp.weekday, "NYSE cash session times are unavailable.");
  }
  const closeMinutes = times.closeHour * 60 + times.closeMinute;
  const regularClose = times.closeHour === 13 ? "13:00" : "16:00";
  if (minutes < PRE_MARKET_START_MINUTES || minutes >= POST_MARKET_END_MINUTES) {
    return {
      phase: "closed",
      cash_session_open: false,
      date_ny: stamp.dateKey,
      time_ny: timeNy,
      weekday: stamp.weekday,
      timezone: "America/New_York",
      holiday: null,
      early_close: times.earlyClose,
      regular_open: "09:30",
      regular_close: regularClose,
      reason: "outside US equity hours",
    };
  }
  if (minutes < REGULAR_OPEN_MINUTES) {
    return {
      phase: "pre_market",
      cash_session_open: false,
      date_ny: stamp.dateKey,
      time_ny: timeNy,
      weekday: stamp.weekday,
      timezone: "America/New_York",
      holiday: null,
      early_close: times.earlyClose,
      regular_open: "09:30",
      regular_close: regularClose,
      reason: "pre-market is not the cash session",
    };
  }
  if (minutes < closeMinutes) {
    return {
      phase: "regular",
      cash_session_open: true,
      date_ny: stamp.dateKey,
      time_ny: timeNy,
      weekday: stamp.weekday,
      timezone: "America/New_York",
      holiday: null,
      early_close: times.earlyClose,
      regular_open: "09:30",
      regular_close: regularClose,
      reason: times.earlyClose === null ? "regular cash session" : `early close: ${times.earlyClose}`,
    };
  }
  return {
    phase: "post_market",
    cash_session_open: false,
    date_ny: stamp.dateKey,
    time_ny: timeNy,
    weekday: stamp.weekday,
    timezone: "America/New_York",
    holiday: null,
    early_close: times.earlyClose,
    regular_open: "09:30",
    regular_close: regularClose,
    reason: "post-market is not the cash session",
  };
}

export function nepalLocalToUtcMs(dateKey: string, hour: number, minute: number, second = 0): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (match === null) throw new Error(`Invalid Nepal date ${dateKey}`);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hour, minute, second) - (5 * 60 + 45) * 60_000;
}

function closedSnapshot(dateNy: string, timeNy: string, weekday: string, reason: string): MarketSessionSnapshot {
  const holiday = reason.startsWith("NYSE holiday:") || reason === "weekend" ? reason : reason;
  return {
    phase: "closed",
    cash_session_open: false,
    date_ny: dateNy,
    time_ny: timeNy,
    weekday,
    timezone: "America/New_York",
    holiday: reason === "weekend" || reason.startsWith("NYSE holiday:") ? holiday : null,
    early_close: null,
    regular_open: "09:30",
    regular_close: null,
    reason,
  };
}
