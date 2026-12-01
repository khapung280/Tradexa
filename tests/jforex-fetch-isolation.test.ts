import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FetchGate,
  acquireFetchLock,
  createAttemptDirectory,
  releaseFetchLock,
  superviseChild,
  type IsolatedChild,
  type ProcessProbe,
} from "../src/jforex/fetchIsolation.js";
import { promoteValidatedSegment, stagingPaths } from "../src/jforex/fetchStaging.js";
import { NATIVE_CSV_HEADER } from "../src/market/nativeCandles.js";

const LEDGER = resolve("services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.ledger.properties");
const SCHEDULER = resolve("services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.scheduler.properties");
const NATIVE_SESSION = resolve("services/dukascopy-downloader/output/EURUSD_native_timeframes_3y/session.properties");
const HASHES = {
  ledger: "ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869",
  scheduler: "008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440",
  nativeSession: "6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb",
};

describe("historical fetch isolation", () => {
  it("terminates a blocked child and waits until it exits", async () => {
    const gate = new FetchGate();
    let pid = 0;
    const result = await superviseChild({
      start: () => {
        const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
        pid = child.pid ?? 0;
        return child;
      },
      gate,
      deadlineMs: 1_200,
      shutdownWaitMs: 4_000,
      now: () => performance.now(),
      sleep: (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
    });
    expect(result.started).toBe(true);
    expect(result.terminated).toBe(true);
    expect(result.reason).toBe("overall_fetch_timeout");
    expect(gate.isBusy()).toBe(false);
    expect(pid).toBeGreaterThan(0);
    expect(processAlive(pid)).toBe(false);
  });

  it("does not start a later fetch while the previous child is alive", async () => {
    const gate = new FetchGate();
    let starts = 0;
    const first = superviseChild({
      start: () => {
        starts += 1;
        return ignoringChild();
      },
      gate,
      deadlineMs: 40,
      shutdownWaitMs: 20,
      now: clock(0),
      sleep: async (ms) => {
        advance(ms);
      },
    });
    const running = clockState();
    await running.reached;
    const second = await superviseChild({
      start: () => {
        starts += 1;
        return ignoringChild();
      },
      gate,
      deadlineMs: 40,
      shutdownWaitMs: 20,
      now: () => 0,
      sleep: async () => undefined,
    });
    const firstResult = await first;
    expect(second.started).toBe(false);
    expect(second.reason).toBe("previous_child_alive");
    expect(starts).toBe(1);
    expect(firstResult.reason).toBe("shutdown_timeout");
    expect(gate.isBusy()).toBe(true);
  });

  it("refuses a second fetch lock while the recorded process is alive", () => {
    const root = mkdtempSync(join(tmpdir(), "tradexa-fetch-lock-"));
    const evidence = join(root, "attempts", "m1-earlier");
    mkdirSync(evidence, { recursive: true });
    writeFileSync(join(evidence, "marker.txt"), "keep");
    const lockPath = join(root, "fetch.lock");
    const self = { pid: process.pid, creationFileTime: "130000000000000000" };
    const probe: ProcessProbe = (pid) => pid === self.pid
      ? { state: "alive", creationFileTime: self.creationFileTime }
      : { state: "dead" };
    const first = acquireFetchLock(lockPath, self, probe);
    expect(first.ok).toBe(true);
    const second = acquireFetchLock(lockPath, { pid: process.pid, creationFileTime: "130000000000000001" }, probe);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.reason).toBe("previous_child_alive");
    }
    expect(readFileSync(join(evidence, "marker.txt"), "utf8")).toBe("keep");
    if (first.ok) {
      expect(releaseFetchLock(lockPath, "00000000-0000-4000-8000-000000000000", self, probe)).toBe(false);
      expect(releaseFetchLock(lockPath, first.token, self, probe)).toBe(true);
    }
    const replaced = acquireFetchLock(lockPath, self, probe);
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      releaseFetchLock(lockPath, replaced.token, self, probe);
    }
    expect(readFileSync(join(evidence, "marker.txt"), "utf8")).toBe("keep");
  });

  it("creates distinct attempt directories and preserves an existing one", async () => {
    const root = mkdtempSync(join(tmpdir(), "tradexa-attempts-"));
    const existing = createAttemptDirectory(root, "m1-existing-attempt");
    writeFileSync(resolve(existing, "marker.txt"), "keep");
    const created = await Promise.all(Array.from({ length: 20 }, () => Promise.resolve(createAttemptDirectory(root))));
    expect(new Set(created).size).toBe(20);
    expect(() => createAttemptDirectory(root, "m1-existing-attempt")).toThrow();
    expect(readFileSync(resolve(existing, "marker.txt"), "utf8")).toBe("keep");
  });

  it("promotes only a valid segment and leaves failed attempt evidence in place", () => {
    const hashesBefore = readHashes();
    const root = mkdtempSync(join(tmpdir(), "tradexa-staging-"));
    const layout = stagingPaths(root, "eurusd-m1-ok");
    const attempts = createAttemptDirectory(layout.attemptsRoot, "m1-failed-attempt");
    writeFileSync(resolve(attempts, "candles.partial.csv"), "partial-row");
    writeFileSync(resolve(attempts, "chunk-diagnostics.jsonl"), "{\"status\":\"chunk_timeout\"}\n");
    mkdirSync(layout.scanRoot, { recursive: true });
    writeSegment(layout.scanRoot, "eurusd-m1-ok");
    const publishedRoot = resolve(root, "published");
    const promoted = promoteValidatedSegment(layout.scanRoot, "eurusd-m1-ok", publishedRoot);
    expect(promoted.ok).toBe(true);
    if (promoted.ok) {
      expect(readFileSync(resolve(promoted.published, "manifest.json"), "utf8")).toContain("eurusd-m1-ok");
      expect(readFileSync(resolve(promoted.published, "candles.csv"), "utf8")).toContain("time_utc");
    }
    expect(readFileSync(resolve(attempts, "candles.partial.csv"), "utf8")).toBe("partial-row");

    const failedRoot = mkdtempSync(join(tmpdir(), "tradexa-staging-fail-"));
    const failed = stagingPaths(failedRoot, "eurusd-m1-bad");
    mkdirSync(failed.scanRoot, { recursive: true });
    mkdirSync(resolve(failed.scanRoot, "m1-stuck-attempt"), { recursive: true });
    writeFileSync(resolve(failed.scanRoot, "m1-stuck-attempt", "candles.partial.csv"), "do-not-publish");
    const rejected = promoteValidatedSegment(failed.scanRoot, "eurusd-m1-bad", resolve(failedRoot, "published"));
    expect(rejected.ok).toBe(false);
    expect(readFileSync(resolve(failed.scanRoot, "m1-stuck-attempt", "candles.partial.csv"), "utf8")).toBe("do-not-publish");
    const publishedBytes = readFileSync(resolve(publishedRoot, "eurusd-m1-ok", "candles.csv"));
    writeSegment(layout.scanRoot, "eurusd-m1-ok");
    const refused = promoteValidatedSegment(layout.scanRoot, "eurusd-m1-ok", publishedRoot);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.reason).toBe("segment_already_published");
    }
    expect(readFileSync(resolve(publishedRoot, "eurusd-m1-ok", "candles.csv"))).toEqual(publishedBytes);
    expect(existsSync(resolve(layout.scanRoot, "eurusd-m1-ok", "candles.csv"))).toBe(true);
    expect(readHashes()).toEqual(hashesBefore);
    expect(readHashes()).toEqual(HASHES);
  });
});

function ignoringChild(): IsolatedChild {
  return {
    pid: 77,
    kill() {
      return true;
    },
    once() {
      return this;
    },
  };
}

let currentNow = 0;
let releaseReached: (() => void) | undefined;
const reached = new Promise<void>((resolvePromise) => {
  releaseReached = resolvePromise;
});

function clock(start: number): () => number {
  currentNow = start;
  return () => currentNow;
}

function advance(ms: number): void {
  currentNow += ms;
  releaseReached?.();
}

function clockState(): { reached: Promise<void> } {
  return { reached };
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readHashes(): { ledger: string; scheduler: string; nativeSession: string } {
  return {
    ledger: createHash("sha256").update(readFileSync(LEDGER)).digest("hex"),
    scheduler: createHash("sha256").update(readFileSync(SCHEDULER)).digest("hex"),
    nativeSession: createHash("sha256").update(readFileSync(NATIVE_SESSION)).digest("hex"),
  };
}

function writeSegment(scanRoot: string, segmentId: string): void {
  const rows = [Date.UTC(2026, 10, 16, 6, 41, 0), Date.UTC(2026, 10, 16, 6, 42, 0)];
  const lines = [NATIVE_CSV_HEADER];
  for (const time of rows) {
    lines.push(`${stamp(time)},1.1,1.2,1.0,1.1,1`);
  }
  const csv = `${lines.join("\n")}\n`;
  const directory = resolve(scanRoot, segmentId);
  mkdirSync(directory);
  writeFileSync(resolve(directory, "candles.csv"), csv);
  writeFileSync(resolve(directory, "manifest.json"), JSON.stringify({
    segmentId,
    symbol: "EURUSD",
    timeframe: "M1",
    firstCandleMs: rows[0],
    lastCandleMs: rows[1],
    rowCount: 2,
    sha256: createHash("sha256").update(csv).digest("hex"),
  }));
}

function stamp(timeMs: number): string {
  const date = new Date(timeMs);
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getUTCFullYear()}-${part(date.getUTCMonth() + 1)}-${part(date.getUTCDate())} ${part(date.getUTCHours())}:${part(date.getUTCMinutes())}:${part(date.getUTCSeconds())}`;
}
