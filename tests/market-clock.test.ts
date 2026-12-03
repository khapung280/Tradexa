import { describe, expect, it } from "vitest";
import {
  candleSchedule,
  formatCountdown,
  formatNptClock,
  formatNptStamp,
  H1_DURATION_MS,
  H4_DURATION_MS,
  timeframeCollectionStatus,
} from "../src/web/public/marketClock.js";

const H1_ANCHOR = Date.parse("2026-12-03T09:00:00.000Z");
const H4_ANCHOR = Date.parse("2026-12-03T04:00:00.000Z");
const NOW = Date.parse("2026-12-03T10:30:00.000Z");

describe("market clock", () => {
  it("places the H1 candle on the stored open grid and converts it to Nepal Time", () => {
    const schedule = candleSchedule(H1_ANCHOR, H1_DURATION_MS, NOW);
    expect(schedule).toMatchObject({
      currentOpenMs: Date.parse("2026-12-03T10:00:00.000Z"),
      currentCloseMs: Date.parse("2026-12-03T11:00:00.000Z"),
      nextOpenMs: Date.parse("2026-12-03T11:00:00.000Z"),
      completedOpenMs: Date.parse("2026-12-03T09:00:00.000Z"),
      closeInMs: 30 * 60 * 1000,
      nextBeginsInMs: 30 * 60 * 1000,
    });
    expect(formatNptStamp(schedule?.currentOpenMs ?? NaN)).toBe("2026-12-03 15:45:00 NPT");
    expect(formatNptStamp(schedule?.currentCloseMs ?? NaN)).toBe("2026-12-03 16:45:00 NPT");
    expect(formatCountdown(schedule?.closeInMs ?? NaN)).toBe("00:30:00");
  });

  it("places the H4 candle on the stored four-hour grid", () => {
    const schedule = candleSchedule(H4_ANCHOR, H4_DURATION_MS, NOW);
    expect(schedule).toMatchObject({
      currentOpenMs: Date.parse("2026-12-03T08:00:00.000Z"),
      currentCloseMs: Date.parse("2026-12-03T12:00:00.000Z"),
      completedOpenMs: Date.parse("2026-12-03T04:00:00.000Z"),
      closeInMs: 90 * 60 * 1000,
    });
    expect(formatNptStamp(schedule?.currentOpenMs ?? NaN)).toBe("2026-12-03 13:45:00 NPT");
    expect(formatNptStamp(schedule?.currentCloseMs ?? NaN)).toBe("2026-12-03 17:45:00 NPT");
    expect(formatCountdown(schedule?.closeInMs ?? NaN)).toBe("01:30:00");
  });

  it("formats Nepal Time across midnight without using a fixed sample as the current clock", () => {
    const clock = formatNptClock(Date.parse("2026-12-03T18:20:05.000Z"));
    expect(clock).toEqual({
      time: "12:05:05 AM",
      date: "Friday, December 4, 2026",
      zone: "NEPAL TIME (UTC+05:45)",
    });
    expect(formatNptClock(Number.NaN)).toBeNull();
    expect(candleSchedule(Number.NaN, H1_DURATION_MS, NOW)).toBeNull();
  });

  it("keeps an accepted completed candle distinct from a candle that has only closed", () => {
    const received = timeframeCollectionStatus({
      anchorMs: H1_ANCHOR,
      latestOpenMs: H1_ANCHOR,
      durationMs: H1_DURATION_MS,
      nowMs: NOW,
      health: "COLLECTING",
      collectorProcess: "alive",
      connection: "connected",
    });
    expect(received.market).toBe("WAITING FOR CANDLE CLOSE");
    expect(received.collector).toBe("COLLECTOR RECEIVED CANDLE");

    const waiting = timeframeCollectionStatus({
      anchorMs: H1_ANCHOR,
      latestOpenMs: H1_ANCHOR,
      durationMs: H1_DURATION_MS,
      nowMs: Date.parse("2026-12-03T11:00:30.000Z"),
      health: "COLLECTING",
      collectorProcess: "alive",
      connection: "connected",
    });
    expect(waiting.collector).toBe("WAITING FOR COLLECTOR");
    expect(waiting.schedule?.completedOpenMs).toBe(Date.parse("2026-12-03T10:00:00.000Z"));

    const delayed = timeframeCollectionStatus({
      anchorMs: H1_ANCHOR,
      latestOpenMs: H1_ANCHOR,
      durationMs: H1_DURATION_MS,
      nowMs: Date.parse("2026-12-03T11:05:00.000Z"),
      health: "COLLECTING",
      collectorProcess: "alive",
      connection: "connected",
    });
    expect(delayed.collector).toBe("COLLECTION DELAYED");

    const disconnected = timeframeCollectionStatus({
      anchorMs: H1_ANCHOR,
      latestOpenMs: H1_ANCHOR,
      durationMs: H1_DURATION_MS,
      nowMs: NOW,
      health: "DISCONNECTED",
      collectorProcess: "stopped",
      connection: "stopped",
    });
    expect(disconnected.collector).toBe("COLLECTOR DISCONNECTED");
    expect(disconnected.schedule?.currentOpenMs).toBe(Date.parse("2026-12-03T10:00:00.000Z"));

    const unavailable = timeframeCollectionStatus({
      anchorMs: Number.NaN,
      latestOpenMs: Number.NaN,
      durationMs: H1_DURATION_MS,
      nowMs: NOW,
      health: "DATA_UNAVAILABLE",
      collectorProcess: "unknown",
      connection: "unknown",
    });
    expect(unavailable.market).toBe("TIME DATA UNAVAILABLE");
    expect(unavailable.collector).toBe("TIME DATA UNAVAILABLE");
  });
});
