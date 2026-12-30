import { TraderAlpacaAuthError } from "./errors.js";
import { reportAlpacaAuth } from "./report.js";
import { runTraderAlpacaAuth } from "./run.js";

type Flags = Record<string, string | boolean>;

export async function runTraderAlpacaAuthCli(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    const sourceFlag = flag(flags, "credential-source");
    if (sourceFlag !== null && sourceFlag !== "market_data" && sourceFlag !== "paper") {
      throw new TraderAlpacaAuthError("credential-source must be market_data or paper. No credential pair was substituted.");
    }
    const report = await runTraderAlpacaAuth({
      ...(sourceFlag === "paper" || sourceFlag === "market_data" ? { credentialSource: sourceFlag } : {}),
      scan: flags.scan === true || flags["scan-watchlist"] === true,
    });
    if (flags.json === true) log(JSON.stringify(report, null, 2));
    else for (const line of reportAlpacaAuth(report)) log(line);
    if (!report.diagnostic.ok) return 1;
    if (report.scan !== null && report.scan.scanStatus === "DATA_UNAVAILABLE") return 1;
    return 0;
  } catch (caught) {
    const message = caught instanceof TraderAlpacaAuthError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-alpaca-auth failed";
    error(`trader-alpaca-auth: ${message}`);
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
    if ((key === "json" || key === "scan" || key === "scan-watchlist") && (next === undefined || next.startsWith("--"))) {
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
