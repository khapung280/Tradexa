import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { parseYahooChart, readOfflineChart, splitSessions, fullSessions } from "../src/trader-timemachine/bars.ts";
import { simulate } from "../src/trader-timemachine/simulate.ts";
import { runTraderTimemachine } from "../src/trader-timemachine/cli.ts";
import { selectPaperIexEnv } from "../src/trader-alpaca-auth/run.ts";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";
import { parseNow } from "../src/trader-timemachine/clock.ts";
import { TraderTimemachineError } from "../src/trader-timemachine/errors.ts";
import { historyReplay } from "../src/trader-timemachine/history.ts";
import { normalizePlan } from "../src/trader-timemachine/plan.ts";
import { PythonRandom } from "../src/trader-timemachine/rng.ts";
import { centsAway, pythonRound } from "../src/trader-timemachine/round.ts";
import { reportTimemachine } from "../src/trader-timemachine/report.ts";
import { runTimemachine } from "../src/trader-timemachine/run.ts";
import { lean, verdict, verdictNotes } from "../src/trader-timemachine/verdict.ts";
import { buildTraderExitPlan } from "../src/trader-exit/plan.ts";
import { readPlanDocument } from "../src/trader-exit/persist.ts";

const TSLA = "tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz";
const NOW = "2026-10-19 10:50";
const PLAN = {
  created_by: "trader-exit",
  symbol: "TSLA",
  side: "buy",
  date: "2026-10-19",
  setup: "orb",
  entry: 364.18,
  entry_time: "10:15 AM",
  entry_bar: 8,
  interval: "5m",
  opening_range: { high: 362.18, low: 354.47, minutes: 15 },
  stop: 358.32,
  stop_rule: "or_mid",
  stop_label: "opening-range midpoint",
  target: 370.04,
  target_r: 1,
  target_label: "1R (one times the risk)",
  risk_per_share: 5.86,
  reward_risk: 1,
  flat_by: "15:55",
};

function chart() {
  const file = readOfflineChart(TSLA, "TSLA");
  return parseYahooChart(file.text, "TSLA", parseNow(NOW), "offline", "offline", false);
}

function machine(plan = normalizePlan(PLAN), extra: { replays?: number; seed?: number; window?: number; until?: string | null; now?: string } = {}) {
  return runTimemachine({
    chart: extra.now === undefined ? chart() : parseYahooChart(readOfflineChart(TSLA, "TSLA").text, "TSLA", parseNow(extra.now), "offline", "offline", false),
    plan,
    nowMs: parseNow(extra.now ?? NOW),
    replays: extra.replays ?? 10000,
    seed: extra.seed ?? 19,
    window: extra.window ?? 2,
    until: extra.until ?? null,
  });
}

async function cli(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runTraderTimemachine(argv, {
    log: (line) => out.push(line),
    error: (line) => err.push(line),
    allowNetwork: false,
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("trader-timemachine rng and rounding", () => {
  it("matches Python Random(19) draws", () => {
    const rng = new PythonRandom(19);
    expect(Array.from({ length: 8 }, () => rng.randint(-2, 2))).toEqual([-2, 2, -2, 2, -1, 1, 0, 2]);
    expect(rng.choice([...Array(59).keys()])).toBe(18);
  });

  it("rounds stops away from the entry", () => {
    expect(centsAway(358.325, true)).toBe(358.32);
    expect(centsAway(358.325, false)).toBe(358.33);
    expect(pythonRound(1.25, 1)).toBe(1.2);
    expect(pythonRound(1.35, 1)).toBe(1.4);
  });
});

describe("trader-timemachine reel fixture", () => {
  it("matches the reference odds, history, and verdict", () => {
    const doc = machine();
    expect(doc.mc.replays).toBe(10000);
    expect(doc.mc.seed).toBe(19);
    expect(doc.mc.window).toBe(2);
    expect(doc.mc.until).toBe("16:00");
    expect(doc.mc.pool_sessions).toBe(59);
    expect(doc.mc.bars_left).toBe(69);
    expect([doc.mc.pool_from, doc.mc.pool_to]).toEqual(["2026-07-27", "2026-10-16"]);
    expect(doc.mc.p_target).toBe(0.2938);
    expect(doc.mc.p_stop).toBe(0.2548);
    expect(doc.mc.p_neither).toBe(0.4514);
    expect(doc.mc.p_green).toBe(0.5168);
    expect(doc.mc.median_close).toBe(364.36);
    expect(doc.mc.p5_close).toBe(355.54);
    expect(doc.mc.p95_close).toBe(373.54);
    expect(doc.mc.avg_R).toBe(0.034);
    expect(doc.mc.r_at_target).toBe(1);
    expect(doc.mc.hist).toEqual({
      lo: 351.75,
      hi: 377.39,
      bins: [107, 109, 128, 199, 252, 331, 465, 571, 689, 694, 757, 811, 761, 732, 686, 558, 503, 452, 327, 244, 160, 125, 102, 78],
    });
    expect(doc.mc.bands[0]).toEqual([364.18, 364.18, 364.18, 364.18, 364.18]);
    expect(doc.mc.bands.at(-1)).toEqual([355.42, 360.91, 364.46, 368.12, 373.65]);
    expect(doc.mc.sample_paths).toHaveLength(160);
    expect(doc.history.sessions).toBe(59);
    expect(doc.history.triggered).toBe(33);
    expect([doc.history.target, doc.history.stop, doc.history.close, doc.history.green]).toEqual([13, 15, 5, 15]);
    expect(doc.history.avg_R).toBe(-0.062);
    expect(doc.history.rule).toEqual({ setup: "orb", or_minutes: 15, stop_rule: "or_mid", target_r: 1 });
    expect(doc.history.trades[0]).toMatchObject({ date: "2026-07-28", entry: 307.97, stop: 304.89, target: 311.05, outcome: "target" });
    expect(doc.verdict).toBe("Close to a coin flip: target first 29.4 % vs stop first 25.5 %.");
    expect(doc.verdict_notes).toEqual(["45.1 % of the replays hit neither by 4:00 PM; the price at 4:00 PM decides those."]);
    const until = machine(normalizePlan(PLAN), { replays: 200, until: "15:55" });
    expect(until.mc.until).toBe("15:55");
    expect(until.mc.bars_left).toBe(68);
    const twoR = machine(normalizePlan({ ...PLAN, target: 375.9 }));
    expect(twoR.mc.r_at_target).toBe(2);
    expect(twoR.mc.p_target).toBe(0.0397);
    expect(twoR.mc.p_stop).toBe(0.2558);
    expect(twoR.mc.p_neither).toBe(0.7045);
    expect(twoR.mc.avg_R).toBe(0.042);
    expect(twoR.verdict.startsWith("Strongly toward the stop")).toBe(true);
    const share = lean(doc.mc);
    expect(share?.share).toBeCloseTo(0.536, 3);
    const text = reportTimemachine(doc).join("\n");
    expect(text).toContain("target first   29.4 %");
    expect(text).toContain("not a prediction");
    expect(text.toLowerCase()).not.toContain("profit");
    expect(text).not.toContain("P&L");
    expect(doc.ordersEnabled).toBe(false);
  }, 30000);

  it("is deterministic for the same seed and changes with another seed", () => {
    const a = machine(normalizePlan(PLAN), { replays: 2000, seed: 5 });
    const b = machine(normalizePlan(PLAN), { replays: 2000, seed: 5 });
    expect(a.mc).toEqual(b.mc);
    const other = machine(normalizePlan(PLAN), { replays: 10000, seed: 7 });
    expect([other.mc.p_target, other.mc.p_stop, other.mc.median_close]).not.toEqual([0.2938, 0.2548, 364.36]);
  }, 30000);
});

describe("trader-timemachine refusals and data rules", () => {
  it("drops the in-progress tick and refuses a missing entry bar", () => {
    const parsed = chart();
    expect(parsed.dropped).toEqual({ no_price: 0, off_grid: 1, not_complete: 1, outside_hours: 0 });
    expect(parsed.bars.at(-1)).toMatchObject({ date: "2026-10-19", start: "10:40", slot: 14 });
    expect(() => machine(normalizePlan(PLAN), { now: "2026-10-19 10:12", replays: 10 })).toThrow(/not in the data/);
    expect(() => machine(normalizePlan({ ...PLAN, date: "2026-10-20" }), { replays: 10 })).toThrow(/no bars for that day/);
  });

  it("refuses invalid plans, 1-minute bars, and too few sessions", () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...PLAN, entry_time: "10:17 AM", entry_bar: null }, "5-minute grid"],
      [{ ...PLAN, entry_time: "4:00 PM", entry_bar: null }, "between 9:35 AM and 3:55 PM"],
      [{ ...PLAN, entry_bar: 9 }, "disagrees with itself"],
      [{ ...PLAN, entry_time: null, entry_bar: null }, "entry_time"],
      [{ ...PLAN, interval: "1m" }, "7 days of 1-min bars"],
      [{ ...PLAN, stop: 365 }, "stop < entry < target"],
      [{ ...PLAN, side: "short" }, "buy or sell"],
      [{ ...PLAN, symbol: "" }, "ticker"],
      [{ ...PLAN, date: "Oct 19" }, "date like"],
      [{ ...PLAN, opening_range: { minutes: 7 } }, "multiple of 5"],
    ];
    for (const [change, words] of cases) {
      expect(() => normalizePlan(change), JSON.stringify(change)).toThrow(TraderTimemachineError);
      try {
        normalizePlan(change);
      } catch (error) {
        expect(String(error)).toContain(words);
      }
    }
    const parsed = chart();
    const trimmed = { ...parsed, bars: parsed.bars.filter((bar) => bar.date >= "2026-09-22") };
    expect(() => runTimemachine({ chart: trimmed, plan: normalizePlan(PLAN), nowMs: parseNow(NOW), replays: 10 })).toThrow(/only 19 full session/);
  });

  it("leaves short sessions out and keeps today out of the pool", () => {
    const doc = machine(normalizePlan(PLAN), { replays: 200 });
    expect(doc.mc.pool_to).toBe("2026-10-16");
    expect(doc.history.trades.some((trade) => trade.date === "2026-10-19")).toBe(false);
    const parsed = chart();
    const cutBars = parsed.bars.filter((bar) => !(bar.date === "2026-09-04" && Number(bar.start.slice(0, 2)) >= 13));
    const cut = runTimemachine({
      chart: { ...parsed, bars: cutBars },
      plan: normalizePlan(PLAN),
      nowMs: parseNow(NOW),
      replays: 50,
    });
    expect(cut.mc.pool_sessions).toBe(58);
    expect(cut.data.short_sessions_left_out).toEqual([{ date: "2026-09-04", bars: 42 }]);
  });

  it("counts a same-bar stop and target as the stop", () => {
    const sessions = [{
      date: "2026-07-28",
      bars: Array.from({ length: 78 }, (_, slot) => ({
        date: "2026-07-28",
        slot,
        start: "09:30",
        o: 100,
        h: slot === 0 ? 101 : slot === 4 ? 110 : 100.5,
        l: slot === 0 ? 99 : slot === 4 ? 90 : 99.5,
        c: slot < 3 ? 100 : slot === 3 ? 102 : 100,
        v: 1,
      })),
    }];
    const history = historyReplay(sessions, { setup: "orb", or_minutes: 15, stop_rule: "or_mid", target_r: 1 }, 77, "buy");
    expect(history.trades[0]?.outcome).toBe("stop");
    const pool = Array.from({ length: 78 }, () => [[1, 1.1, 0.9, 1]]);
    const mc = simulate({
      pool,
      entry: 100,
      stop: 95,
      target: 105,
      k: 8,
      last: 20,
      replays: 40,
      seed: 19,
      window: 0,
      side: "buy",
    });
    expect(mc.p_stop).toBe(1);
    expect(mc.p_target).toBe(0);
  });

  it("drops a missing price and leaves that session out of the pool", () => {
    const file = readOfflineChart(TSLA, "TSLA");
    const doc = JSON.parse(file.text) as { chart: { result: Array<{ indicators: { quote: Array<{ close: Array<number | null> }> } }> } };
    const close = doc.chart.result[0]?.indicators.quote[0]?.close;
    if (close === undefined) throw new Error("fixture close missing");
    close[5] = null;
    const parsed = parseYahooChart(JSON.stringify(doc), "TSLA", parseNow(NOW), "offline", "offline", false);
    expect(parsed.dropped.no_price).toBe(1);
    const result = runTimemachine({
      chart: parsed,
      plan: normalizePlan(PLAN),
      nowMs: parseNow(NOW),
      replays: 50,
    });
    expect(result.mc.pool_sessions).toBe(58);
  });

  it("refuses a Yahoo ATR plan against Alpaca candles", () => {
    expect(() => runTimemachine({
      chart: { ...chart(), source: "alpaca_iex", feed: "iex" },
      plan: normalizePlan({ ...PLAN, atr_source: "yahoo" }),
      nowMs: parseNow(NOW),
      replays: 10,
    })).toThrow(/never mix Alpaca and Yahoo/);
  });
});

describe("trader-timemachine verdicts and CLI handoff", () => {
  it("uses the reference verdict thresholds", () => {
    expect(verdict({ p_target: 0.3, p_stop: 0.26, r_at_target: 1, until: "16:00" }).startsWith("Close to a coin flip")).toBe(true);
    expect(verdict({
      p_target: 0.241, p_stop: 0.505, r_at_target: 2, until: "16:00",
    })).toContain("Close to break-even");
    expect(verdictNotes({
      p_target: 0.0397, p_stop: 0.2558, p_neither: 0.7045, r_at_target: 2, avg_R: 0.042, until: "16:00",
    }).length).toBe(2);
  });

  it("replays a Phase 41 plan without changing exit behavior", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trader-tm-"));
    const entry = join(dir, "entry.json");
    const planPath = join(dir, "plan.json");
    const outPath = join(dir, "timemachine.json");
    writeFileSync(entry, JSON.stringify({
      created_by: "trader-entry",
      symbol: "TSLA",
      setup: "orb",
      side: "buy",
      date: "2026-10-19",
      status: "triggered",
      time: "10:15 AM",
      bar_start: "10:10",
      bar_index: 8,
      price: 364.18,
      level: 362.18,
      interval: "5m",
      opening_range: { high: 362.18, low: 354.47, minutes: 15 },
      source: "yahoo",
      feed: "yahoo",
      checked_at: "2026-10-19T14:15:00Z",
    }));
    const built = await buildTraderExitPlan({
      fromPath: entry,
      symbol: null,
      entry: null,
      orHigh: null,
      orLow: null,
      orMinutes: 15,
      setup: null,
      date: null,
      time: null,
      entryBar: null,
      interval: null,
      side: "buy",
      stop: "or-mid",
      target: "1R",
      flatBy: null,
      configPath: join(dir, "missing-config.json"),
      offline: null,
      providerName: null,
      nowText: "2026-10-19 10:16",
      writePath: planPath,
    });
    expect(built.plan.stop).toBe(358.32);
    expect(built.plan.target).toBe(370.04);
    expect(readPlanDocument(planPath)?.created_by).toBe("trader-exit");
    const ran = await cli(["run", "--plan", planPath, "--offline", TSLA, "--now", NOW, "--write", outPath]);
    expect(ran.code, ran.err).toBe(0);
    expect(ran.out).toContain("target first   29.4 %");
    expect(ran.out).toContain("Close to a coin flip: target first 29.4 % vs stop first 25.5 %.");
    expect(ran.out).toContain("Nothing was placed.");
    const saved = JSON.parse(readFileSync(outPath, "utf8")) as { mc: { p_target: number }; history: { triggered: number }; source: string };
    expect(saved.mc.p_target).toBe(0.2938);
    expect(saved.history.triggered).toBe(33);
    expect(saved.source).toBe("offline");
    const missing = await cli(["run", "--plan", join(dir, "nope.json"), "--offline", TSLA]);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("no plan");
    const mixed = await cli(["run", "--plan", planPath, "--offline", TSLA, "--provider", "alpaca", "--now", NOW]);
    expect(mixed.code).toBe(1);
    expect(mixed.err).toMatch(/never mixed|not both/);
    const noSource = await cli(["run", "--plan", planPath, "--now", NOW]);
    expect(noSource.code).toBe(1);
    expect(noSource.err).toMatch(/explicit data source/);
  }, 30000);

  it("serves a read-only dashboard run from the offline fixture", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trader-tm-dash-"));
    const planPath = join(dir, "plan.json");
    writeFileSync(planPath, JSON.stringify(PLAN));
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-timemachine",
      search: new URLSearchParams(`plan=${planPath}&offline=${TSLA}&now=${NOW}&replays=200`),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
      traderTimemachineAllowNetwork: false,
      traderTimemachinePlanPath: planPath,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { result: { mc: { pool_sessions: number }; ordersEnabled: boolean } | null; ordersEnabled: boolean; error: string | null };
    expect(body.error).toBeNull();
    expect(body.result?.mc.pool_sessions).toBe(59);
    expect(body.ordersEnabled).toBe(false);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-timemachine",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
    });
    expect(blocked.status).toBe(405);
  }, 30000);
});

describe("trader-timemachine credential source", () => {
  it("selects paper IEX credentials for production TimeMachine when default market-data keys are present", () => {
    const mixed = {
      ALPACA_API_KEY_ID: "marketdatakey01",
      ALPACA_API_SECRET_KEY: "marketdatasecret01",
      ALPACA_PAPER_API_KEY_ID: "paperkeyid01",
      ALPACA_PAPER_SECRET_KEY: "papersecret01",
      ALPACA_MARKET_DATA_ENABLED: "true",
    };
    const fallback = readStockMarketDataConfig(mixed);
    expect(fallback.ok).toBe(true);
    if (fallback.ok) expect(fallback.credentialSource).toBe("market_data");
    const selected = readStockMarketDataConfig(selectPaperIexEnv(mixed));
    expect(selected.ok).toBe(true);
    if (selected.ok) expect(selected.credentialSource).toBe("paper");
  });

  it("sends the paper key from the production CLI", async () => {
    const planPath = join(mkdtempSync(join(tmpdir(), "trader-tm-key-")), "plan.json");
    writeFileSync(planPath, JSON.stringify(PLAN));
    const keys: Array<string | null> = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      keys.push(new Headers(init.headers).get("APCA-API-KEY-ID"));
      return new Response("{}", { status: 401 });
    });
    try {
      const code = await runTraderTimemachine(["run", "--provider", "alpaca", "--plan", planPath, "--now", NOW], {
        log: () => undefined,
        error: () => undefined,
        env: {
          ALPACA_API_KEY_ID: "marketdatakey01",
          ALPACA_API_SECRET_KEY: "marketdatasecret01",
          ALPACA_PAPER_API_KEY_ID: "paperkeyid01",
          ALPACA_PAPER_SECRET_KEY: "papersecret01",
          ALPACA_MARKET_DATA_ENABLED: "true",
        },
      });
      expect(code).toBe(1);
      expect(keys.length).toBeGreaterThan(0);
      expect(new Set(keys)).toEqual(new Set(["paperkeyid01"]));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("trader-timemachine session split", () => {
  it("counts 59 full Yahoo fixture sessions before the plan date", () => {
    const days = splitSessions(chart().bars);
    const { full, short } = fullSessions(days, "2026-10-19");
    expect(full).toHaveLength(59);
    expect(short).toEqual([]);
  });
});
