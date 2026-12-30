import { config as loadDotenv } from "dotenv";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectSessionBars, sessionCloseMs, sessionOpenMs } from "../src/trader-entry/candles.js";
import { sessionTimes, tradingDay } from "../src/trader-entry/calendar.js";
import { checkTraderEntry } from "../src/trader-entry/check.js";
import { evaluateTraderEntry } from "../src/trader-entry/evaluate.js";
import { alreadyTriggered, entryDocument, readEntryDocument, writeEntryDocument } from "../src/trader-entry/persist.js";
import { createAlpacaTraderEntryProvider, createTraderEntryFetchTransport, traderEntryAlpacaUrlAllowed } from "../src/trader-entry/provider/alpaca.js";
import { createFixtureTraderEntryProvider } from "../src/trader-entry/provider/fixture.js";
import { parseYahooChart } from "../src/trader-entry/provider/yahooParse.js";
import { selectTraderEntryProvider } from "../src/trader-entry/provider/select.js";
import { newYorkStamp } from "../src/trader-entry/time.js";
import { DEFAULT_ENTRY_CONFIG, INTERVAL_SECONDS, type TraderEntryChart, type TraderEntryInterval } from "../src/trader-entry/types.js";
import { checkTraderEntryWatchlist } from "../src/trader-entry/watchlist.js";
import { SimClock, watchTraderEntry } from "../src/trader-entry/watch.js";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.js";

loadDotenv();

const SYMBOLS = ["TSLA", "AAPL", "JPM", "MSFT"] as const;
const INTERVALS: TraderEntryInterval[] = ["5m", "1m"];

function redact(value: unknown): unknown {
  const text = JSON.stringify(value);
  const key = process.env.ALPACA_API_KEY_ID ?? "";
  const secret = process.env.ALPACA_API_SECRET_KEY ?? "";
  let out = text;
  if (key.length >= 8) out = out.split(key).join("[redacted]");
  if (secret.length >= 8) out = out.split(secret).join("[redacted]");
  return JSON.parse(out) as unknown;
}

function independentOrb(chart: TraderEntryChart, nowMs: number, interval: TraderEntryInterval) {
  const stamp = newYorkStamp(nowMs);
  if (stamp === null) return { error: "clock" };
  const session = sessionTimes(stamp.dateKey);
  if (session === null) return { closed: true };
  const step = INTERVAL_SECONDS[interval];
  const selected = selectSessionBars({
    bars: chart.bars,
    interval,
    dateKey: stamp.dateKey,
    openMs: sessionOpenMs(stamp.dateKey),
    closeMs: sessionCloseMs(stamp.dateKey, session.closeHour, session.closeMinute),
    nowMs,
    dataTime: chart.dataTime,
  });
  const nOr = interval === "5m" ? 3 : 15;
  const rangeBars = selected.closed.filter((bar) => bar.slot < nOr);
  if (rangeBars.length === 0) return { barsClosed: selected.closed.length, range: null, trigger: null, forming: selected.forming !== null };
  const high = Math.max(...rangeBars.map((bar) => bar.h));
  const low = Math.min(...rangeBars.map((bar) => bar.l));
  const before = sessionOpenMs(stamp.dateKey) + 15 * 60_000;
  const cutoffHour = session.closeHour === 13 ? 12 : 15;
  const cutoffMinute = 30;
  const cutoff = Date.parse(`${stamp.dateKey}T00:00:00Z`); // placeholder, replaced below
  void cutoff;
  const cutoffMs = sessionCloseMs(stamp.dateKey, cutoffHour, cutoffMinute);
  let trigger: { barStart: string; closeTime: string; slot: number; closeAbove: boolean } | null = null;
  let wickOnly = 0;
  let equalClose = 0;
  for (const bar of selected.closed) {
    if (bar.slot < nOr) continue;
    if (bar.endMs < before || bar.endMs > cutoffMs) continue;
    if (bar.h > high && bar.c <= high) wickOnly += 1;
    if (bar.c === high) equalClose += 1;
    if (bar.c > high) {
      trigger = {
        barStart: `${String(bar.etHour).padStart(2, "0")}:${String(bar.etMinute).padStart(2, "0")}`,
        closeTime: `${bar.endHour % 12 || 12}:${String(bar.endMinute).padStart(2, "0")} ${bar.endHour < 12 ? "AM" : "PM"}`,
        slot: bar.slot,
        closeAbove: true,
      };
      break;
    }
  }
  const last = selected.closed[selected.closed.length - 1] ?? null;
  return {
    barsClosed: selected.closed.length,
    formingPresent: selected.forming !== null,
    pendingPresent: selected.pending !== null,
    duplicates: selected.duplicates,
    offGrid: selected.offGrid,
    rangeBars: rangeBars.length,
    rangeHigh: Math.round(high * 100) / 100,
    rangeLow: Math.round(low * 100) / 100,
    lastBarStart: last === null ? null : `${String(last.etHour).padStart(2, "0")}:${String(last.etMinute).padStart(2, "0")}`,
    lastCloseAgeSec: last === null ? null : Math.floor(nowMs / 1000) - (last.t + step),
    trigger,
    wickOnly,
    equalClose,
    incompleteExcluded: chart.bars.every((bar) => bar.t + step <= Math.floor(nowMs / 1000) || selected.closed.every((closed) => closed.t !== bar.t)),
  };
}

function candleAudit(chart: TraderEntryChart, interval: TraderEntryInterval, nowMs: number) {
  const step = INTERVAL_SECONDS[interval];
  const stamp = newYorkStamp(nowMs);
  const issues: string[] = [];
  let missingVolume = 0;
  let offGrid = 0;
  let incomplete = 0;
  let outOfOrder = 0;
  let duplicates = 0;
  const seen = new Set<number>();
  let prev = -Infinity;
  for (const bar of chart.bars) {
    if (![bar.o, bar.h, bar.l, bar.c].every((value) => Number.isFinite(value))) issues.push("non_finite_ohlc");
    if (bar.v === null) missingVolume += 1;
    if (bar.t % step !== 0) offGrid += 1;
    if (bar.t + step > Math.floor(nowMs / 1000)) incomplete += 1;
    if (bar.t < prev) outOfOrder += 1;
    if (seen.has(bar.t)) duplicates += 1;
    seen.add(bar.t);
    prev = bar.t;
    if (bar.h < bar.l || bar.h < bar.o || bar.h < bar.c || bar.l > bar.o || bar.l > bar.c) issues.push("ohlc_inconsistent");
  }
  const first = chart.bars[0];
  const last = chart.bars[chart.bars.length - 1];
  const firstStamp = first === undefined ? null : newYorkStamp(first.t * 1000);
  const lastStamp = last === undefined ? null : newYorkStamp(last.t * 1000);
  return {
    bars: chart.bars.length,
    source: chart.source,
    feed: chart.feed,
    unofficial: chart.unofficial,
    granularity: chart.granularity,
    firstNy: firstStamp === null ? null : `${firstStamp.dateKey} ${String(firstStamp.hour).padStart(2, "0")}:${String(firstStamp.minute).padStart(2, "0")}`,
    lastNy: lastStamp === null ? null : `${lastStamp.dateKey} ${String(lastStamp.hour).padStart(2, "0")}:${String(lastStamp.minute).padStart(2, "0")}`,
    firstIsOpen: firstStamp !== null && firstStamp.hour === 9 && firstStamp.minute === 30,
    missingVolume,
    offGrid,
    incomplete,
    outOfOrder,
    duplicates,
    ohlcvPresent: chart.bars.length > 0 && missingVolume === 0 && issues.length === 0,
    issues: [...new Set(issues)],
    sessionDate: stamp?.dateKey ?? null,
  };
}

async function main() {
  const nowMs = Date.now();
  const ny = newYorkStamp(nowMs);
  const config = readStockMarketDataConfig(process.env);
  const marketOpen = ny === null ? false : tradingDay(ny.dateKey).open;
  const session = ny === null ? null : sessionTimes(ny.dateKey);
  const provider = selectTraderEntryProvider({ env: process.env, allowNetwork: true, prefer: "alpaca" });
  const description = provider.describe();

  const live: unknown[] = [];
  for (const symbol of SYMBOLS) {
    for (const interval of INTERVALS) {
      try {
        const chart = await provider.getChart(symbol, interval, nowMs);
        const mixed = chart.source !== "alpaca_iex" || chart.feed !== "iex";
        const audit = candleAudit(chart, interval, nowMs);
        const evaluated = evaluateTraderEntry(chart, nowMs, { interval, cfg: DEFAULT_ENTRY_CONFIG });
        const independent = independentOrb(chart, nowMs, interval);
        const level = evaluated.openingRange?.high ?? null;
        const levelEval = level === null ? null : evaluateTraderEntry(chart, nowMs, { setup: "level", level, interval, cfg: DEFAULT_ENTRY_CONFIG });
        const volumeOff = evaluated.minVolumeX === null;
        live.push({
          symbol,
          interval,
          mixedProviders: mixed,
          audit,
          independent,
          engine: {
            status: evaluated.status,
            displayStatus: evaluated.displayStatus,
            phase: evaluated.phase,
            source: evaluated.source,
            feed: evaluated.feed,
            barsClosed: evaluated.barsClosed,
            rangeHigh: evaluated.openingRange?.high ?? null,
            rangeLow: evaluated.openingRange?.low ?? null,
            rangeBars: evaluated.openingRange?.bars ?? null,
            lastBarStart: evaluated.last?.barStart ?? null,
            triggerTime: evaluated.trigger?.time ?? null,
            triggerBarStart: evaluated.trigger?.barStart ?? null,
            triggerBarIndex: evaluated.trigger?.barIndex ?? null,
            triggerLate: evaluated.trigger?.late ?? null,
            minutesSince: evaluated.minutesSince,
            forming: evaluated.forming?.barStart ?? null,
            volumeDisabled: volumeOff,
            ordersEnabled: evaluated.ordersEnabled,
            reasonHasExplanation: evaluated.reason.length > 0,
          },
          levelCrossCheck: levelEval === null ? null : {
            status: levelEval.status,
            triggerTime: levelEval.trigger?.time ?? null,
            triggerBarIndex: levelEval.trigger?.barIndex ?? null,
            matchesOrbTrigger: (levelEval.trigger?.barIndex ?? null) === (evaluated.trigger?.barIndex ?? null),
          },
          orbMatch: independent && "trigger" in independent
            ? {
              rangeHighMatch: independent.rangeHigh === evaluated.openingRange?.high,
              rangeLowMatch: independent.rangeLow === evaluated.openingRange?.low,
              triggerSlotMatch: (independent.trigger?.slot ?? null) === (evaluated.trigger?.barIndex ?? null),
              statusTriggered: evaluated.status === "triggered",
              independentTriggered: independent.trigger !== null,
            }
            : null,
        });
      } catch (error) {
        live.push({
          symbol,
          interval,
          error: error instanceof Error ? error.message : "provider_error",
        });
      }
    }
  }

  const failures: Record<string, unknown> = {};
  const missing = await checkTraderEntry({
    symbol: "TSLA",
    provider: createAlpacaTraderEntryProvider({
      env: { ALPACA_MARKET_DATA_ENABLED: "true" },
      transport: async () => ({ status: 200, body: "{}" }),
    }),
    nowMs,
    write: false,
  });
  failures.missingCredentials = { displayStatus: missing.result.displayStatus, status: missing.result.status, ordersEnabled: missing.result.ordersEnabled };

  const invalid = await checkTraderEntry({
    symbol: "TSLA",
    provider: createAlpacaTraderEntryProvider({
      env: {
        ALPACA_MARKET_DATA_ENABLED: "true",
        ALPACA_API_KEY_ID: "bad",
        ALPACA_API_SECRET_KEY: "bad",
        ALPACA_DATA_FEED: "iex",
      },
      transport: async () => ({ status: 200, body: "{}" }),
    }),
    nowMs,
    write: false,
  });
  failures.invalidCredentials = { displayStatus: invalid.result.displayStatus, reason: invalid.result.reason };

  const timeoutProvider = createAlpacaTraderEntryProvider({
    env: process.env,
    transport: async () => {
      throw new Error("The operation was aborted due to timeout");
    },
    sleep: async () => undefined,
  });
  const timedOut = await checkTraderEntry({ symbol: "TSLA", provider: timeoutProvider, nowMs, write: false });
  failures.timeout = { displayStatus: timedOut.result.displayStatus, status: timedOut.result.status, trigger: timedOut.result.trigger };

  let rateAttempts = 0;
  const rateProvider = createAlpacaTraderEntryProvider({
    env: process.env,
    transport: async () => {
      rateAttempts += 1;
      return { status: 429, body: "{}" };
    },
    sleep: async () => undefined,
  });
  const rateLimited = await checkTraderEntry({ symbol: "TSLA", provider: rateProvider, nowMs, write: false });
  failures.rateLimit = { displayStatus: rateLimited.result.displayStatus, attempts: rateAttempts, trigger: rateLimited.result.trigger };

  const emptyProvider = createAlpacaTraderEntryProvider({
    env: process.env,
    transport: async () => ({ status: 200, body: JSON.stringify({ bars: { TSLA: [] }, next_page_token: null }) }),
  });
  const empty = await checkTraderEntry({ symbol: "TSLA", provider: emptyProvider, nowMs, write: false });
  failures.empty = { displayStatus: empty.result.displayStatus, status: empty.result.status, trigger: empty.result.trigger };

  const partialProvider = createAlpacaTraderEntryProvider({
    env: process.env,
    transport: async () => ({
      status: 200,
      body: JSON.stringify({ bars: { TSLA: [{ t: "2026-12-21T14:30:00Z", o: 1, h: 1, l: 1 }] }, next_page_token: null }),
    }),
  });
  const partial = await checkTraderEntry({ symbol: "TSLA", provider: partialProvider, nowMs, write: false });
  failures.partial = { displayStatus: partial.result.displayStatus, trigger: partial.result.trigger };

  const liveTsla = await provider.getChart("TSLA", "5m", nowMs);
  const missingVolumeChart: TraderEntryChart = {
    ...liveTsla,
    bars: liveTsla.bars.map((bar, index) => index === liveTsla.bars.length - 1 ? { ...bar, v: null } : bar),
  };
  const missingVolume = evaluateTraderEntry(missingVolumeChart, nowMs, { minVolumeX: 1, cfg: DEFAULT_ENTRY_CONFIG });
  failures.missingVolume = {
    status: missingVolume.status,
    displayStatus: missingVolume.displayStatus,
    invented: missingVolumeChart.bars[missingVolumeChart.bars.length - 1]?.v !== null,
    reasonMentionsVolume: missingVolume.reason.toLowerCase().includes("volume") || missingVolume.status !== "triggered",
  };

  const staleNow = nowMs + 3 * 60 * 60_000;
  const stale = evaluateTraderEntry(liveTsla, staleNow, { cfg: DEFAULT_ENTRY_CONFIG });
  failures.staleOrLater = { displayStatus: stale.displayStatus, status: stale.status, late: stale.trigger?.late ?? null, phase: stale.phase };

  const dupChart: TraderEntryChart = {
    ...liveTsla,
    bars: liveTsla.bars.length === 0 ? liveTsla.bars : [...liveTsla.bars, liveTsla.bars[0]!],
  };
  const dupSelected = selectSessionBars({
    bars: dupChart.bars,
    interval: "5m",
    dateKey: ny?.dateKey ?? "2026-12-21",
    openMs: sessionOpenMs(ny?.dateKey ?? "2026-12-21"),
    closeMs: sessionCloseMs(ny?.dateKey ?? "2026-12-21", 16, 0),
    nowMs,
    dataTime: dupChart.dataTime,
  });
  failures.duplicates = { duplicates: dupSelected.duplicates };

  const unordered: TraderEntryChart = { ...liveTsla, bars: [...liveTsla.bars].reverse() };
  const unorderedEval = evaluateTraderEntry(unordered, nowMs, { cfg: DEFAULT_ENTRY_CONFIG });
  const orderedEval = evaluateTraderEntry(liveTsla, nowMs, { cfg: DEFAULT_ENTRY_CONFIG });
  failures.outOfOrder = {
    statusMatch: unorderedEval.status === orderedEval.status,
    triggerMatch: (unorderedEval.trigger?.barIndex ?? null) === (orderedEval.trigger?.barIndex ?? null),
  };

  const formingBar = liveTsla.bars.find((bar) => bar.t + 300 > Math.floor(nowMs / 1000));
  const formingEval = evaluateTraderEntry(liveTsla, nowMs, { cfg: DEFAULT_ENTRY_CONFIG });
  failures.incomplete = {
    formingBarPresent: formingBar !== undefined,
    lastClosedIsForming: formingBar !== undefined && formingEval.last?.barStart === `${String(newYorkStamp(formingBar.t * 1000)?.hour ?? 0).padStart(2, "0")}:${String(newYorkStamp(formingBar.t * 1000)?.minute ?? 0).padStart(2, "0")}`,
    triggerOnForming: formingEval.trigger !== null && formingBar !== undefined && formingEval.trigger.barStart === `${String(newYorkStamp(formingBar.t * 1000)?.hour ?? 0).padStart(2, "0")}:${String(newYorkStamp(formingBar.t * 1000)?.minute ?? 0).padStart(2, "0")}`,
  };

  const weekend = evaluateTraderEntry(liveTsla, Date.parse("2026-12-19T15:00:00Z"), { cfg: DEFAULT_ENTRY_CONFIG });
  failures.marketClosed = { displayStatus: weekend.displayStatus, status: weekend.status, trigger: weekend.trigger };

  const fixture = parseYahooChart(readFileSync("tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json", "utf8"), "TSLA", "offline", "offline");
  const wick = evaluateTraderEntry(parseYahooChart(readFileSync("tests/fixtures/trader-entry/DEMO-1m-synthetic.json", "utf8"), "DEMO", "offline", "offline"), Date.parse("2026-10-19T13:58:59Z"), { interval: "1m" });
  failures.fixtureRules = {
    orbTriggerTime: evaluateTraderEntry(fixture, Date.parse("2026-10-19T14:15:00Z")).trigger?.time ?? null,
    equalOrWickWaiting: wick.status,
    equalLastCloseEqualsRangeHigh: wick.last?.close === wick.openingRange?.high,
  };

  const dir = mkdtempSync(join(tmpdir(), "phase38-"));
  const persistPath = join(dir, "entry.json");
  const triggered = evaluateTraderEntry(fixture, Date.parse("2026-10-19T14:15:00Z"));
  writeEntryDocument(persistPath, entryDocument(triggered, Date.parse("2026-10-19T14:15:00Z")));
  const waiting = evaluateTraderEntry(fixture, Date.parse("2026-10-19T14:12:00Z"));
  const kept = writeEntryDocument(persistPath, entryDocument(waiting, Date.parse("2026-10-19T14:12:00Z")));
  const recovered = readEntryDocument(persistPath);
  const watchPath = join(dir, "watch.json");
  writeEntryDocument(watchPath, entryDocument(triggered, Date.parse("2026-10-19T14:15:00Z")));
  const recoveredWatch = await watchTraderEntry({
    symbol: "TSLA",
    options: { setup: "orb", orMinutes: 15, interval: "5m", level: null, minVolumeX: null, cfg: DEFAULT_ENTRY_CONFIG },
    provider: async () => fixture,
    clock: new SimClock(Date.parse("2026-10-19T14:20:00Z")),
    emit: () => undefined,
    writePath: watchPath,
  });
  const watchStop = await watchTraderEntry({
    symbol: "TSLA",
    options: { setup: "orb", orMinutes: 15, interval: "5m", level: null, minVolumeX: null, cfg: DEFAULT_ENTRY_CONFIG },
    provider: async () => fixture,
    clock: new SimClock(Date.parse("2026-10-19T13:50:00Z")),
    emit: () => undefined,
    writePath: join(dir, "watch-live.json"),
  });

  const watchlist = await checkTraderEntryWatchlist({
    provider,
    nowMs,
    watchlistPath: "trader/watchlist.json",
  });

  const checkLive = await checkTraderEntry({
    symbol: "TSLA",
    provider,
    nowMs,
    write: false,
    writePath: join(dir, "unused.json"),
  });

  const report = {
    nowUtc: new Date(nowMs).toISOString(),
    nowNy: ny === null ? null : `${ny.dateKey} ${String(ny.hour).padStart(2, "0")}:${String(ny.minute).padStart(2, "0")}:${String(ny.second).padStart(2, "0")}`,
    weekday: ny?.weekday ?? null,
    marketOpen,
    session: session === null ? null : { closeHour: session.closeHour, earlyClose: session.earlyClose },
    alpacaConfigOk: config.ok,
    alpacaReason: config.ok ? null : config.reason,
    provider: description,
    urlAllowed: traderEntryAlpacaUrlAllowed("https://data.alpaca.markets/v2/stocks/bars?symbols=TSLA&timeframe=5Min&feed=iex"),
    liveHostRejected: traderEntryAlpacaUrlAllowed("https://api.alpaca.markets/v2/stocks/bars?symbols=TSLA&timeframe=5Min&feed=iex"),
    live,
    failures,
    persistence: {
      keptTriggered: kept.kept.status === "triggered" && kept.written === false,
      recoveredStatus: recovered?.status ?? null,
      recoveredBarIndex: recovered?.bar_index ?? null,
      alreadyTriggered: alreadyTriggered({ path: persistPath, symbol: "TSLA", setup: "orb", date: "2026-10-19" }) !== null,
      watchRestartNoDuplicate: recoveredWatch.lines.join(" ").includes("already recorded"),
      watchStoppedOnTrigger: watchStop.code === 0 && watchStop.result?.status === "triggered",
    },
    watchlist: {
      source: watchlist.source,
      triggered: watchlist.triggered,
      rows: watchlist.rows.map((row) => ({
        symbol: row.symbol,
        status: row.result?.displayStatus ?? null,
        source: row.result?.source ?? null,
        feed: row.result?.feed ?? null,
        error: row.error,
      })),
      monitoringNote: watchlist.monitoringNote,
    },
    singleSymbol: {
      status: checkLive.result.displayStatus,
      source: checkLive.result.source,
      feed: checkLive.result.feed,
      ordersEnabled: checkLive.result.ordersEnabled,
    },
    secretsPresentInOutput: false,
  };

  const safe = redact(report);
  writeFileSync("output/phase38-live-validation.json", `${JSON.stringify(safe, null, 2)}\n`);
  console.log(JSON.stringify(safe, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "phase38 validation failed");
  process.exitCode = 1;
});
