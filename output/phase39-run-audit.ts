import { config as loadDotenv } from "dotenv";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fetchAlpacaIexHistory, type HistoricalBars } from "../src/trader-entry/research/history.js";
import { replaySession, type SessionReplay } from "../src/trader-entry/research/replay.js";
import {
  barsOnDate,
  groupBarsByNyDate,
  listTradingDays,
  measureSessionQuality,
  previousTradingDay,
  sessionHigh,
} from "../src/trader-entry/research/sessions.js";
import { summarizeReplays } from "../src/trader-entry/research/summary.js";
import type { TraderEntryInterval } from "../src/trader-entry/types.js";

loadDotenv();

const SYMBOLS = ["TSLA", "AAPL", "JPM", "MSFT"] as const;
const START = "2024-12-23";
const END = "2026-12-18";
const START_UTC = "2024-12-20T14:30:00Z";
const END_UTC = "2026-12-18T21:00:00Z";
const ONE_MINUTE_START = "2026-06-22";
const ONE_MINUTE_START_UTC = "2026-06-22T13:30:00Z";
const CACHE_DIR = "output/phase39-cache";

function round(value: number | null, digits = 4): number | null {
  if (value === null) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function compactSummary(summary: ReturnType<typeof summarizeReplays>) {
  return {
    ...summary,
    horizons: summary.horizons.map((horizon) => ({
      ...horizon,
      meanForwardCloseReturnPct: round(horizon.meanForwardCloseReturnPct),
      medianForwardCloseReturnPct: round(horizon.medianForwardCloseReturnPct),
      meanMfePct: round(horizon.meanMfePct),
      medianMfePct: round(horizon.medianMfePct),
      meanMaePct: round(horizon.meanMaePct),
      medianMaePct: round(horizon.medianMaePct),
    })),
  };
}

function cachePath(symbol: string, interval: TraderEntryInterval, startUtc: string, endUtc: string): string {
  return `${CACHE_DIR}/${symbol}-${interval}-${startUtc.slice(0, 10)}-${endUtc.slice(0, 10)}.json`;
}

async function loadHistory(input: {
  readonly symbol: string;
  readonly interval: TraderEntryInterval;
  readonly startUtc: string;
  readonly endUtc: string;
}): Promise<HistoricalBars> {
  mkdirSync(CACHE_DIR, { recursive: true });
  const path = cachePath(input.symbol, input.interval, input.startUtc, input.endUtc);
  if (existsSync(path)) {
    const cached = JSON.parse(readFileSync(path, "utf8")) as HistoricalBars;
    if (cached.source === "alpaca_iex" && cached.feed === "iex" && Array.isArray(cached.bars)) {
      console.error(`cache ${input.symbol} ${input.interval} bars=${cached.bars.length}`);
      return cached;
    }
  }
  const history = await fetchAlpacaIexHistory({
    env: process.env,
    symbol: input.symbol,
    interval: input.interval,
    startUtc: input.startUtc,
    endUtc: input.endUtc,
  });
  writeFileSync(path, `${JSON.stringify(history)}\n`);
  console.error(`fetched ${input.symbol} ${input.interval} bars=${history.bars.length} pages=${history.pages}`);
  return history;
}

async function auditInterval(input: {
  readonly interval: TraderEntryInterval;
  readonly startDate: string;
  readonly endDate: string;
  readonly startUtc: string;
  readonly endUtc: string;
}) {
  const days = listTradingDays(input.startDate, input.endDate);
  const quality: Record<string, unknown> = {};
  const orbRows: SessionReplay[] = [];
  const levelRows: SessionReplay[] = [];
  const coverage: Record<string, unknown> = {};
  for (const symbol of SYMBOLS) {
    const history = await loadHistory({
      symbol,
      interval: input.interval,
      startUtc: input.startUtc,
      endUtc: input.endUtc,
    });
    const grouped = groupBarsByNyDate(history.bars);
    const qualities = days.map((day) => measureSessionQuality(barsOnDate(grouped, day), day, input.interval));
    quality[symbol] = {
      source: history.source,
      feed: history.feed,
      bars: history.bars.length,
      pages: history.pages,
      sessions: days.length,
      completeSessions: qualities.filter((item) => !item.incompleteSession).length,
      incompleteSessions: qualities.filter((item) => item.incompleteSession).length,
      missingBars: qualities.reduce((sum, item) => sum + item.missingBars, 0),
      duplicates: qualities.reduce((sum, item) => sum + item.duplicates, 0),
      outOfOrder: qualities.reduce((sum, item) => sum + item.outOfOrder, 0),
      offGrid: qualities.reduce((sum, item) => sum + item.offGrid, 0),
      missingVolume: qualities.reduce((sum, item) => sum + item.missingVolume, 0),
      firstDate: days[0] ?? null,
      lastDate: days[days.length - 1] ?? null,
      incompleteSessionDates: qualities.filter((item) => item.incompleteSession).map((item) => item.date),
    };
    coverage[symbol] = {
      firstBarUtc: history.bars[0] === undefined ? null : new Date(history.bars[0].t * 1000).toISOString(),
      lastBarUtc: history.bars[history.bars.length - 1] === undefined ? null : new Date((history.bars[history.bars.length - 1]?.t ?? 0) * 1000).toISOString(),
    };
    for (const day of days) {
      const dayBars = barsOnDate(grouped, day);
      orbRows.push(replaySession({
        symbol,
        date: day,
        bars: dayBars,
        interval: input.interval,
        setup: "orb",
      }));
      const prior = previousTradingDay(day);
      const priorBars = prior === null ? [] : barsOnDate(grouped, prior);
      const level = prior === null ? null : sessionHigh(priorBars, prior, input.interval);
      levelRows.push(replaySession({
        symbol,
        date: day,
        bars: dayBars,
        interval: input.interval,
        setup: "level",
        level,
      }));
    }
    console.error(`replayed ${symbol} ${input.interval} sessions=${days.length} orbTriggers=${orbRows.filter((row) => row.symbol === symbol && row.trigger !== null).length}`);
  }
  const symbols = [...SYMBOLS, "ALL"] as const;
  return {
    interval: input.interval,
    startDate: input.startDate,
    endDate: input.endDate,
    quality,
    coverage,
    orb: symbols.map((symbol) => compactSummary(summarizeReplays(orbRows, "orb", input.interval, symbol))),
    level: symbols.map((symbol) => compactSummary(summarizeReplays(levelRows, "level", input.interval, symbol))),
    orbTriggers: orbRows.filter((row) => row.trigger !== null).length,
    levelTriggers: levelRows.filter((row) => row.trigger !== null).length,
    orbSessions: orbRows.filter((row) => row.evaluated).length,
    levelSessions: levelRows.filter((row) => row.evaluated).length,
    incompleteHorizonCounts: {
      orb: orbRows.flatMap((row) => row.trigger?.horizons ?? []).filter((item) => !item.complete).length,
      level: levelRows.flatMap((row) => row.trigger?.horizons ?? []).filter((item) => !item.complete).length,
    },
  };
}

async function main() {
  const five = await auditInterval({
    interval: "5m",
    startDate: START,
    endDate: END,
    startUtc: START_UTC,
    endUtc: END_UTC,
  });
  const oneQualityOnly = await (async () => {
    const days = listTradingDays(ONE_MINUTE_START, END);
    const quality: Record<string, unknown> = {};
    for (const symbol of SYMBOLS) {
      const history = await loadHistory({
        symbol,
        interval: "1m",
        startUtc: ONE_MINUTE_START_UTC,
        endUtc: END_UTC,
      });
      const grouped = groupBarsByNyDate(history.bars);
      const qualities = days.map((day) => measureSessionQuality(barsOnDate(grouped, day), day, "1m"));
      const missing = qualities.reduce((sum, item) => sum + item.missingBars, 0);
      const expected = qualities.reduce((sum, item) => sum + item.expectedBars, 0);
      quality[symbol] = {
        bars: history.bars.length,
        sessions: days.length,
        completeSessions: qualities.filter((item) => !item.incompleteSession).length,
        incompleteSessions: qualities.filter((item) => item.incompleteSession).length,
        missingBars: missing,
        expectedBars: expected,
        missingRate: expected === 0 ? null : missing / expected,
        duplicates: qualities.reduce((sum, item) => sum + item.duplicates, 0),
        outOfOrder: qualities.reduce((sum, item) => sum + item.outOfOrder, 0),
        missingVolume: qualities.reduce((sum, item) => sum + item.missingVolume, 0),
        incompleteSessionDates: qualities.filter((item) => item.incompleteSession).map((item) => item.date),
      };
    }
    return quality;
  })();
  const missingRates = Object.values(oneQualityOnly).map((item) => (item as { missingRate: number | null }).missingRate ?? 1);
  const oneSufficient = missingRates.every((rate) => rate <= 0.05);
  const one = oneSufficient
    ? await auditInterval({
      interval: "1m",
      startDate: ONE_MINUTE_START,
      endDate: END,
      startUtc: ONE_MINUTE_START_UTC,
      endUtc: END_UTC,
    })
    : null;
  const out = {
    nowUtc: new Date().toISOString(),
    provider: "alpaca_iex",
    feed: "iex",
    startDate: START,
    endDate: END,
    excludedIncompleteSession: "2026-12-21",
    customLevelDefinition: "prior completed session high, known before the next open",
    fiveMinute: five,
    oneMinuteQuality: oneQualityOnly,
    oneMinuteIncluded: oneSufficient,
    oneMinuteWindow: oneSufficient ? { startDate: ONE_MINUTE_START, endDate: END } : null,
    oneMinute: one,
  };
  writeFileSync("output/phase39-audit.json", `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify({
    startDate: START,
    endDate: END,
    fiveMinuteOrbTriggers: five.orbTriggers,
    fiveMinuteLevelTriggers: five.levelTriggers,
    oneMinuteIncluded: oneSufficient,
    oneMinuteQuality: oneQualityOnly,
  }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "audit failed");
  process.exitCode = 1;
});
