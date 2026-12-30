import { TraderEntryError } from "../trader-entry/errors.js";
import { parseNow } from "../trader-entry/time.js";
import { TraderRiskError } from "./errors.js";
import { writeHistoricalRiskPrices, writeLiveRiskInputs } from "./inputs.js";

type Flags = Record<string, string | boolean>;

export async function runTraderRiskInputsCli(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    const workDir = flag(flags, "dir") ?? "trader";
    const nowMs = parseNow(flag(flags, "now"));
    if (flags.historical === true) {
      const symbol = flag(flags, "symbol");
      if (symbol === null) throw new TraderRiskError("historical price writing needs --symbol");
      const result = await writeHistoricalRiskPrices({ workDir, nowMs, symbol });
      log(JSON.stringify(result, null, 2));
      return 0;
    }
    const symbol = flag(flags, "symbol");
    const result = await writeLiveRiskInputs({
      workDir,
      nowMs,
      ...(symbol === null ? {} : { symbols: [symbol] }),
    });
    log(JSON.stringify(result, null, 2));
    return 0;
  } catch (caught) {
    const message = caught instanceof TraderRiskError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-risk-inputs failed";
    error(`trader-risk-inputs: ${message}`);
    return 1;
  }
}

function parseArgs(argv: string[]): Flags {
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i] ?? "";
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    const next = argv[i + 1];
    if ((key === "historical") && (next === undefined || next.startsWith("--"))) {
      flags[key] = true;
    } else if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return flags;
}

function flag(flags: Flags, name: string): string | null {
  const value = flags[name];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}
