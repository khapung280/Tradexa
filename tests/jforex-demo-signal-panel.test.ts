import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listStrategies } from "../src/backtest/strategies.ts";
import { assessHistoricalLiveCompatibility } from "../src/jforex/historicalLiveCompatibility.ts";
import {
  appendDemoCandle,
  appendDemoRejection,
  readDemoCandleStore,
  type DemoCandleDraft,
} from "../src/jforex/demoCandleStore.ts";
import { readDemoSignalPanel } from "../src/jforex/demoSignalPanel.ts";
import {
  classifyStrategyDecisions,
  evaluateClosedCandleStrategies,
  MINIMUM_BARS,
  validateClosedBarStructure,
  type LiveCandle,
} from "../src/jforex/liveCandles.ts";
import { handleDashboardRequest } from "../src/web/api.ts";
import { strategyEvidence } from "./jforex-readiness-fixture.ts";

const HOUR = 3_600_000;
const FOUR_HOURS = 14_400_000;
const NOW = Date.UTC(2026, 10, 23, 12, 0, 0);
const ACCOUNT = "ab".repeat(32);
const OTHER = "cd".repeat(32);
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempPath(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-panel-"));
  tempDirs.push(dir);
  return join(dir, name);
}

function candle(timeMs: number, close = 1.1): LiveCandle {
  return { timeMs, open: close, high: close + 0.001, low: close - 0.001, close, volume: 1 };
}

function draft(period: "H1" | "H4", bar: LiveCandle, origin: "on_bar" | "bar_feed"): DemoCandleDraft {
  return {
    period,
    timeMs: bar.timeMs,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    origin,
    accountFingerprint: ACCOUNT,
    acceptedAtMs: NOW,
  };
}

function storeBars(path: string, period: "H1" | "H4", bars: readonly LiveCandle[]): void {
  const origin = period === "H1" ? "on_bar" : "bar_feed";
  for (const bar of bars) {
    expect(appendDemoCandle(path, draft(period, bar, origin)).ok).toBe(true);
  }
}

function flat(start: number, count: number, duration: number): LiveCandle[] {
  return Array.from({ length: count }, (_, index) => candle(start + index * duration));
}

describe("DEMO signal panel", () => {
  it("stays disconnected and does not invent a candidate when the store is absent", () => {
    const panel = readDemoSignalPanel(tempPath("missing.jsonl"), NOW);
    expect(panel.panelState).toBe("DEMO_NOT_CONNECTED");
    expect(panel.candidate).toBeNull();
    expect(panel.historicalCandlesUsed).toBe(false);
    expect(panel.orderAuthorized).toBe(false);
    expect(panel.executionAvailable).toBe(false);
    expect(panel.manualDemoExecutionEnabled).toBe(false);
    expect(panel.liveTradingEnabled).toBe(false);
  });

  it("shows warm-up below 200 bars and blocks either timeframe alone", () => {
    expect(MINIMUM_BARS).toBe(200);
    const short = flat(NOW - 199 * HOUR, 199, HOUR);
    const full = flat(NOW - 200 * HOUR, 200, HOUR);
    expect(validateClosedBarStructure(short, HOUR, NOW).status).toBe("insufficient_history");
    expect(validateClosedBarStructure(full, HOUR, NOW).status).toBe("valid");
    expect(validateClosedBarStructure(flat(NOW - 199 * FOUR_HOURS, 199, FOUR_HOURS), FOUR_HOURS, NOW).status).toBe("insufficient_history");
    expect(evaluateClosedCandleStrategies({ hourly: full, fourHour: short, nowMs: NOW }).verdict).toBe("INSUFFICIENT DATA");

    const warming = tempPath("warming.jsonl");
    storeBars(warming, "H1", flat(NOW - 2 * HOUR, 2, HOUR));
    storeBars(warming, "H4", [candle(NOW - FOUR_HOURS)]);
    const panel = readDemoSignalPanel(warming, NOW);
    expect(panel.panelState).toBe("COLLECTING_WARMUP");
    expect(panel.warmupEligible).toBe(false);
    expect(panel.candidate).toBeNull();
    expect(panel.h1AcceptedCount).toBe(2);
    expect(panel.h4AcceptedCount).toBe(1);

    const hourlyOnly = tempPath("hourly.jsonl");
    storeBars(hourlyOnly, "H1", full);
    const onlyHour = readDemoSignalPanel(hourlyOnly, NOW);
    expect(onlyHour.panelState).toBe("INSUFFICIENT_DATA");
    expect(onlyHour.candidate).toBeNull();
    expect(onlyHour.h1AcceptedCount).toBe(200);
    expect(onlyHour.h4AcceptedCount).toBe(0);
  });

  it("rejects a forming bar, an out-of-order bar, a weekend-safe span, and a gap", () => {
    const formingPath = tempPath("forming.jsonl");
    expect(appendDemoCandle(formingPath, draft("H1", candle(NOW - HOUR / 2), "on_bar")).ok).toBe(true);
    expect(readDemoSignalPanel(formingPath, NOW).panelState).toBe("WAITING_FOR_COMPLETED_CANDLE");
    expect(readDemoSignalPanel(formingPath, NOW).candidate).toBeNull();

    const ordered = tempPath("order.jsonl");
    expect(appendDemoCandle(ordered, draft("H1", candle(NOW - HOUR), "on_bar")).ok).toBe(true);
    expect(appendDemoCandle(ordered, draft("H1", candle(NOW - 2 * HOUR), "on_bar"))).toEqual({ ok: false, reason: "out_of_order" });
    const orderedRead = readDemoCandleStore(ordered);
    expect(orderedRead.status).toBe("ok");
    if (orderedRead.status === "ok") {
      expect(orderedRead.records).toHaveLength(1);
    }

    const weekend = tempPath("weekend.jsonl");
    const friday = Date.UTC(2026, 10, 20, 21, 0, 0);
    const sunday = Date.UTC(2026, 10, 22, 22, 0, 0);
    expect(appendDemoCandle(weekend, draft("H1", candle(friday), "on_bar")).ok).toBe(true);
    expect(appendDemoCandle(weekend, draft("H1", candle(sunday), "on_bar")).ok).toBe(true);
    expect(appendDemoCandle(weekend, draft("H4", candle(friday), "bar_feed")).ok).toBe(true);
    const weekendPanel = readDemoSignalPanel(weekend, NOW);
    expect(weekendPanel.panelState).toBe("COLLECTING_WARMUP");
    expect(weekendPanel.continuityStatus).toContain("weekend_closure");
    expect(weekendPanel.continuityStatus).not.toContain("restarted_after_gap");
    expect(weekendPanel.h1EpochId).toBe(`e-${friday}`);

    const gap = tempPath("gap.jsonl");
    expect(appendDemoCandle(gap, draft("H1", candle(NOW - 10 * HOUR), "on_bar")).ok).toBe(true);
    expect(appendDemoCandle(gap, draft("H1", candle(NOW - 4 * HOUR), "on_bar")).ok).toBe(true);
    expect(appendDemoCandle(gap, draft("H4", candle(NOW - FOUR_HOURS), "bar_feed")).ok).toBe(true);
    const gapped = readDemoSignalPanel(gap, NOW);
    expect(gapped.panelState).toBe("DATA_GAP");
    expect(gapped.candidate).toBeNull();
    expect(gapped.h1AcceptedCount).toBe(1);
    expect(gapped.continuityStatus).toContain("restarted_after_gap");
  });

  it("keeps a foreign fingerprint, a corrupt line, and a forbidden origin out of the candidate", () => {
    const path = tempPath("accounts.jsonl");
    expect(appendDemoCandle(path, draft("H1", candle(NOW - HOUR), "on_bar")).ok).toBe(true);
    expect(appendDemoCandle(path, { ...draft("H1", candle(NOW - HOUR), "on_bar"), accountFingerprint: OTHER }).ok).toBe(true);
    const mixed = readDemoSignalPanel(path, NOW);
    expect(mixed.panelState).toBe("PROVENANCE_REJECTED");
    expect(mixed.detail).toBe("multiple_account_fingerprints");
    expect(mixed.candidate).toBeNull();
    expect(mixed.h1AcceptedCount).toBe(0);

    const corrupt = tempPath("corrupt.jsonl");
    writeFileSync(corrupt, "{\"v\":1}\n{");
    const before = readFileSync(corrupt);
    const rejected = readDemoSignalPanel(corrupt, NOW);
    expect(rejected.panelState).toBe("PROVENANCE_REJECTED");
    expect(rejected.candidate).toBeNull();
    expect(readFileSync(corrupt).equals(before)).toBe(true);

    const forbidden = tempPath("forbidden.jsonl");
    writeFileSync(forbidden, `${JSON.stringify({ ...draft("H1", candle(NOW - HOUR), "on_bar"), origin: "history_backfill", v: 1, environment: "DEMO", instrument: "EURUSD", offerSide: "BID", acceptance: "accepted", continuity: "epoch_start", epochId: "e-1" })}\n`);
    expect(readDemoSignalPanel(forbidden, NOW).panelState).toBe("PROVENANCE_REJECTED");
    expect(appendDemoCandle(tempPath("h4-origin.jsonl"), draft("H4", candle(NOW - FOUR_HOURS), "on_bar"))).toEqual({ ok: false, reason: "forbidden_origin" });
    expect(appendDemoRejection(forbidden, { timeframe: "H1", timeMs: NOW - HOUR, origin: "history_backfill", reason: "wrong_origin", recordedAtMs: NOW }).ok).toBe(true);
  });

  it("restores the same active epoch after the writer stops", () => {
    const path = tempPath("restart.jsonl");
    storeBars(path, "H1", flat(NOW - 2 * HOUR, 2, HOUR));
    storeBars(path, "H4", [candle(NOW - FOUR_HOURS)]);
    const first = readDemoSignalPanel(path, NOW);
    const second = readDemoSignalPanel(path, NOW);
    expect(second.h1AcceptedCount).toBe(first.h1AcceptedCount);
    expect(second.h4AcceptedCount).toBe(first.h4AcceptedCount);
    expect(second.h1EpochId).toBe(first.h1EpochId);
    expect(second.accountFingerprintMasked).toBe(`${ACCOUNT.slice(0, 6)}…${ACCOUNT.slice(-4)}`);
    expect(JSON.stringify(second)).not.toContain(ACCOUNT);
  });

  it("shows a sell candidate only from the existing evaluator", () => {
    const sell = strategyEvidence(NOW, "sell_candidate");
    const path = tempPath("sell.jsonl");
    storeBars(path, "H1", sell.hourlyBars);
    storeBars(path, "H4", sell.fourHourBars);
    const evaluated = evaluateClosedCandleStrategies({ hourly: sell.hourlyBars, fourHour: sell.fourHourBars, nowMs: NOW });
    const panel = readDemoSignalPanel(path, NOW);
    expect(evaluated.verdict).toBe("SELL CANDIDATE");
    expect(panel.panelState).toBe("SELL_CANDIDATE");
    expect(panel.consensus).toBe("SELL CANDIDATE");
    expect(panel.candidate?.direction).toBe("SELL");
    expect(panel.candidate?.instrument).toBe("EURUSD");
    expect(panel.candidate?.h1Decisions).toHaveLength(5);
    expect(panel.candidate?.h4Decisions).toHaveLength(5);
    expect(panel.candidate?.provenance).toEqual({ environment: "DEMO", offerSide: "BID", h1Origin: "on_bar", h4Origin: "bar_feed" });
    expect(panel.candidate?.evidenceReference).toContain("H1:");
    expect(JSON.stringify(panel)).not.toContain(ACCOUNT);
    expect(panel.orderAuthorized).toBe(false);
  });

  it("does not turn a standing trend into a candidate", () => {
    const standing = strategyEvidence(NOW, "standing_trend");
    const quiet = tempPath("standing.jsonl");
    storeBars(quiet, "H1", standing.hourlyBars);
    storeBars(quiet, "H4", standing.fourHourBars);
    const panel = readDemoSignalPanel(quiet, NOW);
    expect(panel.panelState).toBe("NO_VALID_SIGNAL");
    expect(panel.candidate).toBeNull();
  });

  it("does not turn disagreement into a candidate", () => {
    const sell = strategyEvidence(NOW, "sell_candidate");
    const fourHour = sell.fourHourBars.map((bar) => ({
      ...bar,
      open: 2.4 - bar.close,
      high: 2.4 - bar.close + 0.0002,
      low: 2.4 - bar.close - 0.0002,
      close: 2.4 - bar.close,
    }));
    const opposed = tempPath("opposed.jsonl");
    storeBars(opposed, "H1", sell.hourlyBars);
    storeBars(opposed, "H4", fourHour);
    const evaluated = evaluateClosedCandleStrategies({ hourly: sell.hourlyBars, fourHour, nowMs: NOW });
    const panel = readDemoSignalPanel(opposed, NOW);
    expect(evaluated.verdict).toBe("STRATEGY DISAGREEMENT");
    expect(panel.panelState).toBe("NO_VALID_SIGNAL");
    expect(panel.consensus).toBe("STRATEGY DISAGREEMENT");
    expect(panel.candidate).toBeNull();
  });

  it("marks a complete but old series stale and keeps the historical gate closed", () => {
    const path = tempPath("stale.jsonl");
    const shift = 5 * 24 * HOUR;
    storeBars(path, "H1", flat(NOW - shift - 200 * HOUR, 200, HOUR));
    storeBars(path, "H4", flat(NOW - shift - 200 * FOUR_HOURS, 200, FOUR_HOURS));
    const panel = readDemoSignalPanel(path, NOW);
    expect(panel.panelState).toBe("SIGNAL_STALE");
    expect(panel.warmupEligible).toBe(true);
    expect(panel.candidate).toBeNull();
    expect(assessHistoricalLiveCompatibility({ historical: null, liveHourly: [], liveFourHour: [] }).continuityGateOpen).toBe(false);
    expect(listStrategies().map((strategy) => strategy.id)).toEqual(["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"]);
    expect(classifyStrategyDecisions("valid", "valid", [
      { id: "EMA_TREND", decision: "buy" },
      { id: "EMA_TREND", decision: "sell" },
    ])).toBe("STRATEGY DISAGREEMENT");
    expect(classifyStrategyDecisions("valid", "valid", [
      { id: "EMA_TREND", decision: "buy" },
      { id: "EMA_TREND", decision: "buy" },
    ])).toBe("NO VALID SIGNAL");
  });

  it("serves the panel from the dashboard without using a fixture as the live candidate", async () => {
    const missing = await handleDashboardRequest({
      method: "GET",
      path: "/api/demo-signal",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
      demoCandleStorePath: tempPath("absent.jsonl"),
    });
    const body = JSON.parse(missing.body) as { panelState: string; candidate: unknown; historicalCandlesUsed: boolean; orderAuthorized: boolean };
    expect(missing.status).toBe(200);
    expect(body.panelState).toBe("DEMO_NOT_CONNECTED");
    expect(body.candidate).toBeNull();
    expect(body.historicalCandlesUsed).toBe(false);
    expect(body.orderAuthorized).toBe(false);
    expect(missing.body).not.toContain("BUY CANDIDATE");
    expect(missing.body).not.toContain("SELL CANDIDATE");
    const posted = await handleDashboardRequest({
      method: "POST",
      path: "/api/demo-signal",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(posted.status).toBe(405);
    const page = readFileSync("src/web/public/app.js", "utf8");
    const html = readFileSync("src/web/public/index.html", "utf8");
    expect(page).toContain("/api/demo-signal");
    expect(page).toContain("Historical CSV. Not DEMO callback data.");
    expect(page).toContain("<h2>DEMO signal</h2>");
    expect(page).not.toContain("submitOrder");
    expect(html).toContain("data-page=\"demo-signal\"");
    expect(html).toContain("Demo signal");
  });
});
