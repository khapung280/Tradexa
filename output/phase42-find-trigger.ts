import { config as loadDotenv } from "dotenv";
import { checkTraderEntry } from "../src/trader-entry/check.ts";
import { tradingDay } from "../src/trader-entry/calendar.ts";
import { selectTraderEntryProvider } from "../src/trader-entry/provider/select.ts";

loadDotenv();

const provider = selectTraderEntryProvider({ env: process.env, allowNetwork: true, prefer: "alpaca" });
const dates: string[] = [];
let cursor = "2026-12-21";
while (dates.length < 20) {
  if (tradingDay(cursor).open) dates.push(cursor);
  cursor = previousDate(cursor);
}

const rows: Array<{ date: string; status: string; time: string | null; bar: number | null }> = [];
for (const date of dates) {
  const checked = await checkTraderEntry({
    symbol: "TSLA",
    provider,
    setup: "orb",
    interval: "5m",
    level: null,
    orMinutes: null,
    minVolumeX: null,
    side: null,
    nowText: `${date} 16:05`,
    configPath: "trader/config.json",
    write: false,
  });
  rows.push({
    date,
    status: checked.result.status,
    time: checked.result.time ?? null,
    bar: checked.result.bar_index ?? null,
  });
}
console.log(JSON.stringify(rows, null, 2));

function previousDate(dateKey: string): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}
