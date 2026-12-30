import { TraderEntryError } from "../trader-entry/errors.js";
import { TraderPaperReadinessError } from "./errors.js";
import { reportPaperReadiness } from "./report.js";
import { runTraderPaperReadiness } from "./run.js";

type Flags = Record<string, string | boolean>;

export async function runTraderPaperReadinessCli(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    const allowNetwork = flags.network === true;
    const sourceFlag = flag(flags, "credential-source") ?? (allowNetwork ? "paper" : null);
    if (sourceFlag !== null && sourceFlag !== "market_data" && sourceFlag !== "paper") {
      throw new TraderPaperReadinessError("credential-source must be market_data or paper. No credential pair was substituted.");
    }
    const scannerFixturePath = flag(flags, "scanner-fixture");
    const entryOfflinePath = flag(flags, "offline-entry") ?? flag(flags, "offline");
    const timemachineOfflinePath = flag(flags, "offline-tm") ?? flag(flags, "offline");
    if (!allowNetwork && (scannerFixturePath === null || entryOfflinePath === null || timemachineOfflinePath === null)) {
      throw new TraderPaperReadinessError("explicit data sources are required: --scanner-fixture FILE --offline-entry FILE --offline-tm FILE, or --network. No market data was invented.");
    }
    if (allowNetwork && (scannerFixturePath !== null || entryOfflinePath !== null || timemachineOfflinePath !== null)) {
      throw new TraderPaperReadinessError("Fixture candidates cannot be used as live candidates.");
    }
    const state = await runTraderPaperReadiness({
      workDir: flag(flags, "dir") ?? "trader",
      nowText: flag(flags, "now"),
      write: flags["no-write"] !== true,
      allowNetwork,
      ...(sourceFlag === "paper" || sourceFlag === "market_data" ? { credentialSource: sourceFlag } : {}),
      scannerFixturePath,
      entryOfflinePath,
      timemachineOfflinePath,
      symbol: flag(flags, "symbol"),
      stop: flag(flags, "stop"),
      target: flag(flags, "target"),
      paths: {
        ...(flag(flags, "paperbroker-config") !== null ? { paperbrokerConfig: flag(flags, "paperbroker-config")! } : {}),
      },
    });
    if (flags.json === true) log(JSON.stringify(state, null, 2));
    else for (const line of reportPaperReadiness(state)) log(line);
    return state.verdict === "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION" ? 0 : 1;
  } catch (caught) {
    const message = caught instanceof TraderPaperReadinessError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-paperreadiness failed";
    error(`trader-paperreadiness: ${message}`);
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
