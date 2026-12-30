import { TraderEntryError } from "../trader-entry/errors.js";
import { TraderPaperBrokerError } from "./errors.js";
import { reportPaperBroker } from "./report.js";
import { runTraderPaperBroker } from "./run.js";

type Flags = Record<string, string | boolean>;

export async function runTraderPaperBrokerCli(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    const action = flags.submit === true ? "submit"
      : flags.prepare === true ? "prepare"
        : flags.reconcile === true ? "reconcile"
          : "sync";
    const result = await runTraderPaperBroker({
      action,
      workDir: flag(flags, "workdir") ?? "trader",
      ...(flag(flags, "dir") !== null ? { dir: flag(flags, "dir")! } : {}),
      nowText: flag(flags, "now"),
      write: flags["no-write"] !== true,
      paths: {
        ...(flag(flags, "config") !== null ? { config: flag(flags, "config")! } : {}),
        ...(flag(flags, "state") !== null ? { state: flag(flags, "state")! } : {}),
        ...(flag(flags, "orders") !== null ? { orders: flag(flags, "orders")! } : {}),
        ...(flag(flags, "risk") !== null ? { risk: flag(flags, "risk")! } : {}),
        ...(flag(flags, "plan") !== null ? { plan: flag(flags, "plan")! } : {}),
      },
    });
    if (flags.json === true) log(JSON.stringify(result, null, 2));
    else for (const line of reportPaperBroker(result)) log(line);
    return 0;
  } catch (caught) {
    const message = caught instanceof TraderPaperBrokerError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-paperbroker failed";
    error(`trader-paperbroker: ${message}`);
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
    if ((key === "json" || key === "no-write" || key === "sync" || key === "prepare" || key === "reconcile" || key === "submit") && (next === undefined || next.startsWith("--"))) {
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
