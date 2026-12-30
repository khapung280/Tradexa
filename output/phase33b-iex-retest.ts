import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";
import { createAlpacaFetchTransport } from "../src/trader-scanner/provider/alpaca.ts";
import { readTraderScannerLiveGate, selectTraderScannerProvider } from "../src/trader-scanner/provider/select.ts";
import { runTraderScanner } from "../src/trader-scanner/scan.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";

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

function summarizeCandles(symbol: string, candles: readonly {
  symbol: string;
  timestampUtc: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  completion: "complete" | "incomplete";
}[]) {
  const latest = candles[candles.length - 1];
  const ohlcvOk = candles.every((candle) =>
    candle.symbol === symbol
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
  );
  return {
    symbol,
    candleCount: candles.length,
    firstTimestampUtc: candles[0]?.timestampUtc ?? null,
    latestTimestampUtc: latest?.timestampUtc ?? null,
    allComplete: candles.every((candle) => candle.completion === "complete"),
    anyIncomplete: candles.some((candle) => candle.completion !== "complete"),
    ohlcvConsistent: ohlcvOk,
    latestVolumePresent: latest?.volume !== null && latest?.volume !== undefined && latest.volume > 0,
  };
}

async function main() {
  const nowMs = Date.now();
  const config = readStockMarketDataConfig(process.env);
  const gate = readTraderScannerLiveGate(process.env);
  const probeSymbols = ["AAPL", "JPM", "TSLA"] as const;
  const report: Record<string, unknown> = {
    nowUtc: new Date(nowMs).toISOString(),
    configOk: config.ok,
    configReason: config.ok ? null : config.reason,
    feed: config.ok ? config.feed : null,
    dataOrigin: config.ok ? config.dataOrigin : null,
    gate,
    probeSymbols,
  };

  if (!config.ok) {
    report.iexAccess = "not_run";
    writeFileSync("E:/Tradexa-main/output/phase33b-iex-retest.json", JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ configOk: false, reason: config.reason }, null, 2));
    return;
  }

  const provider = selectTraderScannerProvider({
    env: process.env,
    allowNetwork: true,
    transport,
  });
  report.provider = provider.describe();

  await provider.prefetchDailyCandles?.(probeSymbols, nowMs);
  const probe: Record<string, unknown>[] = [];
  let probeOk = true;
  for (const symbol of probeSymbols) {
    const instrument = DEFAULT_TRADER_SCANNER_UNIVERSE.find((item) => item.symbol === symbol);
    const batch = await provider.getDailyCandles(symbol, nowMs);
    if ("error" in batch) {
      probeOk = false;
      probe.push({ symbol, exchange: instrument?.exchange ?? null, error: batch.error });
      continue;
    }
    const latest = await provider.getLatestCompletedDailyBar?.(symbol, nowMs);
    probe.push({
      exchange: instrument?.exchange ?? null,
      source: batch.source,
      latestCompleted:
        latest && !("error" in latest)
          ? { timestampUtc: latest.timestampUtc, completion: latest.completion }
          : latest,
      ...summarizeCandles(symbol, batch.candles),
    });
    if (batch.source !== "alpaca_iex" || batch.candles.length === 0 || batch.candles.some((candle) => candle.completion !== "complete")) {
      probeOk = false;
    }
  }

  report.http = {
    requestCount: sightings.length,
    statuses: [...new Set(sightings.map((item) => item.status))],
    feeds: [...new Set(sightings.map((item) => item.feed))],
    paths: [...new Set(sightings.map((item) => item.path))],
    barRequests: sightings.filter((item) => item.path === "/v2/stocks/bars").map((item) => ({
      status: item.status,
      feed: item.feed,
      symbols: item.symbols,
    })),
  };
  report.probe = probe;
  report.probeOk = probeOk;

  if (probeOk) {
    const scan = await runTraderScanner({ provider, nowMs });
    report.universeScan = {
      provider: scan.provider,
      providerName: scan.providerName,
      feed: scan.feed,
      liveDataEnabled: scan.liveDataEnabled,
      symbolsFetched: scan.symbolsFetched,
      symbolsScanned: scan.symbolsScanned,
      validSetups: scan.validSetups,
      scanStatus: scan.scanStatus,
      universeSize: scan.universeSize,
      latestCompletedCandleUtc: scan.latestCompletedCandleUtc,
      lastSuccessfulRefreshUtc: scan.lastSuccessfulRefreshUtc,
      freshness: scan.freshness,
      issueCodes: scan.issues.map((item) => `${item.symbol ?? "universe"}:${item.code}`),
      results: scan.results.map((item) => ({
        symbol: item.symbol,
        exchange: item.exchange,
        setupType: item.setupType,
        direction: item.direction,
        setupScore: item.setupScore,
        latestCompletedCandleUtc: item.latestCompletedCandleUtc,
        dataSource: item.dataSource,
        freshness: item.freshness,
      })),
      ordersEnabled: scan.ordersEnabled,
      executionAvailable: scan.executionAvailable,
    };
  }

  writeFileSync("E:/Tradexa-main/output/phase33b-iex-retest.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    configOk: report.configOk,
    probeOk: report.probeOk,
    httpStatuses: (report.http as { statuses: number[] }).statuses,
    feeds: (report.http as { feeds: Array<string | null> }).feeds,
    probe: (report.probe as Array<Record<string, unknown>>).map((item) => ({
      symbol: item.symbol,
      exchange: item.exchange,
      candleCount: item.candleCount ?? null,
      latestTimestampUtc: item.latestTimestampUtc ?? null,
      allComplete: item.allComplete ?? null,
      ohlcvConsistent: item.ohlcvConsistent ?? null,
      error: item.error ?? null,
      source: item.source ?? null,
    })),
    universeScan: report.universeScan === undefined ? null : {
      symbolsFetched: (report.universeScan as { symbolsFetched: number }).symbolsFetched,
      symbolsScanned: (report.universeScan as { symbolsScanned: number }).symbolsScanned,
      validSetups: (report.universeScan as { validSetups: number }).validSetups,
      scanStatus: (report.universeScan as { scanStatus: string }).scanStatus,
      latestCompletedCandleUtc: (report.universeScan as { latestCompletedCandleUtc: string | null }).latestCompletedCandleUtc,
      resultCount: ((report.universeScan as { results: unknown[] }).results).length,
    },
  }, null, 2));
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : "retest_failed";
  console.error(message);
  process.exit(1);
});
