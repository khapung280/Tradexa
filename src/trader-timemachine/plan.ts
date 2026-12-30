import { existsSync, readFileSync } from "node:fs";
import { TraderTimemachineError } from "./errors.js";
import { OPEN_MIN, SESSION_BARS, clock12, nyDate, parseClock } from "./clock.js";
import { pythonRound } from "./round.js";
import type { TmPlan, TmSide } from "./types.js";

export function loadPlan(input: {
  readonly planPath: string;
  readonly symbol: string | null;
  readonly side: string;
  readonly date: string | null;
  readonly entry: number | null;
  readonly stop: number | null;
  readonly target: number | null;
  readonly entryTime: string | null;
  readonly setup: string;
  readonly orMinutes: number;
  readonly stopRule: string;
  readonly nowMs: number;
}): TmPlan {
  if (input.symbol !== null) {
    const missing = [
      input.entry === null ? "--entry" : null,
      input.stop === null ? "--stop" : null,
      input.target === null ? "--target" : null,
      input.entryTime === null ? "--entry-time" : null,
    ].filter((item): item is string => item !== null);
    if (missing.length > 0) throw new TraderTimemachineError(`with --symbol also give ${missing.join(", ")}`);
    return normalizePlan({
      symbol: input.symbol,
      side: input.side,
      date: input.date ?? nyDate(input.nowMs),
      entry: input.entry,
      stop: input.stop,
      target: input.target,
      entry_time: input.entryTime,
      setup: input.setup,
      opening_range: { minutes: input.orMinutes },
      stop_rule: input.stopRule,
      interval: "5m",
    }, "flags");
  }
  if (!existsSync(input.planPath)) {
    throw new TraderTimemachineError(
      `no plan at ${input.planPath}: run /trader-exit first, or pass --symbol --date --entry --stop --target --entry-time`,
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(input.planPath, "utf8")) as unknown;
  } catch (error) {
    throw new TraderTimemachineError(`${input.planPath} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
  if (raw === null || typeof raw !== "object") throw new TraderTimemachineError(`${input.planPath} is not a plan`);
  return normalizePlan(raw as Record<string, unknown>, input.planPath);
}

export function normalizePlan(raw: Record<string, unknown>, src = "flags"): TmPlan {
  const symbol = String(raw.symbol ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(symbol)) {
    throw new TraderTimemachineError(`the plan needs a ticker symbol, got ${JSON.stringify(raw.symbol)}`);
  }
  const side = String(raw.side ?? "buy").toLowerCase();
  if (side !== "buy" && side !== "sell") throw new TraderTimemachineError(`side must be buy or sell, got ${JSON.stringify(raw.side)}`);
  const interval = String(raw.interval ?? "5m");
  if (interval !== "5m") {
    throw new TraderTimemachineError(
      `5-minute bars only (the plan says ${interval}): Yahoo keeps 60 days of 5-min bars but only about 7 days of 1-min bars, too few sessions for a fair replay pool`,
    );
  }
  const date = String(raw.date ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TraderTimemachineError(`the plan needs a date like 2026-10-19, got ${JSON.stringify(raw.date)}`);
  const entry = positive(raw.entry, "entry");
  const stop = positive(raw.stop, "stop");
  const target = positive(raw.target, "target");
  const long = side === "buy";
  if (long && !(stop < entry && entry < target)) {
    throw new TraderTimemachineError(`a buy needs stop < entry < target (got stop ${stop}, entry ${entry}, target ${target})`);
  }
  if (!long && !(target < entry && entry < stop)) {
    throw new TraderTimemachineError(`a sell needs target < entry < stop (got target ${target}, entry ${entry}, stop ${stop})`);
  }
  let k: number | null = null;
  if (raw.entry_time !== undefined && raw.entry_time !== null && String(raw.entry_time).trim() !== "") {
    const closeMin = parseClock(String(raw.entry_time), "entry_time");
    if ((closeMin - OPEN_MIN) % 5 !== 0) {
      throw new TraderTimemachineError(`entry_time ${String(raw.entry_time)} is not on the 5-minute grid (use the bar's close, e.g. 10:15 AM)`);
    }
    k = (closeMin - OPEN_MIN) / 5 - 1;
  }
  if (raw.entry_bar !== undefined && raw.entry_bar !== null) {
    const kb = Number(raw.entry_bar);
    if (!Number.isInteger(kb)) throw new TraderTimemachineError(`entry_bar must be a bar number, got ${JSON.stringify(raw.entry_bar)}`);
    if (k !== null && kb !== k) {
      throw new TraderTimemachineError(`the plan disagrees with itself: entry_bar ${kb} but entry_time ${String(raw.entry_time)} is bar ${k}`);
    }
    k = kb;
  }
  if (k === null) throw new TraderTimemachineError("the plan needs entry_time (the entry bar's close, e.g. 10:15 AM) or entry_bar");
  if (k < 0 || k > SESSION_BARS - 2) {
    throw new TraderTimemachineError(
      `the entry must close between 9:35 AM and 3:55 PM to leave bars to replay (got ${clock12(OPEN_MIN + 5 * (k + 1))})`,
    );
  }
  const range = raw.opening_range !== null && typeof raw.opening_range === "object" ? raw.opening_range as Record<string, unknown> : {};
  const orMin = Number(range.minutes ?? 15);
  if (!Number.isFinite(orMin)) throw new TraderTimemachineError("opening_range.minutes must be a number");
  if (orMin < 5 || orMin % 5 !== 0 || orMin >= 390) {
    throw new TraderTimemachineError(`opening_range.minutes must be a multiple of 5 (got ${orMin})`);
  }
  const risk = long ? entry - stop : stop - entry;
  return {
    symbol,
    side: side as TmSide,
    date,
    setup: String(raw.setup ?? "orb"),
    entry,
    entry_time: clock12(OPEN_MIN + 5 * (k + 1)),
    entry_bar: k,
    stop,
    target,
    risk_per_share: pythonRound(risk, 2),
    target_r: pythonRound((long ? target - entry : entry - target) / risk, 2),
    opening_range: {
      minutes: orMin,
      ...(typeof range.high === "number" ? { high: range.high } : {}),
      ...(typeof range.low === "number" ? { low: range.low } : {}),
    },
    stop_rule: String(raw.stop_rule ?? "auto"),
    interval: "5m",
    flat_by: typeof raw.flat_by === "string" ? raw.flat_by : null,
    from: src,
    ...(typeof raw.atr_source === "string" && raw.atr_source.trim() !== "" ? { atr_source: raw.atr_source.trim() } : {}),
  };
}

export function refuseMixedAtrSource(plan: TmPlan, chartSource: string): void {
  if (plan.atr_source === undefined) return;
  const planSource = sourceFamily(plan.atr_source);
  const dataSource = sourceFamily(chartSource);
  if (planSource === null || dataSource === null) return;
  if (planSource === "offline" || dataSource === "offline") return;
  if (planSource !== dataSource) {
    throw new TraderTimemachineError(
      `the plan's ATR used ${planSource} bars; the time machine must use the same source and never mix Alpaca and Yahoo candles`,
    );
  }
}

function sourceFamily(value: string): "alpaca" | "yahoo" | "offline" | null {
  const text = value.trim().toLowerCase();
  if (text === "offline") return "offline";
  if (text === "alpaca" || text === "alpaca_iex" || text === "iex") return "alpaca";
  if (text === "yahoo") return "yahoo";
  return null;
}

function positive(value: unknown, what: string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) throw new TraderTimemachineError(`the plan needs a number for ${what}, got ${JSON.stringify(value)}`);
  if (!(parsed > 0) || !Number.isFinite(parsed)) {
    throw new TraderTimemachineError(`the plan's ${what} must be a positive price, got ${JSON.stringify(value)}`);
  }
  return parsed;
}
