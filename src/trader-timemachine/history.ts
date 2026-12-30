import { OPEN_MIN, clock12 } from "./clock.js";
import { centsAway, pythonRound } from "./round.js";
import type { TmBar, TmHistory, TmPlan, TmRule, TmSide, TmTrade } from "./types.js";

export function openingRange(bars: readonly TmBar[] | Map<number, TmBar>, n: number): { high: number; low: number } {
  const rows: TmBar[] = [];
  if (bars instanceof Map) {
    for (let slot = 0; slot < n; slot += 1) {
      const bar = bars.get(slot);
      if (bar !== undefined) rows.push(bar);
    }
  } else {
    rows.push(...bars.slice(0, n));
  }
  return {
    high: Math.max(...rows.map((bar) => bar.h)),
    low: Math.min(...rows.map((bar) => bar.l)),
  };
}

export function ruleStop(rule: TmRule, high: number, low: number, entry: number, long: boolean): number {
  if (rule.stop_rule === "or_mid") return centsAway((high + low) / 2, long);
  if (rule.stop_rule === "or_low" || rule.stop_rule === "or_high") return centsAway(long ? low : high, long);
  const frac = (rule.stop_pct ?? 0) / 100;
  return centsAway(long ? entry * (1 - frac) : entry * (1 + frac), long);
}

export function resolveRule(plan: TmPlan, entryDay: Map<number, TmBar>): TmRule | null {
  if (plan.setup.toLowerCase() !== "orb") return null;
  const long = plan.side === "buy";
  const n = plan.opening_range.minutes / 5;
  const rule: { setup: "orb"; or_minutes: number; stop_rule: string; target_r: number; stop_pct?: number } = {
    setup: "orb",
    or_minutes: plan.opening_range.minutes,
    stop_rule: plan.stop_rule,
    target_r: plan.target_r,
    stop_pct: pythonRound(100 * plan.risk_per_share / plan.entry, 4),
  };
  const far = long ? "or_low" : "or_high";
  if (rule.stop_rule === "auto") {
    rule.stop_rule = "pct";
    if ([...Array(n).keys()].every((slot) => entryDay.has(slot))) {
      const range = openingRange(entryDay, n);
      if (Math.abs(centsAway((range.high + range.low) / 2, long) - plan.stop) < 0.005) rule.stop_rule = "or_mid";
      else if (Math.abs(centsAway(long ? range.low : range.high, long) - plan.stop) < 0.005) rule.stop_rule = far;
    }
  } else if ((rule.stop_rule === "or_low" || rule.stop_rule === "or_high") && rule.stop_rule !== far) {
    rule.stop_rule = "pct";
  } else if (rule.stop_rule !== "or_mid" && rule.stop_rule !== far) {
    rule.stop_rule = "pct";
  }
  if (rule.stop_rule !== "pct") delete rule.stop_pct;
  return rule;
}

export function historyReplay(
  sessions: readonly { date: string; bars: TmBar[] }[],
  rule: TmRule,
  last: number,
  side: TmSide = "buy",
): TmHistory {
  const long = side === "buy";
  const n = rule.or_minutes / 5;
  const trades: TmTrade[] = [];
  for (const session of sessions) {
    const range = openingRange(session.bars, n);
    let trigger: number | null = null;
    for (let i = n; i <= last; i += 1) {
      const bar = session.bars[i];
      if (bar === undefined) continue;
      if (long ? bar.c > range.high : bar.c < range.low) {
        trigger = i;
        break;
      }
    }
    if (trigger === null) continue;
    const entryBar = session.bars[trigger];
    if (entryBar === undefined) continue;
    const entry = pythonRound(entryBar.c, 2);
    const stop = ruleStop(rule, range.high, range.low, entry, long);
    const risk = long ? entry - stop : stop - entry;
    if (risk <= 0) continue;
    const target = pythonRound(long ? entry + rule.target_r * risk : entry - rule.target_r * risk, 2);
    let outcome: "target" | "stop" | null = null;
    for (const bar of session.bars.slice(trigger + 1, last + 1)) {
      if (long ? bar.l <= stop : bar.h >= stop) {
        outcome = "stop";
        break;
      }
      if (long ? bar.h >= target : bar.l <= target) {
        outcome = "target";
        break;
      }
    }
    const close = session.bars[last]?.c ?? entry;
    const r = outcome === "target"
      ? (long ? target - entry : entry - target) / risk
      : outcome === "stop"
        ? -1
        : (long ? close - entry : entry - close) / risk;
    trades.push({
      date: session.date,
      time: clock12(OPEN_MIN + 5 * (trigger + 1)),
      entry,
      stop,
      target,
      outcome: outcome ?? "close",
      R: pythonRound(r, 2),
    });
  }
  return {
    sessions: sessions.length,
    triggered: trades.length,
    target: trades.filter((trade) => trade.outcome === "target").length,
    stop: trades.filter((trade) => trade.outcome === "stop").length,
    close: trades.filter((trade) => trade.outcome === "close").length,
    green: trades.filter((trade) => trade.R > 0).length,
    avg_R: trades.length === 0 ? null : pythonRound(trades.reduce((sum, trade) => sum + trade.R, 0) / trades.length, 3),
    rule,
    trades,
  };
}
