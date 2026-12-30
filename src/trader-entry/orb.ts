import type { SlottedBar } from "./candles.js";
import { r2 } from "./time.js";
import type { TraderEntryOpeningRange } from "./types.js";

export function openingRangeBars(bars: readonly SlottedBar[], rangeBarCount: number): SlottedBar[] {
  return bars.filter((bar) => bar.slot < rangeBarCount);
}

export function buildOpeningRange(
  bars: readonly SlottedBar[],
  rangeBarCount: number,
  orMinutes: number,
  complete: boolean,
): TraderEntryOpeningRange | null {
  const rangeBars = openingRangeBars(bars, rangeBarCount);
  if (rangeBars.length === 0) return null;
  const volumes = rangeBars.map((bar) => bar.v).filter((volume): volume is number => volume !== null && Number.isFinite(volume));
  const avgVolume = volumes.length === rangeBars.length && rangeBars.length > 0
    ? Math.round(volumes.reduce((sum, volume) => sum + volume, 0) / rangeBars.length)
    : null;
  return {
    high: r2(Math.max(...rangeBars.map((bar) => bar.h))) ?? 0,
    low: r2(Math.min(...rangeBars.map((bar) => bar.l))) ?? 0,
    minutes: orMinutes,
    bars: rangeBars.length,
    of: rangeBarCount,
    complete,
    avgVolume,
  };
}

export function openingRangeHigh(bars: readonly SlottedBar[], rangeBarCount: number): number | null {
  const rangeBars = openingRangeBars(bars, rangeBarCount);
  if (rangeBars.length === 0) return null;
  return Math.max(...rangeBars.map((bar) => bar.h));
}
