import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseYahooChart } from "../src/trader-entry/provider/yahooParse.ts";
import { measureHorizons } from "../src/trader-entry/research/outcomes.ts";
import { replaySession } from "../src/trader-entry/research/replay.ts";
import { measureSessionQuality, sessionBars } from "../src/trader-entry/research/sessions.ts";
import { summarizeReplays } from "../src/trader-entry/research/summary.ts";
import { parseNow } from "../src/trader-entry/time.ts";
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

describe("historical replay", () => {
  it("replays the original TSLA ORB trigger chronologically", () => {
    const replay = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars: barsOf(TSLA, "TSLA"),
      interval: "5m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    expect(replay.trigger?.triggerCloseTime).toBe("10:15 AM");
    expect(replay.trigger?.triggerBarIndex).toBe(8);
    expect(replay.trigger?.level).toBe(362.18);
  });

  it("rejects a wick and a close equal to the level", () => {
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
    expect(triggered.trigger?.triggerBarIndex).toBe(28);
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

  it("does not use future candles to decide the trigger", () => {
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
    const full = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars,
      interval: "5m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    expect(early.trigger?.triggerBarIndex).toBe(full.trigger?.triggerBarIndex);
    expect(early.trigger?.triggerCloseTime).toBe("10:15 AM");
    const before = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars: bars.filter((bar) => bar.t < 1792416600 + 8 * 300),
      interval: "5m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    expect(before.trigger).toBeNull();
  });

  it("calculates MFE, MAE and breakout-level recapture from later completed candles", () => {
    const followUp = [
      slotted({ t: 1, h: 102, l: 99, c: 101, slot: 1 }),
      slotted({ t: 2, h: 103, l: 98, c: 97, slot: 2 }),
      slotted({ t: 3, h: 101, l: 96, c: 100.5, slot: 3 }),
    ];
    const horizons = measureHorizons({ triggerClose: 100, level: 99.5, followUp });
    const one = horizons.find((item) => item.horizon === 1);
    const three = horizons.find((item) => item.horizon === 3);
    expect(one?.complete).toBe(true);
    expect(one?.mfePct).toBeCloseTo(2);
    expect(one?.maePct).toBeCloseTo(-1);
    expect(one?.forwardCloseReturnPct).toBeCloseTo(1);
    expect(one?.recaptured).toBe(false);
    expect(one?.followThrough).toBe(true);
    expect(three?.mfePct).toBeCloseTo(3);
    expect(three?.maePct).toBeCloseTo(-4);
    expect(three?.recaptured).toBe(true);
    expect(three?.followThrough).toBe(true);
  });

  it("marks missing follow-up candles incomplete instead of inventing outcomes", () => {
    const horizons = measureHorizons({
      triggerClose: 100,
      level: 99,
      followUp: [slotted({ t: 1, h: 101, l: 99.5, c: 100.2, slot: 1 })],
    });
    expect(horizons.find((item) => item.horizon === 1)?.complete).toBe(true);
    expect(horizons.find((item) => item.horizon === 3)?.complete).toBe(false);
    expect(horizons.find((item) => item.horizon === 3)?.forwardCloseReturnPct).toBeNull();
    expect(horizons.find((item) => item.horizon === 10)?.incompleteReason).toBe("missing_or_session_end");
  });

  it("stops follow-up at the session boundary", () => {
    const replay = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars: barsOf(TSLA, "TSLA"),
      interval: "5m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    expect(replay.trigger?.followUpBars).toBeGreaterThan(0);
    expect(replay.trigger?.horizons.find((item) => item.horizon === 10)?.complete).toBe(false);
  });

  it("handles duplicate and out-of-order candles without changing the first trigger", () => {
    const bars = barsOf(TSLA, "TSLA");
    const first = bars[0];
    if (first === undefined) throw new Error("missing bar");
    const messy = [...bars].reverse().concat([{ ...first, c: first.c }]);
    const clean = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars,
      interval: "5m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    const dirty = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars: messy,
      interval: "5m",
      setup: "orb",
      source: "fixture",
      feed: "fixture",
    });
    expect(dirty.trigger?.triggerBarIndex).toBe(clean.trigger?.triggerBarIndex);
    const quality = measureSessionQuality(messy, "2026-10-19", "5m");
    expect(quality.duplicates).toBeGreaterThan(0);
    expect(quality.outOfOrder).toBeGreaterThan(0);
  });

  it("is deterministic across repeated replays", () => {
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
    const summary = summarizeReplays([replaySession(input)], "orb", "5m", "TSLA");
    expect(summary.triggers).toBe(1);
    expect(sessionBars(input.bars, "2026-10-19", "5m").every((bar) => bar.t % 300 === 0 || bar.t === 1792421385)).toBe(true);
    expect(parseNow("2026-10-19 10:15")).toBe(Date.parse("2026-10-19T14:15:00Z"));
  });

  it("replays a custom level with the same strict close rule", () => {
    const replay = replaySession({
      symbol: "TSLA",
      date: "2026-10-19",
      bars: barsOf(TSLA, "TSLA"),
      interval: "5m",
      setup: "level",
      level: 365.5,
      source: "fixture",
      feed: "fixture",
    });
    expect(replay.trigger?.triggerCloseTime).toBe("10:25 AM");
    expect(replay.trigger?.triggerBarIndex).toBe(10);
  });
});
