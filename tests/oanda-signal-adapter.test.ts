import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { custodyAcceptsClosedBar } from "../src/jforex/demoCandleStore.js";
import { MINIMUM_BARS, validateClosedBarStructure, type LiveCandle } from "../src/jforex/liveCandles.js";
import { parseOandaCandle } from "../src/oanda/candles.js";
import { mapOandaLedger, mapOandaTimeframe } from "../src/oanda/closeSeries.js";
import { evaluateOandaReadiness } from "../src/oanda/eligibility.js";
import {
  activeOandaSeries,
  appendOandaCandle,
  fingerprintOandaAccount,
  readOandaLedger,
  type OandaLedgerRecord,
} from "../src/oanda/ledger.js";
import { oandaGenuineSignalStatus, resolveCollectionProvider } from "../src/oanda/marketData.js";
import { validateOandaClosedSeries } from "../src/oanda/seriesCheck.js";
import { classifyOandaStep, oandaCandleOpenIsClosed, oandaNewYorkParts } from "../src/oanda/session.js";

const HOUR = 3_600_000;
const FOUR = 14_400_000;
const NOW = Date.UTC(2027, 5, 1, 0, 0, 0);
const ACCOUNT = "101-001-9999999-001";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function tempPath(name: string): string {
  const directory = mkdtempSync(join(tmpdir(), "tradexa-oanda-adapter-"));
  directories.push(directory);
  return join(directory, name);
}

function raw(timeMs: number, close = "1.15000", volume = 12): Record<string, unknown> {
  return {
    complete: true,
    volume,
    time: new Date(timeMs).toISOString(),
    bid: { o: "1.10000", h: "1.20000", l: "1.00000", c: close },
    ask: { o: "9.90000", h: "9.91000", l: "9.89000", c: "9.95000" },
  };
}

function store(path: string, timeMs: number, timeframe: "H1" | "H4", volume = 12, close = "1.15000") {
  return appendOandaCandle(path, {
    accountId: ACCOUNT,
    candle: raw(timeMs, close, volume),
    granularity: timeframe,
    acquisition: "historical_rest",
    acceptedAtMs: timeMs + (timeframe === "H1" ? HOUR : FOUR),
    nowMs: NOW,
  });
}

function opens(start: number, duration: number, count: number): number[] {
  const found: number[] = [];
  for (let time = start; found.length < count; time += duration) {
    if (!oandaCandleOpenIsClosed(time)) found.push(time);
  }
  return found;
}

function recordsFor(timeframe: "H1" | "H4", times: readonly number[], fingerprint = fingerprintOandaAccount(ACCOUNT) ?? ""): OandaLedgerRecord[] {
  const duration = timeframe === "H1" ? HOUR : FOUR;
  let epochId = "";
  let previous: number | null = null;
  return times.map((timeMs) => {
    const step = classifyOandaStep(previous, timeMs, duration);
    const continuity = step === "contiguous" || step === "weekend_closure" ? step : "epoch_start";
    if (continuity === "epoch_start") epochId = `oanda-${timeframe}-${timeMs}`;
    previous = timeMs;
    const record: OandaLedgerRecord = {
      v: 1,
      provider: "oanda",
      environment: "practice",
      source: "oanda_rest_candle",
      acquisition: "historical_rest",
      instrument: "EUR_USD",
      priceComponent: "bid",
      timeframe,
      timeMs,
      open: 1.1,
      high: 1.2,
      low: 1,
      close: 1.15,
      volume: 1,
      epochId,
      continuity,
      acceptedAtMs: timeMs + duration,
      accountFingerprint: fingerprint,
    };
    return record;
  });
}

function hourInNewYork(start: number, weekday: number, hour: number): number {
  for (let time = start; time < start + 21 * 24 * HOUR; time += HOUR) {
    const parts = oandaNewYorkParts(time);
    if (parts?.weekday === weekday && parts.hour === hour) return time;
  }
  throw new Error("session_time_not_found");
}

describe("OANDA close-series mapper", () => {
  it("copies H1 and H4 bid closes in order and leaves the ledger records unchanged", () => {
    const path = tempPath("map.jsonl");
    const h1 = Date.UTC(2026, 11, 14, 10, 0, 0);
    const h4 = Date.UTC(2026, 11, 14, 12, 0, 0);
    expect(store(path, h1, "H1", 12, "1.15100").ok).toBe(true);
    expect(store(path, h1 + HOUR, "H1").ok).toBe(true);
    expect(store(path, h4, "H4", 12, "1.16100").ok).toBe(true);
    const read = readOandaLedger(path);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    const before = JSON.stringify(read.records);
    const mapped = mapOandaLedger(read.records);
    expect(JSON.stringify(read.records)).toBe(before);
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.h1.candles.map((candle) => candle.timeMs)).toEqual([h1, h1 + HOUR]);
    expect(mapped.h1.candles[0]?.close).toBe(1.151);
    expect(mapped.h4.candles[0]?.close).toBe(1.161);
    expect(mapped.h1).toMatchObject({
      provider: "oanda",
      environment: "practice",
      source: "oanda_rest_candle",
      acquisition: "historical_rest",
      instrument: "EUR_USD",
      priceComponent: "bid",
      timeframe: "H1",
    });
    expect(mapped.h1.candles.every((candle) => candle.source === "oanda_rest_candle")).toBe(true);
    expect(mapped.h1.accountFingerprint).toBe(fingerprintOandaAccount(ACCOUNT));
    expect(readFileSync(path, "utf8").includes(ACCOUNT)).toBe(false);
  });

  it("rejects mixed provenance, the wrong instrument, and a bad acquisition", () => {
    const [base] = recordsFor("H1", [Date.UTC(2026, 11, 14, 10, 0, 0)]);
    if (base === undefined) return;
    expect(mapOandaTimeframe([{ ...base, provider: "jforex" }], "H1")).toEqual({ ok: false, reason: "mixed_provider" });
    expect(mapOandaTimeframe([{ ...base, timeframe: "H4" }], "H1")).toEqual({ ok: false, reason: "mixed_timeframe" });
    expect(mapOandaTimeframe([
      base,
      { ...recordsFor("H1", [Date.UTC(2026, 11, 14, 11, 0, 0)], "ab".repeat(32))[0]!, accountFingerprint: "cd".repeat(32) },
    ], "H1")).toEqual({ ok: false, reason: "mixed_account_fingerprint" });
    expect(mapOandaTimeframe([{ ...base, instrument: "GBP_USD" }], "H1")).toEqual({ ok: false, reason: "wrong_instrument" });
    expect(mapOandaTimeframe([{ ...base, priceComponent: "mid" }], "H1")).toEqual({ ok: false, reason: "wrong_price_component" });
    expect(mapOandaTimeframe([{ ...base, acquisition: "history_backfill" }], "H1")).toEqual({ ok: false, reason: "invalid_acquisition" });
    expect(mapOandaTimeframe([], "H1")).toEqual({ ok: false, reason: "missing_provenance" });
    expect(custodyAcceptsClosedBar("oanda_rest_candle", "accepted", "H1")).toBe(false);
    expect(custodyAcceptsClosedBar("on_bar", "accepted", "H1")).toBe(true);
    expect(custodyAcceptsClosedBar("bar_feed", "accepted", "H4")).toBe(true);
  });
});

describe("OANDA session validation", () => {
  it("accepts a zero-volume candle and keeps the JForex zero-volume gap", () => {
    const open = Date.UTC(2026, 11, 14, 10, 0, 0);
    const parsed = parseOandaCandle(raw(open, "1.15000", 0), "H1", NOW);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const point = {
      timeMs: open,
      open: parsed.candle.open,
      high: parsed.candle.high,
      low: parsed.candle.low,
      close: parsed.candle.close,
      volume: 0,
      source: "oanda_rest_candle" as const,
      epochId: `oanda-H1-${open}`,
    };
    expect(validateOandaClosedSeries([point], "H1", NOW, 1)).toEqual({ ok: true, count: 1 });
    const jforex: LiveCandle[] = [
      { timeMs: open, open: 1.1, high: 1.2, low: 1, close: 1.15, volume: 1 },
      { timeMs: open + HOUR, open: 1.1, high: 1.2, low: 1, close: 1.15, volume: 0 },
      { timeMs: open + 2 * HOUR, open: 1.1, high: 1.2, low: 1, close: 1.15, volume: 1 },
    ];
    expect(validateClosedBarStructure(jforex, HOUR, NOW, 1).status).toBe("excessive_gap");
  });

  it("accepts OANDA weekend closures across standard time and daylight time, and rejects a weekday hole", () => {
    const winterClose = hourInNewYork(Date.UTC(2026, 11, 11), 5, 16);
    const winterOpen = hourInNewYork(winterClose, 0, 17);
    const winter = recordsFor("H1", [winterClose, winterOpen]);
    const winterMap = mapOandaTimeframe(winter, "H1");
    expect(winterMap.ok).toBe(true);
    if (!winterMap.ok) return;
    expect(validateOandaClosedSeries(winterMap.series.candles, "H1", NOW, 1).ok).toBe(true);

    const summerClose = hourInNewYork(Date.UTC(2026, 6, 10), 5, 16);
    const summerOpen = hourInNewYork(summerClose, 0, 17);
    expect(oandaNewYorkParts(summerClose)?.hour).toBe(16);
    expect(oandaCandleOpenIsClosed(summerClose + HOUR)).toBe(true);
    const summerMap = mapOandaTimeframe(recordsFor("H1", [summerClose, summerOpen]), "H1");
    expect(summerMap.ok).toBe(true);
    if (!summerMap.ok) return;
    expect(validateOandaClosedSeries(summerMap.series.candles, "H1", NOW, 1).ok).toBe(true);

    const monday = Date.UTC(2026, 11, 14, 10, 0, 0);
    const gapped = mapOandaTimeframe(recordsFor("H1", [monday, monday + 2 * HOUR]), "H1");
    expect(gapped).toEqual({ ok: false, reason: "unexpected_gap" });
    expect(parseOandaCandle({ ...raw(monday), complete: false }, "H1", NOW)).toEqual({ ok: false, reason: "incomplete" });
    expect(parseOandaCandle(raw(monday, "0.50000"), "H1", NOW).ok).toBe(false);
  });
});

describe("OANDA readiness gate", () => {
  it("reports a ready dataset without enabling the global signal flag or a candidate", () => {
    const h1 = recordsFor("H1", opens(Date.UTC(2026, 11, 14, 0, 0, 0), HOUR, MINIMUM_BARS));
    const h4 = recordsFor("H4", opens(Date.UTC(2026, 11, 14, 0, 0, 0), FOUR, MINIMUM_BARS));
    const decision = evaluateOandaReadiness([...h1, ...h4], NOW);
    expect(decision).toMatchObject({
      datasetReady: true,
      signalEligible: false,
      reason: "oanda_signal_not_authorized",
      h1Count: 200,
      h4Count: 200,
      ordersEnabled: false,
      orderAuthorized: false,
      executionAvailable: false,
      liveTrading: false,
      activeProvider: "jforex",
      cutover: "not_approved",
      candidate: null,
    });
    expect(oandaGenuineSignalStatus(200, 200, MINIMUM_BARS).eligible).toBe(false);
    expect(resolveCollectionProvider({ MARKET_DATA_PROVIDER: "oanda" }).activeProvider).toBe("jforex");
    const authorized = evaluateOandaReadiness([...h1, ...h4], NOW, true);
    expect(authorized).toMatchObject({
      datasetReady: true,
      signalEligible: false,
      reason: "oanda_signal_not_authorized",
      ordersEnabled: false,
      orderAuthorized: false,
      executionAvailable: false,
      liveTrading: false,
      activeProvider: "jforex",
      cutover: "not_approved",
      candidate: null,
    });
    expect(oandaGenuineSignalStatus(authorized.h1Count, authorized.h4Count, MINIMUM_BARS).eligible).toBe(false);
  });

  it("keeps signal eligibility closed for unauthorized, missing, and invalid authorization input", () => {
    const h1 = recordsFor("H1", opens(Date.UTC(2026, 11, 14, 0, 0, 0), HOUR, MINIMUM_BARS));
    const h4 = recordsFor("H4", opens(Date.UTC(2026, 11, 14, 0, 0, 0), FOUR, MINIMUM_BARS));
    const records = [...h1, ...h4];
    expect(evaluateOandaReadiness(records, NOW, false)).toMatchObject({
      datasetReady: true,
      signalEligible: false,
      reason: "oanda_signal_not_authorized",
    });
    expect(evaluateOandaReadiness(records, NOW)).toMatchObject({
      datasetReady: true,
      signalEligible: false,
      reason: "oanda_signal_not_authorized",
    });
    for (const invalid of ["true", 1, null, {}, "false"]) {
      expect(evaluateOandaReadiness(records, NOW, invalid)).toMatchObject({
        datasetReady: true,
        signalEligible: false,
        reason: "invalid_signal_authorization",
        ordersEnabled: false,
        activeProvider: "jforex",
        cutover: "not_approved",
      });
    }
    expect(evaluateOandaReadiness(h1, NOW, true)).toMatchObject({
      datasetReady: false,
      signalEligible: false,
      reason: "insufficient_h4",
    });
  });

  it("denies a short series, a bad restart, a second fingerprint, and bad provenance", () => {
    const one = recordsFor("H1", [Date.UTC(2026, 11, 14, 10, 0, 0)]);
    expect(evaluateOandaReadiness(one, NOW)).toMatchObject({ datasetReady: false, signalEligible: false, reason: "insufficient_h1" });
    const h1 = recordsFor("H1", opens(Date.UTC(2026, 11, 14, 0, 0, 0), HOUR, MINIMUM_BARS));
    expect(evaluateOandaReadiness(h1, NOW)).toMatchObject({ datasetReady: false, signalEligible: false, reason: "insufficient_h4" });
    const broken = recordsFor("H1", [Date.UTC(2026, 11, 14, 10, 0, 0), Date.UTC(2026, 11, 14, 12, 0, 0)]);
    const audited = activeOandaSeries(broken.map((record) => ({ ...record, continuity: "contiguous" as const })));
    expect(audited.status).toBe("corrupt");
    const other = recordsFor("H1", [Date.UTC(2026, 11, 14, 11, 0, 0)], "cd".repeat(32));
    expect(evaluateOandaReadiness([one[0]!, other[0]!], NOW).reason).toBe("mixed_account_fingerprint");
    expect(evaluateOandaReadiness([{ ...one[0]!, source: "on_bar" }], NOW).reason).toBe("invalid_provenance");
  });
});
