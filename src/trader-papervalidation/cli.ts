import { TraderEntryError } from "../trader-entry/errors.js";
import { TraderPaperValidationError } from "./errors.js";
import { reportPaperValidation } from "./report.js";
import { runTraderPaperValidation } from "./run.js";

type Flags = Record<string, string | boolean>;

export async function runTraderPaperValidationCli(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    const allowNetwork = flags.network === true;
    const scannerFixturePath = flag(flags, "scanner-fixture");
    const entryOfflinePath = flag(flags, "offline-entry") ?? flag(flags, "offline");
    const timemachineOfflinePath = flag(flags, "offline-tm") ?? flag(flags, "offline");
    if (!allowNetwork && (scannerFixturePath === null || entryOfflinePath === null || timemachineOfflinePath === null)) {
      throw new TraderPaperValidationError("explicit data sources are required: --scanner-fixture FILE --offline-entry FILE --offline-tm FILE, or --network. No market data was invented.");
    }
    const state = await runTraderPaperValidation({
      workDir: flag(flags, "dir") ?? "trader",
      nowText: flag(flags, "now"),
      write: flags["no-write"] !== true,
      paths: {
        ...(flag(flags, "paperbroker-config") !== null ? { paperbrokerConfig: flag(flags, "paperbroker-config")! } : {}),
      },
      integration: {
        allowNetwork,
        scannerFixturePath,
        entryOfflinePath,
        timemachineOfflinePath,
        symbol: flag(flags, "symbol"),
        stop: flag(flags, "stop"),
        target: flag(flags, "target"),
      },
    });
    if (flags.json === true) log(JSON.stringify(state, null, 2));
    else for (const line of reportPaperValidation(state)) log(line);
    return state.verdict === "DRY_RUN_PASS" ? 0 : 1;
  } catch (caught) {
    const message = caught instanceof TraderPaperValidationError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-papervalidation failed";
    error(`trader-papervalidation: ${message}`);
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
    if ((key === "json" || key === "no-write" || key === "network") && (next === undefined || next.startsWith("--"))) {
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
