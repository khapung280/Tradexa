import { TraderEntryError } from "../trader-entry/errors.js";
import { TraderIntegrationError } from "./errors.js";
import { runTraderIntegration } from "./run.js";
import type { IntegrationDocument } from "./types.js";

type Flags = Record<string, string | boolean>;

export async function runTraderIntegrationCli(argv: string[], io: {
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
      throw new TraderIntegrationError("explicit data sources are required: --scanner-fixture FILE --offline-entry FILE --offline-tm FILE, or --network. No market data was invented.");
    }
    const doc = await runTraderIntegration({
      workDir: flag(flags, "dir") ?? "trader",
      nowText: flag(flags, "now"),
      symbol: flag(flags, "symbol"),
      write: flags["no-write"] !== true,
      resume: flags.resume === true,
      allowNetwork,
      scannerFixturePath,
      entryOfflinePath,
      timemachineOfflinePath,
      stop: flag(flags, "stop"),
      target: flag(flags, "target"),
    });
    if (flags.json === true) log(JSON.stringify(doc, null, 2));
    else for (const line of report(doc)) log(line);
    return doc.status === "passed" ? 0 : 1;
  } catch (caught) {
    const message = caught instanceof TraderIntegrationError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-integration failed";
    error(`trader-integration: ${message}`);
    return 1;
  }
}

function report(doc: IntegrationDocument): string[] {
  const lines = [
    `Trader integration ${doc.status} at ${doc.now_new_york} New York.`,
    doc.reason ? `Reason: ${doc.reason}` : "All recorded candidates completed the pipeline.",
  ];
  for (const candidate of doc.candidates) {
    lines.push(`${candidate.symbol || "(none)"} ${candidate.date ?? ""} ${candidate.status}${candidate.stoppedAt ? ` at ${candidate.stoppedAt}` : ""}`);
    for (const stage of candidate.stages) {
      lines.push(`  ${stage.name}: ${stage.status}${stage.reason ? ` — ${stage.reason}` : ""}`);
    }
  }
  lines.push(doc.note);
  lines.push("Orders false. Execution false. Live false. Order authorized false.");
  return lines;
}

function parseArgs(argv: string[]): Flags {
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i] ?? "";
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    const next = argv[i + 1];
    if ((key === "json" || key === "no-write" || key === "resume" || key === "network") && (next === undefined || next.startsWith("--"))) {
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
