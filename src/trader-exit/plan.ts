import { newYorkStamp, parseNow, ampm, isoUtc } from "../trader-entry/time.js";
import type { TraderEntryChartProvider } from "../trader-entry/provider/contract.js";
import { TraderEntryError } from "../trader-entry/errors.js";
import { assertSameAtrSource, atrOf, chartNowMs, sessionBarsForAtr } from "./atr.js";
import { computePlan } from "./compute.js";
import { readTraderExitConfig } from "./config.js";
import { describeTraderExit } from "./describe.js";
import { TraderExitError } from "./errors.js";
import { resolveFlatBy } from "./flatBy.js";
import { gatherEntry, type TraderExitPlanFlags } from "./gather.js";
import { centsHalfUp, cmpDec, decToNumber, formatRatio, parseDec, pythonRound } from "./money.js";
import { parseClock, parseStop, parseTarget } from "./parse.js";
import { refuseWidenedStop, writePlanDocument } from "./persist.js";
import { createAtrProvider, resolveAtrSource } from "./provider.js";
import { PLAN_NOTE, type TraderExitPlan } from "./types.js";

export type TraderExitPlanRequest = TraderExitPlanFlags & {
  readonly stop: string | null;
  readonly target: string | null;
  readonly flatBy: string | null;
  readonly configPath: string;
  readonly offline: string | null;
  readonly providerName: string | null;
  readonly nowText: string | null;
  readonly nowMs?: number;
  readonly writePath: string | null;
  readonly existingPlanPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly allowNetwork?: boolean;
  readonly chartProvider?: TraderEntryChartProvider;
};

export type TraderExitPlanResult = {
  readonly plan: TraderExitPlan;
  readonly warnings: readonly string[];
  readonly lines: readonly string[];
  readonly wrote: boolean;
};

export async function buildTraderExitPlan(request: TraderExitPlanRequest): Promise<TraderExitPlanResult> {
  const nowMs = request.nowMs ?? parseNow(request.nowText);
  const info = gatherEntry(request);
  const cfg = readTraderExitConfig(request.configPath);
  let stopText = request.stop;
  if (stopText === null || stopText.trim() === "") {
    if (info.setup !== "orb") {
      throw new TraderExitError(`a ${info.setup} setup has no opening-range stop to default to: give --stop price:X, pct:X or atr:K`);
    }
    stopText = "or-mid";
  }
  const stop = parseStop(stopText);
  const target = parseTarget(request.target ?? "2R");
  const dateKey = resolveDate(info.date, nowMs);
  const entryTime = info.entryTime === null ? null : parseClock(info.entryTime, "the entry time");
  let atr: number | null = null;
  let atrBars: number | null = null;
  let atrSource: string | null = null;
  let atrFeed: string | null = null;
  if (stop.rule === "atr") {
    const source = resolveAtrSource({
      offline: request.offline,
      provider: request.providerName,
      entrySource: info.entrySource,
    });
    const provider = createAtrProvider({
      source,
      offline: request.offline,
      env: request.env ?? process.env,
      allowNetwork: request.allowNetwork ?? true,
      ...(request.chartProvider !== undefined ? { provider: request.chartProvider } : {}),
    });
    const description = provider.describe();
    let chart;
    try {
      chart = await provider.getChart(info.symbol, info.interval, chartNowMs(dateKey, nowMs));
    } catch (error) {
      if (error instanceof TraderExitError) throw error;
      if (error instanceof TraderEntryError) throw new TraderExitError(error.message);
      throw new TraderExitError(error instanceof Error ? error.message : "ATR chart read failed");
    }
    assertSameAtrSource({
      requested: source === "alpaca" ? "alpaca" : source,
      chartSource: chart.source,
      chartFeed: chart.feed,
    });
    const bars = sessionBarsForAtr({
      chart,
      dateKey,
      interval: info.interval,
      uptoSlot: info.entryBar,
      nowMs: request.nowText === null && request.nowMs === undefined ? null : nowMs,
    });
    if (bars.length < 3) {
      throw new TraderExitError(
        `an atr stop needs at least 3 closed ${info.interval} bars of ${info.symbol} on ${dateKey} by the entry; found ${bars.length}`,
      );
    }
    const measured = atrOf(bars);
    atr = measured.atr;
    atrBars = measured.bars;
    atrSource = chart.source || description.providerId;
    atrFeed = chart.feed || description.feed;
  }
  const computed = computePlan({
    entry: info.entry,
    stopRule: stop.rule,
    stopParam: stop.param,
    targetRule: target.rule,
    targetParam: target.param,
    orHigh: info.orHigh,
    orLow: info.orLow,
    atr,
    atrBars,
  });
  const flat = resolveFlatBy({
    dateKey,
    explicit: request.flatBy,
    config: cfg,
    entryTime,
  });
  const opening = info.orHigh !== null && info.orLow !== null
    ? {
      high: decToNumber(centsHalfUp(info.orHigh)),
      low: decToNumber(centsHalfUp(info.orLow)),
      minutes: info.orMinutes || 15,
    }
    : null;
  const plan: TraderExitPlan = {
    created_by: "trader-exit",
    symbol: info.symbol,
    side: "buy",
    date: dateKey,
    setup: info.setup,
    entry: decToNumber(computed.entry),
    entry_time: entryTime === null ? null : ampm(entryTime.hour, entryTime.minute),
    entry_bar: info.entryBar,
    interval: info.interval,
    opening_range: opening,
    stop: decToNumber(computed.stop),
    stop_rule: stop.rule,
    stop_label: computed.stopLabel,
    target: decToNumber(computed.target),
    target_r: decToNumber(computed.targetR),
    target_label: computed.targetLabel,
    risk_per_share: decToNumber(computed.risk),
    reward_risk: decToNumber(computed.rewardRisk),
    flat_by: flat.flatBy,
    stop_detail: computed.stopDetail,
    created_at: isoUtc(nowMs),
    note: PLAN_NOTE,
    ...(atr !== null && atrBars !== null
      ? {
        atr: pythonRound(atr, 4),
        atr_bars: atrBars,
        ...(atrSource !== null ? { atr_source: atrSource } : {}),
        ...(atrFeed !== null ? { atr_feed: atrFeed } : {}),
      }
      : {}),
  };
  const warnings: string[] = [];
  if (flat.note !== "") warnings.push(`Flat-by ${flat.flatBy}: ${flat.note}.`);
  try {
    if (cmpDec(computed.rewardRisk, parseDec(cfg.minRewardRisk)) < 0) {
      warnings.push(
        `Reward:risk ${formatRatio(computed.rewardRisk)} is under your min_reward_risk ${formatPlainMin(cfg.minRewardRisk)} in the config: trader-risk checks that.`,
      );
    }
  } catch {
    // Invalid min_reward_risk is ignored, matching the reference.
  }
  const today = newYorkStamp(nowMs)?.dateKey ?? dateKey;
  if (dateKey !== today) warnings.push(`This plan is for ${dateKey}, not today (${today}).`);
  const existingPath = request.existingPlanPath ?? request.writePath ?? "trader/plan.json";
  refuseWidenedStop({ path: existingPath, plan });
  let wrote = false;
  if (request.writePath !== null) {
    writePlanDocument(request.writePath, plan);
    wrote = true;
  }
  return { plan, warnings, lines: describeTraderExit(plan), wrote };
}

function resolveDate(date: string | null, nowMs: number): string {
  if (date !== null && date.trim() !== "") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TraderExitError(`date wants YYYY-MM-DD, not ${JSON.stringify(date)}`);
    return date;
  }
  const stamp = newYorkStamp(nowMs);
  if (stamp === null) throw new TraderExitError("Could not read the New York clock.");
  return stamp.dateKey;
}

function formatPlainMin(value: number): string {
  return String(value);
}
