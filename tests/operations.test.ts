import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendDemoCandle, type DemoCandleDraft } from "../src/jforex/demoCandleStore.ts";
import { readDemoCandleStore } from "../src/jforex/demoCandleStore.ts";
import { readDemoSignalPanel } from "../src/jforex/demoSignalPanel.ts";
import type { LiveCandle } from "../src/jforex/liveCandles.ts";
import { handleDashboardRequest } from "../src/web/api.ts";
import { readOperationalOverview } from "../src/web/operations.ts";

const NOW = Date.UTC(2026, 11, 3, 8, 0, 0);
const HOUR = 3_600_000;
const ACCOUNT = "ab".repeat(32);
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-ops-"));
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

describe("operations overview", () => {
  it("counts only the active epoch and does not treat a ready task as a running supervisor", async () => {
    const directory = root();
    const storePath = join(directory, "candles.jsonl");
    expect(appendDemoCandle(storePath, draft(candle(NOW))).ok).toBe(true);
    expect(appendDemoCandle(storePath, draft(candle(NOW + HOUR))).ok).toBe(true);
    expect(appendDemoCandle(storePath, draft(candle(NOW + 5 * HOUR))).ok).toBe(true);
    const view = await readOperationalOverview({
      nowMs: NOW + 6 * HOUR,
      storePath,
      outputRoot: join(directory, "runs"),
      collectors: () => [],
      task: () => ({ registered: true, state: "ready", statusText: "ready" }),
    });
    expect(view.collection.storedRecords).toBe(3);
    expect(view.collection.h1.stored).toBe(3);
    expect(view.collection.h1.accepted).toBe(1);
    expect(view.collection.h1.archived).toBe(2);
    expect(view.collection.h1.epochCount).toBe(2);
    expect(view.collection.h1.storedProgressPercent).toBe(1.5);
    expect(view.collection.h1.progressPercent).toBe(0.5);
    expect(view.collection.h1.progressPercent).toBe(Number(((view.collection.h1.accepted! / 200) * 100).toFixed(1)));
    expect(view.collection.h1.accepted! + view.collection.h1.archived!).toBe(view.collection.h1.stored);
    expect(view.collection.h1.progressPercent).not.toBe(view.collection.h1.storedProgressPercent);
    expect(view.collection.h4.stored).toBe(0);
    expect(view.collection.h4.accepted).toBe(0);
    expect(view.collection.h4.archived).toBe(0);
    expect(view.collection.h4.epochCount).toBe(0);
    const acceptedIds = view.collection.activity.filter((item) => item.status === "accepted").map((item) => item.id);
    expect(new Set(acceptedIds).size).toBe(acceptedIds.length);
    expect(view.collection.activity[0]?.timeframe).toBe("H1");
    expect(view.collection.activity[0]?.totalStoredAfter).toBe(3);
    expect(view.collection.activity.some((item) => item.epochId !== view.collection.h1.epochId)).toBe(true);
    const again = await readOperationalOverview({
      nowMs: NOW + 6 * HOUR,
      storePath,
      outputRoot: join(directory, "runs"),
      collectors: () => [],
      task: () => ({ registered: true, state: "ready", statusText: "ready" }),
    });
    expect(again.collection.activity.map((item) => item.id)).toEqual(view.collection.activity.map((item) => item.id));
    expect(view.collection.h1.required).toBe(200);
    expect(view.system.supervisorTask.state).toBe("ready");
    expect(view.system.supervisorProcess).toBe("stopped");
    expect(view.system.collectorProcess).toBe("stopped");
    expect(view.system.demoConnection).toBe("stopped");
    expect(view.system.collectorRunId).toBeNull();
    expect(view.signal.candidate).toBeNull();
    expect(view.strategies.rows.every((row) => row.evaluationStatus === "not_evaluated")).toBe(true);
    expect(view.ordersEnabled).toBe(false);
    expect(view.orderAuthorized).toBe(false);
    expect(view.executionAvailable).toBe(false);
    expect(view.manualDemoExecutionEnabled).toBe(false);
    expect(view.liveTradingEnabled).toBe(false);
    expect(view.market.live.classification).toBe("UNAVAILABLE");
    expect(view.market.recordedSnapshot.classification).toBe("STALE_RECORDED_SNAPSHOT");
  });

  it("serves a read-only operations response and refuses writes", async () => {
    const directory = root();
    const storePath = join(directory, "candles.jsonl");
    expect(appendDemoCandle(storePath, draft(candle(NOW))).ok).toBe(true);
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/operations",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW + HOUR,
      token: null,
      demoCandleStorePath: storePath,
      operationsOutputRoot: join(directory, "runs"),
      operationsCollectors: () => [{ pid: 10, command: "node scripts/demo-collection-20261130.ts" }],
      operationsTask: () => ({ registered: true, state: "ready", statusText: "ready" }),
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { system: { collectorProcess: string; supervisorProcess: string; demoConnection: string }; collection: { h1: { accepted: number } } };
    expect(body.system.collectorProcess).toBe("alive");
    expect(body.system.supervisorProcess).toBe("stopped");
    expect(body.system.demoConnection).not.toBe("connected");
    expect(body.collection.h1.accepted).toBe(1);
    const refused = await handleDashboardRequest({
      method: "POST",
      path: "/api/operations",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(refused.status).toBe(405);
    expect(refused.body).toContain("\"orderAuthorized\":false");
    expect(refused.body).toContain("\"liveTradingEnabled\":false");
  });

  it("adds one activity row when a new H1 or H4 candle is persisted", async () => {
    const directory = root();
    const storePath = join(directory, "candles.jsonl");
    const quiet = {
      nowMs: NOW + 8 * HOUR,
      storePath,
      outputRoot: join(directory, "runs"),
      collectors: () => [] as { pid: number; command: string }[],
      task: () => ({ registered: false, state: "not_registered" as const, statusText: null }),
    };
    expect(appendDemoCandle(storePath, draft(candle(NOW))).ok).toBe(true);
    const before = await readOperationalOverview(quiet);
    expect(appendDemoCandle(storePath, draft(candle(NOW + HOUR))).ok).toBe(true);
    const afterH1 = await readOperationalOverview(quiet);
    expect(afterH1.collection.h1.stored).toBe((before.collection.h1.stored ?? 0) + 1);
    expect(afterH1.collection.activity.filter((item) => item.status === "accepted")).toHaveLength(before.collection.activity.length + 1);
    expect(afterH1.collection.activity[0]?.timeframe).toBe("H1");
    expect(afterH1.collection.activity[0]?.status).toBe("accepted");
    expect(afterH1.collection.activity[0]?.totalStoredAfter).toBe(afterH1.collection.h1.stored);
    expect(appendDemoCandle(storePath, { ...draft(candle(NOW + 2 * HOUR), "H4"), acceptedAtMs: NOW + 3 * HOUR }).ok).toBe(true);
    const afterH4 = await readOperationalOverview(quiet);
    expect(afterH4.collection.h4.stored).toBe(1);
    expect(afterH4.collection.h4.accepted).toBe(1);
    expect(afterH4.collection.activity[0]?.timeframe).toBe("H4");
    expect(afterH4.collection.activity[0]?.totalStoredAfter).toBe(1);
    expect(afterH4.collection.h1.accepted).toBe(afterH1.collection.h1.accepted);
    expect(new Set(afterH4.collection.activity.map((item) => item.id)).size).toBe(afterH4.collection.activity.length);
  });

  it("does not count a duplicated or malformed candle record", async () => {
    const directory = root();
    const duplicatePath = join(directory, "duplicate.jsonl");
    expect(appendDemoCandle(duplicatePath, draft(candle(NOW))).ok).toBe(true);
    appendFileSync(duplicatePath, readFileSync(duplicatePath));
    const duplicate = await readOperationalOverview({
      nowMs: NOW + HOUR,
      storePath: duplicatePath,
      outputRoot: join(directory, "runs"),
      collectors: () => [],
      task: () => ({ registered: false, state: "not_registered", statusText: null }),
    });
    expect(duplicate.collection.storeStatus).not.toBe("ok");
    expect(duplicate.collection.h1.stored).toBeNull();
    expect(duplicate.collection.h1.accepted).toBeNull();

    const malformedPath = join(directory, "malformed.jsonl");
    writeFileSync(malformedPath, "{not-json\n");
    const malformed = await readOperationalOverview({
      nowMs: NOW + HOUR,
      storePath: malformedPath,
      outputRoot: join(directory, "runs"),
      collectors: () => [],
      task: () => ({ registered: false, state: "not_registered", statusText: null }),
    });
    expect(malformed.collection.h1.stored).toBeNull();
    expect(malformed.collection.h4.stored).toBeNull();
    expect(malformed.collection.h1.inventoryStatus).toBe("unavailable");
  });

  it("matches the live DEMO store without changing it", async () => {
    const storePath = "output/demo-signal-candles/eurusd-bid.jsonl";
    const before = createHash("sha256").update(readFileSync(storePath)).digest("hex");
    const nowMs = Date.now();
    const view = await readOperationalOverview({ nowMs, storePath });
    expect(createHash("sha256").update(readFileSync(storePath)).digest("hex")).toBe(before);
    const stored = readDemoCandleStore(storePath);
    expect(stored.status).toBe("ok");
    if (stored.status !== "ok") {
      return;
    }
    const h1 = stored.records.filter((record) => record.period === "H1");
    const h4 = stored.records.filter((record) => record.period === "H4");
    expect(new Set(h1.map((record) => record.timeMs)).size).toBe(h1.length);
    expect(new Set(h4.map((record) => record.timeMs)).size).toBe(h4.length);
    expect(view.collection.h1.stored).toBe(h1.length);
    expect(view.collection.h4.stored).toBe(h4.length);
    expect(view.collection.h1.accepted).toBe(readDemoSignalPanel(storePath, nowMs).h1AcceptedCount);
    expect(view.collection.h4.accepted).toBe(readDemoSignalPanel(storePath, nowMs).h4AcceptedCount);
    expect((view.collection.h1.archived ?? 0) + (view.collection.h1.accepted ?? 0)).toBe(h1.length);
    expect((view.collection.h4.archived ?? 0) + (view.collection.h4.accepted ?? 0)).toBe(h4.length);
    expect(view.collection.h1.epochCount).toBe(new Set(h1.map((record) => record.epochId)).size);
    expect(view.collection.h4.epochCount).toBe(new Set(h4.map((record) => record.epochId)).size);
    expect(view.safety.liveTradingEnabled).toBe(false);
    expect(view.safety.executionAvailable).toBe(false);
    expect(view.ordersEnabled).toBe(false);
    if (view.collection.rejectionLog.status !== "ok") {
      expect(view.collection.rejectionLog.count).toBeNull();
    }
    expect(view.signal.candidate === null || view.signal.candidate.direction === "BUY" || view.signal.candidate.direction === "SELL").toBe(true);
    expect(view.collection.h1.progressPercent).toBe(Number((((view.collection.h1.accepted ?? 0) / 200) * 100).toFixed(1)));
    expect(view.collection.h4.progressPercent).toBe(Number((((view.collection.h4.accepted ?? 0) / 200) * 100).toFixed(1)));
  });

  it("labels browser warmup with the active epoch rather than the stored total", () => {
    const source = readFileSync("src/web/public/app.js", "utf8");
    const card = source.slice(source.indexOf("function collectionCard"), source.indexOf("function continuityText"));
    expect(card).toContain("Active Epoch Progress: ${row.accepted} / ${row.required}");
    expect(card).toContain("Total Stored: ${row.stored}");
    expect(card).toContain("Archived: ${row.archived}");
    expect(card).toContain("row.progressPercent");
    expect(card).not.toContain("${row.stored} / ${row.required}");
  });
});
