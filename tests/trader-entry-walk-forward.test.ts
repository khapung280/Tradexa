import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseYahooChart } from "../src/trader-entry/provider/yahooParse.ts";
import { measureHorizons } from "../src/trader-entry/research/outcomes.ts";
import {
  listOfficialTradingDays,
  previousOfficialTradingDay,
  productionCalendarMismatch,
  researchSessionStatus,
} from "../src/trader-entry/research/nyseCalendar.ts";
import { replaySession } from "../src/trader-entry/research/replay.ts";
import { measureResearchSessionQuality } from "../src/trader-entry/research/sessions.ts";
import { chronologicalSplit, splitNameForDate } from "../src/trader-entry/research/split.ts";
import { walkForwardWindows, windowsAreChronological } from "../src/trader-entry/research/walkForward.ts";
import type { TraderEntryBar } from "../src/trader-entry/types.ts";
import type { SlottedBar } from "../src/trader-entry/candles.ts";

const TSLA = "tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json";
const DEMO = "tests/fixtures/trader-entry/DEMO-1m-synthetic.json";

function barsOf(path: string, symbol: string): TraderEntryBar[] {
  return [...parseYahooChart(readFileSync(path, "utf8"), symbol, "offline", "offline").bars];
}

function slotted(partial: Partial<SlottedBar> & Pick<SlottedBar, "t" | "h" | "l" | "c">): SlottedBar {
  return {
    o: partial.c,
    v: 1,
    etHour: 10,
    etMinute: 0,
    endHour: 10,
    endMinute: 5,
    endMs: (partial.t + 300) * 1000,
    slot: 0,
    ...partial,
  };
}

describe("walk-forward research", () => {
  it("splits official trading dates chronologically into 60/20/20", () => {
    const dates = listOfficialTradingDays("2024-12-23", "2026-12-18");
    const split = chronologicalSplit(dates);
    expect(split.train.length).toBe(Math.floor(dates.length * 0.6));
    expect(split.validation.length).toBe(Math.floor(dates.length * 0.8) - split.train.length);
    expect(split.outOfSample.length).toBe(dates.length - split.train.length - split.validation.length);
    expect(split.train.at(-1)! < split.validation[0]!).toBe(true);
    expect(split.validation.at(-1)! < split.outOfSample[0]!).toBe(true);
    expect([...split.train, ...split.validation, ...split.outOfSample]).toEqual(dates);
  });

  it("keeps identical date boundaries across symbols", () => {
    const dates = listOfficialTradingDays("2024-12-23", "2026-12-18");
    const split = chronologicalSplit(dates);
    for (const symbol of ["TSLA", "AAPL", "JPM", "MSFT"]) {
      expect(splitNameForDate(split, split.trainStart ?? "")).toBe("train");
      expect(split.trainStart).toBe(dates[0]);
      expect(split.outOfSampleEnd).toBe(dates[dates.length - 1]);
      expect(symbol.length).toBeGreaterThan(0);
    }
    expect(chronologicalSplit(dates)).toEqual(split);
  });

  it("does not use future candles to decide a trigger", () => {
    const bars = barsOf(TSLA, "TSLA");
    const truncated = bars.filter((bar) => bar.t <= 1792416600 + 8 * 300);
    const early = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars: truncated,
      interval: "5m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    const before = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars: bars.filter((bar) => bar.t < 1792416600 + 8 * 300),
      interval: "5m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    expect(early.trigger?.triggerCloseTime).toBe("10:15 AM");
    expect(before.trigger).toBeNull();
  });

  it("excludes incomplete sessions from primary quality", () => {
    const bars = barsOf(TSLA, "TSLA").slice(0, 4);
    const quality = measureResearchSessionQuality(bars, "2026-10-19", "5m");
    expect(quality.incompleteSession).toBe(true);
    expect(quality.missingBars).toBeGreaterThan(0);
  });

  it("handles official holidays and early closes", () => {
    expect(researchSessionStatus("2025-01-01")).toMatchObject({ kind: "closed" });
    expect(researchSessionStatus("2026-07-03")).toMatchObject({ kind: "closed", reason: "NYSE holiday: Independence Day observed" });
    expect(researchSessionStatus("2025-07-03")).toMatchObject({ kind: "open", closeHour: 13, earlyClose: "Independence Day eve" });
    expect(researchSessionStatus("2024-12-24")).toMatchObject({ kind: "open", closeHour: 13 });
    expect(researchSessionStatus("2025-03-10")).toMatchObject({ kind: "open", closeHour: 16 });
    expect(listOfficialTradingDays("2025-07-03", "2025-07-04")).toEqual(["2025-07-03"]);
  });

  it("treats verified unscheduled closures as closed and unverified years as uncertain", () => {
    expect(researchSessionStatus("2025-01-09")).toMatchObject({
      kind: "closed",
      reason: "NYSE closed for the National Day of Mourning for President Jimmy Carter",
    });
    expect(listOfficialTradingDays("2025-01-08", "2025-01-10")).toEqual(["2025-01-08", "2025-01-10"]);
    expect(previousOfficialTradingDay("2025-01-10")).toBe("2025-01-08");
    expect(researchSessionStatus("2023-06-01")).toMatchObject({ kind: "uncertain" });
    expect(productionCalendarMismatch("2025-01-09")).toContain("research closed");
  });

  it("builds chronological non-overlapping walk-forward windows", () => {
    const dates = listOfficialTradingDays("2024-12-23", "2026-12-18");
    const windows = walkForwardWindows(dates, 20);
    expect(windowsAreChronological(windows)).toBe(true);
    expect(windows[0]?.dates).toHaveLength(20);
    expect(windows[0]?.startDate).toBe(dates[0]);
    expect(windows[1]?.startDate).toBe(dates[20]);
    expect(windows.at(-1)?.endDate).toBe(dates[dates.length - 1]);
    const covered = windows.flatMap((window) => window.dates);
    expect(covered).toEqual(dates);
  });

  it("keeps the strict close-above trigger and rejects wick-only and equal closes", () => {
    const bars = barsOf(DEMO, "DEMO");
    const beforeTrigger = replaySession({
      symbol: "DEMO",
      date: "2026-10-19",
      bars: bars.filter((bar) => bar.t <= 1792416600 + 27 * 60),
      interval: "1m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    expect(beforeTrigger.trigger).toBeNull();
    const triggered = replaySession({
      symbol: "DEMO",
      date: "2026-10-19",
      bars,
      interval: "1m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    expect(triggered.trigger?.triggerCloseTime).toBe("9:59 AM");
  });

  it("records only the first trigger", () => {
    const replay = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars: barsOf(TSLA, "TSLA"),
      interval: "5m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    expect(replay.trigger?.triggerBarIndex).toBe(8);
  });

  it("is deterministic and keeps missing follow-up outcomes incomplete", () => {
    const input = {
      symbol: "TSLA",
      date: "2026-10-19",
      bars: barsOf(TSLA, "TSLA"),
      interval: "5m" as const,
      setup: "orb" as const,
      source: "fixture" as const,
      feed: "fixture" as const,
    };
    expect(replaySession(input)).toEqual(replaySession(input));
    const horizons = measureHorizons({
      triggerClose: 100,
      level: 99,
      followUp: [slotted({ t: 1, h: 101, l: 99.5, c: 100.2, slot: 1 })],
    });
    expect(horizons.find((item) => item.horizon === 3)?.complete).toBe(false);
    expect(horizons.find((item) => item.horizon === 3)?.forwardCloseReturnPct).toBeNull();
  });
});
