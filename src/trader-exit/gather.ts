import { TraderExitError } from "./errors.js";
import { readJsonFile } from "./persist.js";
import type { TraderEntryInterval } from "../trader-entry/types.js";

export type TraderExitGathered = {
  readonly symbol: string;
  readonly entry: number;
  readonly setup: string;
  readonly date: string | null;
  readonly entryTime: string | null;
  readonly entryBar: number | null;
  readonly interval: TraderEntryInterval;
  readonly orHigh: number | null;
  readonly orLow: number | null;
  readonly orMinutes: number;
  readonly source: string;
  readonly entrySource: string | null;
  readonly entryFeed: string | null;
};

export type TraderExitPlanFlags = {
  readonly fromPath: string | null;
  readonly symbol: string | null;
  readonly entry: number | null;
  readonly orHigh: number | null;
  readonly orLow: number | null;
  readonly orMinutes: number;
  readonly setup: string | null;
  readonly date: string | null;
  readonly time: string | null;
  readonly entryBar: number | null;
  readonly interval: string | null;
  readonly side: string;
};

export function gatherEntry(flags: TraderExitPlanFlags): TraderExitGathered {
  if (flags.symbol !== null && flags.fromPath !== null) throw new TraderExitError("use --from or --symbol, not both");
  if (flags.side === "sell" || flags.side === "short") {
    throw new TraderExitError("v2 plans longs only: no stops above a short entry. Plan a buy instead.");
  }
  if (flags.symbol !== null) {
    if (flags.entry === null) throw new TraderExitError("--symbol needs --entry PRICE");
    if ((flags.orHigh === null) !== (flags.orLow === null)) throw new TraderExitError("give both --or-high and --or-low, or neither");
    const interval = flags.interval ?? "5m";
    if (interval !== "1m" && interval !== "5m") throw new TraderExitError("interval is 5m or 1m");
    return {
      symbol: flags.symbol.toUpperCase(),
      entry: flags.entry,
      setup: flags.setup ?? (flags.orHigh !== null ? "orb" : "level"),
      date: flags.date,
      entryTime: flags.time,
      entryBar: flags.entryBar,
      interval,
      orHigh: flags.orHigh,
      orLow: flags.orLow,
      orMinutes: flags.orMinutes,
      source: "flags",
      entrySource: null,
      entryFeed: null,
    };
  }
  const path = flags.fromPath ?? "trader/entry.json";
  const doc = readJsonFile(path, "entry (run /trader-entry first, or give --symbol and --entry)");
  if (doc === null || typeof doc !== "object") throw new TraderExitError(`${path} is not valid JSON: expected an object`);
  const record = doc as Record<string, unknown>;
  const side = String(record.side ?? "buy").toLowerCase();
  if (side !== "buy" && side !== "long") throw new TraderExitError(`${path} is a ${String(record.side)}: v2 plans longs only`);
  if (record.status !== "triggered" && flags.entry === null) {
    throw new TraderExitError(
      `${path} says ${String(record.symbol)} is ${String(record.status ?? "unknown")}, not triggered: plan once it triggers, or give --entry PRICE to plan ahead`,
    );
  }
  const range = record.opening_range !== null && typeof record.opening_range === "object"
    ? record.opening_range as Record<string, unknown>
    : {};
  const symbol = String(record.symbol ?? "").toUpperCase();
  const entry = flags.entry ?? numberOrNull(record.price);
  if (symbol === "" || entry === null) throw new TraderExitError(`${path} has no symbol or price`);
  const interval = flags.interval ?? (typeof record.interval === "string" ? record.interval : "5m");
  if (interval !== "1m" && interval !== "5m") throw new TraderExitError("interval is 5m or 1m");
  return {
    symbol,
    entry,
    setup: flags.setup ?? (typeof record.setup === "string" ? record.setup : "orb"),
    date: flags.date ?? (typeof record.date === "string" ? record.date : null),
    entryTime: flags.time ?? (flags.entry === null && typeof record.time === "string" ? record.time : null),
    entryBar: flags.entryBar ?? (flags.entry === null ? intOrNull(record.bar_index) : null),
    interval,
    orHigh: flags.orHigh ?? numberOrNull(range.high),
    orLow: flags.orLow ?? numberOrNull(range.low),
    orMinutes: intOrNull(range.minutes) ?? flags.orMinutes,
    source: path,
    entrySource: typeof record.source === "string" ? record.source : null,
    entryFeed: typeof record.feed === "string" ? record.feed : null,
  };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function intOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}
