import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { collectOandaForwardCandles, evaluateForwardStep } from "../src/oanda/forwardCollector.ts";
import { appendOandaCandle, fingerprintOandaAccount, OANDA_PRACTICE_LEDGER_RELATIVE_PATH, readOandaLedger } from "../src/oanda/ledger.ts";
import { mapOandaLedger } from "../src/oanda/closeSeries.ts";
import { durationMs, parseOandaCandle } from "../src/oanda/candles.ts";
import { fetchPracticeCandles, type OandaTransport } from "../src/oanda/client.ts";
import { readOandaSignalReport } from "../src/oanda/readSignalReport.ts";
import { classifyOandaStep, oandaCandleOpenIsClosed, oandaNewYorkParts } from "../src/oanda/session.ts";
import { OANDA_CANDLE_ORIGIN, OANDA_INSTRUMENT, resolveCollectionProvider } from "../src/oanda/marketData.ts";

const HOUR = 3_600_000;
const FOUR = 14_400_000;
const ACCOUNT = "101-001-9999999-001";
const OTHER = "101-001-8888888-002";
const TOKEN = "practice-token-test";
const SEED_NOW = Date.UTC(2027, 5, 1);
const directories: string[] = [];
const productionPath = join(process.cwd(), OANDA_PRACTICE_LEDGER_RELATIVE_PATH);
const productionBefore = existsSync(productionPath) ? createHash("sha256").update(readFileSync(productionPath)).digest("hex") : null;

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

afterAll(() => {
  const productionAfter = existsSync(productionPath) ? createHash("sha256").update(readFileSync(productionPath)).digest("hex") : null;
  expect(productionAfter).toBe(productionBefore);
});

function tempPath(): string {
  const directory = mkdtempSync(join(tmpdir(), "tradexa-oanda-forward-"));
  directories.push(directory);
  return join(directory, "eurusd-bid.jsonl");
}

function env(account = ACCOUNT): NodeJS.ProcessEnv {
  return {
    OANDA_ENVIRONMENT: "practice",
    OANDA_MARKET_DATA_ENABLED: "true",
    OANDA_API_TOKEN: TOKEN,
    OANDA_ACCOUNT_ID: account,
  };
}

function raw(timeMs: number, close = "1.15000", complete = true): Record<string, unknown> {
  return {
    complete,
    volume: 12,
    time: new Date(timeMs).toISOString(),
    bid: { o: "1.10000", h: "1.20000", l: "1.00000", c: close },
  };
}

function writeHistoricalFixture(path: string, opens: readonly { timeMs: number; timeframe: "H1" | "H4" }[]): void {
  const accountFingerprint = fingerprintOandaAccount(ACCOUNT);
  if (accountFingerprint === null) throw new Error("invalid_account_id");
  const previous = new Map<"H1" | "H4", { timeMs: number; epochId: string }>();
  const lines: string[] = [];
  for (const open of opens) {
    const parsed = parseOandaCandle(raw(open.timeMs), open.timeframe, SEED_NOW);
    if (!parsed.ok) throw new Error(parsed.reason);
    const duration = durationMs(open.timeframe);
    const prior = previous.get(open.timeframe);
    const step = classifyOandaStep(prior?.timeMs ?? null, parsed.candle.timeMs, duration);
    if (step === "duplicate" || step === "out_of_order" || step === "gap") throw new Error(step);
    const continuity = step === "contiguous" || step === "weekend_closure" ? step : "epoch_start";
    const epochId = continuity === "epoch_start" || prior === undefined
      ? `oanda-${open.timeframe}-${parsed.candle.timeMs}`
      : prior.epochId;
    const line = JSON.stringify({
      v: 1,
      provider: "oanda",
      environment: "practice",
      source: OANDA_CANDLE_ORIGIN,
      acquisition: "historical_rest",
      instrument: OANDA_INSTRUMENT,
      priceComponent: "bid",
      timeframe: open.timeframe,
      timeMs: parsed.candle.timeMs,
      open: parsed.candle.open,
      high: parsed.candle.high,
      low: parsed.candle.low,
      close: parsed.candle.close,
      volume: parsed.candle.volume,
      epochId,
      continuity,
      acceptedAtMs: parsed.candle.timeMs + duration,
      accountFingerprint,
    });
    if (line.includes(ACCOUNT)) throw new Error("account_id_rejected");
    lines.push(line);
    previous.set(open.timeframe, { timeMs: parsed.candle.timeMs, epochId });
  }
  writeFileSync(path, lines.length === 0 ? "" : `${lines.join("\n")}\n`);
}

function seed(path: string, timeMs: number, timeframe: "H1" | "H4", account = ACCOUNT): { epochId: string } {
  const duration = timeframe === "H1" ? HOUR : FOUR;
  const result = appendOandaCandle(path, {
    accountId: account,
    candle: raw(timeMs),
    granularity: timeframe,
    acquisition: "historical_rest",
    acceptedAtMs: timeMs + duration,
    nowMs: SEED_NOW,
  });
  if (!result.ok) throw new Error(result.reason);
  return result;
}

function marketOpens(start: number, duration: number, count: number): number[] {
  const found: number[] = [];
  for (let time = start; found.length < count; time += duration) {
    if (time % duration !== 0) throw new Error("misaligned_scan");
    if (!oandaCandleOpenIsClosed(time)) found.push(time);
  }
  return found;
}

function hourInNewYork(start: number, weekday: number, hour: number): number {
  for (let time = start; time < start + 21 * 24 * HOUR; time += HOUR) {
    const parts = oandaNewYorkParts(time);
    if (parts?.weekday === weekday && parts.hour === hour) return time;
  }
  throw new Error("session_time_not_found");
}

function transport(candlesFor: (granularity: string, fromMs: number, toMs: number) => Record<string, unknown>[]): OandaTransport {
  return async (request) => {
    const url = new URL(request.url);
    const granularity = url.searchParams.get("granularity") ?? "";
    const fromMs = Date.parse(url.searchParams.get("from") ?? "");
    const toMs = Date.parse(url.searchParams.get("to") ?? "");
    return {
      status: 200,
      headers: {},
      body: JSON.stringify({ instrument: "EUR_USD", granularity, candles: candlesFor(granularity, fromMs, toMs) }),
    };
  };
}

describe("OANDA forward collection", () => {
  it("appends one forward candle after 200 historical candles and keeps the original bytes as a prefix", async () => {
    const path = tempPath();
    const hourly = marketOpens(Date.UTC(2026, 11, 7), HOUR, 201);
    const fourHour = marketOpens(Date.UTC(2026, 11, 7), FOUR, 200);
    writeHistoricalFixture(path, [
      ...hourly.slice(0, 200).map((timeMs) => ({ timeMs, timeframe: "H1" as const })),
      ...fourHour.map((timeMs) => ({ timeMs, timeframe: "H4" as const })),
    ]);
    const before = readFileSync(path);
    const beforeRead = readOandaLedger(path);
    if (beforeRead.status !== "ok") throw new Error(beforeRead.status);
    const h1Epoch = beforeRead.records.filter((record) => record.timeframe === "H1").at(-1)?.epochId;
    const result = await collectOandaForwardCandles({
      path,
      env: env(),
      nowMs: hourly[200]! + HOUR,
      transport: transport((granularity, fromMs) => granularity === "H1" && fromMs === hourly[200] ? [raw(fromMs)] : []),
      sleep: async () => undefined,
    });
    const after = readFileSync(path);
    expect(after.subarray(0, before.length).equals(before)).toBe(true);
    expect(result.h1).toMatchObject({ status: "APPENDED", appended: 1, epochId: h1Epoch });
    expect(result.h4.status).toBe("NO_NEW_COMPLETED_CANDLES");
    expect(result).toMatchObject({
      ordersEnabled: false,
      orderAuthorized: false,
      executionAvailable: false,
      liveTrading: false,
      signalEligible: false,
      activeProvider: "jforex",
      cutover: "not_approved",
    });
    const read = readOandaLedger(path);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.records.filter((record) => record.acquisition === "historical_rest")).toHaveLength(400);
    expect(read.records.filter((record) => record.acquisition === "forward_rest" && record.timeframe === "H1")).toHaveLength(1);
    expect(read.records.filter((record) => record.timeframe === "H4")).toHaveLength(200);
    const report = readOandaSignalReport(path, hourly[200]! + HOUR, "2026-12-20T00:00:00.000Z");
    expect(report.metadata.ledgerStatus).toBe("ok");
    expect(report.metadata.acquisition).toBe("forward_rest");
    expect(report.h1.map((row) => row.strategyId)).toEqual(["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"]);
    expect(report.h4.map((row) => row.strategyId)).toEqual(["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"]);
    expect(report.signalEligible).toBe(false);
    expect(report.ordersEnabled).toBe(false);
    expect(report.orderAuthorized).toBe(false);
    expect(report.executionAvailable).toBe(false);
    expect(report.liveTrading).toBe(false);
    expect(report.activeProvider).toBe("jforex");
    expect(report.cutover).toBe("not_approved");
    expect(resolveCollectionProvider(env()).activeProvider).toBe("jforex");
    expect(resolveCollectionProvider(env()).cutover).toBe("not_approved");
  });

  it("treats an empty completed window as a no-op for each timeframe", async () => {
    const path = tempPath();
    const open = Date.UTC(2026, 11, 15, 12, 0, 0);
    seed(path, open, "H1");
    seed(path, open, "H4");
    let calls = 0;
    const result = await collectOandaForwardCandles({
      path,
      env: env(),
      nowMs: open + HOUR + 30 * 60_000,
      transport: async () => {
        calls += 1;
        return { status: 200, headers: {}, body: "{\"candles\":[]}" };
      },
      sleep: async () => undefined,
    });
    expect(result.h1.status).toBe("NO_NEW_COMPLETED_CANDLES");
    expect(result.h4.status).toBe("NO_NEW_COMPLETED_CANDLES");
    expect(calls).toBe(0);
    expect(readFileSync(path).toString().trim().split("\n")).toHaveLength(2);
  });

  it("does not append a second copy when the same poll is repeated", async () => {
    const path = tempPath();
    const open = Date.UTC(2026, 11, 15, 12, 0, 0);
    seed(path, open, "H1");
    seed(path, open, "H4");
    const run = () => collectOandaForwardCandles({
      path,
      env: env(),
      nowMs: open + 2 * HOUR,
      transport: transport((granularity, fromMs) => granularity === "H1" && fromMs === open + HOUR ? [raw(fromMs)] : []),
      sleep: async () => undefined,
    });
    expect((await run()).h1).toMatchObject({ status: "APPENDED", appended: 1 });
    expect((await run()).h1).toMatchObject({ status: "NO_NEW_COMPLETED_CANDLES", appended: 0 });
    const read = readOandaLedger(path);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.records.filter((record) => record.timeframe === "H1")).toHaveLength(2);
  });

  it("rejects a conflicting or incomplete payload and an older candle without rewriting history", async () => {
    const path = tempPath();
    const open = Date.UTC(2026, 11, 15, 12, 0, 0);
    const first = seed(path, open, "H1");
    seed(path, open, "H4");
    const before = readFileSync(path);
    const conflict = await collectOandaForwardCandles({
      path,
      env: env(),
      nowMs: open + 2 * HOUR,
      transport: transport(() => [raw(open + HOUR, "1.15000"), raw(open + HOUR, "1.16000")]),
      sleep: async () => undefined,
    });
    expect(conflict.h1).toMatchObject({ status: "REJECTED", reason: "conflicting_candle", appended: 0 });
    expect(readFileSync(path).equals(before)).toBe(true);

    const incomplete = await collectOandaForwardCandles({
      path,
      env: env(),
      nowMs: open + 2 * HOUR,
      transport: transport(() => [raw(open + HOUR, "1.15000", false)]),
      sleep: async () => undefined,
    });
    expect(incomplete.h1).toMatchObject({ status: "REJECTED", reason: "incomplete", appended: 0 });
    expect(evaluateForwardStep(open + HOUR, open, HOUR)).toBe("out_of_order");
    const older = await collectOandaForwardCandles({
      path,
      env: env(),
      nowMs: open + 2 * HOUR,
      transport: transport(() => [raw(open - HOUR)]),
      sleep: async () => undefined,
    });
    expect(older.h1.status).toBe("REJECTED");
    expect(older.h1.appended).toBe(0);
    expect(readFileSync(path).equals(before)).toBe(true);
    const reread = readOandaLedger(path);
    expect(reread.status).toBe("ok");
    if (reread.status !== "ok") return;
    expect(reread.records.find((record) => record.timeframe === "H1")?.epochId).toBe(first.epochId);
  });

  it("rejects a future candle through the practice fetch used by the runner", async () => {
    const open = Date.UTC(2026, 11, 15, 14, 0, 0);
    const future = await fetchPracticeCandles({
      env: env(),
      granularity: "H1",
      fromMs: open,
      toMs: open + HOUR,
      nowMs: open + 30 * 60_000,
      transport: transport(() => [raw(open)]),
      sleep: async () => undefined,
    });
    expect(future).toMatchObject({ ok: false, reason: "forming_or_future", ordersEnabled: false, ledgerWritePermitted: false });
    expect(JSON.stringify(future).includes(TOKEN)).toBe(false);
    expect(JSON.stringify(future).includes(ACCOUNT)).toBe(false);
  });

  it("rejects a non-weekend hole without starting a new epoch", async () => {
    const path = tempPath();
    const open = Date.UTC(2026, 11, 15, 12, 0, 0);
    const seeded = seed(path, open, "H1");
    seed(path, open, "H4");
    const result = await collectOandaForwardCandles({
      path,
      env: env(),
      nowMs: open + 4 * HOUR,
      transport: transport((granularity, fromMs) => granularity === "H1" && fromMs === open + 2 * HOUR ? [raw(fromMs)] : []),
      sleep: async () => undefined,
    });
    expect(result.h1).toMatchObject({ status: "REJECTED", reason: "gap", appended: 0, epochId: seeded.epochId });
    const read = readOandaLedger(path);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.records.filter((record) => record.timeframe === "H1")).toHaveLength(1);
    expect(read.records.find((record) => record.timeframe === "H1")?.epochId).toBe(seeded.epochId);
    expect(evaluateForwardStep(open, open + 2 * HOUR, HOUR)).toBe("gap");
  });

  it("accepts an OANDA weekend closure and both New York daylight offsets", async () => {
    for (const start of [Date.UTC(2026, 11, 11), Date.UTC(2026, 6, 10)]) {
      const path = tempPath();
      const friday = hourInNewYork(start, 5, 16);
      const sunday = hourInNewYork(friday, 0, 17);
      expect(oandaCandleOpenIsClosed(friday + HOUR)).toBe(true);
      expect(oandaCandleOpenIsClosed(sunday)).toBe(false);
      const seeded = seed(path, friday, "H1");
      const result = await collectOandaForwardCandles({
        path,
        env: env(),
        nowMs: sunday + HOUR,
        transport: transport((_granularity, fromMs) => fromMs === sunday ? [raw(sunday)] : []),
        sleep: async () => undefined,
      });
      expect(evaluateForwardStep(friday, sunday, HOUR)).toBe("weekend_closure");
      expect(result.h1).toMatchObject({ status: "APPENDED", appended: 1, epochId: seeded.epochId });
      const read = readOandaLedger(path);
      expect(read.status).toBe("ok");
      if (read.status !== "ok") return;
      expect(read.records.at(-1)?.continuity).toBe("weekend_closure");
      expect(read.records.at(-1)?.epochId).toBe(seeded.epochId);
      expect(read.records.at(-1)?.acquisition).toBe("forward_rest");
    }
  });

  it("reports an H1 rejection and an H4 append independently, and the reverse", async () => {
    const open = Date.UTC(2026, 11, 15, 12, 0, 0);
    const h1Gap = tempPath();
    seed(h1Gap, open, "H1");
    seed(h1Gap, open, "H4");
    const gap = await collectOandaForwardCandles({
      path: h1Gap,
      env: env(),
      nowMs: open + 8 * HOUR,
      transport: transport((granularity, fromMs) => {
        if (granularity === "H4" && fromMs === open + FOUR) return [raw(fromMs)];
        return [];
      }),
      sleep: async () => undefined,
    });
    expect(gap.h1).toMatchObject({ status: "REJECTED", reason: "gap" });
    expect(gap.h4).toMatchObject({ status: "APPENDED", appended: 1 });

    const h4Gap = tempPath();
    seed(h4Gap, open, "H1");
    seed(h4Gap, open, "H4");
    const other = await collectOandaForwardCandles({
      path: h4Gap,
      env: env(),
      nowMs: open + 8 * HOUR,
      transport: transport((granularity, fromMs) => granularity === "H1" ? [raw(fromMs)] : []),
      sleep: async () => undefined,
    });
    expect(other.h4).toMatchObject({ status: "REJECTED", reason: "gap" });
    expect(other.h1.status).toBe("APPENDED");
    expect(other.h1.appended).toBeGreaterThan(0);
    const read = readOandaLedger(h4Gap);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.records.some((record) => record.timeframe === "H4" && record.acquisition === "forward_rest")).toBe(false);
    expect(read.records.some((record) => record.timeframe === "H1" && record.acquisition === "forward_rest")).toBe(true);
  });

  it("rejects a different account, an unknown acquisition, and foreign provenance", async () => {
    const path = tempPath();
    const open = Date.UTC(2026, 11, 15, 12, 0, 0);
    seed(path, open, "H1");
    const before = readFileSync(path);
    const mismatch = await collectOandaForwardCandles({
      path,
      env: env(OTHER),
      nowMs: open + 2 * HOUR,
      transport: transport(() => [raw(open + HOUR)]),
      sleep: async () => undefined,
    });
    expect(mismatch.h1).toMatchObject({ status: "REJECTED", reason: "account_fingerprint_changed" });
    expect(mismatch.h4.reason).toBe("account_fingerprint_changed");
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(appendOandaCandle(path, {
      accountId: ACCOUNT,
      candle: raw(open + HOUR),
      granularity: "H1",
      acquisition: "history_backfill" as "historical_rest",
      acceptedAtMs: open + 2 * HOUR,
      nowMs: SEED_NOW,
    })).toEqual({ ok: false, reason: "invalid_acquisition" });

    const read = readOandaLedger(path);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    const base = read.records[0];
    if (base === undefined) return;
    expect(mapOandaLedger([base, { ...base, timeMs: open + HOUR, acquisition: "forward_rest", continuity: "contiguous" }]).ok).toBe(true);
    expect(mapOandaLedger([{ ...base, acquisition: "history_backfill" as "historical_rest" }])).toMatchObject({ ok: false, reason: "invalid_acquisition" });
    expect(mapOandaLedger([{ ...base, provider: "jforex" as "oanda" }])).toMatchObject({ ok: false, reason: "mixed_provider" });
    expect(mapOandaLedger([{ ...base, environment: "live" as "practice" }])).toMatchObject({ ok: false, reason: "invalid_provenance" });
    expect(mapOandaLedger([{ ...base, instrument: "GBP_USD" as "EUR_USD" }])).toMatchObject({ ok: false, reason: "wrong_instrument" });
    expect(mapOandaLedger([{ ...base, priceComponent: "mid" as "bid" }])).toMatchObject({ ok: false, reason: "wrong_price_component" });
  });

  it("keeps a direct historical gap append on a new epoch and refuses the JForex ledger path", async () => {
    const path = tempPath();
    const open = Date.UTC(2026, 11, 15, 12, 0, 0);
    const first = seed(path, open, "H1");
    const gap = appendOandaCandle(path, {
      accountId: ACCOUNT,
      candle: raw(open + 3 * HOUR),
      granularity: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: open + 4 * HOUR,
      nowMs: SEED_NOW,
    });
    expect(gap.ok).toBe(true);
    if (!gap.ok) return;
    expect(gap.gap).toBe(true);
    expect(gap.epochId).not.toBe(first.epochId);

    const blocked = join(tempPath(), "..", "demo-signal-candles", "eurusd-bid.jsonl");
    const refused = await collectOandaForwardCandles({
      path: blocked,
      env: env(),
      nowMs: open + 2 * HOUR,
      transport: transport(() => [raw(open + HOUR)]),
      sleep: async () => undefined,
    });
    expect(refused.h1.reason).toBe("protected_path_rejected");
    expect(refused.h4.reason).toBe("protected_path_rejected");
    expect(existsSync(blocked)).toBe(false);
  });
});
