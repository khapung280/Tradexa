import { TraderEntryError } from "./errors.js";

export function requireLevel(level: number | null): number {
  if (level === null || !Number.isFinite(level) || !(level > 0)) {
    throw new TraderEntryError("--setup level needs --level PRICE (for example a 20-day high)");
  }
  return level;
}

export function closeAboveLevel(close: number, level: number): boolean {
  return close > level;
}
