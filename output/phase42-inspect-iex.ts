import { readFileSync } from "node:fs";
import { newYorkStamp } from "../src/trader-entry/time.js";
import { sessionTimes, tradingDay } from "../src/trader-entry/calendar.js";
import type { TraderEntryBar } from "../src/trader-entry/types.js";

type Cache = {
  symbol: string;
  interval: string;
  source: string;
  feed: string;
  bars: TraderEntryBar[];
};

function inspect(path: string, before: string, lookbackCalendarDays: number): void {
  const cache = JSON.parse(readFileSync(path, "utf8")) as Cache;
  const start = new Date(`${before}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - lookbackCalendarDays);
  const startKey = start.toISOString().slice(0, 10);
  const byDate = new Map<string, Set<number>>();
  for (const bar of cache.bars) {
    if (bar.t % 300 !== 0) continue;
    const stamp = newYorkStamp(bar.t * 1000);
    if (stamp === null) continue;
    if (stamp.dateKey < startKey || stamp.dateKey >= before) continue;
    const session = sessionTimes(stamp.dateKey);
    if (session === null) continue;
    const mins = stamp.hour * 60 + stamp.minute - (9 * 60 + 30);
    if (mins < 0 || mins >= 78 * 5) continue;
    const slots = byDate.get(stamp.dateKey) ?? new Set<number>();
    slots.add(mins / 5);
    byDate.set(stamp.dateKey, slots);
  }
  const dates = [...byDate.keys()].sort();
  const full = dates.filter((date) => (byDate.get(date)?.size ?? 0) === 78);
  const short = dates.filter((date) => (byDate.get(date)?.size ?? 0) !== 78).map((date) => ({
    date,
    bars: byDate.get(date)?.size ?? 0,
  }));
  const missingDays: string[] = [];
  let cursor = startKey;
  while (cursor < before) {
    if (tradingDay(cursor).open && !byDate.has(cursor)) missingDays.push(cursor);
    const next = new Date(`${cursor}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    cursor = next.toISOString().slice(0, 10);
  }
  console.log(JSON.stringify({
    path,
    source: cache.source,
    feed: cache.feed,
    symbol: cache.symbol,
    before,
    windowStart: startKey,
    sessionDaysWithBars: dates.length,
    full78: full.length,
    shortSessions: short.length,
    shortSample: short.slice(0, 12),
    missingTradingDays: missingDays.length,
    missingSample: missingDays.slice(0, 12),
    firstFull: full[0] ?? null,
    lastFull: full[full.length - 1] ?? null,
    enoughForPool: full.length >= 20,
  }, null, 2));
}

inspect("output/phase39-cache/TSLA-5m-2024-12-20-2026-12-18.json", "2026-10-19", 90);
inspect("output/phase39-cache/TSLA-5m-2024-12-20-2026-12-18.json", "2026-12-18", 90);
inspect("output/phase39-cache/AAPL-5m-2024-12-20-2026-12-18.json", "2026-12-18", 90);
inspect("output/phase39-cache/JPM-5m-2024-12-20-2026-12-18.json", "2026-12-18", 90);
inspect("output/phase39-cache/MSFT-5m-2024-12-20-2026-12-18.json", "2026-12-18", 90);
