import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fetchAlpacaIexHistory, type HistoricalBars } from "../src/trader-entry/research/history.js";
import {
  listOfficialTradingDays,
  listUncertainDates,
  NYSE_CALENDAR_SOURCES,
  previousOfficialTradingDay,
  productionCalendarMismatch,
  researchSessionStatus,
} from "../src/trader-entry/research/nyseCalendar.js";
import { replaySession, type SessionReplay } from "../src/trader-entry/research/replay.js";
import {
  barsOnDate,
  groupBarsByNyDate,
  measureResearchSessionQuality,
  researchSessionHigh,
} from "../src/trader-entry/research/sessions.js";
import { chronologicalSplit } from "../src/trader-entry/research/split.js";
import { summarizeReplays } from "../src/trader-entry/research/summary.js";
import { walkForwardWindows } from "../src/trader-entry/research/walkForward.js";
import type { TraderEntryInterval } from "../src/trader-entry/types.js";

const SYMBOLS = ["TSLA", "AAPL", "JPM", "MSFT"] as const;
const START = "2024-12-23";
const END = "2026-12-18";
const INTERVAL: TraderEntryInterval = "5m";
const WINDOW_SIZE = 20;
const CACHE_DIR = "output/phase39-cache";

type SplitName = "train" | "validation" | "outOfSample";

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

function cachePath(symbol: string): string {
  return `${CACHE_DIR}/${symbol}-5m-2024-12-20-2026-12-18.json`;
}

async function loadHistory(symbol: string): Promise<HistoricalBars> {
  const path = cachePath(symbol);
  if (existsSync(path)) {
    const cached = JSON.parse(readFileSync(path, "utf8")) as HistoricalBars;
    if (cached.source === "alpaca_iex" && cached.feed === "iex" && Array.isArray(cached.bars)) {
      console.error(`cache ${symbol} bars=${cached.bars.length}`);
      return cached;
    }
  }
  const { config: loadDotenv } = await import("dotenv");
  loadDotenv();
  const history = await fetchAlpacaIexHistory({
    env: process.env,
    symbol,
    interval: INTERVAL,
    startUtc: "2024-12-20T14:30:00Z",
    endUtc: "2026-12-18T21:00:00Z",
  });
  console.error(`fetched ${symbol} bars=${history.bars.length} pages=${history.pages}`);
  return history;
}

function inDates(rows: readonly SessionReplay[], dates: ReadonlySet<string>): SessionReplay[] {
  return rows.filter((row) => dates.has(row.date));
}

async function main() {
  const officialDays = listOfficialTradingDays(START, END);
  const uncertainDates = listUncertainDates(START, END);
  const mismatches = officialDays
    .concat(["2025-01-09"])
    .map((date) => ({ date, mismatch: productionCalendarMismatch(date) }))
    .filter((item) => item.mismatch !== null);
  const split = chronologicalSplit(officialDays);
  const windows = walkForwardWindows(officialDays, WINDOW_SIZE);
  const quality: Record<string, unknown> = {};
  const exclusions: Record<string, unknown> = {};
  const orbPrimary: SessionReplay[] = [];
  const levelPrimary: SessionReplay[] = [];
  const coverage: Record<string, unknown> = {};

  for (const symbol of SYMBOLS) {
    const history = await loadHistory(symbol);
    const grouped = groupBarsByNyDate(history.bars);
    const qualities = officialDays.map((day) => measureResearchSessionQuality(barsOnDate(grouped, day), day, INTERVAL));
    const incomplete = qualities.filter((item) => item.incompleteSession);
    quality[symbol] = {
      source: history.source,
      feed: history.feed,
      bars: history.bars.length,
      pages: history.pages,
      officialSessions: officialDays.length,
      completeSessions: qualities.filter((item) => !item.incompleteSession).length,
      incompleteSessions: incomplete.length,
      missingBars: qualities.reduce((sum, item) => sum + item.missingBars, 0),
      duplicates: qualities.reduce((sum, item) => sum + item.duplicates, 0),
      outOfOrder: qualities.reduce((sum, item) => sum + item.outOfOrder, 0),
      offGrid: qualities.reduce((sum, item) => sum + item.offGrid, 0),
      missingVolume: qualities.reduce((sum, item) => sum + item.missingVolume, 0),
      incompleteSessionDates: incomplete.map((item) => item.date),
    };
    coverage[symbol] = {
      firstBarUtc: history.bars[0] === undefined ? null : new Date(history.bars[0].t * 1000).toISOString(),
      lastBarUtc: history.bars[history.bars.length - 1] === undefined ? null : new Date((history.bars[history.bars.length - 1]?.t ?? 0) * 1000).toISOString(),
    };
    const skippedLevel: Array<{ date: string; reason: string }> = [];
    for (const day of officialDays) {
      const dayBars = barsOnDate(grouped, day);
      const dayQuality = measureResearchSessionQuality(dayBars, day, INTERVAL);
      if (dayQuality.incompleteSession) continue;
      orbPrimary.push(replaySession({
        symbol,
        date: day,
        bars: dayBars,
        interval: INTERVAL,
        setup: "orb",
      }));
      const prior = previousOfficialTradingDay(day);
      if (prior === null) {
        skippedLevel.push({ date: day, reason: "missing_prior_session" });
        continue;
      }
      const priorQuality = measureResearchSessionQuality(barsOnDate(grouped, prior), prior, INTERVAL);
      if (priorQuality.incompleteSession) {
        skippedLevel.push({ date: day, reason: "incomplete_prior_session" });
        continue;
      }
      const level = researchSessionHigh(barsOnDate(grouped, prior), prior, INTERVAL);
      if (level === null) {
        skippedLevel.push({ date: day, reason: "missing_level" });
        continue;
      }
      levelPrimary.push(replaySession({
        symbol,
        date: day,
        bars: dayBars,
        interval: INTERVAL,
        setup: "level",
        level,
      }));
    }
    exclusions[symbol] = {
      incompleteSessions: incomplete.map((item) => item.date),
      skippedLevel,
    };
    console.error(`replayed ${symbol} completeOrbSessions=${orbPrimary.filter((row) => row.symbol === symbol).length}`);
  }

  const symbols = [...SYMBOLS, "ALL"] as const;
  const splitDates: Record<SplitName, Set<string>> = {
    train: new Set(split.train),
    validation: new Set(split.validation),
    outOfSample: new Set(split.outOfSample),
  };
  const splitResults = (["train", "validation", "outOfSample"] as const).map((name) => ({
    split: name,
    startDate: name === "train" ? split.trainStart : name === "validation" ? split.validationStart : split.outOfSampleStart,
    endDate: name === "train" ? split.trainEnd : name === "validation" ? split.validationEnd : split.outOfSampleEnd,
    officialSessions: splitDates[name].size,
    orb: symbols.map((symbol) => compactSummary(summarizeReplays(inDates(orbPrimary, splitDates[name]), "orb", INTERVAL, symbol))),
    level: symbols.map((symbol) => compactSummary(summarizeReplays(inDates(levelPrimary, splitDates[name]), "level", INTERVAL, symbol))),
  }));
  const walkForward = windows.map((window) => {
    const dates = new Set(window.dates);
    return {
      index: window.index,
      startDate: window.startDate,
      endDate: window.endDate,
      officialSessions: window.dates.length,
      orb: symbols.map((symbol) => compactSummary(summarizeReplays(inDates(orbPrimary, dates), "orb", INTERVAL, symbol))),
      level: symbols.map((symbol) => compactSummary(summarizeReplays(inDates(levelPrimary, dates), "level", INTERVAL, symbol))),
    };
  });

  const out = {
    nowUtc: new Date().toISOString(),
    provider: "alpaca_iex",
    feed: "iex",
    interval: INTERVAL,
    startDate: START,
    endDate: END,
    excludedIncompleteLiveSession: "2026-12-21",
    calendarSources: NYSE_CALENDAR_SOURCES,
    officialSessions: officialDays.length,
    officialFirstDate: officialDays[0] ?? null,
    officialLastDate: officialDays[officialDays.length - 1] ?? null,
    unscheduledClosures: [{ date: "2025-01-09", status: researchSessionStatus("2025-01-09") }],
    uncertainDates,
    productionCalendarMismatches: mismatches,
    customLevelDefinition: "prior completed official session high, known before the next open; not equivalent to historical user-configured levels",
    split: {
      method: "chronological by official trading date; train floor(n*0.6), validation floor(n*0.8)-train, remainder out-of-sample",
      trainStart: split.trainStart,
      trainEnd: split.trainEnd,
      validationStart: split.validationStart,
      validationEnd: split.validationEnd,
      outOfSampleStart: split.outOfSampleStart,
      outOfSampleEnd: split.outOfSampleEnd,
      trainSessions: split.train.length,
      validationSessions: split.validation.length,
      outOfSampleSessions: split.outOfSample.length,
    },
    walkForwardWindowSize: WINDOW_SIZE,
    quality,
    coverage,
    exclusions,
    primary: {
      orb: symbols.map((symbol) => compactSummary(summarizeReplays(orbPrimary, "orb", INTERVAL, symbol))),
      level: symbols.map((symbol) => compactSummary(summarizeReplays(levelPrimary, "level", INTERVAL, symbol))),
    },
    splits: splitResults,
    walkForward,
  };
  writeFileSync("output/phase40-walk-forward.json", `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify({
    officialSessions: officialDays.length,
    split: out.split,
    mismatches,
    uncertainDates,
  }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "walk-forward failed");
  process.exitCode = 1;
});
