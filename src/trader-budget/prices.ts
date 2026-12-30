import { asNumber } from "./money.js";
import { FRESH_MINUTES } from "./types.js";

export function parseUtcMs(text: unknown): number | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  const parsed = Date.parse(text.trim().replace(" ", "T"));
  return Number.isFinite(parsed) ? parsed : null;
}

export function priceTimeMs(doc: Record<string, unknown> | null, symbol: string): number | null {
  const detail = doc !== null && doc.detail !== null && typeof doc.detail === "object"
    ? (doc.detail as Record<string, unknown>)[symbol]
    : null;
  if (detail !== null && typeof detail === "object") {
    const row = detail as Record<string, unknown>;
    for (const key of ["time", "fetched"] as const) {
      const stamp = parseUtcMs(row[key]);
      if (stamp !== null) return stamp;
    }
  }
  return parseUtcMs(doc?.as_of);
}

export function freshPrice(
  doc: unknown,
  symbol: string,
  nowMs: number,
  minutes = FRESH_MINUTES,
): { price: number | null; timeMs: number | null; fresh: boolean } {
  if (doc === null || typeof doc !== "object") return { price: null, timeMs: null, fresh: false };
  const root = doc as Record<string, unknown>;
  const prices = root.prices !== null && typeof root.prices === "object" ? root.prices as Record<string, unknown> : {};
  const price = asNumber(prices[symbol]);
  if (price === null || !(price > 0)) return { price: null, timeMs: null, fresh: false };
  const timeMs = priceTimeMs(root, symbol);
  if (timeMs === null) return { price, timeMs: null, fresh: false };
  const age = (nowMs - timeMs) / 1000;
  return { price, timeMs, fresh: age >= -60 && age <= minutes * 60 };
}

export function loadPriceMap(doc: unknown): Record<string, number> {
  if (doc === null || typeof doc !== "object") return {};
  const root = doc as Record<string, unknown>;
  const prices = root.prices !== null && typeof root.prices === "object" ? root.prices as Record<string, unknown> : root;
  const out: Record<string, number> = {};
  for (const [ticker, value] of Object.entries(prices)) {
    const price = asNumber(value);
    if (price !== null) out[ticker.toUpperCase()] = price;
  }
  return out;
}
