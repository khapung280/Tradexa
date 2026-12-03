import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { schedulerAttention } from "../src/jforex/demoCollectionSchedule.ts";
import { assessCollectionHealth, collectorLaunchDecision, decideCollectionRecovery } from "../src/jforex/demoCollectionSupervisor.ts";
import {
  appendDemoCandle,
  appendDemoRejection,
  demoRejectionPath,
  describeContinuityStep,
  diagnosticRejectionDraft,
  readDemoCandleStore,
  readDemoRejections,
  type DemoCandleDraft,
} from "../src/jforex/demoCandleStore.ts";
import type { LiveCandle } from "../src/jforex/liveCandles.ts";
import { readOperationalOverview } from "../src/web/operations.ts";

const NOW = Date.UTC(2026, 11, 3, 9, 0, 0);
const HOUR = 3_600_000;
const FOUR = 14_400_000;
const ACCOUNT = "cd".repeat(32);
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-phase2b-"));
  dirs.push(dir);
  return dir;
}

function candle(timeMs: number): LiveCandle {
  return { timeMs, open: 1.1, high: 1.101, low: 1.099, close: 1.1, volume: 1 };
}

function draft(bar: LiveCandle, period: "H1" | "H4" = "H1"): DemoCandleDraft {
  return {
    period,
    timeMs: bar.timeMs,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    origin: period === "H1" ? "on_bar" : "bar_feed",
    accountFingerprint: ACCOUNT,
    acceptedAtMs: NOW,
  };
}

describe("phase 2B rejection log", () => {
  it("appends H1 and H4 rejections without rewriting earlier lines or the candle store", () => {
    const storePath = join(root(), "eurusd-bid.jsonl");
    expect(appendDemoCandle(storePath, draft(candle(NOW))).ok).toBe(true);
    const candleHash = createHash("sha256").update(readFileSync(storePath)).digest("hex");
    expect(appendDemoRejection(storePath, {
      timeframe: "H1",
      timeMs: NOW,
      origin: "on_bar",
      reason: "duplicate_open",
      recordedAtMs: NOW,
      callbackAtMs: NOW + 1000,
      runId: "20261203T0845Z",
      epochId: `e-${NOW}`,
    }).ok).toBe(true);
    const first = readFileSync(demoRejectionPath(storePath), "utf8");
    expect(appendDemoRejection(storePath, {
      timeframe: "H4",
      timeMs: NOW,
      origin: "on_bar",
      reason: "on_bar_not_strategy_origin",
      recordedAtMs: NOW + 2000,
      callbackAtMs: NOW + 2500,
      runId: "20261203T0845Z",
      epochId: `e-${NOW}`,
    }).ok).toBe(true);
    const text = readFileSync(demoRejectionPath(storePath), "utf8");
    expect(text.startsWith(first)).toBe(true);
    const read = readDemoRejections(storePath);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.records.map((record) => record.timeframe)).toEqual(["H1", "H4"]);
    expect(read.records[0]?.reason).toBe("duplicate_open");
    expect(read.records[1]?.reason).toBe("on_bar_not_strategy_origin");
    expect(read.records[0]?.recordedAtUtc).toBe(new Date(NOW).toISOString());
    expect(read.records[0]?.callbackAtMs).toBe(NOW + 1000);
    expect(read.records[0]?.runId).toBe("20261203T0845Z");
    expect(createHash("sha256").update(readFileSync(storePath)).digest("hex")).toBe(candleHash);
  });

  it("keeps a missing rejection log distinct from an empty one and refuses malformed or secret records", () => {
    const storePath = join(root(), "eurusd-bid.jsonl");
    expect(readDemoRejections(storePath)).toEqual({ status: "missing" });
    writeFileSync(demoRejectionPath(storePath), "");
    expect(readDemoRejections(storePath)).toEqual({ status: "ok", records: [] });
    const malformed = join(root(), "other.jsonl");
    writeFileSync(demoRejectionPath(malformed), "{not-json\n");
    expect(readDemoRejections(malformed)).toEqual({ status: "corrupt", reason: "rejection_not_json" });
    expect(appendDemoRejection(malformed, {
      timeframe: "H1",
      timeMs: NOW,
      origin: "on_bar",
      reason: "duplicate_open",
      recordedAtMs: NOW,
    })).toEqual({ ok: false, reason: "rejection_not_json" });
    expect(readFileSync(demoRejectionPath(malformed), "utf8")).toBe("{not-json\n");
    const secret = join(root(), "secret.jsonl");
    expect(appendDemoRejection(secret, {
      timeframe: "H1",
      timeMs: NOW,
      origin: "on_bar",
      reason: "duplicate_open",
      recordedAtMs: NOW,
      runId: "password=hidden",
    }).ok).toBe(false);
    expect(readDemoRejections(secret).status).toBe("missing");
  });

  it("does not invent a diagnostic rejection when the callback time is missing", () => {
    expect(diagnosticRejectionDraft({
      timeframe: "H1",
      reason: "H1_forming_bar",
      openMs: undefined,
      callbackAtMs: NOW,
      recordedAtMs: NOW,
    })).toBeNull();
    expect(diagnosticRejectionDraft({
      timeframe: "H4",
      reason: "h4_on_bar_not_strategy_origin",
      openMs: NOW,
      callbackAtMs: NOW + 5,
      recordedAtMs: NOW,
    })).toMatchObject({
      timeframe: "H4",
      timeMs: NOW,
      origin: "on_bar",
      reason: "h4_on_bar_not_strategy_origin",
      callbackAtMs: NOW + 5,
    });
  });

  it("still reads an older rejection line that has no callback or run fields", () => {
    const storePath = join(root(), "legacy.jsonl");
    writeFileSync(demoRejectionPath(storePath), `${JSON.stringify({
      v: 1,
      timeframe: "H1",
      timeMs: NOW,
      origin: "on_bar",
      reason: "forming_bar",
      recordedAtMs: NOW,
    })}\n`);
    const read = readDemoRejections(storePath);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.records[0]?.reason).toBe("forming_bar");
    expect(read.records[0]?.callbackAtMs).toBeNull();
    expect(read.records[0]?.recordedAtUtc).toBe(new Date(NOW).toISOString());
  });
});

describe("phase 2B continuity", () => {
  it("reports an H1 gap without inventing the missing candle", () => {
    const step = describeContinuityStep(NOW, NOW + 2 * HOUR, "H1");
    expect(step).toMatchObject({
      timeframe: "H1",
      previousOpenMs: NOW,
      expectedNextOpenMs: NOW + HOUR,
      actualOpenMs: NOW + 2 * HOUR,
      gapMs: HOUR,
      step: "gap",
      reason: "h1_continuity_gap",
      newEpochId: `e-${NOW + 2 * HOUR}`,
    });
    expect(step).not.toHaveProperty("open");
  });

  it("reports an H4 gap and a duplicate without bridging either", () => {
    expect(describeContinuityStep(NOW, NOW + 2 * FOUR, "H4")).toMatchObject({
      expectedNextOpenMs: NOW + FOUR,
      actualOpenMs: NOW + 2 * FOUR,
      gapMs: FOUR,
      reason: "h4_continuity_gap",
      newEpochId: `e-${NOW + 2 * FOUR}`,
    });
    expect(describeContinuityStep(NOW, NOW, "H1")).toMatchObject({
      step: "duplicate",
      reason: "h1_duplicate_open",
      newEpochId: null,
      gapMs: -HOUR,
    });
  });

  it("rejects a duplicate candle and an invalid origin without changing accepted rows", () => {
    const storePath = join(root(), "candles.jsonl");
    expect(appendDemoCandle(storePath, draft(candle(NOW))).ok).toBe(true);
    const before = readFileSync(storePath, "utf8");
    expect(appendDemoCandle(storePath, draft(candle(NOW)))).toEqual({ ok: true, duplicate: true });
    expect(appendDemoCandle(storePath, { ...draft(candle(NOW + HOUR)), origin: "history_backfill" })).toEqual({ ok: false, reason: "forbidden_origin" });
    expect(readFileSync(storePath, "utf8")).toBe(before);
    const stored = readDemoCandleStore(storePath);
    expect(stored.status).toBe("ok");
    if (stored.status === "ok") expect(stored.records).toHaveLength(1);
  });
});

describe("phase 2B collector health and supervisor decisions", () => {
  it("does not treat a Java process as healthy and names stale, disconnected, and continuity states", () => {
    expect(assessCollectionHealth({
      collectorProcess: "stopped",
      brokerProcess: "alive",
      loggedConnection: "connected",
      heartbeatAgeMs: 1_000,
      latestExitReason: null,
      sessionAccepted: true,
    })).toBe("DISCONNECTED");
    expect(assessCollectionHealth({
      collectorProcess: "alive",
      brokerProcess: "alive",
      loggedConnection: "connected",
      heartbeatAgeMs: 120_000,
      latestExitReason: null,
      sessionAccepted: true,
    })).toBe("STALE_HEARTBEAT");
    expect(assessCollectionHealth({
      collectorProcess: "stopped",
      brokerProcess: "alive",
      loggedConnection: null,
      heartbeatAgeMs: null,
      latestExitReason: "h1_continuity_failure",
      sessionAccepted: null,
    })).toBe("CONTINUITY_FAILURE");
    expect(assessCollectionHealth({
      collectorProcess: "unknown",
      brokerProcess: "alive",
      loggedConnection: "connected",
      heartbeatAgeMs: 1_000,
      latestExitReason: null,
      sessionAccepted: true,
    })).toBe("DATA_UNAVAILABLE");
    expect(assessCollectionHealth({
      collectorProcess: "alive",
      brokerProcess: "alive",
      loggedConnection: "connected",
      heartbeatAgeMs: 1_000,
      latestExitReason: null,
      sessionAccepted: true,
    })).toBe("COLLECTING");
    expect(assessCollectionHealth({
      collectorProcess: "alive",
      brokerProcess: "alive",
      loggedConnection: "connected",
      heartbeatAgeMs: 1_000,
      latestExitReason: null,
      sessionAccepted: false,
    })).toBe("CONNECTED");
  });

  it("refuses a second collector, an uncertain Java process, an unknown probe, and a hold", () => {
    const node = { pid: 28980, command: "node scripts/demo-collection-20261130.ts" };
    const java = { pid: 23680, command: "java com.tradexa.jforexdemo.DemoAdapterMain" };
    const unrelated = { pid: 42, command: "java -jar other.jar" };
    expect(collectorLaunchDecision({ holdActive: false, sightings: [node, java], selfPid: 1 }).launch).toBe(false);
    expect(collectorLaunchDecision({ holdActive: false, sightings: [java], selfPid: 1 })).toEqual({ launch: false, reason: "collector_ownership_uncertain" });
    expect(collectorLaunchDecision({ holdActive: false, sightings: "unknown", selfPid: 1 })).toEqual({ launch: false, reason: "collector_probe_unverified" });
    expect(collectorLaunchDecision({ holdActive: true, sightings: [], selfPid: 1 })).toEqual({ launch: false, reason: "supervisor_hold_active" });
    expect(collectorLaunchDecision({ holdActive: false, sightings: [unrelated], selfPid: 1 })).toEqual({ launch: true, reason: "clear" });
    expect(schedulerAttention("collector_ownership_uncertain")).toMatchObject({ hold: false, notify: false, exitCode: 0 });
    expect(decideCollectionRecovery("collector_ownership_uncertain").action).toBe("stop");
    expect(decideCollectionRecovery("supervisor_hold_active").action).toBe("stop");
  });
});

describe("phase 2B dashboard separation", () => {
  it("keeps accepted candles and rejected callbacks apart and does not count a missing log as zero", async () => {
    const directory = root();
    const storePath = join(directory, "candles.jsonl");
    expect(appendDemoCandle(storePath, draft(candle(NOW))).ok).toBe(true);
    expect(appendDemoCandle(storePath, draft(candle(NOW + 2 * HOUR))).ok).toBe(true);
    const hash = createHash("sha256").update(readFileSync(storePath)).digest("hex");
    const missing = await readOperationalOverview({
      nowMs: NOW + 3 * HOUR,
      storePath,
      outputRoot: join(directory, "runs"),
      collectors: () => [],
      task: () => ({ registered: true, state: "ready", statusText: null }),
    });
    expect(missing.collection.rejectionLog).toMatchObject({ status: "missing", count: null, latest: null });
    expect(missing.collection.h1.rejectedCount).toBeNull();
    expect(missing.collection.activity.every((item) => item.status === "accepted")).toBe(true);
    expect(missing.collection.continuity?.h1.latestGap?.reason).toBe("h1_continuity_gap");
    expect(missing.collection.h1.accepted).toBe(1);
    expect(missing.collection.h1.stored).toBe(2);
    expect(missing.system.collectionHealth).toBe("DISCONNECTED");
    expect(appendDemoRejection(storePath, {
      timeframe: "H1",
      timeMs: NOW + HOUR,
      origin: "history_backfill",
      reason: "forbidden_origin",
      recordedAtMs: NOW + 3 * HOUR,
    }).ok).toBe(true);
    const present = await readOperationalOverview({
      nowMs: NOW + 3 * HOUR,
      storePath,
      outputRoot: join(directory, "runs"),
      collectors: () => [{ pid: 28980, command: "node scripts/demo-collection-20261130.ts" }, { pid: 23680, command: "java com.tradexa.jforexdemo.DemoAdapterMain" }],
      task: () => ({ registered: true, state: "ready", statusText: null }),
    });
    expect(present.collection.activity.filter((item) => item.status === "accepted")).toHaveLength(2);
    expect(present.collection.activity.filter((item) => item.status === "rejected")).toEqual([
      expect.objectContaining({ reason: "forbidden_origin", timeframe: "H1" }),
    ]);
    expect(present.collection.rejectionLog.status).toBe("ok");
    expect(present.collection.rejectionLog.count).toBe(1);
    expect(createHash("sha256").update(readFileSync(storePath)).digest("hex")).toBe(hash);
    expect(present.ordersEnabled).toBe(false);
    expect(present.liveTradingEnabled).toBe(false);
    expect(present.executionAvailable).toBe(false);
  });
});
