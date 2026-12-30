/**
 * OANDA fxTrade forex candles stop at Friday 17:00 America/New_York and resume
 * Sunday 17:00 America/New_York. Daylight-saving changes the UTC hour, so the
 * close is calculated in that timezone rather than copied from the Dukascopy
 * Friday 22:00 UTC span.
 */
const WEEKDAY: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export type NewYorkParts = { weekday: number; hour: number };

export function oandaNewYorkParts(timeMs: number): NewYorkParts | null {
  if (!Number.isInteger(timeMs)) {
    return null;
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(timeMs));
  const weekday = WEEKDAY[part(parts, "weekday") ?? ""];
  const hourText = part(parts, "hour");
  const hour = hourText === null ? Number.NaN : Number(hourText);
  if (weekday === undefined || !Number.isInteger(hour)) {
    return null;
  }
  return { weekday, hour: hour === 24 ? 0 : hour };
}

/** True when a candle open falls inside the OANDA weekend close. */
export function oandaCandleOpenIsClosed(timeMs: number): boolean {
  const clock = oandaNewYorkParts(timeMs);
  if (clock === null) {
    return true;
  }
  if (clock.weekday === 6) {
    return true;
  }
  if (clock.weekday === 5 && clock.hour >= 17) {
    return true;
  }
  return clock.weekday === 0 && clock.hour < 17;
}

export function classifyOandaStep(
  previousOpenMs: number | null,
  nextOpenMs: number,
  durationMs: number,
): "epoch_start" | "contiguous" | "weekend_closure" | "duplicate" | "out_of_order" | "gap" {
  if (previousOpenMs === null) {
    return "epoch_start";
  }
  if (nextOpenMs === previousOpenMs) {
    return "duplicate";
  }
  if (nextOpenMs < previousOpenMs) {
    return "out_of_order";
  }
  if (nextOpenMs - previousOpenMs === durationMs) {
    return "contiguous";
  }
  if (skippedOpensAreWeekend(previousOpenMs, nextOpenMs, durationMs)) {
    return "weekend_closure";
  }
  return "gap";
}

function skippedOpensAreWeekend(previousOpenMs: number, nextOpenMs: number, durationMs: number): boolean {
  const span = nextOpenMs - previousOpenMs;
  if (span <= durationMs || span % durationMs !== 0) {
    return false;
  }
  for (let time = previousOpenMs + durationMs; time < nextOpenMs; time += durationMs) {
    if (!oandaCandleOpenIsClosed(time)) {
      return false;
    }
  }
  return true;
}

function part(parts: Intl.DateTimeFormatPart[], type: string): string | null {
  return parts.find((item) => item.type === type)?.value ?? null;
}
