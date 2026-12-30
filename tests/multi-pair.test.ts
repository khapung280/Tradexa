import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { aggregateOandaStrategyDecisions, type OandaStrategyDecision } from "../src/oanda/decisionAggregate.js";
import { appendInstrumentCandle, readInstrumentLedger } from "../src/oanda/instrumentLedger.js";
import {
  pipSizeFor,
  PRACTICE_INSTRUMENTS,
  practiceLedgerLayout,
  priceIncrementFor,
  priceOnIncrement,
  spreadPrice,
} from "../src/oanda/instruments.js";
import { OANDA_PRACTICE_LEDGER_RELATIVE_PATH } from "../src/oanda/ledger.js";
import { confirmPracticeDecisions, scanPracticeDirectory, scanPracticePairs } from "../src/oanda/multiPairScan.js";
import { buildPracticeFetchPlan } from "../src/oanda/practiceFetchPlan.js";
import { readOandaSignalReport } from "../src/oanda/readSignalReport.js";
import { JPY_PIP_SIZE, STANDARD_PIP_SIZE } from "../src/risk/pairs.js";

const HOUR = 3_600_000;
const FOUR_HOURS = 14_400_000;
const ACCOUNT = "101-001-9999999-001";
const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function tempDir(): string {
  const directory = mkdtempSync(join(tmpdir(), "tradexa-multipair-"));
  directories.push(directory);
  return directory;
}

function raw(timeMs: number, open: string, high: string, low: string, close: string): Record<string, unknown> {
  return { complete: true, volume: 10, time: new Date(timeMs).toISOString(), bid: { o: open, h: high, l: low, c: close } };
}

function appendGbp(path: string, timeMs: number, nowMs: number, timeframe: "H1" | "H4" = "H1") {
  return appendInstrumentCandle(path, {
    accountId: ACCOUNT,
    candle: raw(timeMs, "1.25000", "1.26000", "1.24000", "1.25500"),
    instrument: "GBP_USD",
    timeframe,
    acquisition: "historical_rest",
    acceptedAtMs: timeMs + (timeframe === "H1" ? HOUR : FOUR_HOURS),
    nowMs,
  });
}

function flatCandles(startMs: number, count: number, stepMs: number, price = 1.1) {
  return Array.from({ length: count }, (_, index) => ({
    timeMs: startMs + index * stepMs,
    open: price,
    high: price,
    low: price,
    close: price,
    volume: 1,
  }));
}

function decisions(choices: Partial<Record<(typeof IDS)[number], "buy" | "sell" | "hold" | "flat">>): OandaStrategyDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: choices[strategyId] ?? "hold" as const,
    candleTimeUtc: timeframe === "H1" ? "2026-12-18T11:00:00.000Z" : "2026-12-18T08:00:00.000Z",
    evidence: "unit",
  })));
}

describe("six practice instruments", () => {
  it("keeps EUR/USD on the existing ledger and gives every other pair its own H1 and H4 files", () => {
    expect(PRACTICE_INSTRUMENTS).toEqual(["EUR_USD", "GBP_USD", "USD_JPY", "AUD_USD", "USD_CHF", "USD_CAD"]);
    expect(practiceLedgerLayout("EUR_USD")).toEqual({
      layout: "combined",
      instrument: "EUR_USD",
      path: "output/oanda-practice-candles/eurusd-bid.jsonl",
    });
    for (const instrument of PRACTICE_INSTRUMENTS) {
      if (instrument === "EUR_USD") continue;
      const layout = practiceLedgerLayout(instrument);
      expect(layout.layout).toBe("split");
      if (layout.layout !== "split") continue;
      expect(layout.h1).not.toBe(layout.h4);
      expect(layout.h1).not.toBe(OANDA_PRACTICE_LEDGER_RELATIVE_PATH);
      expect(layout.h4.endsWith("-h4-bid.jsonl")).toBe(true);
    }
    expect(pipSizeFor("USD_JPY")).toBe(JPY_PIP_SIZE);
    expect(pipSizeFor("EUR_USD")).toBe(STANDARD_PIP_SIZE);
    expect(priceIncrementFor("USD_JPY")).toBe(0.001);
    expect(priceIncrementFor("GBP_USD")).toBe(0.00001);
    expect(spreadPrice("USD_JPY", 1.4)).toBeCloseTo(0.014, 10);
    expect(spreadPrice("EUR_USD", 1.4)).toBeCloseTo(0.00014, 12);
    expect(priceOnIncrement(149.123, 0.001)).toBe(true);
    expect(priceOnIncrement(149.1234, 0.001)).toBe(false);
  });
});

describe("split instrument ledgers", () => {
  it("isolates instruments and timeframes, and detects duplicates, gaps, and bad timestamps", () => {
    const root = tempDir();
    const nowMs = Date.UTC(2026, 11, 14, 16, 0, 0);
    const h1 = join(root, "gbp-usd-h1-bid.jsonl");
    const open = Date.UTC(2026, 11, 14, 12, 0, 0);
    expect(appendInstrumentCandle(join(root, "eurusd-bid.jsonl"), {
      accountId: ACCOUNT,
      candle: raw(open, "1.25000", "1.26000", "1.24000", "1.25500"),
      instrument: "GBP_USD",
      timeframe: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: open + HOUR,
      nowMs,
    })).toMatchObject({ ok: false, reason: "eurusd_ledger_protected" });
    expect(appendInstrumentCandle(h1, {
      accountId: ACCOUNT,
      candle: raw(open, "1.25000", "1.26000", "1.24000", "1.25500"),
      instrument: "EUR_USD",
      timeframe: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: open + HOUR,
      nowMs,
    })).toMatchObject({ ok: false, reason: "eurusd_ledger_protected" });

    const first = appendGbp(h1, open, nowMs);
    expect(first).toMatchObject({ ok: true, duplicate: false, gap: false, continuity: "epoch_start" });
    const duplicate = appendGbp(h1, open, nowMs);
    expect(duplicate).toMatchObject({ ok: true, duplicate: true, gap: false });
    expect(readInstrumentLedger(h1, "GBP_USD", "H1").status === "ok" && readInstrumentLedger(h1, "GBP_USD", "H1").records.length).toBe(1);
    expect(readInstrumentLedger(h1, "USD_JPY", "H1")).toMatchObject({ status: "corrupt", reason: "wrong_instrument" });
    expect(readInstrumentLedger(h1, "GBP_USD", "H4")).toMatchObject({ status: "corrupt", reason: "wrong_timeframe" });

    const gapped = appendGbp(h1, open + 3 * HOUR, nowMs);
    expect(gapped).toMatchObject({ ok: true, gap: true, continuity: "epoch_start" });
    if (first.ok && gapped.ok) expect(gapped.epochId).not.toBe(first.epochId);

    expect(appendGbp(h1, open + 30 * 60_000, nowMs)).toMatchObject({ ok: false, reason: "misaligned" });
    expect(appendGbp(h1, Date.UTC(2026, 11, 14, 18, 0, 0), nowMs)).toMatchObject({ ok: false, reason: "forming_or_future" });
    expect(appendGbp(h1, open - HOUR, nowMs)).toMatchObject({ ok: false, reason: "out_of_order" });
  });

  it("accepts USD/JPY prices on the 0.001 grid and rejects a finer price", () => {
    const path = join(tempDir(), "usd-jpy-h1-bid.jsonl");
    const nowMs = Date.UTC(2026, 11, 14, 16, 0, 0);
    const open = Date.UTC(2026, 11, 14, 12, 0, 0);
    const stored = appendInstrumentCandle(path, {
      accountId: ACCOUNT,
      candle: raw(open, "149.100", "149.400", "149.000", "149.250"),
      instrument: "USD_JPY",
      timeframe: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: open + HOUR,
      nowMs,
    });
    expect(stored).toMatchObject({ ok: true, instrument: "USD_JPY", timeframe: "H1" });
    const read = readInstrumentLedger(path, "USD_JPY", "H1");
    expect(read.status).toBe("ok");
    if (read.status === "ok") {
      expect(read.records[0]?.close).toBeCloseTo(149.25, 10);
      expect(read.records[0]?.epochId.startsWith("oanda-USD_JPY-H1-")).toBe(true);
      expect(read.sha256).toHaveLength(64);
    }
    expect(appendInstrumentCandle(path, {
      accountId: ACCOUNT,
      candle: raw(open + HOUR, "149.100", "149.400", "149.000", "149.1234"),
      instrument: "USD_JPY",
      timeframe: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: open + 2 * HOUR,
      nowMs,
    })).toMatchObject({ ok: false, reason: "invalid_price_increment" });
  });
});

describe("multi-pair scanner", () => {
  it("uses the existing classifier and keeps every pair advisory-only", () => {
    const provenance = {
      provider: "oanda" as const,
      environment: "practice" as const,
      instrument: "EUR_USD" as const,
      priceComponent: "bid" as const,
      source: "oanda_rest_candle" as const,
    };
    const trendOnly = decisions({ EMA_TREND: "sell" });
    const aggregate = aggregateOandaStrategyDecisions({
      provenance,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: trendOnly,
    });
    expect(confirmPracticeDecisions(trendOnly, "valid", "valid")).toMatchObject({
      status: aggregate.status,
      reason: aggregate.reason,
      verdict: aggregate.verdict,
    });
    expect(aggregate).toMatchObject({ status: "NO_CONFIRMED_SIGNAL", reason: "ema_trend_only" });

    const confirmed = decisions({ EMA_CROSSOVER: "sell", EMA_TREND: "flat", MACD: "sell" });
    const confirmedAggregate = aggregateOandaStrategyDecisions({
      provenance,
      hourlyStatus: "valid",
      fourHourStatus: "valid",
      decisions: confirmed,
    });
    expect(confirmPracticeDecisions(confirmed, "valid", "valid")).toMatchObject({
      status: confirmedAggregate.status,
      reason: confirmedAggregate.reason,
      verdict: confirmedAggregate.verdict,
    });

    const nowMs = Date.UTC(2027, 2, 1);
    const h1 = flatCandles(Date.UTC(2026, 11, 7), 210, HOUR);
    const h4 = flatCandles(Date.UTC(2026, 10, 1), 210, FOUR_HOURS);
    const rows = scanPracticePairs(nowMs, { GBP_USD: { h1, h4 } });
    expect(rows.map((row) => row.instrument)).toEqual([...PRACTICE_INSTRUMENTS]);
    const gbp = rows.find((row) => row.instrument === "GBP_USD");
    const yen = rows.find((row) => row.instrument === "USD_JPY");
    expect(gbp).toMatchObject({
      availability: "ready",
      confirmed: "NO_CONFIRMED_SIGNAL",
      early: "NO_TRADE",
      approvedTrade: false,
      ordersEnabled: false,
      signalEligible: false,
      pipSize: 0.0001,
      h1Count: 210,
      h4Count: 210,
    });
    expect(yen).toMatchObject({
      availability: "missing",
      early: "NO_DATA",
      confirmed: "NOT_EVALUATED",
      pipSize: 0.01,
      priceIncrement: 0.001,
      approvedTrade: false,
    });
    expect(rows.every((row) => row.ordersEnabled === false && row.approvedTrade === false)).toBe(true);
  });
});

describe("practice fetch plan", () => {
  it("plans at most 11 reads and includes the one completed EUR/USD hour when it is missing", () => {
    const nowMs = Date.UTC(2026, 11, 18, 13, 18, 0);
    const plan = buildPracticeFetchPlan({
      nowMs,
      eurH1LastOpenMs: Date.UTC(2026, 11, 18, 11, 0, 0),
      eurH4LastOpenMs: Date.UTC(2026, 11, 18, 8, 0, 0),
    });
    expect(plan.withinMaximum).toBe(true);
    expect(plan.requests).toHaveLength(11);
    const eur = plan.requests.filter((request) => request.instrument === "EUR_USD");
    expect(eur).toEqual([
      expect.objectContaining({
        method: "GET",
        granularity: "H1",
        from: "2026-12-18T12:00:00.000Z",
        to: "2026-12-18T13:00:00.000Z",
        completedCandles: 1,
        purpose: "eurusd_catchup",
      }),
    ]);
    const baselines = plan.requests.filter((request) => request.purpose === "historical_baseline");
    expect(baselines).toHaveLength(10);
    expect(baselines.every((request) => request.completedCandles === 500 && Date.parse(request.to) <= nowMs)).toBe(true);
    expect(new Set(baselines.map((request) => request.instrument))).toEqual(new Set(["GBP_USD", "USD_JPY", "AUD_USD", "USD_CHF", "USD_CAD"]));
    const current = buildPracticeFetchPlan({
      nowMs,
      eurH1LastOpenMs: Date.UTC(2026, 11, 18, 12, 0, 0),
      eurH4LastOpenMs: Date.UTC(2026, 11, 18, 8, 0, 0),
    });
    expect(current.requests).toHaveLength(10);
    expect(current.requests.some((request) => request.instrument === "EUR_USD")).toBe(false);
  });
});

describe("EUR/USD regression", () => {
  it("reads the existing ledger without changing its bytes", () => {
    const path = join(process.cwd(), OANDA_PRACTICE_LEDGER_RELATIVE_PATH);
    expect(OANDA_PRACTICE_LEDGER_RELATIVE_PATH).toBe("output/oanda-practice-candles/eurusd-bid.jsonl");
    expect(existsSync(path)).toBe(true);
    const before = readFileSync(path);
    const nowMs = Date.now();
    const scan = scanPracticeDirectory(process.cwd(), nowMs);
    const report = readOandaSignalReport(path, nowMs, new Date(nowMs).toISOString());
    const after = readFileSync(path);
    expect(Buffer.compare(before, after)).toBe(0);
    const eur = scan.find((row) => row.instrument === "EUR_USD");
    expect(eur?.availability).toBe("ready");
    expect(eur?.confirmed).toBe(report.combined.finalStatus);
    expect(eur?.confirmedReason).toBe(report.combined.classifierReason);
    expect(eur?.h1Sha256).toBe(eur?.h4Sha256);
    expect(eur?.ordersEnabled).toBe(false);
    expect(eur?.approvedTrade).toBe(false);
    const gbp = practiceLedgerLayout("GBP_USD");
    if (gbp.layout === "split") {
      expect(gbp.h1).not.toBe(OANDA_PRACTICE_LEDGER_RELATIVE_PATH);
      expect(gbp.h4).not.toBe(OANDA_PRACTICE_LEDGER_RELATIVE_PATH);
    }
  });
});
