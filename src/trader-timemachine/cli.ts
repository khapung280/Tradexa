import { TraderEntryError } from "../trader-entry/errors.js";
import { selectPaperIexEnv } from "../trader-alpaca-auth/run.js";
import { parseNow } from "./clock.js";
import { TraderTimemachineError } from "./errors.js";
import { loadTimemachineChart } from "./fetch.js";
import { loadPlan } from "./plan.js";
import { readTimemachineDocument, writeTimemachineDocument } from "./persist.js";
import { renderChart, reportTimemachine } from "./report.js";
import { runTimemachine } from "./run.js";
import { DEFAULT_PLAN_PATH, DEFAULT_TM_PATH } from "./types.js";

type Flags = Record<string, string | boolean>;

export async function runTraderTimemachine(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
  readonly env?: NodeJS.ProcessEnv;
  readonly allowNetwork?: boolean;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  const parsed = parseArgs(argv);
  if (parsed.cmd !== "run" && parsed.cmd !== "chart") {
    error("Usage: trader-timemachine run|chart [--plan PATH] [--offline FILE] [--provider alpaca|yahoo] [--write [PATH]] [--json] [--seed N] [--until HH:MM]");
    return 1;
  }
  try {
    if (parsed.cmd === "chart") return await chartCmd(parsed.flags, log, io);
    return await runCmd(parsed.flags, log, io);
  } catch (caught) {
    const message = caught instanceof TraderTimemachineError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-timemachine failed";
    error(`trader-timemachine: ${message}`);
    return 1;
  }
}

async function runCmd(flags: Flags, log: (line: string) => void, io: { env?: NodeJS.ProcessEnv; allowNetwork?: boolean }): Promise<number> {
  const doc = await compute(flags, io);
  const write = flags.write === true ? DEFAULT_TM_PATH : typeof flags.write === "string" ? flags.write : null;
  if (write !== null) writeTimemachineDocument(write, doc);
  if (flags.json === true) {
    const slim = { ...doc, mc: Object.fromEntries(Object.entries(doc.mc).filter(([key]) => key !== "sample_paths")) };
    log(JSON.stringify(slim, null, 2));
    return 0;
  }
  for (const line of reportTimemachine(doc)) log(line);
  if (write !== null) log(`Wrote ${write}.`);
  log("Next: /trader-budget sizes it to your budget and your max loss per trade. Nothing was placed.");
  return 0;
}

async function chartCmd(flags: Flags, log: (line: string) => void, io: { env?: NodeJS.ProcessEnv; allowNetwork?: boolean }): Promise<number> {
  const fromFile = flags.from === true ? DEFAULT_TM_PATH : typeof flags.from === "string" ? flags.from : null;
  const doc = fromFile !== null ? readTimemachineDocument(fromFile) : await compute(flags, io);
  for (const line of renderChart(doc)) log(line);
  log(doc.verdict);
  for (const note of doc.verdict_notes) log(note);
  return 0;
}

async function compute(flags: Flags, io: { env?: NodeJS.ProcessEnv; allowNetwork?: boolean }) {
  const nowMs = parseNow(flag(flags, "now"));
  const plan = loadPlan({
    planPath: flag(flags, "plan") ?? DEFAULT_PLAN_PATH,
    symbol: flag(flags, "symbol"),
    side: flag(flags, "side") ?? "buy",
    date: flag(flags, "date"),
    entry: numberFlag(flags, "entry"),
    stop: numberFlag(flags, "stop"),
    target: numberFlag(flags, "target"),
    entryTime: flag(flags, "entry-time"),
    setup: flag(flags, "setup") ?? "orb",
    orMinutes: intFlag(flags, "or-minutes") ?? 15,
    stopRule: flag(flags, "stop-rule") ?? "auto",
    nowMs,
  });
  const chart = await loadTimemachineChart({
    symbol: plan.symbol,
    nowMs,
    planDate: plan.date,
    offline: flag(flags, "offline"),
    provider: flag(flags, "provider"),
    env: selectPaperIexEnv(io.env ?? process.env),
    allowNetwork: io.allowNetwork ?? true,
  });
  return runTimemachine({
    chart,
    plan,
    nowMs,
    replays: intFlag(flags, "replays") ?? 10000,
    seed: intFlag(flags, "seed") ?? 19,
    window: intFlag(flags, "window") ?? 2,
    until: flag(flags, "until"),
  });
}

function parseArgs(argv: string[]): { cmd: string; flags: Flags } {
  const flags: Flags = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i] ?? "";
    if (item.startsWith("--")) {
      const key = item.slice(2);
      const next = argv[i + 1];
      if ((key === "write" || key === "from") && (next === undefined || next.startsWith("--"))) flags[key] = true;
      else if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else flags[key] = true;
    } else positional.push(item);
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
  if (!Number.isFinite(parsed)) throw new TraderTimemachineError(`--${name} is not a number: ${JSON.stringify(value)}`);
  return parsed;
}

function intFlag(flags: Flags, name: string): number | null {
  const value = numberFlag(flags, name);
  if (value === null) return null;
  if (!Number.isInteger(value)) throw new TraderTimemachineError(`--${name} wants a whole number`);
  return value;
}
