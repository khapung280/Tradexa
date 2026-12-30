import { existsSync, readFileSync } from "node:fs";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../trader-scanner/universe.js";
import { checkTraderEntry } from "./check.js";
import { TraderEntryError } from "./errors.js";
import type { TraderEntryChartProvider } from "./provider/contract.js";
import type { TraderEntryResult } from "./types.js";

export type WatchlistHit = {
  readonly symbol: string;
  readonly level: number | null;
};

export function readTraderEntryWatchlist(path = "trader/watchlist.json"): {
  readonly hits: readonly WatchlistHit[];
  readonly source: "watchlist" | "scanner-universe";
} {
  if (!existsSync(path)) {
    return {
      hits: DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => ({ symbol: item.symbol, level: null })),
      source: "scanner-universe",
    };
  }
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderEntryError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
  if (doc === null || typeof doc !== "object") throw new TraderEntryError(`${path} is not valid JSON: expected an object`);
  const hitsRaw = (doc as { hits?: unknown }).hits;
  if (!Array.isArray(hitsRaw)) throw new TraderEntryError(`no hits in ${path}: the scanner found nothing to watch`);
  const hits: WatchlistHit[] = [];
  for (const item of hitsRaw) {
    if (item === null || typeof item !== "object") continue;
    const row = item as { symbol?: unknown; level?: unknown };
    if (typeof row.symbol !== "string" || row.symbol.trim() === "") continue;
    hits.push({
      symbol: row.symbol.trim().toUpperCase(),
      level: typeof row.level === "number" && Number.isFinite(row.level) ? row.level : null,
    });
  }
  if (hits.length === 0) throw new TraderEntryError(`no hits in ${path}: the scanner found nothing to watch`);
  return { hits, source: "watchlist" };
}

export async function checkTraderEntryWatchlist(input: {
  readonly provider: TraderEntryChartProvider;
  readonly nowMs?: number;
  readonly nowText?: string | null;
  readonly setup?: string | null;
  readonly orMinutes?: string | number | null;
  readonly interval?: string | null;
  readonly level?: string | number | null;
  readonly minVolumeX?: string | number | null;
  readonly watchlistPath?: string;
  readonly configPath?: string;
}): Promise<{
  readonly rows: readonly { symbol: string; result: TraderEntryResult | null; error: string | null }[];
  readonly triggered: number;
  readonly source: "watchlist" | "scanner-universe";
  readonly monitoringNote: string;
}> {
  const list = readTraderEntryWatchlist(input.watchlistPath ?? "trader/watchlist.json");
  const rows: { symbol: string; result: TraderEntryResult | null; error: string | null }[] = [];
  for (const hit of list.hits) {
    const level = input.setup === "level" && (input.level === null || input.level === undefined || input.level === "")
      ? hit.level
      : input.level;
    try {
      if (input.setup === "level" && (level === null || level === undefined || level === "")) {
        throw new TraderEntryError("needs a level: --level PRICE or a \"level\" in the watchlist");
      }
      const checked = await checkTraderEntry({
        symbol: hit.symbol,
        provider: input.provider,
        ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
        ...(input.nowText !== undefined ? { nowText: input.nowText } : {}),
        setup: input.setup ?? "orb",
        orMinutes: input.orMinutes ?? null,
        interval: input.interval ?? "5m",
        level: level ?? null,
        minVolumeX: input.minVolumeX ?? null,
        write: false,
        ...(input.configPath !== undefined ? { configPath: input.configPath } : {}),
      });
      rows.push({ symbol: hit.symbol, result: checked.result, error: checked.result.displayStatus === "DATA_UNAVAILABLE" ? checked.result.reason : null });
    } catch (error) {
      rows.push({ symbol: hit.symbol, result: null, error: error instanceof Error ? error.message : "error" });
    }
  }
  return {
    rows,
    triggered: rows.filter((row) => row.result?.status === "triggered").length,
    source: list.source,
    monitoringNote: "Watchlist checks are read-only. Monitoring pauses if the computer or dashboard process stops. No order was placed.",
  };
}
