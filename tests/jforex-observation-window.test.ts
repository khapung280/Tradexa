import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { historicalCatchUpStatus, joinHistoricalWarmup } from "../src/jforex/historicalWarmup.js";
import { accountObservationIsFresh, SDK_ACCOUNT_CACHE_LAG_MS } from "../src/jforex/demoProtocol.js";
import { alignedSessionPlan, nextSharedBarBoundary, writeAtomicJson } from "../src/jforex/observationWindow.js";

const FOUR_HOURS = 14_400_000;

describe("aligned observation window", () => {
  it("waits when the next shared H1/H4 close is outside the lead time", () => {
    const now = Date.UTC(2026, 10, 24, 3, 30, 0);
    const plan = alignedSessionPlan(now);
    expect(nextSharedBarBoundary(now)).toBe(Date.UTC(2026, 10, 24, 4, 0, 0));
    expect(plan.start).toBe(false);
    expect(plan.reason).toBe("WAIT_FOR_ALIGNED_OBSERVATION_WINDOW");
    expect(plan.deadlineMs - plan.boundaryMs).toBe(120_000);
  });

  it("starts only inside the lead before the shared boundary", () => {
    const boundary = Date.UTC(2026, 10, 24, 4, 0, 0);
    const plan = alignedSessionPlan(boundary - 5 * 60 * 1000);
    expect(plan.start).toBe(true);
    expect(plan.boundaryMs).toBe(boundary);
    expect(plan.deadlineMs).toBe(boundary + 120_000);
  });

  it("writes the final snapshot before the caller stops the session", () => {
    const directory = mkdtempSync(join(tmpdir(), "tradexa-snapshot-"));
    const path = join(directory, "final.json");
    let stopped = false;
    writeAtomicJson(path, { equity: 1, stopped });
    stopped = true;
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ equity: 1, stopped: false });
    rmSync(directory, { recursive: true, force: true });
  });
});

describe("historical catch-up boundary", () => {
  it("does not append past the fixed production window", () => {
    const status = historicalCatchUpStatus();
    expect(status.blocker).toBe("fixed_production_window_has_no_append_after_last_minute");
    expect(status.windowEndMs).toBe(status.lastSavedMinuteMs);
    expect(status.lastSavedMinuteMs).toBe(Date.parse("2026-11-16T06:41:00Z"));
  });
});

describe("historical to live continuity", () => {
  it("rejects the gap from the sealed November 16 warm-up to a November 24 bar", () => {
    const start = Date.parse("2026-11-16T05:00:00Z") - 199 * 3_600_000;
    const hourly = Array.from({ length: 200 }, (_, index) => ({
      timeMs: start + index * 3_600_000,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.15,
      volume: 1,
    }));
    const fourStart = Date.parse("2026-11-16T00:00:00Z") - 199 * FOUR_HOURS;
    const fourHour = Array.from({ length: 200 }, (_, index) => ({
      timeMs: fourStart + index * FOUR_HOURS,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.15,
      volume: 1,
    }));
    const liveHour = [{ timeMs: Date.parse("2026-11-24T03:00:00Z"), open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    const liveFour = [{ timeMs: Date.parse("2026-11-24T00:00:00Z"), open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    expect(joinHistoricalWarmup(hourly, fourHour, liveHour, liveFour).reason).toBe("warmup_not_adjacent");
    expect(joinHistoricalWarmup(hourly, fourHour, liveHour, liveFour).joined).toBe(false);
  });
});

describe("sdk account freshness", () => {
  it("charges the documented cache lag only to polls", () => {
    const now = 1_000_000;
    expect(accountObservationIsFresh("account_callback", now - 9_000, now, 10_000, 10)).toBe(true);
    expect(accountObservationIsFresh("sdk_cache_poll", now - 4_000, now, 10_000, 10)).toBe(true);
    expect(accountObservationIsFresh("sdk_cache_poll", now - 6_000, now, 10_000, 10)).toBe(false);
    expect(accountObservationIsFresh("login_cache", now, now, 10_000, 10)).toBe(false);
    expect(SDK_ACCOUNT_CACHE_LAG_MS).toBe(5_000);
    expect(FOUR_HOURS).toBe(14_400_000);
  });
});
