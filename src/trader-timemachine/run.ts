import { isoUtc } from "../trader-entry/time.js";
import { sessionTimes } from "../trader-entry/calendar.js";
import { TraderTimemachineError } from "./errors.js";
import {
  CLOSE_MIN,
  EARLY_MIN,
  MIN_SESSIONS,
  OPEN_MIN,
  SESSION_BARS,
  clock12,
  clock24,
  parseClock,
} from "./clock.js";
import { buildPool, fullSessions, splitSessions, type ParsedChart } from "./bars.js";
import { historyReplay, resolveRule } from "./history.js";
import { refuseMixedAtrSource } from "./plan.js";
import { simulate } from "./simulate.js";
import { verdict, verdictNotes } from "./verdict.js";
import type { TmDocument, TmPlan } from "./types.js";

export function runTimemachine(input: {
  readonly chart: ParsedChart;
  readonly plan: TmPlan;
  readonly nowMs: number;
  readonly replays?: number;
  readonly seed?: number;
  readonly window?: number;
  readonly until?: string | null;
}): TmDocument {
  const replays = input.replays ?? 10000;
  const seed = input.seed ?? 19;
  const window = input.window ?? 2;
  if (replays < 1 || replays > 1_000_000) throw new TraderTimemachineError("--replays must be between 1 and 1,000,000");
  if (window < 0 || window > 10) throw new TraderTimemachineError("--window must be between 0 and 10 bars");
  const chart = input.chart;
  const plan = input.plan;
  const dataSymbol = chart.symbol.replace(".", "-");
  const planSymbol = plan.symbol.replace(".", "-");
  if (dataSymbol !== "" && dataSymbol !== planSymbol) {
    throw new TraderTimemachineError(`the data is for ${chart.symbol} but the plan is for ${plan.symbol}`);
  }
  if (chart.granularity !== null && chart.granularity !== "5m") {
    throw new TraderTimemachineError(`the data has ${chart.granularity} bars; the time machine needs 5-minute bars`);
  }
  if (chart.bars.length === 0) throw new TraderTimemachineError(`no complete 5-minute bars for ${plan.symbol} in the data`);
  refuseMixedAtrSource(plan, chart.source);
  const k = plan.entry_bar;
  const session = sessionTimes(plan.date);
  const early = session?.earlyClose !== null && session !== null;
  const endMin = early ? EARLY_MIN : CLOSE_MIN;
  const untilMin = input.until === undefined || input.until === null ? endMin : parseClock(input.until, "--until");
  if ((untilMin - OPEN_MIN) % 5 !== 0 || untilMin > endMin) {
    throw new TraderTimemachineError(`--until must be on the 5-minute grid and no later than ${clock12(endMin)}${early ? " (an early close)" : ""}`);
  }
  const last = (untilMin - OPEN_MIN) / 5 - 1;
  if (last <= k) {
    throw new TraderTimemachineError(`--until ${clock12(untilMin)} leaves nothing to replay after the ${plan.entry_time} entry`);
  }
  const days = splitSessions(chart.bars);
  const entryDay = days.get(plan.date) ?? new Map();
  if (!entryDay.has(k)) {
    const slots = [...entryDay.keys()];
    const reason = slots.length === 0
      ? "no bars for that day"
      : `the data stops at the ${entryDay.get(Math.max(...slots))?.start ?? "?"} bar`;
    throw new TraderTimemachineError(
      `the entry is not in the data: no complete ${clock24(OPEN_MIN + 5 * k)} bar (closing ${plan.entry_time}) on ${plan.date} for ${plan.symbol} (${reason})`,
    );
  }
  const entryBar = entryDay.get(k)!;
  const warnings: string[] = [];
  if (!(entryBar.l - 0.01 <= plan.entry && plan.entry <= entryBar.h + 0.01)) {
    warnings.push(`the plan's entry ${plan.entry.toFixed(2)} is outside that bar's range ${entryBar.l.toFixed(2)} to ${entryBar.h.toFixed(2)}`);
  }
  const { full, short } = fullSessions(days, plan.date);
  if (full.length < MIN_SESSIONS) {
    throw new TraderTimemachineError(
      `only ${full.length} full session(s) of ${plan.symbol} before ${plan.date} in the data; the time machine needs at least ${MIN_SESSIONS}`,
    );
  }
  const pool = buildPool(full);
  const simulated = simulate({
    pool,
    entry: plan.entry,
    stop: plan.stop,
    target: plan.target,
    k,
    last,
    replays,
    seed,
    window,
    side: plan.side,
  });
  const mc = {
    ...simulated,
    until: clock24(untilMin),
    pool_sessions: full.length,
    pool_from: full[0]?.date ?? plan.date,
    pool_to: full[full.length - 1]?.date ?? plan.date,
    band_times: [...Array(last - k + 1).keys()].map((j) => clock24(OPEN_MIN + 5 * (k + j + 1))),
  };
  const rule = resolveRule(plan, entryDay);
  const planOut = { ...plan, stop_rule: rule?.stop_rule ?? plan.stop_rule };
  const history = rule !== null
    ? historyReplay(full, rule, last, plan.side)
    : {
      sessions: full.length,
      triggered: 0,
      avg_R: null,
      rule: null,
      trades: [],
      note: `skipped: the history replay knows the opening-range breakout (orb) only, this plan's setup is ${JSON.stringify(plan.setup)}`,
    };
  const lastBar = chart.bars[chart.bars.length - 1]!;
  return {
    created_by: "trader-timemachine",
    created_at: isoUtc(input.nowMs),
    source: chart.source,
    feed: chart.feed,
    unofficial: chart.unofficial,
    data: {
      symbol: chart.symbol || plan.symbol,
      interval: "5m",
      range: chart.source === "yahoo" || chart.source === "offline" ? "60d" : "alpaca_iex_lookback",
      last_bar: `${lastBar.date} ${lastBar.start} ET`,
      dropped: chart.dropped,
      short_sessions_left_out: short,
      full_sessions: full.length,
    },
    plan: planOut,
    mc,
    history,
    verdict: verdict(mc),
    verdict_notes: verdictNotes(mc),
    warnings,
    note: `A simulation built from ${plan.symbol}'s own last ${full.length} full sessions. It is not a prediction: earnings, news and halts can do things those sessions never did. Same seed, same numbers.`,
    simulated: true,
    historical_observation: true,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
  };
}

export function unusedSessionBars(): number {
  return SESSION_BARS;
}
