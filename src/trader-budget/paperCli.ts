import { TraderBudgetError } from "./errors.js";
import { runPaperBudgetConfiguration } from "./paperRun.js";

type Flags = Record<string, string | boolean>;

export async function runPaperBudgetCli(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    if (flags.write === true) {
      throw new TraderBudgetError("paper budget values must be supplied by the user. This command does not invent or write a trading budget.");
    }
    const state = await runPaperBudgetConfiguration({
      configPath: flag(flags, "config") ?? "trader/config.json",
      ...(flag(flags, "state") !== null ? { statePath: flag(flags, "state")! } : {}),
      ...(flag(flags, "paperbroker-config") !== null ? { paperbrokerConfigPath: flag(flags, "paperbroker-config")! } : {}),
      allowNetwork: flags.network === true,
      write: flags["no-write"] !== true,
    });
    if (flags.json === true) {
      log(JSON.stringify(state, null, 2));
    } else {
      log(`Paper budget status ${state.status}. ${state.reason ?? "Configuration is valid. This is not authorization."}`);
      log(`Missing fields: ${state.missing.join(", ") || "none"}`);
      if (state.config !== null) {
        log(`Allocation ${state.config.budget}. Max loss ${state.config.max_loss_per_trade_usd}. Cash buffer ${state.config.cash_buffer_pct}%.`);
      }
      log(`Buying power ${state.reconciliation.buying_power ?? "n/a"}. Remaining allocation ${state.reconciliation.remaining_allocation ?? "n/a"}.`);
      for (const blocker of state.blockers) log(`blocker: ${blocker}`);
      log("Orders false. Execution false. Live false. Order authorized false. Submission enabled false.");
    }
    return state.status === "VALID" ? 0 : 1;
  } catch (caught) {
    const message = caught instanceof TraderBudgetError ? caught.message : caught instanceof Error ? caught.message : "trader-budget-config failed";
    error(`trader-budget-config: ${message}`);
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
    if ((key === "json" || key === "network" || key === "write" || key === "no-write" || key === "inspect") && (next === undefined || next.startsWith("--"))) {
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
