import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { appendDemoCandle, custodyAcceptsClosedBar } from "../src/jforex/demoCandleStore.js";
import { MINIMUM_BARS } from "../src/jforex/liveCandles.js";
import {
  activeOandaSeries,
  appendOandaCandle,
  fingerprintOandaAccount,
  OANDA_PRACTICE_LEDGER_RELATIVE_PATH,
  readOandaLedger,
} from "../src/oanda/ledger.js";
import { oandaGenuineSignalStatus, resolveCollectionProvider } from "../src/oanda/marketData.js";
import { oandaCandleOpenIsClosed, oandaNewYorkParts } from "../src/oanda/session.js";

const HOUR = 3_600_000;
const FOUR_HOURS = 14_400_000;
const NOW = Date.UTC(2026, 11, 20, 0, 0, 0);
const ACCOUNT = "101-001-9999999-001";
const OTHER = "101-001-8888888-002";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function tempPath(name: string): string {
  const directory = mkdtempSync(join(tmpdir(), "tradexa-oanda-ledger-"));
  directories.push(directory);
  return join(directory, name);
}

function raw(timeMs: number, volume = 12, close = "1.15000"): Record<string, unknown> {
  return {
    complete: true,
    volume,
    time: new Date(timeMs).toISOString(),
    bid: { o: "1.10000", h: "1.20000", l: "1.00000", c: close },
    ask: { o: "9.90000", h: "9.90000", l: "9.90000", c: "9.90000" },
  };
}

function append(
  path: string,
  timeMs: number,
  granularity: "H1" | "H4" = "H1",
  volume = 12,
  close = "1.15000",
  acquisition: "historical_rest" | "forward_rest" = "historical_rest",
) {
  return appendOandaCandle(path, {
    accountId: ACCOUNT,
    candle: raw(timeMs, volume, close),
    granularity,
    acquisition,
    acceptedAtMs: timeMs + (granularity === "H1" ? HOUR : FOUR_HOURS),
    nowMs: NOW,
  });
}

function hourInNewYork(start: number, weekday: number, hour: number): number {
  for (let time = start; time < start + 21 * 24 * HOUR; time += HOUR) {
    const parts = oandaNewYorkParts(time);
    if (parts?.weekday === weekday && parts.hour === hour) {
      return time;
    }
  }
  throw new Error("session_time_not_found");
}

describe("OANDA practice ledger", () => {
  it("appends H1 and H4 on independent epochs and keeps the account id out of the file", () => {
    const path = tempPath("both.jsonl");
    const open = Date.UTC(2026, 11, 14, 12, 0, 0);
    const hourly = append(path, open, "H1");
    const fourHour = append(path, open, "H4");
    expect(hourly.ok && fourHour.ok).toBe(true);
    if (!hourly.ok || !fourHour.ok) return;
    expect(hourly.epochId).not.toBe(fourHour.epochId);
    expect(hourly.accountFingerprint).toBe(fingerprintOandaAccount(ACCOUNT));
    expect(hourly.accountFingerprint).toMatch(/^[0-9a-f]{64}$/);
    const text = readFileSync(path, "utf8");
    expect(text.includes(ACCOUNT)).toBe(false);
    expect(text.includes(OTHER)).toBe(false);
    const read = readOandaLedger(path);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    const active = activeOandaSeries(read.records);
    expect(active.status).toBe("ok");
    if (active.status !== "ok") return;
    expect(active.h1).toHaveLength(1);
    expect(active.h4).toHaveLength(1);
    expect(active.h1EpochId).toBe(hourly.epochId);
    expect(active.h4EpochId).toBe(fourHour.epochId);
    expect(active.signalEligible).toBe(false);
    expect(active.ordersEnabled).toBe(false);
    expect(read.records.every((record) => record.provider === "oanda" && record.source === "oanda_rest_candle" && record.acquisition === "historical_rest" && record.priceComponent === "bid")).toBe(true);
  });

  it("accepts a complete zero-volume candle and rejects an incomplete or invalid one", () => {
    const path = tempPath("volume.jsonl");
    const open = Date.UTC(2026, 11, 14, 12, 0, 0);
    const stored = append(path, open, "H1", 0);
    expect(stored.ok).toBe(true);
    const read = readOandaLedger(path);
    expect(read.status).toBe("ok");
    if (read.status === "ok") expect(read.records[0]?.volume).toBe(0);

    const incomplete = tempPath("incomplete.jsonl");
    expect(appendOandaCandle(incomplete, {
      accountId: ACCOUNT,
      candle: { ...raw(open), complete: false },
      granularity: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: open + HOUR,
      nowMs: NOW,
    })).toEqual({ ok: false, reason: "incomplete" });
    expect(existsSync(incomplete)).toBe(false);

    const invalid = tempPath("invalid.jsonl");
    expect(appendOandaCandle(invalid, {
      accountId: ACCOUNT,
      candle: raw(open, 12, "0.50000"),
      granularity: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: open + HOUR,
      nowMs: NOW,
    }).ok).toBe(false);
    expect(existsSync(invalid)).toBe(false);
  });

  it("does not append a duplicate and does not overwrite a conflicting price", () => {
    const path = tempPath("dup.jsonl");
    const open = Date.UTC(2026, 11, 14, 13, 0, 0);
    expect(append(path, open).ok).toBe(true);
    const before = readFileSync(path);
    const duplicate = append(path, open);
    expect(duplicate).toMatchObject({ ok: true, duplicate: true });
    expect(readFileSync(path).equals(before)).toBe(true);

    const conflict = append(path, open, "H1", 12, "1.16000");
    expect(conflict).toEqual({ ok: false, reason: "conflicting_candle" });
    expect(readFileSync(path).equals(before)).toBe(true);
  });

  it("rejects an out-of-order candle and starts a new epoch after a weekday gap", () => {
    const path = tempPath("order.jsonl");
    const first = Date.UTC(2026, 11, 14, 10, 0, 0);
    const second = first + 2 * HOUR;
    const opened = append(path, second);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const before = readFileSync(path);
    expect(append(path, first)).toEqual({ ok: false, reason: "out_of_order" });
    expect(readFileSync(path).equals(before)).toBe(true);

    const gapped = tempPath("gap.jsonl");
    const start = append(gapped, first);
    const next = append(gapped, second);
    expect(start.ok && next.ok).toBe(true);
    if (!start.ok || !next.ok) return;
    expect(next.gap).toBe(true);
    expect(next.epochId).not.toBe(start.epochId);
    const read = readOandaLedger(gapped);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    expect(read.records).toHaveLength(2);
    const active = activeOandaSeries(read.records);
    expect(active.status).toBe("ok");
    if (active.status !== "ok") return;
    expect(active.h1).toHaveLength(1);
    expect(active.h1EpochId).toBe(next.epochId);
    const reread = readOandaLedger(gapped);
    expect(reread).toEqual(read);
  });

  it("keeps a weekend closure in one epoch for both New York standard and daylight time", () => {
    const winterClose = hourInNewYork(Date.UTC(2026, 11, 11), 5, 16);
    const winterOpen = hourInNewYork(winterClose, 0, 17);
    expect(oandaCandleOpenIsClosed(winterClose)).toBe(false);
    expect(oandaCandleOpenIsClosed(winterClose + HOUR)).toBe(true);
    expect(oandaCandleOpenIsClosed(winterOpen)).toBe(false);
    const winter = tempPath("winter.jsonl");
    const winterFirst = append(winter, winterClose);
    const winterNext = append(winter, winterOpen);
    expect(winterNext).toMatchObject({ ok: true, gap: false, continuity: "weekend_closure" });
    if (winterFirst.ok && winterNext.ok) expect(winterNext.epochId).toBe(winterFirst.epochId);

    const summerClose = hourInNewYork(Date.UTC(2026, 6, 10), 5, 16);
    const summerOpen = hourInNewYork(summerClose, 0, 17);
    expect(oandaNewYorkParts(summerClose)?.hour).toBe(16);
    expect(oandaCandleOpenIsClosed(summerClose + HOUR)).toBe(true);
    const summer = tempPath("summer.jsonl");
    const summerFirst = append(summer, summerClose);
    const summerNext = append(summer, summerOpen);
    expect(summerNext).toMatchObject({ ok: true, continuity: "weekend_closure" });
    if (summerFirst.ok && summerNext.ok) expect(summerNext.epochId).toBe(summerFirst.epochId);
  });

  it("does not treat a Dukascopy Friday 22:00 UTC span as an OANDA weekend when a tradable hour is missing", () => {
    const path = tempPath("dukascopy-span.jsonl");
    const friday = Date.UTC(2026, 11, 11, 20, 0, 0);
    const sunday = Date.UTC(2026, 11, 13, 22, 0, 0);
    expect(new Date(friday).getUTCDay()).toBe(5);
    expect(oandaCandleOpenIsClosed(friday + HOUR)).toBe(false);
    const first = append(path, friday);
    const next = append(path, sunday);
    expect(first.ok && next.ok).toBe(true);
    if (!first.ok || !next.ok) return;
    expect(next.gap).toBe(true);
    expect(next.epochId).not.toBe(first.epochId);
  });

  it("fails closed on corruption or another provider and does not rewrite the file", () => {
    const path = tempPath("corrupt.jsonl");
    writeFileSync(path, "{\"provider\":\"jforex\"}\n");
    const before = readFileSync(path);
    expect(readOandaLedger(path)).toEqual({ status: "corrupt", reason: "store_record_invalid" });
    expect(append(path, Date.UTC(2026, 11, 14, 12, 0, 0))).toEqual({ ok: false, reason: "store_record_invalid" });
    expect(readFileSync(path).equals(before)).toBe(true);

    const foreign = tempPath("origin.jsonl");
    const open = Date.UTC(2026, 11, 14, 12, 0, 0);
    expect(append(foreign, open).ok).toBe(true);
    const line = readFileSync(foreign, "utf8").trim();
    const tampered = line.replace("oanda_rest_candle", "on_bar");
    writeFileSync(foreign, `${tampered}\n`);
    const frozen = readFileSync(foreign);
    expect(readOandaLedger(foreign).status).toBe("corrupt");
    expect(append(foreign, open + HOUR).ok).toBe(false);
    expect(readFileSync(foreign).equals(frozen)).toBe(true);
  });

  it("rejects a second account and isolates the JForex ledger path", () => {
    const path = tempPath("account.jsonl");
    const open = Date.UTC(2026, 11, 14, 12, 0, 0);
    expect(append(path, open).ok).toBe(true);
    const before = readFileSync(path);
    expect(appendOandaCandle(path, {
      accountId: OTHER,
      candle: raw(open + HOUR),
      granularity: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: open + 2 * HOUR,
      nowMs: NOW,
    })).toEqual({ ok: false, reason: "account_fingerprint_changed" });
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(fingerprintOandaAccount(ACCOUNT)).not.toBe(fingerprintOandaAccount(OTHER));

    const jforexPath = tempPath("demo-signal-candles/eurusd-bid.jsonl");
    expect(append(jforexPath, open)).toEqual({ ok: false, reason: "protected_path_rejected" });
    expect(existsSync(jforexPath)).toBe(false);
    const oandaPath = tempPath("oanda-practice-candles/eurusd-bid.jsonl");
    expect(appendDemoCandle(oandaPath, {
      period: "H1",
      timeMs: open,
      open: 1.1,
      high: 1.2,
      low: 1,
      close: 1.15,
      volume: 1,
      origin: "on_bar",
      accountFingerprint: "ab".repeat(32),
      acceptedAtMs: NOW,
    })).toEqual({ ok: false, reason: "protected_path_rejected" });
    expect(existsSync(oandaPath)).toBe(false);
    expect(custodyAcceptsClosedBar("oanda_rest_candle", "accepted", "H1")).toBe(false);
    expect(custodyAcceptsClosedBar("on_bar", "accepted", "H1")).toBe(true);
    expect(custodyAcceptsClosedBar("bar_feed", "accepted", "H4")).toBe(true);
    expect(custodyAcceptsClosedBar("history_backfill", "accepted", "H1")).toBe(false);
  });

  it("requires historical or forward acquisition metadata and rejects a record that omits it", () => {
    const historical = tempPath("historical.jsonl");
    const open = Date.UTC(2026, 11, 14, 12, 0, 0);
    expect(append(historical, open, "H1", 12, "1.15000", "historical_rest").ok).toBe(true);
    const historicalRead = readOandaLedger(historical);
    expect(historicalRead.status).toBe("ok");
    if (historicalRead.status === "ok") {
      expect(historicalRead.records[0]?.acquisition).toBe("historical_rest");
      expect(historicalRead.records[0]?.source).toBe("oanda_rest_candle");
    }
    expect(readOandaLedger(historical)).toEqual(historicalRead);

    const forward = tempPath("forward.jsonl");
    expect(append(forward, open, "H1", 12, "1.15000", "forward_rest").ok).toBe(true);
    const forwardRead = readOandaLedger(forward);
    expect(forwardRead.status).toBe("ok");
    if (forwardRead.status === "ok") expect(forwardRead.records[0]?.acquisition).toBe("forward_rest");

    const rejected = tempPath("bad-acquisition.jsonl");
    expect(appendOandaCandle(rejected, {
      accountId: ACCOUNT,
      candle: raw(open),
      granularity: "H1",
      acquisition: "history_backfill" as "historical_rest",
      acceptedAtMs: open + HOUR,
      nowMs: NOW,
    })).toEqual({ ok: false, reason: "invalid_acquisition" });
    expect(existsSync(rejected)).toBe(false);

    const legacy = tempPath("legacy.jsonl");
    expect(append(legacy, open).ok).toBe(true);
    const legacyLine = JSON.parse(readFileSync(legacy, "utf8")) as Record<string, unknown>;
    delete legacyLine.acquisition;
    writeFileSync(legacy, `${JSON.stringify(legacyLine)}\n`);
    const frozen = readFileSync(legacy);
    expect(readOandaLedger(legacy)).toEqual({ status: "corrupt", reason: "store_record_invalid" });
    expect(append(legacy, open + HOUR).ok).toBe(false);
    expect(readFileSync(legacy).equals(frozen)).toBe(true);
    expect(frozen.toString("utf8").includes(ACCOUNT)).toBe(false);
  });

  it("does not create the production ledger or make OANDA the active provider", () => {
    expect(OANDA_PRACTICE_LEDGER_RELATIVE_PATH).toBe("output/oanda-practice-candles/eurusd-bid.jsonl");
    const productionPath = join(process.cwd(), OANDA_PRACTICE_LEDGER_RELATIVE_PATH);
    const before = existsSync(productionPath) ? readFileSync(productionPath) : null;
    const decision = resolveCollectionProvider({ MARKET_DATA_PROVIDER: "oanda" });
    expect(decision.activeProvider).toBe("jforex");
    expect(decision.cutover).toBe("not_approved");
    expect(decision.ordersEnabled).toBe(false);
    expect(decision.liveTradingEnabled).toBe(false);
    expect(oandaGenuineSignalStatus(MINIMUM_BARS, MINIMUM_BARS, MINIMUM_BARS).eligible).toBe(false);
    const after = existsSync(productionPath) ? readFileSync(productionPath) : null;
    expect(after === null && before === null || (after !== null && before !== null && after.equals(before))).toBe(true);
  });
});
