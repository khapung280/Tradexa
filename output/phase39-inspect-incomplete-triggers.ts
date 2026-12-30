import { readFileSync } from "node:fs";
import { replaySession } from "../src/trader-entry/research/replay.js";
import { barsOnDate, groupBarsByNyDate, measureSessionQuality, previousTradingDay, sessionHigh } from "../src/trader-entry/research/sessions.js";
import type { HistoricalBars } from "../src/trader-entry/research/history.js";

const symbols = ["TSLA", "AAPL", "JPM", "MSFT"] as const;
const audit = JSON.parse(readFileSync("output/phase39-audit.json", "utf8")) as {
  fiveMinute: { quality: Record<string, { incompleteSessionDates: string[] }> };
};

for (const symbol of symbols) {
  const history = JSON.parse(readFileSync(`output/phase39-cache/${symbol}-5m-2024-12-20-2026-12-18.json`, "utf8")) as HistoricalBars;
  const grouped = groupBarsByNyDate(history.bars);
  const dates = audit.fiveMinute.quality[symbol]?.incompleteSessionDates ?? [];
  let orbTriggers = 0;
  let levelTriggers = 0;
  let orbNoData = 0;
  for (const date of dates) {
    const dayBars = barsOnDate(grouped, date);
    const orb = replaySession({ symbol, date, bars: dayBars, interval: "5m", setup: "orb" });
    if (orb.trigger !== null) orbTriggers += 1;
    const quality = measureSessionQuality(dayBars, date, "5m");
    if (quality.receivedBars === 0) orbNoData += 1;
    const prior = previousTradingDay(date);
    const level = prior === null ? null : sessionHigh(barsOnDate(grouped, prior), prior, "5m");
    const levelReplay = replaySession({ symbol, date, bars: dayBars, interval: "5m", setup: "level", level });
    if (levelReplay.trigger !== null) levelTriggers += 1;
  }
  console.log(JSON.stringify({ symbol, incompleteSessions: dates.length, orbTriggers, levelTriggers, emptySessions: orbNoData }));
}
