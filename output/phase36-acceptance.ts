import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";
import { DEFAULT_TRADER_SCANNER_RULES } from "../src/trader-scanner/config.ts";
import { createAlpacaFetchTransport } from "../src/trader-scanner/provider/alpaca.ts";
import { readTraderScannerLiveGate, selectTraderScannerProvider } from "../src/trader-scanner/provider/select.ts";
import { loadTraderScannerDashboard } from "../src/trader-scanner/dashboard.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";

loadDotenv({ path: "E:/Tradexa-main/.env", quiet: true });

const KEY_PATTERN = /^[A-Za-z0-9]{8,128}$/;

type Sighting = { status: number; path: string; feed: string | null };

async function main() {
  const nowMs = Date.now();
  const keyId = process.env.ALPACA_API_KEY_ID;
  const secret = process.env.ALPACA_API_SECRET_KEY;
  const gate = readTraderScannerLiveGate(process.env);
  const config = readStockMarketDataConfig(process.env);
  const sightings: Sighting[] = [];
  const inner = createAlpacaFetchTransport();
  const started = Date.now();
  const dashboard = await loadTraderScannerDashboard({
    nowMs,
    env: process.env,
    search: new URLSearchParams(),
    allowNetwork: true,
    transport: async (request) => {
      const response = await inner(request);
      const url = new URL(request.url);
      sightings.push({ status: response.status, path: url.pathname, feed: url.searchParams.get("feed") });
      return response;
    },
  });
  const elapsedMs = Date.now() - started;
  const provider = selectTraderScannerProvider({ env: process.env, allowNetwork: true });
  const coverage = [];
  const quoteFreshness = { fresh: 0, stale: 0, unknown: 0, missing: 0 };
  for (const instrument of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    const batch = await provider.getDailyCandles(instrument.symbol, nowMs);
    const quote = await provider.getLatestQuote(instrument.symbol, nowMs);
    if (quote === null) quoteFreshness.missing += 1;
    else if (quote.freshness === "fresh") quoteFreshness.fresh += 1;
    else if (quote.freshness === "stale") quoteFreshness.stale += 1;
    else quoteFreshness.unknown += 1;
    if ("error" in batch) {
      coverage.push({
        symbol: instrument.symbol,
        exchange: instrument.exchange,
        error: batch.error,
        completedBars: 0,
        allComplete: false,
        latestTimestampUtc: null,
        source: null,
        quoteFreshness: quote?.freshness ?? "missing",
      });
      continue;
    }
    coverage.push({
      symbol: instrument.symbol,
      exchange: instrument.exchange,
      error: null,
      completedBars: batch.candles.length,
      allComplete: batch.candles.every((candle) => candle.completion === "complete"),
      latestTimestampUtc: batch.candles[batch.candles.length - 1]?.timestampUtc ?? null,
      source: batch.source,
      incompletePresent: batch.candles.some((candle) => candle.completion !== "complete"),
      quoteFreshness: quote?.freshness ?? "missing",
    });
  }

  const report = {
    nowUtc: new Date(nowMs).toISOString(),
    credentials: {
      keyPresent: typeof keyId === "string" && keyId.trim() !== "",
      secretPresent: typeof secret === "string" && secret.trim() !== "",
      keyPatternOk: typeof keyId === "string" && KEY_PATTERN.test(keyId),
      secretPatternOk: typeof secret === "string" && KEY_PATTERN.test(secret),
      enableFlagExactTrue: process.env.ALPACA_MARKET_DATA_ENABLED?.trim() === "true",
      credentialsConfigured: gate.credentialsConfigured,
      liveDataEnabled: gate.liveDataEnabled,
      configOk: config.ok,
      configReason: config.ok ? null : config.reason,
    },
    http: {
      requests: sightings.length,
      statuses: [...new Set(sightings.map((item) => item.status))],
      feeds: [...new Set(sightings.map((item) => item.feed))],
      barRequests: sightings.filter((item) => item.path === "/v2/stocks/bars").length,
      quoteRequests: sightings.filter((item) => item.path.endsWith("/quotes/latest")).length,
    },
    elapsedMs,
    scan: {
      provider: dashboard.provider,
      providerName: dashboard.providerName,
      feed: dashboard.feed,
      liveDataEnabled: dashboard.liveDataEnabled,
      lastSuccessfulRefreshUtc: dashboard.lastSuccessfulRefreshUtc,
      latestCompletedCandleUtc: dashboard.latestCompletedCandleUtc,
      freshness: dashboard.freshness,
      symbolsFetched: dashboard.symbolsFetched,
      symbolsScanned: dashboard.symbolsScanned,
      validSetups: dashboard.validSetups,
      scanStatus: dashboard.scanStatus,
      universeSize: dashboard.universeSize,
      ordersEnabled: dashboard.ordersEnabled,
      executionAvailable: dashboard.executionAvailable,
      liveTrading: dashboard.liveTrading,
      strategyCounts: dashboard.strategyCounts,
      issues: dashboard.issues.map((item) => ({ symbol: item.symbol, code: item.code })),
      resultSources: [...new Set(dashboard.results.map((item) => item.dataSource))],
      evaluationSources: [...new Set(dashboard.evaluations.map((item) => item.dataSource))],
      scoreNotes: [...new Set(dashboard.results.map((item) => item.scoreNote))],
    },
    calibration: {
      status: dashboard.calibration.status,
      experimental: dashboard.calibration.experimental,
      sample: dashboard.calibration.sample,
      strategies: dashboard.calibration.strategies.map((item) => ({
        setupType: item.setupType,
        baselineCurrentMatches: item.baselineCurrentMatches,
        experimentalCurrentMatches: item.experimentalCurrentMatches,
        baselineDetections: item.baseline.detections,
        experimentalDetections: item.experimental.detections,
      })),
    },
    rules: DEFAULT_TRADER_SCANNER_RULES,
    coverage,
    nasdaq: coverage.filter((item) => item.exchange === "NASDAQ").length,
    nyse: coverage.filter((item) => item.exchange === "NYSE").length,
    quoteFreshness,
  };
  writeFileSync("E:/Tradexa-main/output/phase36-acceptance.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

await main();
