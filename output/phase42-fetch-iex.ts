import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { fetchAlpacaIexHistory } from "../src/trader-entry/research/history.js";
import { newYorkStamp } from "../src/trader-entry/time.js";
import { sessionTimes, tradingDay } from "../src/trader-entry/calendar.js";

loadDotenv();

const end = new Date();
const start = new Date(end.getTime() - 70 * 86_400_000);
const history = await fetchAlpacaIexHistory({
  env: process.env,
  symbol: "TSLA",
  interval: "5m",
  startUtc: start.toISOString(),
  endUtc: end.toISOString(),
});
writeFileSync("output/phase42-tsla-iex-5m.json", `${JSON.stringify({
  symbol: history.symbol,
  interval: history.interval,
  source: history.source,
  feed: history.feed,
  bars: history.bars.length,
  pages: history.pages,
  first: history.bars[0]?.t ?? null,
  last: history.bars[history.bars.length - 1]?.t ?? null,
})}\n`);

const byDate = new Map<string, Set<number>>();
for (const bar of history.bars) {
  if (bar.t % 300 !== 0) continue;
  const stamp = newYorkStamp(bar.t * 1000);
  if (stamp === null) continue;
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
const short = dates.filter((date) => (byDate.get(date)?.size ?? 0) !== 78).map((date) => ({ date, bars: byDate.get(date)?.size ?? 0 }));
console.log(JSON.stringify({
  source: history.source,
  feed: history.feed,
  bars: history.bars.length,
  pages: history.pages,
  firstDate: dates[0] ?? null,
  lastDate: dates[dates.length - 1] ?? null,
  sessionDays: dates.length,
  full78: full.length,
  shortSessions: short,
  enoughForPool: full.length >= 20,
}, null, 2));
void tradingDay;
