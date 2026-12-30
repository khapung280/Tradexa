import { businessDays } from "./calendar.js";

export type BrokerRecord = Record<string, unknown>;

export function recDay(rec: BrokerRecord): string {
  return String(rec.date ?? String(rec.at ?? "").slice(0, 10));
}

export function recIsEntry(rec: BrokerRecord): boolean {
  if (rec.kind) return rec.kind === "entry";
  return String(rec.side ?? "").toLowerCase() === "buy";
}

export function placedToday(state: unknown, today: string): BrokerRecord[] {
  const orders = ordersOf(state);
  return orders.filter((rec) => rec.status === "placed" && recDay(rec) === today);
}

export function dayTrades(state: unknown, today: string): { count: number; list: string[] } {
  const days = new Set(businessDays(today));
  const sides = new Map<string, Set<string>>();
  for (const rec of ordersOf(state)) {
    if (rec.status !== "placed" && rec.status !== "filled") continue;
    const day = recDay(rec);
    if (!days.has(day)) continue;
    const key = `${day} ${String(rec.symbol ?? "").toUpperCase()}`;
    const set = sides.get(key) ?? new Set<string>();
    set.add(String(rec.side ?? "").toLowerCase());
    if (day === today && rec.status === "placed" && recIsEntry(rec)) set.add("pending");
    sides.set(key, set);
  }
  const hits = [...sides.entries()]
    .filter(([key, set]) => (set.has("buy") && set.has("sell")) || (key.startsWith(`${today} `) && set.has("pending")))
    .map(([key]) => key)
    .sort();
  return { count: hits.length, list: hits };
}

function ordersOf(state: unknown): BrokerRecord[] {
  if (state === null || typeof state !== "object") return [];
  const orders = (state as { orders?: unknown }).orders;
  if (!Array.isArray(orders)) return [];
  return orders.filter((item): item is BrokerRecord => item !== null && typeof item === "object");
}
