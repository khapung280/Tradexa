import { sessionTimes } from "../trader-entry/calendar.js";
import { ampm, hm } from "../trader-entry/time.js";
import { parseExitHhmm } from "./config.js";
import { TraderExitError } from "./errors.js";
import { DEFAULT_EXIT_CONFIG, type TraderExitConfig } from "./types.js";

export function resolveFlatBy(input: {
  readonly dateKey: string | null;
  readonly explicit: string | null;
  readonly config: TraderExitConfig;
  readonly entryTime: { hour: number; minute: number } | null;
}): { flatBy: string; note: string } {
  const what = input.explicit !== null ? "--flat-by" : "flat_by";
  const parsed = parseExitHhmm(input.explicit ?? input.config.flatBy ?? DEFAULT_EXIT_CONFIG.flatBy, what);
  let hour = parsed.hour;
  let minute = parsed.minute;
  let note = "";
  const session = input.dateKey === null ? null : sessionTimes(input.dateKey);
  if (session !== null && input.dateKey !== null) {
    const closeMinutes = session.closeHour * 60 + session.closeMinute;
    const atMinutes = hour * 60 + minute;
    if (atMinutes >= closeMinutes) {
      if (input.explicit !== null) {
        throw new TraderExitError(`--flat-by ${hm(hour, minute)} is at or after the ${ampm(session.closeHour, session.closeMinute)} close on ${input.dateKey}`);
      }
      const moved = atMinutes - (16 * 60 - closeMinutes);
      if (moved <= 9 * 60 + 30) throw new TraderExitError(`flat_by ${hm(hour, minute)} in the config is at or after the close`);
      hour = Math.floor(moved / 60);
      minute = moved % 60;
      note = `moved up for the 1:00 p.m. early close (${session.earlyClose ?? ""})`;
    }
  }
  if (input.entryTime !== null) {
    const entryMinutes = input.entryTime.hour * 60 + input.entryTime.minute;
    if (entryMinutes >= hour * 60 + minute) {
      throw new TraderExitError(
        `the entry at ${ampm(input.entryTime.hour, input.entryTime.minute)} is at or after your flat-by ${hm(hour, minute)}: there is no time left to hold it`,
      );
    }
  }
  return { flatBy: hm(hour, minute), note };
}
