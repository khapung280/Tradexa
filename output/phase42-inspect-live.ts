import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { fetchAlpacaIexHistory } from "../src/trader-entry/research/history.ts";
import { sessionTimes, tradingDay } from "../src/trader-entry/calendar.ts";
import { newYorkStamp } from "../src/trader-entry/time.ts";
import { barsFromAlpaca, fullSessions, splitSessions } from "../src/trader-timemachine/bars.ts";

loadDotenv();

const symbol = "TSLA";
const nowMs = Date.now();
const end = new Date(nowMs);
const start = new Date(nowMs - 70 * 86_400_000);
const history = await fetchAlpacaIexHistory({
  env: process.env,
  symbol,
  interval: "5m",
  startUtc: start.toISOString(),
  endUtc: end.toISOString(),
});
const chart = barsFromAlpaca({ symbol, bars: history.bars, nowMs });
const stamp = newYorkStamp(nowMs);
const today = stamp?.dateKey ?? "unknown";
const planDate = "2026-12-18";
const days = splitSessions(chart.bars);
const { full, short } = fullSessions(days, planDate);
const missing: string[] = [];
let cursor = start.toISOString().slice(0, 10);
while (cursor < planDate) {
  if (tradingDay(cursor).open && !days.has(cursor)) missing.push(cursor);
  cursor = nextDate(cursor);
}
const planDay = days.get(planDate);
const summary = {
  symbol,
  source: history.source,
  feed: history.feed,
  pages: history.pages,
  rawBars: history.bars.length,
  parsedBars: chart.bars.length,
  dropped: chart.dropped,
  lookbackStartUtc: start.toISOString(),
  lookbackEndUtc: end.toISOString(),
  todayNy: today,
  planDate,
  planDayBars: planDay?.size ?? 0,
  planDayHasEntryBar8: planDay?.has(8) ?? false,
  planDayHasOpeningRange: [0, 1, 2].every((slot) => planDay?.has(slot) ?? false),
  fullSessionsBeforePlan: full.length,
  fullFrom: full[0]?.date ?? null,
  fullTo: full[full.length - 1]?.date ?? null,
  shortSessions: short,
  missingTradingDays: missing,
  enoughForPool: full.length >= 20,
};
writeFileSync("output/phase42-iex-coverage.json", JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));

function previousTradingDay(dateKey: string): string {
  let cursor = previousDate(dateKey);
  while (!tradingDay(cursor)) cursor = previousDate(cursor);
  return cursor;
}

function previousDate(dateKey: string): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function nextDate(dateKey: string): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

void sessionTimes;
