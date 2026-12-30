import { TraderEntryError } from "../trader-entry/errors.js";
import { TraderRiskError } from "./errors.js";
import { report } from "./report.js";
import { assessFromFiles } from "./run.js";
import { requiresLivePaperBudget } from "../trader-budget/paperApply.js";
import {
  DEFAULT_BROKER_PATH,
  DEFAULT_CONFIG_PATH,
  DEFAULT_ORDERS_PATH,
  DEFAULT_PORTFOLIO_PATH,
  DEFAULT_PRICES_PATH,
  DEFAULT_RISK_PATH,
} from "./types.js";

type Flags = Record<string, string | boolean>;

export async function runTraderRisk(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    const configPath = flag(flags, "config") ?? DEFAULT_CONFIG_PATH;
    const assessment = assessFromFiles({
      ordersPath: flag(flags, "orders") ?? DEFAULT_ORDERS_PATH,
      configPath,
      portfolioPath: flag(flags, "portfolio") ?? DEFAULT_PORTFOLIO_PATH,
      pricesPath: flag(flags, "prices") ?? DEFAULT_PRICES_PATH,
      statePath: flag(flags, "state") ?? DEFAULT_BROKER_PATH,
      outPath: flag(flags, "out") ?? DEFAULT_RISK_PATH,
      nowText: flag(flags, "now"),
      today: flag(flags, "today"),
      write: flags["no-write"] !== true,
      requirePaperBudget: requiresLivePaperBudget(configPath, flags.paper === true),
    });
    log(flags.json === true ? JSON.stringify(assessment, null, 2) : report(assessment));
    return assessment.block ? 1 : 0;
  } catch (caught) {
    const message = caught instanceof TraderRiskError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-risk failed";
    error(`trader-risk: ${message}`);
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
    if ((key === "json" || key === "no-write" || key === "paper") && (next === undefined || next.startsWith("--"))) {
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
  return typeof value === "string" ? value : null;
}
