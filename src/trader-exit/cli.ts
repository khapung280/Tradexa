import { describeTraderExit } from "./describe.js";
import { TraderExitError } from "./errors.js";
import { buildTraderExitPlan } from "./plan.js";
import { readPlanDocument } from "./persist.js";
import { newYorkStamp, parseNow } from "../trader-entry/time.js";
import { TraderEntryError } from "../trader-entry/errors.js";
import type { TraderExitPlan } from "./types.js";

type Flags = Record<string, string | boolean>;

export async function runTraderExit(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
  readonly cwdPlan?: string;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  const parsed = parseArgs(argv);
  if (parsed.cmd !== "plan" && parsed.cmd !== "show") {
    error("Usage: trader-exit plan|show [--from PATH] [--symbol SYM] [--entry PRICE] [--stop or-mid|or-low|price:X|pct:X|atr:K] [--target 2R|1R|1.5R|price:X] [--write [PATH]] [--json]");
    return 1;
  }
  try {
    if (parsed.cmd === "show") return showPlan(parsed.flags, log);
    return await planExit(parsed.flags, log);
  } catch (caught) {
    const message = caught instanceof TraderExitError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-exit failed";
    error(`trader-exit: ${message}`);
    return 1;
  }
}

async function planExit(flags: Flags, log: (line: string) => void): Promise<number> {
  const write = flags.write === true ? "trader/plan.json" : typeof flags.write === "string" ? flags.write : null;
  const built = await buildTraderExitPlan({
    fromPath: flag(flags, "from"),
    symbol: flag(flags, "symbol"),
    entry: numberFlag(flags, "entry"),
    orHigh: numberFlag(flags, "or-high"),
    orLow: numberFlag(flags, "or-low"),
    orMinutes: intFlag(flags, "or-minutes") ?? 15,
    setup: flag(flags, "setup"),
    date: flag(flags, "date"),
    time: flag(flags, "time"),
    entryBar: intFlag(flags, "entry-bar"),
    interval: flag(flags, "interval"),
    side: flag(flags, "side") ?? "buy",
    stop: flag(flags, "stop"),
    target: flag(flags, "target"),
    flatBy: flag(flags, "flat-by"),
    configPath: flag(flags, "config") ?? "trader/config.json",
    offline: flag(flags, "offline"),
    providerName: flag(flags, "provider"),
    nowText: flag(flags, "now"),
    writePath: write,
  });
  if (flags.json === true) {
    log(JSON.stringify({ ...built.plan, warnings: built.warnings }, null, 2));
    return 0;
  }
  for (const line of built.lines) log(line);
  for (const warning of built.warnings) log(`Note: ${warning}`);
  if (built.wrote && write !== null) log(`Wrote ${write}.`);
  log("Next: /trader-timemachine replays it, then /trader-budget sizes it to your max loss. Nothing was placed.");
  return 0;
}

function showPlan(flags: Flags, log: (line: string) => void): number {
  const path = flag(flags, "plan") ?? "trader/plan.json";
  const plan = readPlanDocument(path);
  if (plan === null) {
    log(`No plan at ${path} yet. Make one: trader-exit plan --write`);
    return 1;
  }
  for (const key of ["symbol", "date", "entry", "stop", "target", "risk_per_share", "reward_risk", "flat_by"] as const) {
    if (plan[key] === undefined || plan[key] === null) {
      throw new TraderExitError(`${path} is missing ${JSON.stringify(key)}: make a new plan with trader-exit plan --write`);
    }
  }
  if (flags.json === true) {
    log(JSON.stringify(plan, null, 2));
    return 0;
  }
  const shown: TraderExitPlan = {
    ...plan,
    setup: plan.setup ?? "orb",
    interval: plan.interval ?? "5m",
    stop_label: plan.stop_label ?? "",
    target_label: plan.target_label ?? "",
  };
  for (const line of describeTraderExit(shown)) log(line);
  const nowMs = parseNow(flag(flags, "now"));
  const today = newYorkStamp(nowMs)?.dateKey;
  if (today !== undefined && plan.date !== today) log(`Note: this plan is for ${plan.date}, not today (${today}).`);
  return 0;
}

function parseArgs(argv: string[]): { cmd: string; flags: Flags } {
  const flags: Flags = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i] ?? "";
    if (item.startsWith("--")) {
      const key = item.slice(2);
      const next = argv[i + 1];
      if (key === "write" && (next === undefined || next.startsWith("--"))) {
        flags.write = true;
      } else if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(item);
    }
  }
  return { cmd: positional[0] ?? "", flags };
}

function flag(flags: Flags, name: string): string | null {
  const value = flags[name];
  return typeof value === "string" ? value : null;
}

function numberFlag(flags: Flags, name: string): number | null {
  const value = flag(flags, name);
  if (value === null) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new TraderExitError(`--${name} is not a number: ${JSON.stringify(value)}`);
  return parsed;
}

function intFlag(flags: Flags, name: string): number | null {
  const value = numberFlag(flags, name);
  if (value === null) return null;
  if (!Number.isInteger(value)) throw new TraderExitError(`--${name} wants a whole number`);
  return value;
}
