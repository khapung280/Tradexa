import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { DEFAULT_TRADER_SCANNER_RULES } from "../src/trader-scanner/config.ts";
import { createAlpacaFetchTransport } from "../src/trader-scanner/provider/alpaca.ts";
import { readTraderScannerLiveGate, selectTraderScannerProvider } from "../src/trader-scanner/provider/select.ts";
import { replayTraderScannerHistory } from "../src/trader-scanner/replay.ts";
import { runTraderScanner } from "../src/trader-scanner/scan.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";

loadDotenv({ path: "E:/Tradexa-main/.env", quiet: true });

type StatusSighting = {
  status: number;
  path: string;
  feed: string | null;
  symbols: string | null;
};

const sightings: StatusSighting[] = [];
const inner = createAlpacaFetchTransport();
const transport = async (request: { method: "GET"; url: string; headers: Readonly<Record<string, string>> }) => {
  const response = await inner(request);
  const url = new URL(request.url);
  sightings.push({
    status: response.status,
    path: url.pathname,
    feed: url.searchParams.get("feed"),
    symbols: url.searchParams.get("symbols"),
  });
  return response;
};

function finitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

async function main() {
  const nowMs = Date.now();
  const config = readStockMarketDataConfig(process.env);
  const gate = readTraderScannerLiveGate(process.env);
  const provider = selectTraderScannerProvider({
    env: process.env,
    allowNetwork: true,
    transport,
  });
  const description = provider.describe();
  const scan = await runTraderScanner({ provider, nowMs });
  const coverage = [];
  const replays = [];
  for (const instrument of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    const batch = await provider.getDailyCandles(instrument.symbol, nowMs);
    if ("error" in batch) {
      coverage.push({
        symbol: instrument.symbol,
        exchange: instrument.exchange,
        error: batch.error,
        completedBars: 0,
        firstTimestampUtc: null,
        latestTimestampUtc: null,
        allComplete: false,
        ohlcvConsistent: false,
        latestVolumePresent: false,
        source: description.providerId,
        feed: description.feed,
      });
      continue;
    }
    const candles = batch.candles;
    const latest = candles[candles.length - 1];
    coverage.push({
      symbol: instrument.symbol,
      exchange: instrument.exchange,
      error: null,
      completedBars: candles.length,
      firstTimestampUtc: candles[0]?.timestampUtc ?? null,
      latestTimestampUtc: latest?.timestampUtc ?? null,
      allComplete: candles.every((candle) => candle.completion === "complete"),
      ohlcvConsistent: candles.every((candle) =>
        candle.symbol === instrument.symbol
        && finitePositive(candle.open)
        && finitePositive(candle.high)
        && finitePositive(candle.low)
        && finitePositive(candle.close)
        && candle.high >= candle.low
        && candle.high >= candle.open
        && candle.high >= candle.close
        && candle.low <= candle.open
        && candle.low <= candle.close
        && (candle.volume === null || (Number.isFinite(candle.volume) && candle.volume >= 0)),
      ),
      latestVolumePresent: latest?.volume !== null && latest?.volume !== undefined && latest.volume > 0,
      source: batch.source,
      feed: description.feed,
    });
    const replay = replayTraderScannerHistory({
      symbol: instrument.symbol,
      exchange: instrument.exchange,
      candles,
      provider: batch.source,
      feed: description.feed,
    });
    replays.push({
      symbol: replay.symbol,
      exchange: replay.exchange,
      provider: replay.provider,
      feed: replay.feed,
      completedBars: replay.completedBars,
      evaluatedCloses: replay.evaluatedCloses,
      lookAheadUsed: replay.lookAheadUsed,
      detections: replay.detections.map((item) => ({
        symbol: item.symbol,
        exchange: item.exchange,
        setupType: item.setupType,
        detectionTimestampUtc: item.detectionTimestampUtc,
        matched: item.evaluation.matched,
        direction: item.evaluation.direction,
        setupScore: item.evaluation.setupScore,
        invalidationLevel: item.evaluation.invalidationLevel,
        detectionPrice: item.evaluation.detectionPrice,
        conditionsSatisfied: item.evaluation.conditionsSatisfied,
        conditionsMissing: item.evaluation.conditionsMissing,
        followthroughBars: item.followthroughBars,
        outcome: item.outcome,
        outcomeNote: item.outcomeNote,
      })),
    });
  }

  const outcomeCounts: Record<string, number> = {};
  const detectionsByStrategy: Record<string, number> = {};
  for (const replay of replays) {
    for (const detection of replay.detections) {
      outcomeCounts[detection.outcome] = (outcomeCounts[detection.outcome] ?? 0) + 1;
      detectionsByStrategy[detection.setupType] = (detectionsByStrategy[detection.setupType] ?? 0) + 1;
    }
  }

  const report = {
    nowUtc: new Date(nowMs).toISOString(),
    configOk: config.ok,
    configReason: config.ok ? null : config.reason,
    credentialsConfigured: gate.credentialsConfigured,
    enableFlagExactTrue: gate.enableFlagExactTrue,
    liveDataEnabled: gate.liveDataEnabled,
    provider: description.providerId,
    feed: description.feed,
    rules: DEFAULT_TRADER_SCANNER_RULES,
    http: {
      requests: sightings.length,
      statuses: [...new Set(sightings.map((item) => item.status))],
      feeds: [...new Set(sightings.map((item) => item.feed))],
      paths: [...new Set(sightings.map((item) => item.path))],
    },
    scan: {
      scannedAtUtc: scan.scannedAtUtc,
      provider: scan.provider,
      feed: scan.feed,
      liveDataEnabled: scan.liveDataEnabled,
      lastSuccessfulRefreshUtc: scan.lastSuccessfulRefreshUtc,
      latestCompletedCandleUtc: scan.latestCompletedCandleUtc,
      freshness: scan.freshness,
      symbolsFetched: scan.symbolsFetched,
      symbolsScanned: scan.symbolsScanned,
      validSetups: scan.validSetups,
      scanStatus: scan.scanStatus,
      universeSize: scan.universeSize,
      ordersEnabled: scan.ordersEnabled,
      executionAvailable: scan.executionAvailable,
      results: scan.results,
      strategyCounts: scan.strategyCounts,
      evaluations: scan.evaluations,
      issues: scan.issues,
    },
    coverage,
    replay: {
      symbols: replays.length,
      lookAheadUsed: replays.some((item) => item.lookAheadUsed),
      detectionsByStrategy,
      outcomeCounts,
      detections: replays.flatMap((item) => item.detections),
      perSymbol: replays.map((item) => ({
        symbol: item.symbol,
        exchange: item.exchange,
        completedBars: item.completedBars,
        evaluatedCloses: item.evaluatedCloses,
        detectionCount: item.detections.length,
        lookAheadUsed: item.lookAheadUsed,
      })),
    },
  };
  writeFileSync("E:/Tradexa-main/output/phase34-detection-validation.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    nowUtc: report.nowUtc,
    configOk: report.configOk,
    liveDataEnabled: report.liveDataEnabled,
    provider: report.provider,
    feed: report.feed,
    http: report.http,
    scanStatus: scan.scanStatus,
    symbolsFetched: scan.symbolsFetched,
    symbolsScanned: scan.symbolsScanned,
    validSetups: scan.validSetups,
    latestCompletedCandleUtc: scan.latestCompletedCandleUtc,
    freshness: scan.freshness,
    strategyCounts: scan.strategyCounts,
    coverageOk: coverage.filter((item) => item.error === null).length,
    replayDetections: report.replay.detections.length,
    detectionsByStrategy,
    outcomeCounts,
    lookAheadUsed: report.replay.lookAheadUsed,
  }, null, 2));
}

await main();
