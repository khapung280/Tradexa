import { checkTraderEntry } from "./check.js";
import { readEntryDocument, DEFAULT_ENTRY_PATH } from "./persist.js";
import { parseNow } from "./time.js";
import { createOfflineTraderEntryProvider } from "./provider/offline.js";
import { selectTraderEntryProvider } from "./provider/select.js";
import type { TraderEntryChartProvider } from "./provider/contract.js";
import { checkTraderEntryWatchlist } from "./watchlist.js";
import type { TraderEntryResult } from "./types.js";

export type TraderEntryDashboard = {
  readonly mode: "symbol" | "watchlist";
  readonly result: TraderEntryResult | null;
  readonly lines: readonly string[];
  readonly watchlist: Awaited<ReturnType<typeof checkTraderEntryWatchlist>> | null;
  readonly saved: ReturnType<typeof readEntryDocument>;
  readonly provider: string;
  readonly feed: string;
  readonly unofficial: boolean;
  readonly providerNote: string;
  readonly lastMonitoringUpdate: string;
  readonly monitoringNote: string;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
};

export async function loadTraderEntryDashboard(input: {
  readonly nowMs: number;
  readonly env: NodeJS.ProcessEnv;
  readonly search: URLSearchParams;
  readonly allowNetwork: boolean;
  readonly provider?: TraderEntryChartProvider;
  readonly writePath?: string;
  readonly configPath?: string;
  readonly watchlistPath?: string;
}): Promise<TraderEntryDashboard> {
  const mode = input.search.get("mode") === "watchlist" ? "watchlist" : "symbol";
  const symbol = (input.search.get("symbol") ?? "TSLA").trim().toUpperCase() || "TSLA";
  const setup = input.search.get("setup");
  const interval = input.search.get("interval");
  const level = input.search.get("level");
  const orMinutes = input.search.get("orMinutes") ?? input.search.get("or-minutes");
  const minVolumeX = input.search.get("minVolumeX") ?? input.search.get("min-volume-x");
  const nowText = input.search.get("now");
  const offline = input.search.get("offline");
  const prefer = input.search.get("provider") === "yahoo" ? "yahoo" : "alpaca";
  const provider = input.provider ?? (offline
    ? createOfflineTraderEntryProvider(offline)
    : selectTraderEntryProvider({
      env: input.env,
      allowNetwork: input.allowNetwork,
      prefer,
    }));
  const description = provider.describe();
  const write = input.search.get("write") !== "0";
  const replayMs = nowText === null || nowText.trim() === "" ? input.nowMs : parseNow(nowText, input.nowMs);
  if (mode === "watchlist") {
    const watchlist = await checkTraderEntryWatchlist({
      provider,
      nowMs: replayMs,
      nowText,
      setup,
      interval,
      level,
      orMinutes,
      minVolumeX,
      ...(input.watchlistPath !== undefined ? { watchlistPath: input.watchlistPath } : {}),
      ...(input.configPath !== undefined ? { configPath: input.configPath } : {}),
    });
    return {
      mode,
      result: watchlist.rows.find((row) => row.result !== null)?.result ?? null,
      lines: [],
      watchlist,
      saved: readEntryDocument(input.writePath ?? DEFAULT_ENTRY_PATH),
      provider: description.providerId,
      feed: description.feed,
      unofficial: description.unofficial,
      providerNote: description.note,
      lastMonitoringUpdate: new Date(input.nowMs).toISOString(),
      monitoringNote: watchlist.monitoringNote,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
    };
  }
  const checked = await checkTraderEntry({
    symbol,
    provider,
    nowMs: replayMs,
    nowText,
    setup,
    interval,
    level,
    orMinutes,
    minVolumeX,
    write,
    writePath: input.writePath ?? DEFAULT_ENTRY_PATH,
    ...(input.configPath !== undefined ? { configPath: input.configPath } : {}),
  });
  return {
    mode,
    result: checked.result,
    lines: checked.lines,
    watchlist: null,
    saved: readEntryDocument(input.writePath ?? DEFAULT_ENTRY_PATH),
    provider: checked.result.source,
    feed: checked.result.feed,
    unofficial: checked.result.unofficial,
    providerNote: description.note,
    lastMonitoringUpdate: new Date(input.nowMs).toISOString(),
    monitoringNote: "Monitoring pauses if the computer or dashboard process stops. Restart recovery keeps the first trigger for the setup and trading date. No order was placed.",
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
  };
}
