import { config as loadDotenv } from "dotenv";
import { checkTraderEntry } from "../src/trader-entry/check.js";

loadDotenv();
import { readTraderEntryConfig } from "../src/trader-entry/config.js";
import { TraderEntryError } from "../src/trader-entry/errors.js";
import { readTraderEntryOptions } from "../src/trader-entry/options.js";
import { createOfflineTraderEntryProvider } from "../src/trader-entry/provider/offline.js";
import { selectTraderEntryProvider } from "../src/trader-entry/provider/select.js";
import { parseNow } from "../src/trader-entry/time.js";
import { liveClock, SimClock, watchTraderEntry } from "../src/trader-entry/watch.js";
import { checkTraderEntryWatchlist } from "../src/trader-entry/watchlist.js";

type Flags = Record<string, string | boolean>;

function parseArgs(argv: string[]): { cmd: string; symbol: string | null; flags: Flags } {
  const flags: Flags = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i] ?? "";
    if (item.startsWith("--")) {
      const key = item.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(item);
    }
  }
  return { cmd: positional[0] ?? "", symbol: positional[1] ?? null, flags };
}

function flag(flags: Flags, name: string): string | null {
  const value = flags[name];
  return typeof value === "string" ? value : null;
}

async function main(argv: string[]): Promise<number> {
  const { cmd, symbol, flags } = parseArgs(argv);
  if (cmd !== "check" && cmd !== "watch" && cmd !== "watchlist") {
    console.error("Usage: trader-entry check|watch|watchlist [SYMBOL] [--setup orb|level] [--interval 1m|5m] [--level PRICE] [--write] [--json] [--offline PATH] [--now TIME]");
    return 1;
  }
  const offline = flag(flags, "offline");
  const prefer = flag(flags, "provider") === "yahoo" ? "yahoo" : "alpaca";
  const provider = offline
    ? createOfflineTraderEntryProvider(offline)
    : selectTraderEntryProvider({ env: process.env, allowNetwork: true, prefer });
  const nowText = flag(flags, "now");
  const common = {
    setup: flag(flags, "setup"),
    interval: flag(flags, "interval"),
    level: flag(flags, "level"),
    orMinutes: flag(flags, "or-minutes"),
    minVolumeX: flag(flags, "min-volume-x"),
    side: flag(flags, "side"),
    nowText,
    configPath: flag(flags, "config") ?? "trader/config.json",
  };
  if (cmd === "check") {
    if (symbol === null) throw new TraderEntryError("check needs a symbol");
    const checked = await checkTraderEntry({
      symbol,
      provider,
      ...common,
      write: flags.write === true || typeof flags.write === "string",
      writePath: typeof flags.write === "string" ? flags.write : "trader/entry.json",
    });
    if (flags.json === true) console.log(JSON.stringify(checked.result, null, 2));
    else {
      for (const line of checked.lines) console.log(line);
      if (flags.write) console.log(`Wrote trader/entry.json (status ${checked.result.status}).`);
    }
    return checked.result.status === "triggered" ? 0 : 1;
  }
  if (cmd === "watch") {
    if (symbol === null) throw new TraderEntryError("watch needs a symbol");
    const cfg = readTraderEntryConfig(common.configPath);
    const options = readTraderEntryOptions({ ...common, cfg });
    const start = nowText ? parseNow(nowText) : Date.now();
    const simulated = offline !== null || nowText !== null;
    const clock = simulated ? new SimClock(start) : liveClock();
    const watched = await watchTraderEntry({
      symbol: symbol.toUpperCase(),
      options,
      provider: (nowMs) => provider.getChart(symbol.toUpperCase(), options.interval, nowMs),
      clock,
      emit: (line) => console.log(line),
      every: Number(flag(flags, "every") ?? "30"),
      until: flag(flags, "until"),
      writePath: flag(flags, "out") ?? "trader/entry.json",
    });
    return watched.code;
  }
  const listed = await checkTraderEntryWatchlist({
    provider,
    nowText,
    setup: common.setup,
    interval: common.interval,
    level: common.level,
    orMinutes: common.orMinutes,
    minVolumeX: common.minVolumeX,
    watchlistPath: flag(flags, "watchlist") ?? "trader/watchlist.json",
    configPath: common.configPath,
  });
  if (flags.json === true) console.log(JSON.stringify(listed, null, 2));
  else {
    for (const row of listed.rows) {
      if (row.error !== null && row.result === null) console.log(`${row.symbol}  error: ${row.error}`);
      else if (row.result !== null) console.log(`${row.symbol}  ${row.result.displayStatus}  ${row.result.reason}`);
    }
    console.log(`${listed.triggered} of ${listed.rows.length} triggered. ${listed.monitoringNote}`);
  }
  return listed.triggered > 0 ? 0 : 1;
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "trader-entry failed");
  process.exitCode = 1;
});
