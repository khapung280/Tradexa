import { TraderEntryError } from "./errors.js";
import type { TraderEntryConfig, TraderEntryInterval, TraderEntryOptions, TraderEntrySetup } from "./types.js";

export function readTraderEntryOptions(input: {
  setup?: string | null;
  orMinutes?: string | number | null;
  interval?: string | null;
  level?: string | number | null;
  minVolumeX?: string | number | null;
  side?: string | null;
  cfg: TraderEntryConfig;
}): TraderEntryOptions {
  const side = (input.side ?? "buy").toLowerCase();
  if (side === "sell" || side === "short") {
    throw new TraderEntryError("v2 plans longs only: no short entries. Watch for a buy (--side buy) instead.");
  }
  const setup = (input.setup ?? "orb") as TraderEntrySetup;
  if (setup !== "orb" && setup !== "level") throw new TraderEntryError("--setup is orb or level");
  const interval = (input.interval ?? "5m") as TraderEntryInterval;
  if (interval !== "1m" && interval !== "5m") throw new TraderEntryError("--interval is 5m or 1m");
  const orMinutes = input.orMinutes === null || input.orMinutes === undefined || input.orMinutes === ""
    ? 15
    : Number(input.orMinutes);
  const level = input.level === null || input.level === undefined || input.level === ""
    ? null
    : Number(input.level);
  const minVolumeX = input.minVolumeX === null || input.minVolumeX === undefined || input.minVolumeX === ""
    ? null
    : Number(input.minVolumeX);
  if (setup === "orb" && level !== null) throw new TraderEntryError("--level is for --setup level (an orb's level is its range high)");
  if (minVolumeX !== null && !(minVolumeX > 0)) throw new TraderEntryError("--min-volume-x must be above 0");
  if (level !== null && !(level > 0)) throw new TraderEntryError("--level must be a price above 0");
  if (setup === "level" && level === null) throw new TraderEntryError("--setup level needs --level PRICE (for example a 20-day high)");
  return { setup, orMinutes, interval, level, minVolumeX, cfg: input.cfg };
}
