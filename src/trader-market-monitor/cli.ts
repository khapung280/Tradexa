import { TraderEntryError } from "../trader-entry/errors.js";
import { TraderMarketMonitorError } from "./errors.js";
import { reportMarketMonitor } from "./report.js";
import { runMarketMonitorCycle } from "./cycle.js";
import { startMarketMonitorWorker, stopMarketMonitorWorker } from "./worker.js";
import { readMarketMonitorState } from "./persist.js";
import { marketMonitorPaths } from "./paths.js";

type Flags = Record<string, string | boolean>;

export async function runTraderMarketMonitorCli(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    const workDir = flag(flags, "dir") ?? "trader";
    if (flags.stop === true) {
      stopMarketMonitorWorker(workDir);
      log("Market monitor stop requested. No order was sent.");
      return 0;
    }
    if (flags.status === true) {
      const state = readMarketMonitorState(marketMonitorPaths({ workDir }).state);
      if (state === null) {
        log("No market monitor state yet.");
        return 1;
      }
      if (flags.json === true) log(JSON.stringify(state, null, 2));
      else for (const line of reportMarketMonitor(state)) log(line);
      return 0;
    }
    const liveEvaluation = flags.network === true;
    const scannerFixturePath = flag(flags, "scanner-fixture");
    if (!liveEvaluation && scannerFixturePath === null) {
      throw new TraderMarketMonitorError("explicit data sources are required: --scanner-fixture FILE, or --network. No market data was invented.");
    }
    if (liveEvaluation && scannerFixturePath !== null) {
      throw new TraderMarketMonitorError("Fixture candidates cannot be used as live candidates.");
    }
    const interval = numberFlag(flags, "interval-ms");
    const closedInterval = numberFlag(flags, "closed-interval-ms");
    const request = {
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
      ...(interval !== null ? { pollIntervalMs: interval } : {}),
      ...(closedInterval !== null ? { closedPollIntervalMs: closedInterval } : {}),
    };
    if (flags.start === true) {
      const handle = startMarketMonitorWorker({ ...request, owner: "cli" });
      if (!handle.started) {
        error(`trader-market-monitor: ${handle.reason ?? "worker already running"}`);
        return 1;
      }
      log("Market monitor started. Read-only. No order was sent. Monitoring stops when this process or the computer stops.");
      await waitUntilStopped();
      return 0;
    }
    const state = await runMarketMonitorCycle(request);
    if (flags.json === true) log(JSON.stringify(state, null, 2));
    else for (const line of reportMarketMonitor(state)) log(line);
    return state.status === "DATA_UNAVAILABLE" ? 1 : 0;
  } catch (caught) {
    const message = caught instanceof TraderMarketMonitorError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-market-monitor failed";
    error(`trader-market-monitor: ${message}`);
    return 1;
  }
}

function waitUntilStopped(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    process.once("SIGINT", done);
    process.once("SIGTERM", done);
  });
}

function parseArgs(argv: string[]): Flags {
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i] ?? "";
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    const next = argv[i + 1];
    if ((key === "json" || key === "no-write" || key === "network" || key === "start" || key === "stop" || key === "status") && (next === undefined || next.startsWith("--"))) {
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

function numberFlag(flags: Flags, name: string): number | null {
  const value = flag(flags, name);
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
