import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { rsi } from "../src/analysis/indicators.ts";
import { newYorkParts } from "../src/stocks/data/time.ts";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";
import { DEFAULT_TRADER_SCANNER_RULES } from "../src/trader-scanner/config.ts";
import { createAlpacaFetchTransport, traderScannerAlpacaUrlAllowed } from "../src/trader-scanner/provider/alpaca.ts";
import { completedDailyCandles, normalizeAlpacaDailyBars, readAlpacaBarsBySymbol } from "../src/trader-scanner/provider/normalize.ts";
import { selectTraderScannerProvider } from "../src/trader-scanner/provider/select.ts";
import { evaluateTraderScannerStrategies } from "../src/trader-scanner/evaluate.ts";
import { replayTraderScannerHistory } from "../src/trader-scanner/replay.ts";
import { detectBreakout } from "../src/trader-scanner/strategies/breakout.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";
import type { TraderScannerCandle } from "../src/trader-scanner/types.ts";

loadDotenv({ path: "E:/Tradexa-main/.env", quiet: true });

const NYSE_2026_CLOSED = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
  "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
]);
const FOLLOWTHROUGH = 5;
const COST_BPS = 10;
const SLIPPAGE_BPS = 5;

type SplitName = "train" | "validation" | "test";

function sessionDate(timestampUtc: string): string | null {
  const parts = newYorkParts(Date.parse(timestampUtc));
  if (parts === null) return null;
  if (parts.hour === 23) {
    const next = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
    return next.toISOString().slice(0, 10);
  }
  return parts.dateKey;
}

function expectedSessions(first: string, last: string): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${first}T12:00:00.000Z`);
  const end = new Date(`${last}T12:00:00.000Z`);
  while (cursor <= end) {
    const key = cursor.toISOString().slice(0, 10);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6 && !NYSE_2026_CLOSED.has(key)) dates.push(key);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function relativeVolume(candles: readonly TraderScannerCandle[], index: number): number | null {
  const lookback = DEFAULT_TRADER_SCANNER_RULES.breakoutLookback;
  if (index < lookback) return null;
  const latest = candles[index];
  const window = candles.slice(index - lookback, index);
  if (latest === undefined || latest.volume === null || !(latest.volume > 0)) return null;
  const volumes = window.map((candle) => candle.volume);
  if (volumes.some((volume) => volume === null || !(volume > 0))) return null;
  const average = volumes.reduce((sum, volume) => sum + (volume ?? 0), 0) / volumes.length;
  return average > 0 ? latest.volume / average : null;
}

function continuationMissing(evaluation: { setupType: string; conditionsMissing: readonly string[] }): boolean {
  return (evaluation.setupType === "bull_flag" || evaluation.setupType === "bear_flag")
    && evaluation.conditionsMissing.some((label) => label.includes("breaks the flag"));
}

function bounceVolumeMissing(evaluation: { setupType: string; conditionsMissing: readonly string[] }): boolean {
  return evaluation.setupType === "oversold_bounce"
    && evaluation.conditionsMissing.some((label) => label.includes("recent average"));
}

function excursions(
  candles: readonly TraderScannerCandle[],
  index: number,
  direction: "bullish" | "bearish" | null,
  detectionPrice: number | null,
) {
  const future = candles.slice(index + 1, index + 1 + FOLLOWTHROUGH);
  if (future.length < FOLLOWTHROUGH || detectionPrice === null || !(detectionPrice > 0) || direction === null) {
    return { subsequentMovePct: null, maePct: null, mfePct: null, netMovePct: null };
  }
  const last = future[future.length - 1];
  if (last === undefined) return { subsequentMovePct: null, maePct: null, mfePct: null, netMovePct: null };
  const subsequentMovePct = direction === "bearish"
    ? ((detectionPrice - last.close) / detectionPrice) * 100
    : ((last.close - detectionPrice) / detectionPrice) * 100;
  let maePct = 0;
  let mfePct = 0;
  for (const candle of future) {
    if (direction === "bearish") {
      maePct = Math.max(maePct, ((candle.high - detectionPrice) / detectionPrice) * 100);
      mfePct = Math.max(mfePct, ((detectionPrice - candle.low) / detectionPrice) * 100);
    } else {
      maePct = Math.max(maePct, ((detectionPrice - candle.low) / detectionPrice) * 100);
      mfePct = Math.max(mfePct, ((candle.high - detectionPrice) / detectionPrice) * 100);
    }
  }
  const costPct = (COST_BPS + SLIPPAGE_BPS) / 100;
  return {
    subsequentMovePct,
    maePct,
    mfePct,
    netMovePct: subsequentMovePct - costPct,
  };
}

async function fetchAdjusted(
  symbols: readonly string[],
  nowMs: number,
  lookbackDays: number,
  adjustment: "raw" | "split",
): Promise<{ status: number; candles: Record<string, TraderScannerCandle[]>; error: string | null }> {
  const config = readStockMarketDataConfig(process.env);
  if (!config.ok) return { status: 0, candles: {}, error: config.reason };
  const url = new URL("https://data.alpaca.markets/v2/stocks/bars");
  url.searchParams.set("symbols", symbols.join(","));
  url.searchParams.set("timeframe", "1Day");
  url.searchParams.set("start", new Date(nowMs - lookbackDays * 24 * 60 * 60 * 1000).toISOString());
  url.searchParams.set("end", new Date(nowMs).toISOString());
  url.searchParams.set("feed", "iex");
  url.searchParams.set("adjustment", adjustment);
  url.searchParams.set("limit", "10000");
  url.searchParams.set("sort", "asc");
  if (!traderScannerAlpacaUrlAllowed(url.toString())) {
    return { status: 0, candles: {}, error: "endpoint_rejected" };
  }
  const transport = createAlpacaFetchTransport();
  const response = await transport({
    method: "GET",
    url: url.toString(),
    headers: {
      "APCA-API-KEY-ID": config.keyId,
      "APCA-API-SECRET-KEY": config.secretKey,
    },
  });
  if (response.status !== 200) return { status: response.status, candles: {}, error: "provider_error" };
  const parsed = readAlpacaBarsBySymbol(JSON.parse(response.body) as unknown);
  if (parsed === null) return { status: response.status, candles: {}, error: "invalid_history" };
  const candles: Record<string, TraderScannerCandle[]> = {};
  for (const symbol of symbols) {
    const rows = parsed.bars[symbol] ?? [];
    const normalized = normalizeAlpacaDailyBars(rows, symbol, nowMs);
    candles[symbol] = normalized.ok ? completedDailyCandles(normalized.candles) : [];
  }
  return { status: response.status, candles, error: null };
}

function splitForDate(date: string, cuts: { trainEnd: string; validationEnd: string }): SplitName {
  if (date <= cuts.trainEnd) return "train";
  if (date <= cuts.validationEnd) return "validation";
  return "test";
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

async function main() {
  const nowMs = Date.now();
  const symbols = DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol);
  const provider = selectTraderScannerProvider({ env: process.env, allowNetwork: true });
  const description = provider.describe();
  const production: Record<string, TraderScannerCandle[]> = {};
  for (const instrument of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    const batch = await provider.getDailyCandles(instrument.symbol, nowMs);
    production[instrument.symbol] = "error" in batch ? [] : [...batch.candles];
  }
  const longRaw = await fetchAdjusted(symbols, nowMs, 365, "raw");
  const longSplit = await fetchAdjusted(symbols, nowMs, 365, "split");

  const quality = DEFAULT_TRADER_SCANNER_UNIVERSE.map((instrument) => {
    const candles = longRaw.candles[instrument.symbol] ?? [];
    const split = longSplit.candles[instrument.symbol] ?? [];
    const dates = candles.map((candle) => sessionDate(candle.timestampUtc)).filter((item): item is string => item !== null);
    const first = dates[0] ?? null;
    const last = dates[dates.length - 1] ?? null;
    const expected = first !== null && last !== null ? expectedSessions(first, last) : [];
    const missingSessions = expected.filter((date) => !dates.includes(date));
    const extraSessions = dates.filter((date) => !expected.includes(date));
    const hours = [...new Set(candles.map((candle) => candle.timestampUtc.slice(11, 19)))];
    const missingVolume = candles.filter((candle) => candle.volume === null || !(candle.volume > 0)).length;
    const rel = candles.map((_, index) => relativeVolume(candles, index)).filter((value): value is number => value !== null);
    const latestRel = relativeVolume(candles, candles.length - 1);
    let maxAbsCloseDiffPct = 0;
    let compared = 0;
    for (const candle of candles) {
      const other = split.find((item) => item.timestampUtc === candle.timestampUtc);
      if (other === undefined || !(candle.close > 0)) continue;
      compared += 1;
      maxAbsCloseDiffPct = Math.max(maxAbsCloseDiffPct, Math.abs(other.close - candle.close) / candle.close * 100);
    }
    const latest = candles[candles.length - 1];
    const lookback = candles.slice(-(DEFAULT_TRADER_SCANNER_RULES.breakoutLookback + 1), -1);
    const resistance = lookback.length === DEFAULT_TRADER_SCANNER_RULES.breakoutLookback
      ? Math.max(...lookback.map((candle) => candle.high))
      : null;
    const breakout = detectBreakout(candles.slice(-Math.max(candles.length, 31)), DEFAULT_TRADER_SCANNER_RULES);
    return {
      symbol: instrument.symbol,
      exchange: instrument.exchange,
      productionBars: production[instrument.symbol]?.length ?? 0,
      researchBars: candles.length,
      firstTimestampUtc: candles[0]?.timestampUtc ?? null,
      latestTimestampUtc: latest?.timestampUtc ?? null,
      sessionHoursUtc: hours,
      missingSessions,
      extraSessions,
      missingVolume,
      relativeVolumeCount: rel.length,
      relativeVolumeMedian: percentile(rel, 0.5),
      relativeVolumeP90: percentile(rel, 0.9),
      latestRelativeVolume: latestRel,
      latestCloseAboveResistance: latest !== undefined && resistance !== null ? latest.close > resistance : null,
      latestBreakoutReason: breakout.matched ? "matched" : breakout.reason,
      splitComparedBars: compared,
      maxAbsCloseDiffPct,
      productionLatest: production[instrument.symbol]?.at(-1)?.timestampUtc ?? null,
    };
  });

  const researchDates = [...new Set(Object.values(longRaw.candles).flatMap((candles) => candles.map((candle) => sessionDate(candle.timestampUtc)).filter((item): item is string => item !== null)))].sort();
  const trainEnd = researchDates[Math.floor(researchDates.length * 0.5) - 1] ?? researchDates[0] ?? "";
  const validationEnd = researchDates[Math.floor(researchDates.length * 0.75) - 1] ?? trainEnd;
  const cuts = { trainEnd, validationEnd };

  type DetectionRow = {
    symbol: string;
    setupType: string;
    detectionTimestampUtc: string;
    split: SplitName;
    continuationMissing: boolean;
    bounceVolumeMissing: boolean;
    outcome: string;
    subsequentMovePct: number | null;
    maePct: number | null;
    mfePct: number | null;
    netMovePct: number | null;
    experimentalKept: boolean;
  };

  const baselineRows: DetectionRow[] = [];
  const rejectionCounts: Record<string, Record<string, number>> = {};
  let evaluatedCloses = 0;
  const rsiLatest: Array<{ symbol: string; previousRsi: number | null }> = [];

  for (const instrument of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    const candles = longRaw.candles[instrument.symbol] ?? [];
    const closes = candles.map((candle) => candle.close);
    const series = rsi(closes, 14);
    rsiLatest.push({ symbol: instrument.symbol, previousRsi: series[series.length - 2] ?? null });
    for (let index = DEFAULT_TRADER_SCANNER_RULES.minDailyBars - 1; index < candles.length; index += 1) {
      const prefix = candles.slice(0, index + 1);
      const latest = prefix[prefix.length - 1];
      if (latest === undefined || latest.completion !== "complete") continue;
      evaluatedCloses += 1;
      const evaluations = evaluateTraderScannerStrategies(prefix, DEFAULT_TRADER_SCANNER_RULES);
      for (const evaluation of evaluations) {
        if (!evaluation.matched) {
          rejectionCounts[evaluation.setupType] ??= {};
          const reason = evaluation.rejectionReason ?? "unknown";
          rejectionCounts[evaluation.setupType]![reason] = (rejectionCounts[evaluation.setupType]![reason] ?? 0) + 1;
        }
      }
    }
    const replay = replayTraderScannerHistory({
      symbol: instrument.symbol,
      exchange: instrument.exchange,
      candles,
      provider: "alpaca_iex",
      feed: "iex",
    });
    for (const detection of replay.detections) {
      const index = candles.findIndex((candle) => candle.timestampUtc === detection.detectionTimestampUtc);
      const date = sessionDate(detection.detectionTimestampUtc) ?? detection.detectionTimestampUtc.slice(0, 10);
      const move = excursions(candles, index, detection.evaluation.direction, detection.evaluation.detectionPrice);
      const missingContinuation = continuationMissing(detection.evaluation);
      const missingBounceVolume = bounceVolumeMissing(detection.evaluation);
      baselineRows.push({
        symbol: detection.symbol,
        setupType: detection.setupType,
        detectionTimestampUtc: detection.detectionTimestampUtc,
        split: splitForDate(date, cuts),
        continuationMissing: missingContinuation,
        bounceVolumeMissing: missingBounceVolume,
        outcome: detection.outcome,
        ...move,
        experimentalKept: !(
          ((detection.setupType === "bull_flag" || detection.setupType === "bear_flag") && missingContinuation)
          || (detection.setupType === "oversold_bounce" && missingBounceVolume)
        ),
      });
    }
  }

  function metrics(rows: readonly DetectionRow[]) {
    const labeled = rows.filter((row) => row.outcome !== "insufficient_followthrough");
    const invalidated = rows.filter((row) => row.outcome === "invalidated").length;
    return {
      detections: rows.length,
      continued: rows.filter((row) => row.outcome === "continued").length,
      invalidated,
      unconfirmed: rows.filter((row) => row.outcome === "unconfirmed").length,
      insufficientFollowthrough: rows.filter((row) => row.outcome === "insufficient_followthrough").length,
      labeledSample: labeled.length,
      invalidatedOutcomeRate: labeled.length === 0 ? null : invalidated / labeled.length,
      averageSubsequentMovePct: mean(rows.map((row) => row.subsequentMovePct).filter((value): value is number => value !== null)),
      averageMaePct: mean(rows.map((row) => row.maePct).filter((value): value is number => value !== null)),
      averageMfePct: mean(rows.map((row) => row.mfePct).filter((value): value is number => value !== null)),
      averageNetMovePct: mean(rows.map((row) => row.netMovePct).filter((value): value is number => value !== null)),
      continuationMissing: rows.filter((row) => row.continuationMissing).length,
      bounceVolumeMissing: rows.filter((row) => row.bounceVolumeMissing).length,
    };
  }

  const strategies = ["breakout", "bull_flag", "bear_flag", "oversold_bounce"] as const;
  const baselineByStrategy = Object.fromEntries(strategies.map((setup) => [setup, metrics(baselineRows.filter((row) => row.setupType === setup))]));
  const experimentalRows = baselineRows.filter((row) => row.experimentalKept);
  const experimentalByStrategy = Object.fromEntries(strategies.map((setup) => [setup, metrics(experimentalRows.filter((row) => row.setupType === setup))]));
  const bySplit = {
    train: {
      baseline: metrics(baselineRows.filter((row) => row.split === "train")),
      experimental: metrics(experimentalRows.filter((row) => row.split === "train")),
    },
    validation: {
      baseline: metrics(baselineRows.filter((row) => row.split === "validation")),
      experimental: metrics(experimentalRows.filter((row) => row.split === "validation")),
    },
    test: {
      baseline: metrics(baselineRows.filter((row) => row.split === "test")),
      experimental: metrics(experimentalRows.filter((row) => row.split === "test")),
    },
  };

  const productionReplay = [];
  for (const instrument of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    const candles = production[instrument.symbol] ?? [];
    const replay = replayTraderScannerHistory({
      symbol: instrument.symbol,
      exchange: instrument.exchange,
      candles,
      provider: "alpaca_iex",
      feed: "iex",
    });
    productionReplay.push({
      symbol: instrument.symbol,
      detections: replay.detections.length,
      continuationMissing: replay.detections.filter((item) => continuationMissing(item.evaluation)).length,
    });
  }

  const report = {
    nowUtc: new Date(nowMs).toISOString(),
    provider: description.providerId,
    feed: description.feed,
    liveDataEnabled: description.available,
    productionLookbackDays: 120,
    researchLookbackDays: 365,
    adjustmentProduction: "raw",
    sipSubstituted: false,
    longRawStatus: longRaw.status,
    longSplitStatus: longSplit.status,
    longRawError: longRaw.error,
    longSplitError: longSplit.error,
    costAssumptionBps: COST_BPS,
    slippageAssumptionBps: SLIPPAGE_BPS,
    splits: {
      method: "chronological_session_dates",
      trainEnd,
      validationEnd,
      testEnd: researchDates[researchDates.length - 1] ?? null,
      sessionCount: researchDates.length,
    },
    quality,
    rsiLatest,
    evaluatedCloses,
    rejectionCounts,
    productionReplayDetections: productionReplay.reduce((sum, item) => sum + item.detections, 0),
    productionContinuationMissing: productionReplay.reduce((sum, item) => sum + item.continuationMissing, 0),
    baselineByStrategy,
    experimentalByStrategy,
    bySplit,
    baselineDetections: baselineRows.length,
    experimentalDetections: experimentalRows.length,
    lookAheadUsed: false,
  };
  writeFileSync("E:/Tradexa-main/output/phase35-research.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    nowUtc: report.nowUtc,
    provider: report.provider,
    feed: report.feed,
    longRawStatus: report.longRawStatus,
    longSplitStatus: report.longSplitStatus,
    researchBars: quality.map((item) => ({ symbol: item.symbol, bars: item.researchBars, missingSessions: item.missingSessions.length, maxAbsCloseDiffPct: item.maxAbsCloseDiffPct, latestRelativeVolume: item.latestRelativeVolume, latestBreakoutReason: item.latestBreakoutReason })),
    splits: report.splits,
    productionReplayDetections: report.productionReplayDetections,
    productionContinuationMissing: report.productionContinuationMissing,
    baselineDetections: report.baselineDetections,
    experimentalDetections: report.experimentalDetections,
    baselineByStrategy: report.baselineByStrategy,
    experimentalByStrategy: report.experimentalByStrategy,
    bySplit: report.bySplit,
    rejectionCounts: report.rejectionCounts,
    rsiLatest: report.rsiLatest,
  }, null, 2));
}

function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[index] ?? null;
}

await main();
