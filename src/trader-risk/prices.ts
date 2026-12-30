import { asNumber } from "./money.js";

export function parseUtcMs(text: unknown): number | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  const parsed = Date.parse(text.trim().replace(" ", "T"));
  return Number.isFinite(parsed) ? parsed : null;
}

export function loadPrices(doc: unknown): { prices: Record<string, number>; times: Record<string, number | null> } {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return { prices: {}, times: {} };
  const root = doc as Record<string, unknown>;
  const raw = root.prices !== null && typeof root.prices === "object" && !Array.isArray(root.prices)
    ? root.prices as Record<string, unknown>
    : root;
  const prices: Record<string, number> = {};
  const times: Record<string, number | null> = {};
  const asOf = parseUtcMs(root.as_of);
  const detail = root.detail !== null && typeof root.detail === "object" && !Array.isArray(root.detail)
    ? root.detail as Record<string, unknown>
    : {};
  for (const [symbol, value] of Object.entries(raw)) {
    const price = asNumber(value);
    if (price === null || !(price > 0)) continue;
    const key = symbol.toUpperCase();
    prices[key] = price;
    const row = detail[key] !== null && typeof detail[key] === "object" ? detail[key] as Record<string, unknown> : {};
    times[key] = parseUtcMs(row.time) ?? parseUtcMs(row.fetched) ?? asOf;
  }
  return { prices, times };
}
