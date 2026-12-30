import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { listStrategies } from "../src/backtest/strategies.ts";
import {
  activeDemoSeries,
  appendDemoCandle,
  custodyAcceptsClosedBar,
  demoStorePathAllowed,
  readDemoCandleStore,
  type DemoCandleDraft,
} from "../src/jforex/demoCandleStore.ts";
import { createJforexDemoClient, type AdapterProcess } from "../src/jforex/demoClient.ts";
import { classifyStrategyDecisions, evaluateClosedCandleStrategies, validateClosedBarStructure, type LiveCandle } from "../src/jforex/liveCandles.ts";
import { createSessionLedger } from "../src/jforex/sessionObservation.ts";
import { strategyEvidence } from "./jforex-readiness-fixture.ts";

const HOUR = 3_600_000;
const FOUR_HOURS = 14_400_000;
const NOW = Date.UTC(2026, 10, 23, 12, 0, 0);
const ACCOUNT_A = "ab".repeat(32);
const ACCOUNT_B = "cd".repeat(32);
const ENABLED = {
  TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
  TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
  JFOREX_DEMO_USERNAME: "demo-user",
  JFOREX_DEMO_PASSWORD: "demo-secret",
};

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempFile(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-demo-candles-"));
  tempDirs.push(dir);
  return join(dir, name);
}

function candle(timeMs: number, close = 1.1): LiveCandle {
  return { timeMs, open: close, high: close + 0.001, low: close - 0.001, close, volume: 10 };
}

function flatSeries(start: number, count: number, duration: number): LiveCandle[] {
  return Array.from({ length: count }, (_, index) => ({
    timeMs: start + index * duration,
    open: 1.1,
    high: 1.2,
    low: 1.0,
    close: 1.1,
    volume: 1,
  }));
}

function message(timeframe: "H1" | "H4", bar: LiveCandle, origin: string): Record<string, unknown> {
  return {
    instrument: "EURUSD",
    offerSide: "BID",
    origin,
    timeframe,
    timeMs: bar.timeMs,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  };
}

function draft(period: "H1" | "H4", bar: LiveCandle, fingerprint: string, origin: "on_bar" | "bar_feed" = "on_bar"): DemoCandleDraft {
  return {
    period,
    timeMs: bar.timeMs,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    origin,
    accountFingerprint: fingerprint,
    acceptedAtMs: NOW,
  };
}

function harness() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const exits: Array<(code: number | null) => void> = [];
  const process: AdapterProcess = {
    stdin,
    stdout,
    stderr,
    kill() {
      for (const listener of exits) {
        listener(0);
      }
    },
    onExit(listener) {
      exits.push(listener);
    },
  };
  return {
    process,
    write(payload: Record<string, unknown>) {
      stdout.write(`${JSON.stringify(payload)}\n`);
    },
  };
}

async function connect(storePath: string) {
  const io = harness();
  const client = createJforexDemoClient({
    env: ENABLED,
    spawnProcess: () => io.process,
    now: () => NOW,
    requestTimeoutMs: 200,
    demoCandleStorePath: storePath,
  });
  const starting = client.start();
  const request = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("start_request_not_sent")), 1000);
    io.process.stdin.once("data", (chunk: Buffer | string) => {
      clearTimeout(timer);
      resolve(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : chunk);
    });
  });
  const parsed: unknown = JSON.parse(request);
  const requestId = parsed !== null && typeof parsed === "object" && "id" in parsed && typeof parsed.id === "string" ? parsed.id : "";
  io.write({ v: 1, kind: "event", eventId: `status-${storePath.length}`, name: "status", connection: "connected", code: "connected", accountType: "DEMO", global: false });
  io.write({ v: 1, kind: "response", id: requestId, ok: true, code: "connected", connection: "connected" });
  const started = await starting;
  if (!started.ok) {
    throw new Error(started.code);
  }
  return { io, client };
}

function accountEvent(eventId: string, fingerprint: string) {
  return {
    v: 1,
    kind: "event",
    eventId,
    name: "account",
    equity: 10_000,
    observedAt: NOW,
    observationSource: "account_callback",
    observationSequence: 1,
    accountType: "DEMO",
    global: false,
    currency: "USD",
    accountIdStatus: "available",
    accountIdFingerprint: fingerprint,
  };
}

describe("DEMO-only signal series", () => {
  it("does not let history_backfill change a strategy decision or the custody predicate", () => {
    const sell = strategyEvidence(NOW, "sell_candidate");
    const ledger = createSessionLedger();
    ledger.activate();
    for (const bar of sell.hourlyBars) {
      expect(ledger.recordClosedBar(message("H1", bar, "on_bar"), NOW)).toBe("accepted");
    }
    for (const bar of sell.fourHourBars) {
      expect(ledger.recordClosedBar(message("H4", bar, "bar_feed"), NOW)).toBe("accepted");
    }
    const before = ledger.evaluate(NOW);
    expect(before.verdict).toBe("SELL CANDIDATE");
    const hourlyCount = ledger.counts().hourly;
    const fourCount = ledger.counts().fourHour;
    expect(ledger.recordClosedBar(message("H1", candle(NOW - HOUR, 9), "history_backfill"), NOW)).toBe("wrong_origin");
    expect(ledger.recordBackfillBar(message("H1", candle(NOW - 400 * HOUR, 9), "history_backfill"), NOW)).toBe("quarantined");
    expect(ledger.recordClosedBar(message("H1", candle(NOW - HOUR, 9), "historical_file"), NOW)).toBe("wrong_origin");
    expect(ledger.recordClosedBar(message("H4", candle(NOW - FOUR_HOURS, 9), "fixture"), NOW)).toBe("wrong_origin");
    const after = ledger.evaluate(NOW);
    expect(after.verdict).toBe(before.verdict);
    expect(after.decisions).toEqual(before.decisions);
    expect(ledger.counts()).toMatchObject({ hourly: hourlyCount, fourHour: fourCount });
    expect(custodyAcceptsClosedBar("history_backfill", "quarantined", "H1")).toBe(false);
    expect(custodyAcceptsClosedBar("history_backfill", "accepted", "H1")).toBe(false);
    expect(custodyAcceptsClosedBar("historical_file", "accepted", "H4")).toBe(false);
    expect(custodyAcceptsClosedBar("on_bar", "accepted", "H1")).toBe(true);
    expect(custodyAcceptsClosedBar("on_bar", "accepted", "H4")).toBe(false);
    expect(custodyAcceptsClosedBar("bar_feed", "accepted", "H4")).toBe(true);
    expect(custodyAcceptsClosedBar("bar_feed", "accepted", "H1")).toBe(false);
  });

  it("routes H4 listener bars into the H4 series and counts one open once", () => {
    const ledger = createSessionLedger();
    ledger.activate();
    const h4 = candle(NOW - FOUR_HOURS, 1.2);
    const h1 = candle(NOW - HOUR, 1.2);
    expect(ledger.recordClosedBar(message("H1", h1, "bar_feed"), NOW)).toBe("wrong_origin");
    expect(ledger.recordClosedBar(message("H4", h4, "on_bar"), NOW)).toBe("wrong_origin");
    expect(ledger.recordClosedBar(message("H4", h4, "bar_feed"), NOW)).toBe("accepted");
    expect(ledger.recordClosedBar(message("H4", h4, "on_bar"), NOW)).toBe("wrong_origin");
    expect(ledger.recordClosedBar(message("H4", h4, "bar_feed"), NOW)).toBe("duplicate_bar");
    expect(ledger.counts()).toMatchObject({ hourly: 0, fourHour: 1, fourHourTimeMs: h4.timeMs });
    expect(ledger.originCounts()).toEqual({ onBar: 0, barFeed: 1, backfill: 0 });
  });

  it("keeps accepted DEMO candles across a new read and rejects another account", () => {
    const path = tempFile("demo-candles.jsonl");
    const first = candle(NOW - 2 * HOUR);
    const second = candle(NOW - HOUR);
    expect(appendDemoCandle(path, draft("H1", first, ACCOUNT_A)).ok).toBe(true);
    expect(appendDemoCandle(path, draft("H4", candle(NOW - FOUR_HOURS), ACCOUNT_A, "bar_feed")).ok).toBe(true);
    expect(appendDemoCandle(path, draft("H1", second, ACCOUNT_A)).ok).toBe(true);
    const reread = readDemoCandleStore(path);
    expect(reread.status).toBe("ok");
    if (reread.status !== "ok") {
      return;
    }
    expect(reread.records).toHaveLength(3);
    expect(reread.records.every((record) => record.environment === "DEMO" && record.offerSide === "BID" && record.acceptance === "accepted")).toBe(true);
    const restored = activeDemoSeries(reread.records, ACCOUNT_A);
    expect(restored.status).toBe("ok");
    if (restored.status !== "ok") {
      return;
    }
    expect(restored.hourly.map((item) => item.timeMs)).toEqual([first.timeMs, second.timeMs]);
    expect(restored.fourHour).toHaveLength(1);
    const other = activeDemoSeries(reread.records, ACCOUNT_B);
    expect(other.status).toBe("ok");
    if (other.status === "ok") {
      expect(other.hourly).toEqual([]);
      expect(other.fourHour).toEqual([]);
      expect(other.ignoredOtherFingerprints).toBe(3);
    }
    expect(appendDemoCandle(path, draft("H1", candle(NOW - 3 * HOUR), "not-a-fingerprint")).ok).toBe(false);
    expect(readDemoCandleStore(path).status).toBe("ok");
  });

  it("reloads the same account after a new client and leaves the other account empty", async () => {
    const path = tempFile("session-candles.jsonl");
    const first = await connect(path);
    first.io.write(accountEvent("acct-a", ACCOUNT_A));
    first.io.write({ v: 1, kind: "event", eventId: "h1-a", name: "closed_bar", ...message("H1", candle(NOW - 2 * HOUR), "on_bar"), receivedAt: NOW });
    first.io.write({ v: 1, kind: "event", eventId: "h1-b", name: "closed_bar", ...message("H1", candle(NOW - HOUR), "on_bar"), receivedAt: NOW });
    expect(first.client.observedBars().hourly).toBe(2);

    const second = await connect(path);
    second.io.write(accountEvent("acct-a2", ACCOUNT_A));
    expect(second.client.observedBars().hourly).toBe(2);
    expect(second.client.observedBars().hourlyTimeMs).toBe(NOW - HOUR);

    const third = await connect(path);
    third.io.write(accountEvent("acct-b", ACCOUNT_B));
    expect(third.client.observedBars().hourly).toBe(0);
    const stored = readDemoCandleStore(path);
    expect(stored.status === "ok" && stored.records.every((record) => record.accountFingerprint === ACCOUNT_A)).toBe(true);
  });

  it("fails closed on a corrupt store and does not rewrite it", () => {
    const path = tempFile("corrupt.jsonl");
    expect(appendDemoCandle(path, draft("H1", candle(NOW - 2 * HOUR), ACCOUNT_A)).ok).toBe(true);
    const intact = readFileSync(path, "utf8");
    writeFileSync(path, `${intact}{"v":1`);
    expect(readDemoCandleStore(path)).toEqual({ status: "corrupt", reason: "store_incomplete_line" });
    expect(appendDemoCandle(path, draft("H1", candle(NOW - HOUR), ACCOUNT_A))).toEqual({ ok: false, reason: "store_incomplete_line" });
    expect(readFileSync(path, "utf8")).toBe(`${intact}{"v":1`);
  });

  it("rejects a contaminated origin without importing it", () => {
    const path = tempFile("contaminated.jsonl");
    writeFileSync(path, `${JSON.stringify({
      v: 1,
      environment: "DEMO",
      instrument: "EURUSD",
      period: "H1",
      offerSide: "BID",
      timeMs: NOW - HOUR,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.1,
      volume: 1,
      origin: "history_backfill",
      accountFingerprint: ACCOUNT_A,
      acceptance: "accepted",
      continuity: "epoch_start",
      epochId: `e-${NOW - HOUR}`,
      acceptedAtMs: NOW,
    })}\n`);
    expect(readDemoCandleStore(path).status).toBe("corrupt");
    expect(appendDemoCandle(path, { ...draft("H1", candle(NOW - HOUR), ACCOUNT_A), origin: "history_backfill" as "on_bar" })).toEqual({ ok: false, reason: "forbidden_origin" });
  });

  it("starts a new epoch after an unexpected gap and keeps the weekend continuous", () => {
    const ledger = createSessionLedger();
    ledger.activate();
    const start = NOW - 210 * HOUR;
    for (let index = 0; index < 200; index += 1) {
      expect(ledger.recordClosedBar(message("H1", candle(start + index * HOUR), "on_bar"), NOW)).toBe("accepted");
    }
    expect(ledger.counts().hourly).toBe(200);
    const gapOpen = start + 202 * HOUR;
    expect(ledger.recordClosedBar(message("H1", candle(gapOpen), "on_bar"), NOW)).toBe("accepted");
    expect(ledger.counts()).toMatchObject({ hourly: 1, hourlyTimeMs: gapOpen });
    expect(ledger.evaluate(NOW)).toMatchObject({ verdict: "NO VALID SIGNAL", reason: "insufficient_history" });

    const weekend = createSessionLedger();
    weekend.activate();
    const friday = Date.UTC(2026, 10, 20, 21, 0, 0);
    const sunday = Date.UTC(2026, 10, 22, 22, 0, 0);
    expect(weekend.recordClosedBar(message("H1", candle(friday), "on_bar"), NOW)).toBe("accepted");
    expect(weekend.recordClosedBar(message("H1", candle(sunday), "on_bar"), NOW)).toBe("accepted");
    expect(weekend.counts().hourly).toBe(2);
    expect(weekend.evaluate(NOW).reason).toBe("insufficient_history");
  });

  it("treats 199 H4 bars as insufficient and 200 flat bars as data-complete without a signal", () => {
    const h4Start = NOW - 200 * FOUR_HOURS;
    const h1Start = NOW - 200 * HOUR;
    expect(validateClosedBarStructure(flatSeries(h4Start, 199, FOUR_HOURS), FOUR_HOURS, NOW).status).toBe("insufficient_history");
    const hourly = flatSeries(h1Start, 200, HOUR);
    const fourHour = flatSeries(h4Start, 200, FOUR_HOURS);
    expect(validateClosedBarStructure(fourHour, FOUR_HOURS, NOW).status).toBe("valid");
    const evaluated = evaluateClosedCandleStrategies({ hourly, fourHour, nowMs: NOW });
    expect(evaluated.hourlyStatus).toBe("valid");
    expect(evaluated.fourHourStatus).toBe("valid");
    expect(evaluated.verdict).toBe("NO VALID SIGNAL");
  });

  it("keeps the five strategy rules and the consensus conditions", () => {
    const strategies = listStrategies();
    expect(strategies.map((strategy) => strategy.id)).toEqual(["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"]);
    expect(strategies.find((strategy) => strategy.id === "RSI")?.rules).toContain("30");
    expect(strategies.find((strategy) => strategy.id === "RSI")?.rules).toContain("70");
    expect(strategies.find((strategy) => strategy.id === "MACD")?.name).toContain("12/26/9");
    expect(strategies.find((strategy) => strategy.id === "EMA_CROSSOVER")?.rules).toContain("EMA 20");
    expect(strategies.find((strategy) => strategy.id === "EMA_TREND")?.rules).toContain("EMA 200");
    expect(classifyStrategyDecisions("insufficient_history", "valid", [])).toBe("INSUFFICIENT DATA");
    expect(classifyStrategyDecisions("valid", "valid", [
      { id: "EMA_CROSSOVER", decision: "buy" },
      { id: "RSI", decision: "sell" },
    ])).toBe("STRATEGY DISAGREEMENT");
    expect(classifyStrategyDecisions("valid", "valid", [
      { id: "EMA_TREND", decision: "buy" },
      { id: "EMA_TREND", decision: "buy" },
    ])).toBe("NO VALID SIGNAL");
  });

  it("does not write the DEMO store into historical production records", () => {
    const protectedFiles = [
      "services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.ledger.properties",
      "services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.scheduler.properties",
      "services/dukascopy-downloader/output/EURUSD_native_timeframes_3y/session.properties",
      "output/historical-segment-fetch/result.json",
    ];
    const before = protectedFiles.map((path) => createHash("sha256").update(readFileSync(path)).digest("hex"));
    const blocked = join("output", "historical-production", "demo-candles.jsonl");
    expect(demoStorePathAllowed(blocked)).toBe(false);
    expect(appendDemoCandle(blocked, draft("H1", candle(NOW - HOUR), ACCOUNT_A))).toEqual({ ok: false, reason: "protected_path_rejected" });
    expect(existsSync(blocked)).toBe(false);
    expect(appendDemoCandle(tempFile("safe.jsonl"), draft("H1", candle(NOW - HOUR), ACCOUNT_A)).ok).toBe(true);
    const after = protectedFiles.map((path) => createHash("sha256").update(readFileSync(path)).digest("hex"));
    expect(after).toEqual(before);
  });
});
