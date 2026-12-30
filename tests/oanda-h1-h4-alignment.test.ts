import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { classifyStrategyDecisions } from "../src/jforex/liveCandles.js";
import { durationMs } from "../src/oanda/candles.js";
import type { OandaClosePoint } from "../src/oanda/closeSeries.js";
import { alignH4ToLatestH1, h4CandlesClosedBy, h4CloseMs, h1CloseMs } from "../src/oanda/h4Alignment.js";
import { appendOandaCandle } from "../src/oanda/ledger.js";
import { OANDA_CANDLE_ORIGIN } from "../src/oanda/marketData.js";
import { scanPracticePairs } from "../src/oanda/multiPairScan.js";
import { readOandaSignalReport } from "../src/oanda/readSignalReport.js";
import { evaluateSignalSeries } from "../src/oanda/signalMonitor.js";

const HOUR = durationMs("H1");
const FOUR = durationMs("H4");
const ACCOUNT = "101-001-9999999-001";
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function tempLedger(): string {
  const directory = mkdtempSync(join(tmpdir(), "tradexa-h4-align-"));
  directories.push(directory);
  return join(directory, "eurusd-bid.jsonl");
}

function candle(timeMs: number, close = 1.1) {
  return { timeMs, open: close, high: close, low: close, close, volume: 1 };
}

function closePoint(timeMs: number): OandaClosePoint {
  return { ...candle(timeMs), source: OANDA_CANDLE_ORIGIN, epochId: "epoch-align" };
}

function series(startMs: number, count: number, stepMs: number) {
  return Array.from({ length: count }, (_, index) => candle(startMs + index * stepMs));
}

function closeSeries(startMs: number, count: number, stepMs: number): OandaClosePoint[] {
  return Array.from({ length: count }, (_, index) => closePoint(startMs + index * stepMs));
}

function raw(timeMs: number): Record<string, unknown> {
  return {
    complete: true,
    volume: 10,
    time: new Date(timeMs).toISOString(),
    bid: { o: "1.10000", h: "1.10000", l: "1.10000", c: "1.10000" },
  };
}

function writeLedger(path: string, h1: readonly { timeMs: number }[], h4: readonly { timeMs: number }[], nowMs: number): void {
  for (const item of h1) {
    const result = appendOandaCandle(path, {
      accountId: ACCOUNT,
      candle: raw(item.timeMs),
      granularity: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: item.timeMs + HOUR,
      nowMs,
    });
    if (!result.ok) throw new Error(result.reason);
  }
  for (const item of h4) {
    const result = appendOandaCandle(path, {
      accountId: ACCOUNT,
      candle: raw(item.timeMs),
      granularity: "H4",
      acquisition: "historical_rest",
      acceptedAtMs: item.timeMs + FOUR,
      nowMs,
    });
    if (!result.ok) throw new Error(result.reason);
  }
}

describe("H1/H4 close-time alignment", () => {
  it("keeps an H4 candle whose close equals the H1 close", () => {
    const h1Open = Date.UTC(2026, 11, 18, 11, 0, 0);
    const h4Open = Date.UTC(2026, 11, 18, 8, 0, 0);
    const laterH4 = Date.UTC(2026, 11, 18, 12, 0, 0);
    const aligned = h4CandlesClosedBy(
      [candle(h4Open), candle(laterH4)],
      h1CloseMs(h1Open),
    );
    expect(h4CloseMs(h4Open)).toBe(h1CloseMs(h1Open));
    expect(aligned.map((item) => item.timeMs)).toEqual([h4Open]);
  });

  it("drops an H4 candle that closes after the H1 evaluation timestamp", () => {
    const h1Open = Date.UTC(2026, 11, 18, 21, 0, 0);
    const kept = Date.UTC(2026, 11, 18, 16, 0, 0);
    const later = Date.UTC(2026, 11, 18, 20, 0, 0);
    const aligned = alignH4ToLatestH1([candle(h1Open)], [candle(kept), candle(later)]);
    expect(h4CloseMs(later)).toBeGreaterThan(h1CloseMs(h1Open));
    expect(aligned.h4.map((item) => item.timeMs)).toEqual([kept]);
  });

  it("returns no H4 candle when the timeframe is missing", () => {
    const aligned = alignH4ToLatestH1([candle(Date.UTC(2026, 11, 18, 21, 0, 0))], []);
    expect(aligned.h4).toEqual([]);
    expect(alignH4ToLatestH1([], [candle(Date.UTC(2026, 11, 18, 16, 0, 0))]).h4).toEqual([]);
  });

  it("does not classify a pair when H4 data is missing", () => {
    const nowMs = Date.UTC(2027, 2, 1);
    const h1 = series(Date.UTC(2026, 11, 7), 210, HOUR);
    const rows = scanPracticePairs(nowMs, { GBP_USD: { h1, h4: [] } });
    const gbp = rows.find((row) => row.instrument === "GBP_USD");
    expect(gbp).toMatchObject({
      availability: "insufficient",
      confirmed: "NOT_EVALUATED",
      confirmedReason: "insufficient_data",
    });
  });

  it("rejects an incomplete H4 candle before pairing", () => {
    const lastH1Open = Date.UTC(2026, 11, 18, 21, 0, 0);
    const lastH4Open = Date.UTC(2026, 11, 18, 20, 0, 0);
    const h1 = series(lastH1Open - 209 * HOUR, 210, HOUR);
    const h4 = series(lastH4Open - 209 * FOUR, 210, FOUR);
    const lastH4 = h4[h4.length - 1];
    if (lastH4 === undefined) throw new Error("missing h4");
    const nowMs = lastH4.timeMs + FOUR - 1;
    const rows = scanPracticePairs(nowMs, { GBP_USD: { h1, h4 } });
    expect(rows.find((row) => row.instrument === "GBP_USD")).toMatchObject({
      availability: "incomplete",
      confirmed: "NOT_EVALUATED",
    });
    const monitor = evaluateSignalSeries({
      h1: h1.map((item) => closePoint(item.timeMs)),
      h4: h4.map((item) => closePoint(item.timeMs)),
      nowMs,
      seen: null,
    });
    expect(monitor).toMatchObject({ ok: false, reason: "h4_incomplete" });
  });

  it("evaluates the report and scanner on the H4 candle closed by the latest H1 close", () => {
    const lastH1Open = Date.UTC(2026, 11, 18, 21, 0, 0);
    const laterH4Open = Date.UTC(2026, 11, 18, 20, 0, 0);
    const keptH4Open = Date.UTC(2026, 11, 18, 16, 0, 0);
    const h1 = series(lastH1Open - 209 * HOUR, 210, HOUR);
    const h4 = series(laterH4Open - 210 * FOUR, 211, FOUR);
    const lastH1 = h1[h1.length - 1];
    if (lastH1 === undefined) throw new Error("missing h1");
    const h1Close = h1CloseMs(lastH1.timeMs);
    expect(h4[h4.length - 1]?.timeMs).toBe(laterH4Open);
    expect(h4CloseMs(laterH4Open)).toBeGreaterThan(h1Close);
    const nowMs = h4CloseMs(laterH4Open) + HOUR;
    const path = tempLedger();
    writeLedger(path, h1, h4, nowMs);
    const before = readFileSync(path);
    const report = readOandaSignalReport(path, nowMs, new Date(nowMs).toISOString());
    expect(Buffer.compare(before, readFileSync(path))).toBe(0);
    expect(report.metadata.h1LatestCandleUtc).toBe(new Date(lastH1.timeMs).toISOString());
    expect(report.metadata.h4LatestCandleUtc).toBe(new Date(keptH4Open).toISOString());
    expect(report.h4.every((row) => row.candleTimeUtc === new Date(keptH4Open).toISOString())).toBe(true);
    expect(report.ordersEnabled).toBe(false);
    expect(report.signalEligible).toBe(false);

    const scan = scanPracticePairs(nowMs, { GBP_USD: { h1, h4 } }).find((row) => row.instrument === "GBP_USD");
    expect(scan?.availability).toBe("ready");
    expect(scan?.h4LatestOpen).toBe(new Date(laterH4Open).toISOString());
    expect(scan?.confirmedReason).toBe(report.combined.classifierReason);

    const monitor = evaluateSignalSeries({
      h1: h1.map((item) => closePoint(item.timeMs)),
      h4: h4.map((item) => closePoint(item.timeMs)),
      nowMs,
      seen: null,
    });
    expect(monitor.ok).toBe(true);
    if (!monitor.ok) return;
    expect(monitor.strategies.filter((row) => row.timeframe === "H4").every((row) => row.timestamp === new Date(keptH4Open).toISOString())).toBe(true);
    expect(monitor.officialReason).toBe(report.combined.classifierReason);
  });

  it("keeps the H4 candle when its close equals the latest H1 close", () => {
    const lastH1Open = Date.UTC(2026, 11, 18, 11, 0, 0);
    const lastH4Open = Date.UTC(2026, 11, 18, 8, 0, 0);
    const h1 = series(lastH1Open - 209 * HOUR, 210, HOUR);
    const h4 = series(lastH4Open - 209 * FOUR, 210, FOUR);
    const nowMs = h1CloseMs(lastH1Open) + HOUR;
    const path = tempLedger();
    writeLedger(path, h1, h4, nowMs);
    const report = readOandaSignalReport(path, nowMs, new Date(nowMs).toISOString());
    expect(report.metadata.h1LatestCandleUtc).toBe(new Date(lastH1Open).toISOString());
    expect(report.metadata.h4LatestCandleUtc).toBe(new Date(lastH4Open).toISOString());
  });

  it("keeps the production classifier unchanged", () => {
    expect(classifyStrategyDecisions("valid", "valid", [
      { id: "EMA_TREND", decision: "sell" },
      { id: "EMA_TREND", decision: "sell" },
    ])).toBe("NO VALID SIGNAL");
  });
});
