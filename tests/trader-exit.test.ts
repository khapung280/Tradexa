import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { atrOf, sessionBarsForAtr } from "../src/trader-exit/atr.ts";
import { runTraderExit } from "../src/trader-exit/cli.ts";
import { computePlan } from "../src/trader-exit/compute.ts";
import { readTraderExitConfig } from "../src/trader-exit/config.ts";
import { describeTraderExit } from "../src/trader-exit/describe.ts";
import { TraderExitError } from "../src/trader-exit/errors.ts";
import { resolveFlatBy } from "../src/trader-exit/flatBy.ts";
import { formatMoney, formatRatio, parseDec } from "../src/trader-exit/money.ts";
import { parseStop, parseTarget } from "../src/trader-exit/parse.ts";
import { readPlanDocument, writePlanDocument } from "../src/trader-exit/persist.ts";
import { buildTraderExitPlan } from "../src/trader-exit/plan.ts";
import { readOfflineChart } from "../src/trader-entry/provider/offline.ts";
import { readTraderEntryConfig } from "../src/trader-entry/config.ts";
import { parseNow } from "../src/trader-entry/time.ts";
import { DEFAULT_EXIT_CONFIG } from "../src/trader-exit/types.ts";

const TSLA = "tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json";

const REEL_PLAN = {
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

const REEL_ENTRY = {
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
};

function computed(entry: number, stop: string, target = "2R", oh: number | null = 362.18, ol: number | null = 354.47, atr: number | null = null, n: number | null = null) {
  const parsedStop = parseStop(stop);
  const parsedTarget = parseTarget(target);
  return computePlan({
    entry,
    stopRule: parsedStop.rule,
    stopParam: parsedStop.param,
    targetRule: parsedTarget.rule,
    targetParam: parsedTarget.param,
    orHigh: oh,
    orLow: ol,
    atr,
    atrBars: n,
  });
}

function num(value: { unscaled: bigint; scale: number }): number {
  return Number(formatMoney(value).replace(/[$,]/g, ""));
}

async function cli(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runTraderExit(argv, {
    log: (line) => out.push(line),
    error: (line) => err.push(line),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempTrader(): { dir: string; entry: string; plan: string; config: string } {
  const dir = mkdtempSync(join(tmpdir(), "trader-exit-"));
  return {
    dir,
    entry: join(dir, "entry.json"),
    plan: join(dir, "plan.json"),
    config: join(dir, "config.json"),
  };
}

describe("trader-exit math", () => {
  it("matches the reel or-mid 1R plan", () => {
    const plan = computed(364.18, "or-mid", "1R");
    expect(num(plan.stop)).toBe(358.32);
    expect(num(plan.risk)).toBe(5.86);
    expect(num(plan.target)).toBe(370.04);
    expect(formatRatio(plan.rewardRisk)).toBe("1.0");
    expect(plan.targetLabel).toBe("1R (one times the risk)");
    expect(plan.stopDetail).toContain("rounded down");
    expect(plan.stopDetail).toContain("358.325");
  });

  it("uses the default 2R target", () => {
    const plan = computed(364.18, "or-mid");
    expect(num(plan.target)).toBe(375.9);
    expect(plan.targetLabel).toBe("2R (two times the risk)");
  });

  it("rounds raw Yahoo floats to the same cents", () => {
    const plan = computed(364.1759948730469, "or-mid", "1R", 362.17999267578125, 354.4700012207031);
    expect(num(plan.entry)).toBe(364.18);
    expect(num(plan.stop)).toBe(358.32);
    expect(num(plan.target)).toBe(370.04);
  });

  it("supports or-low, price, pct and atr stops", () => {
    const low = computed(364.18, "or-low");
    expect([num(low.stop), num(low.risk), num(low.target)]).toEqual([354.47, 9.71, 383.6]);
    expect(num(computed(364.18, "price:358.329").stop)).toBe(358.32);
    const pct = computed(364.18, "pct:1");
    expect([num(pct.stop), num(pct.risk), num(pct.target)]).toEqual([360.53, 3.65, 371.48]);
    const atr = computed(364.18, "atr:1.5", "2R", 362.18, 354.47, 3.2181, 9);
    expect(num(atr.stop)).toBe(359.35);
    expect(atr.stopLabel).toBe("1.5 x ATR(9) under the entry");
  });

  it("rounds targets half up and labels price targets", () => {
    const oneFive = computed(100, "price:99.01", "1.5R", null, null);
    expect(num(oneFive.target)).toBe(101.49);
    expect(oneFive.targetLabel).toBe("1.5R (1.5 times the risk)");
    const price = computed(364.18, "or-mid", "price:372");
    expect(formatRatio(price.rewardRisk)).toBe("1.33");
    expect(price.targetLabel).toBe("your price (1.33R)");
    expect(formatRatio(price.targetR)).toBe("1.33");
  });
});

describe("trader-exit refusals", () => {
  it("refuses stops, targets and risk that the reference rejects", () => {
    const cases: Array<[string, string, string]> = [
      ["price:364.18", "2R", "at or above the entry"],
      ["price:365", "2R", "at or above the entry"],
      ["or-mid", "price:364", "at or below the entry"],
      ["price:364.01", "2R", "too tight to survive the spread"],
      ["pct:0.04", "2R", "too tight to survive the spread"],
    ];
    for (const [stop, target, why] of cases) {
      expect(() => computed(364.18, stop, target), stop).toThrow(TraderExitError);
      try {
        computed(364.18, stop, target);
      } catch (error) {
        expect(String(error)).toContain(why);
      }
    }
    expect(num(computed(364.18, "price:363.99").risk)).toBe(0.19);
    expect(() => computed(364.18, "price:364.00")).toThrow(TraderExitError);
    expect(() => computed(358, "or-mid")).toThrow(/at or above the entry/);
    for (const bad of ["mid-ish", "pct:100", "price:0", "atr:-1"]) {
      expect(() => parseStop(bad)).toThrow(TraderExitError);
    }
    for (const bad of ["0R", "R", "lots", "price:x"]) {
      expect(() => parseTarget(bad)).toThrow(TraderExitError);
    }
    expect(() => computed(364.18, "or-mid", "2R", null, null)).toThrow(/opening range/);
    expect(() => computed(364.18, "or-mid", "2R", 354.47, 362.18)).toThrow(/must be above its low/);
    expect(() => computed(1, "pct:99.999")).toThrow(/above \$0|too tight/);
  });
});

describe("trader-exit ATR", () => {
  it("uses session bars up to the entry bar and never looks ahead", () => {
    const chart = readOfflineChart(TSLA, "TSLA", "5m");
    const bars = sessionBarsForAtr({
      chart,
      dateKey: "2026-10-19",
      interval: "5m",
      uptoSlot: 8,
      nowMs: parseNow("2026-10-19 10:16"),
    });
    expect(bars).toHaveLength(9);
    expect(bars[0]?.h - (bars[0]?.l ?? 0)).toBeCloseTo(362.18 - 354.47, 4);
    const measured = atrOf(bars);
    expect(measured.bars).toBe(9);
    expect(measured.atr).toBeCloseTo(3.2182, 4);
    const all = sessionBarsForAtr({
      chart,
      dateKey: "2026-10-19",
      interval: "5m",
      uptoSlot: null,
      nowMs: null,
    });
    expect(all).toHaveLength(15);
    expect(atrOf(all).bars).toBe(14);
  });
});

describe("trader-exit flat-by", () => {
  it("defaults to 15:55, moves up on an early close, and refuses late times", () => {
    expect(resolveFlatBy({
      dateKey: "2026-10-19",
      explicit: null,
      config: DEFAULT_EXIT_CONFIG,
      entryTime: { hour: 10, minute: 15 },
    }).flatBy).toBe("15:55");
    const early = resolveFlatBy({
      dateKey: "2026-11-27",
      explicit: null,
      config: DEFAULT_EXIT_CONFIG,
      entryTime: { hour: 10, minute: 15 },
    });
    expect(early.flatBy).toBe("12:55");
    expect(early.note).toContain("early close");
    expect(() => resolveFlatBy({
      dateKey: "2026-11-27",
      explicit: "14:00",
      config: DEFAULT_EXIT_CONFIG,
      entryTime: { hour: 10, minute: 15 },
    })).toThrow(/after the 1:00 PM close/);
    expect(() => resolveFlatBy({
      dateKey: "2026-10-19",
      explicit: "16:30",
      config: DEFAULT_EXIT_CONFIG,
      entryTime: { hour: 10, minute: 15 },
    })).toThrow(/after the 4:00 PM close/);
    expect(() => resolveFlatBy({
      dateKey: "2026-10-19",
      explicit: null,
      config: DEFAULT_EXIT_CONFIG,
      entryTime: { hour: 15, minute: 58 },
    })).toThrow(/no time left to hold it/);
  });
});

describe("trader-exit CLI and persistence", () => {
  it("plans from entry.json, writes atomically, and shows the saved plan", async () => {
    const files = tempTrader();
    writeFileSync(files.entry, JSON.stringify(REEL_ENTRY));
    writeFileSync(files.config, JSON.stringify({ no_entries_before: "09:45", no_entries_after: "15:30" }));
    const planned = await cli([
      "plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16",
      "--stop", "or-mid", "--target", "1R", "--write", files.plan,
    ]);
    expect(planned.code, planned.err).toBe(0);
    const saved = JSON.parse(readFileSync(files.plan, "utf8")) as Record<string, unknown>;
    for (const [key, value] of Object.entries(REEL_PLAN)) expect(saved[key], key).toEqual(value);
    expect(planned.out).toContain("Stop          $358.32  opening-range midpoint");
    expect(planned.out).toContain("Target        $370.04  1R (one times the risk)");
    expect(planned.out).toContain("Risk a share  $5.86 (1.61% of the entry)");
    expect(planned.out).toContain("Reward:risk   1.0");
    expect(planned.out).toContain("Flat by       15:55");
    expect(planned.out).toContain("not a guarantee");
    expect(planned.out.toLowerCase()).not.toContain("profit");
    expect(planned.out.toLowerCase()).not.toContain("p&l");
    expect(readdirSync(files.dir).some((name) => name.endsWith(".tmp"))).toBe(false);

    const defaults = await cli([
      "plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16", "--write", files.plan, "--json",
    ]);
    expect(defaults.code, defaults.err).toBe(0);
    expect(JSON.parse(defaults.out).target).toBe(375.9);
    expect(JSON.parse(defaults.out).target_r).toBe(2);

    const shown = await cli(["show", "--plan", files.plan, "--now", "2026-10-19 10:20"]);
    expect(shown.code).toBe(0);
    expect(shown.out).toContain("$375.90");
    expect(shown.out).not.toContain("not today");
    const stale = await cli(["show", "--plan", files.plan, "--now", "2026-10-20 10:20"]);
    expect(stale.out).toContain("not today");
  });

  it("accepts manual flags and JSON output", async () => {
    const files = tempTrader();
    writeFileSync(files.config, JSON.stringify({}));
    const planned = await cli([
      "plan", "--symbol", "tsla", "--entry", "364.18", "--or-high", "362.18", "--or-low", "354.47",
      "--time", "10:15", "--entry-bar", "8", "--date", "2026-10-19", "--target", "1R",
      "--config", files.config, "--now", "2026-10-19 10:16", "--json",
    ]);
    expect(planned.code, planned.err).toBe(0);
    const plan = JSON.parse(planned.out) as Record<string, unknown>;
    for (const [key, value] of Object.entries(REEL_PLAN)) expect(plan[key], key).toEqual(value);
    expect(plan.warnings).toEqual([]);
  });

  it("builds the offline ATR plan from the TSLA fixture", async () => {
    const files = tempTrader();
    writeFileSync(files.entry, JSON.stringify(REEL_ENTRY));
    writeFileSync(files.config, JSON.stringify({}));
    const planned = await cli([
      "plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16",
      "--stop", "atr:1.5", "--offline", TSLA, "--json",
    ]);
    expect(planned.code, planned.err).toBe(0);
    const plan = JSON.parse(planned.out) as { stop: number; risk_per_share: number; target: number; stop_rule: string; atr_bars: number; atr: number; atr_source: string };
    expect([plan.stop, plan.risk_per_share, plan.target]).toEqual([359.35, 4.83, 373.84]);
    expect(plan.stop_rule).toBe("atr");
    expect(plan.atr_bars).toBe(9);
    expect(plan.atr).toBeCloseTo(3.2182, 4);
    expect(plan.atr_source).toBe("offline");
    const tooEarly = await cli([
      "plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16",
      "--stop", "atr:1.5", "--offline", TSLA, "--entry-bar", "1",
    ]);
    expect(tooEarly.code).toBe(1);
    expect(tooEarly.err).toContain("at least 3 closed");
  });

  it("refuses CLI cases from the reference", async () => {
    const files = tempTrader();
    writeFileSync(files.config, JSON.stringify({}));
    writeFileSync(files.entry, JSON.stringify({ ...REEL_ENTRY, status: "waiting", time: null, price: null, bar_index: null, bar_start: null }));
    const waiting = await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16"]);
    expect(waiting.code).toBe(1);
    expect(waiting.err).toContain("TSLA is waiting, not triggered");
    const ahead = await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16", "--entry", "362.19", "--json"]);
    expect(ahead.code, ahead.err).toBe(0);
    const aheadPlan = JSON.parse(ahead.out) as { entry: number; stop: number; entry_time: string | null };
    expect([aheadPlan.entry, aheadPlan.stop, aheadPlan.entry_time]).toEqual([362.19, 358.32, null]);

    writeFileSync(files.entry, JSON.stringify({ ...REEL_ENTRY, setup: "level", level: 362 }));
    const level = await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16"]);
    expect(level.err).toContain("level setup has no opening-range stop");
    expect((await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16", "--stop", "pct:1"])).code).toBe(0);

    writeFileSync(files.entry, JSON.stringify(REEL_ENTRY));
    expect((await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16", "--side", "sell"])).err).toContain("v2 plans longs only");
    writeFileSync(files.entry, JSON.stringify({ ...REEL_ENTRY, side: "sell" }));
    expect((await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16"])).err).toContain("longs only");
    expect((await cli(["plan", "--from", join(files.dir, "missing.json"), "--config", files.config, "--now", "2026-10-19 10:16"])).err).toContain("no entry");
    expect((await cli(["plan", "--symbol", "TSLA", "--config", files.config, "--now", "2026-10-19 10:16"])).err).toContain("needs --entry");
    expect((await cli(["plan", "--symbol", "TSLA", "--from", files.entry, "--entry", "1", "--config", files.config])).err).toContain("not both");
    expect((await cli(["plan", "--symbol", "TSLA", "--entry", "364.18", "--or-high", "362.18", "--config", files.config, "--date", "2026-10-19"])).err).toContain("both --or-high and --or-low");
  });

  it("warns on min reward/risk and applies config and early-close flat-by", async () => {
    const files = tempTrader();
    writeFileSync(files.entry, JSON.stringify(REEL_ENTRY));
    writeFileSync(files.config, JSON.stringify({ flat_by: "15:45", min_reward_risk: 1.5 }));
    const planned = await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16", "--target", "1R", "--json"]);
    expect(planned.code, planned.err).toBe(0);
    const plan = JSON.parse(planned.out) as { flat_by: string; warnings: string[] };
    expect(plan.flat_by).toBe("15:45");
    expect(plan.warnings[0]).toContain("under your min_reward_risk 1.5");

    writeFileSync(files.entry, JSON.stringify({ ...REEL_ENTRY, date: "2026-11-27" }));
    writeFileSync(files.config, JSON.stringify({}));
    const half = await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-11-27 10:16"]);
    expect(half.code, half.err).toBe(0);
    expect(half.out).toContain("Flat by       12:55 ET");
    expect(half.out).toContain("early close");
    const lateClose = await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-11-27 10:16", "--flat-by", "14:00"]);
    expect(lateClose.code).toBe(1);
    expect(lateClose.err).toContain("after the 1:00 PM close");

    writeFileSync(files.entry, JSON.stringify(REEL_ENTRY));
    expect((await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16", "--flat-by", "16:30"])).err).toContain("after the 4:00 PM close");
    writeFileSync(files.entry, JSON.stringify({ ...REEL_ENTRY, time: "3:58 PM" }));
    expect((await cli(["plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16"])).err).toContain("no time left to hold it");
  });

  it("shows a missing plan, refuses a widened stop, and keeps entry config intact", async () => {
    const files = tempTrader();
    const missing = await cli(["show", "--plan", files.plan]);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("No plan");

    writeFileSync(files.entry, JSON.stringify(REEL_ENTRY));
    writeFileSync(files.config, JSON.stringify({ no_entries_before: "09:45", no_entries_after: "15:30", flat_by: "15:55", min_reward_risk: 1 }));
    const first = await buildTraderExitPlan({
      fromPath: files.entry,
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
      target: "2R",
      flatBy: null,
      configPath: files.config,
      offline: null,
      providerName: null,
      nowText: "2026-10-19 10:16",
      writePath: files.plan,
    });
    expect(first.plan.stop).toBe(358.32);
    await expect(buildTraderExitPlan({
      fromPath: files.entry,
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
      stop: "or-low",
      target: "2R",
      flatBy: null,
      configPath: files.config,
      offline: null,
      providerName: null,
      nowText: "2026-10-19 10:16",
      writePath: files.plan,
    })).rejects.toThrow(/never move a stop further away/);
    writePlanDocument(files.plan, first.plan);
    expect(readPlanDocument(files.plan)?.stop).toBe(358.32);
    expect(readTraderEntryConfig(files.config)).toEqual({ noEntriesBefore: "09:45", noEntriesAfter: "15:30" });
    expect(readTraderExitConfig(files.config).flatBy).toBe("15:55");
  });

  it("refuses mixed ATR providers", async () => {
    const files = tempTrader();
    writeFileSync(files.entry, JSON.stringify(REEL_ENTRY));
    writeFileSync(files.config, JSON.stringify({}));
    const mixed = await cli([
      "plan", "--from", files.entry, "--config", files.config, "--now", "2026-10-19 10:16",
      "--stop", "atr:1.5", "--provider", "alpaca",
    ]);
    expect(mixed.code).toBe(1);
    expect(mixed.err).toMatch(/never mix|same source/);
    const unspecified = await cli([
      "plan", "--symbol", "TSLA", "--entry", "364.18", "--date", "2026-10-19", "--config", files.config,
      "--now", "2026-10-19 10:16", "--stop", "atr:1.5",
    ]);
    expect(unspecified.code).toBe(1);
    expect(unspecified.err).toContain("explicit data source");
  });
});

describe("trader-exit dashboard", () => {
  it("plans over GET and rejects POST without placing orders", async () => {
    const files = tempTrader();
    writeFileSync(files.entry, JSON.stringify(REEL_ENTRY));
    writeFileSync(files.config, JSON.stringify({}));
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-exit",
      search: new URLSearchParams(`from=${files.entry}&config=${files.config}&now=2026-10-19 10:16&stop=or-mid&target=1R`),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow("2026-10-19 10:16"),
      token: null,
      traderExitAllowNetwork: false,
      traderExitEntryPath: files.entry,
      traderExitConfigPath: files.config,
      traderExitPlanPath: files.plan,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { plan: { stop: number; target: number } | null; ordersEnabled: boolean; error: string | null };
    expect(body.error).toBeNull();
    expect(body.plan?.stop).toBe(358.32);
    expect(body.plan?.target).toBe(370.04);
    expect(body.ordersEnabled).toBe(false);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-exit",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow("2026-10-19 10:16"),
      token: null,
    });
    expect(blocked.status).toBe(405);
    expect(describeTraderExit({
      ...REEL_PLAN,
      interval: "5m",
      stop_detail: "($362.18 + $354.47) / 2 = $358.325, rounded down",
      created_at: "2026-10-19T14:16:00Z",
      note: "A stop is a plan, not a guarantee: a gap or a fast market can fill past it.",
    }).join("\n")).toContain("not a guarantee");
    expect(formatMoney(parseDec("358.32"))).toBe("$358.32");
  });
});
