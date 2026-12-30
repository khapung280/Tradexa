import { TraderEntryError } from "../trader-entry/errors.js";
import { runMarketMonitorCycle } from "../trader-market-monitor/cycle.js";
import { TraderObservationError } from "./errors.js";
import { observationPaths } from "./paths.js";
import { readHistory, readObservationState } from "./persist.js";
import { reportObservation } from "./report.js";

type Flags = Record<string, string | boolean>;

export async function runTraderObservationCli(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    const workDir = flag(flags, "dir") ?? "trader";
    const paths = observationPaths({ workDir });
    if (flags.status === true || flags.history === true) {
      const state = readObservationState(paths.state);
      if (state === null) {
        log("No observation state yet.");
        return 1;
      }
      const history = readHistory(paths.history).records;
      if (flags.json === true) log(JSON.stringify({ state, history }, null, 2));
      else for (const line of reportObservation(state, flags.history === true ? history : state.candidates)) log(line);
      return 0;
    }
    const liveEvaluation = flags.network === true;
    const scannerFixturePath = flag(flags, "scanner-fixture");
    if (!liveEvaluation && scannerFixturePath === null) {
      throw new TraderObservationError("explicit data sources are required: --scanner-fixture FILE, or --network. No market data was invented.");
    }
    if (liveEvaluation && scannerFixturePath !== null) {
      throw new TraderObservationError("Fixture candidates cannot be used as live candidates.");
    }
    await runMarketMonitorCycle({
      workDir,
      nowText: flag(flags, "now"),
      write: flags["no-write"] !== true,
      liveEvaluation,
      scannerFixturePath,
      entryOfflinePath: flag(flags, "offline-entry") ?? flag(flags, "offline"),
      timemachineOfflinePath: flag(flags, "offline-tm") ?? flag(flags, "offline"),
      symbol: flag(flags, "symbol"),
      stop: flag(flags, "stop-level") ?? flag(flags, "stop-price"),
      target: flag(flags, "target"),
    });
    const state = readObservationState(paths.state);
    if (state === null) {
      throw new TraderObservationError("observation state was not written");
    }
    if (flags.json === true) log(JSON.stringify(state, null, 2));
    else for (const line of reportObservation(state, readHistory(paths.history).records)) log(line);
    return state.status === "DATA_UNAVAILABLE" ? 1 : 0;
  } catch (caught) {
    const message = caught instanceof TraderObservationError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-observation failed";
    error(`trader-observation: ${message}`);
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
    if ((key === "json" || key === "no-write" || key === "network" || key === "status" || key === "history") && (next === undefined || next.startsWith("--"))) {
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
