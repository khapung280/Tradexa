import { readFileSync } from "node:fs";
import { tradingDay } from "../src/trader-entry/calendar.js";
import { groupBarsByNyDate, measureSessionQuality, sessionHigh } from "../src/trader-entry/research/sessions.js";
import type { HistoricalBars } from "../src/trader-entry/research/history.js";

const dates = ["2024-12-20", "2024-12-23", "2024-12-24", "2025-01-09", "2025-03-10", "2025-03-11"];
const symbols = ["TSLA", "AAPL", "JPM", "MSFT"] as const;

for (const date of dates) {
  console.log(JSON.stringify({ date, calendar: tradingDay(date) }));
}

for (const symbol of symbols) {
  const history = JSON.parse(readFileSync(`output/phase39-cache/${symbol}-5m-2024-12-20-2026-12-18.json`, "utf8")) as HistoricalBars;
  const grouped = groupBarsByNyDate(history.bars);
  for (const date of dates) {
    const quality = measureSessionQuality(grouped.get(date) ?? [], date, "5m");
    console.log(JSON.stringify({
      symbol,
      date,
      barsOnDate: (grouped.get(date) ?? []).length,
      expectedBars: quality.expectedBars,
      receivedBars: quality.receivedBars,
      missingBars: quality.missingBars,
      incompleteSession: quality.incompleteSession,
      firstSlotPresent: quality.receivedBars > 0,
      sessionHighAvailable: sessionHigh(grouped.get(date) ?? [], date, "5m") !== null,
    }));
  }
}
