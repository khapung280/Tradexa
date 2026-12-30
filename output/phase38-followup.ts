import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { evaluateTraderEntry } from "../src/trader-entry/evaluate.js";
import { selectTraderEntryProvider } from "../src/trader-entry/provider/select.js";
import { newYorkStamp } from "../src/trader-entry/time.js";
import { DEFAULT_ENTRY_CONFIG } from "../src/trader-entry/types.js";
import { selectSessionBars, sessionCloseMs, sessionOpenMs } from "../src/trader-entry/candles.js";

loadDotenv();

async function main() {
  const nowMs = Date.now();
  const provider = selectTraderEntryProvider({ env: process.env, allowNetwork: true, prefer: "alpaca" });
  const jpm = await provider.getChart("JPM", "1m", nowMs);
  const aapl = await provider.getChart("AAPL", "5m", nowMs);
  const stamp = newYorkStamp(nowMs);
  const dateKey = stamp?.dateKey ?? "2026-12-21";
  const selected = selectSessionBars({
    bars: jpm.bars,
    interval: "1m",
    dateKey,
    openMs: sessionOpenMs(dateKey),
    closeMs: sessionCloseMs(dateKey, 16, 0),
    nowMs,
    dataTime: jpm.dataTime,
  });
  const slots = new Set(selected.closed.map((bar) => bar.slot));
  const missingSlots: number[] = [];
  const lastSlot = selected.closed[selected.closed.length - 1]?.slot ?? -1;
  for (let slot = 0; slot <= lastSlot; slot += 1) {
    if (!slots.has(slot)) missingSlots.push(slot);
  }
  const liveAapl = evaluateTraderEntry(aapl, nowMs, { cfg: DEFAULT_ENTRY_CONFIG });
  const laterAapl = evaluateTraderEntry(aapl, nowMs + 30 * 60_000, { cfg: DEFAULT_ENTRY_CONFIG });
  const yesterdayClock = evaluateTraderEntry(aapl, Date.parse("2026-12-18T16:00:00Z"), { cfg: DEFAULT_ENTRY_CONFIG });

  const dash = await fetch("http://127.0.0.1:8787/api/trader-entry?symbol=TSLA&setup=orb&interval=5m&provider=alpaca&write=0");
  const dashBody = await dash.json() as Record<string, unknown>;
  const dashResult = dashBody.result as Record<string, unknown> | undefined;
  const aaplDash = await fetch("http://127.0.0.1:8787/api/trader-entry?symbol=AAPL&setup=orb&interval=5m&provider=alpaca&write=0");
  const aaplBody = await aaplDash.json() as Record<string, unknown>;
  const aaplResult = aaplBody.result as Record<string, unknown> | undefined;
  const watch = await fetch("http://127.0.0.1:8787/api/trader-entry/watchlist?interval=5m&provider=alpaca&write=0");
  const watchBody = await watch.json() as Record<string, unknown>;
  const post = await fetch("http://127.0.0.1:8787/api/trader-entry", { method: "POST" });

  const out = {
    nowUtc: new Date(nowMs).toISOString(),
    jpm1m: {
      bars: jpm.bars.length,
      closed: selected.closed.length,
      missingSlotCount: missingSlots.length,
      missingSlots,
      source: jpm.source,
      feed: jpm.feed,
    },
    staleAapl: {
      liveStatus: liveAapl.displayStatus,
      liveLate: liveAapl.trigger?.late ?? null,
      liveMinutesSince: liveAapl.minutesSince,
      laterStatus: laterAapl.displayStatus,
      laterLate: laterAapl.trigger?.late ?? null,
      laterSameTrigger: laterAapl.trigger?.barIndex === liveAapl.trigger?.barIndex,
      otherDayStatus: yesterdayClock.displayStatus,
      otherDayTrigger: yesterdayClock.trigger,
    },
    dashboard: {
      tslaHttp: dash.status,
      tslaProvider: dashBody.provider,
      tslaFeed: dashBody.feed,
      tslaStatus: dashResult?.displayStatus ?? null,
      tslaSource: dashResult?.source ?? null,
      tslaFeedResult: dashResult?.feed ?? null,
      tslaLastBar: (dashResult?.last as { barStart?: string } | null)?.barStart ?? null,
      tslaOrders: dashBody.ordersEnabled,
      tslaNote: dashBody.monitoringNote,
      aaplHttp: aaplDash.status,
      aaplStatus: aaplResult?.displayStatus ?? null,
      aaplTriggerTime: (aaplResult?.trigger as { time?: string } | null)?.time ?? null,
      aaplTriggerLate: (aaplResult?.trigger as { late?: boolean } | null)?.late ?? null,
      aaplSource: aaplResult?.source ?? null,
      aaplFeed: aaplResult?.feed ?? null,
      watchHttp: watch.status,
      watchNote: watchBody.monitoringNote,
      postStatus: post.status,
    },
  };
  writeFileSync("output/phase38-followup.json", `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify(out, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "followup failed");
  process.exitCode = 1;
});
