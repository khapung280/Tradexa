import { DEFAULT_TRADER_SCANNER_RULES, type TraderScannerRules } from "./config.js";
import { quoteFreshness, validateTraderScannerCandles } from "./candles.js";
import { evaluateTraderScannerStrategies } from "./evaluate.js";
import type { TraderScannerDataProvider } from "./provider/contract.js";
import type {
  TraderScannerEvaluationRecord,
  TraderScannerExchange,
  TraderScannerFreshness,
  TraderScannerIssue,
  TraderScannerMarket,
  TraderScannerResult,
  TraderScannerScan,
  TraderScannerSetupType,
  TraderScannerStrategyCount,
} from "./types.js";
import { TRADER_SCANNER_SETUPS } from "./types.js";
import { filterTraderScannerUniverse } from "./universe.js";

export async function runTraderScanner(input: {
  readonly provider: TraderScannerDataProvider;
  readonly nowMs: number;
  readonly quoteClockMs?: () => number;
  readonly market?: TraderScannerMarket | "ALL";
  readonly exchange?: TraderScannerExchange | "ALL";
  readonly setupType?: TraderScannerSetupType | "ALL";
  readonly symbol?: string | null;
  readonly rules?: TraderScannerRules;
}): Promise<TraderScannerScan> {
  const rules = input.rules ?? DEFAULT_TRADER_SCANNER_RULES;
  const description = input.provider.describe();
  const scannedAtUtc = new Date(input.nowMs).toISOString();
  const filtered = filterTraderScannerUniverse({
    universe: input.provider.listUniverse(),
    market: input.market ?? "US",
    exchange: input.exchange ?? "ALL",
    symbol: input.symbol ?? null,
    includeEtfs: rules.includeEtfs,
  });
  const issues: TraderScannerIssue[] = [];
  if (filtered.invalidSymbol) {
    issues.push({ symbol: input.symbol ?? null, code: "invalid_symbol", detail: "The symbol is invalid or outside the configured universe." });
  }
  if (!description.available) {
    issues.push({ symbol: null, code: "provider_unavailable", detail: description.reason ?? "No live provider is configured. No market data was invented." });
    return scanResult({
      scannedAtUtc,
      provider: description.providerId,
      providerAvailable: false,
      providerReason: description.reason,
      feed: description.feed,
      lastSuccessfulRefreshUtc: null,
      latestCompletedCandleUtc: null,
      freshness: "unavailable",
      symbolsFetched: 0,
      symbolsScanned: 0,
      universeSize: filtered.instruments.length,
      results: [],
      evaluations: [],
      issues,
    });
  }
  if (input.provider.prefetchDailyCandles !== undefined) {
    await input.provider.prefetchDailyCandles(filtered.instruments.map((item) => item.symbol), input.nowMs);
  }
  const results: TraderScannerResult[] = [];
  const evaluations: TraderScannerEvaluationRecord[] = [];
  let symbolsFetched = 0;
  let symbolsScanned = 0;
  let latestCompletedCandleUtc: string | null = null;
  let lastSuccessfulRefreshUtc: string | null = null;
  let freshness: TraderScannerFreshness = "unknown";
  for (const instrument of filtered.instruments) {
    const batch = await input.provider.getDailyCandles(instrument.symbol, input.nowMs);
    if ("error" in batch) {
      issues.push({ symbol: instrument.symbol, code: batch.error, detail: `Historical candles were unavailable (${batch.error}). No candle was invented.` });
      continue;
    }
    symbolsFetched += 1;
    const checked = validateTraderScannerCandles(batch.candles, input.nowMs, rules);
    if (!checked.ok) {
      issues.push({ symbol: instrument.symbol, code: checked.code, detail: checked.detail });
      continue;
    }
    symbolsScanned += 1;
    lastSuccessfulRefreshUtc = scannedAtUtc;
    if (latestCompletedCandleUtc === null || checked.latest.timestampUtc > latestCompletedCandleUtc) {
      latestCompletedCandleUtc = checked.latest.timestampUtc;
    }
    freshness = checked.freshness;
    if (checked.latest.volume === null || !(checked.latest.volume > 0)) {
      issues.push({ symbol: instrument.symbol, code: "missing_volume", detail: "Latest volume is missing. Volume confirmation was not assumed." });
    }
    const quote = await input.provider.getLatestQuote(instrument.symbol, input.nowMs);
    const receivedAtMs = (input.quoteClockMs ?? Date.now)();
    const quoteState = quote === null ? "unknown" : quoteFreshness(quote, receivedAtMs, rules.staleQuoteMaxAgeMs);
    if (quote !== null && quoteState !== "fresh") {
      issues.push({ symbol: instrument.symbol, code: "stale_quote", detail: "The latest quote is stale. Completed daily candles were still scanned." });
    }
    const detected = evaluateTraderScannerStrategies(checked.candles, rules);
    const resultFreshness = quote === null || quoteState === "fresh"
      ? checked.freshness
      : quoteState === "stale"
        ? "stale"
        : "unknown";
    for (const item of detected) {
      evaluations.push({
        symbol: instrument.symbol,
        exchange: instrument.exchange,
        setupType: item.setupType,
        direction: item.direction,
        detectionTimestampUtc: checked.latest.timestampUtc,
        matched: item.matched,
        rejectionReason: item.rejectionReason,
        conditionsSatisfied: item.conditionsSatisfied,
        conditionsMissing: item.conditionsMissing,
        setupScore: item.setupScore,
        invalidationLevel: item.invalidationLevel,
        freshness: resultFreshness,
        dataSource: batch.source,
        feed: description.feed,
      });
      if (!item.matched || item.detectionPrice === null || item.setupScore === null || item.direction === null) continue;
      if (input.setupType !== undefined && input.setupType !== "ALL" && item.setupType !== input.setupType) continue;
      results.push({
        symbol: instrument.symbol,
        exchange: instrument.exchange,
        setupType: item.setupType,
        direction: item.direction,
        latestCompletedCandleUtc: checked.latest.timestampUtc,
        detectionPrice: item.detectionPrice,
        setupScore: item.setupScore,
        scoreLabel: "heuristic_setup_score",
        scoreNote: "This heuristic score is not a probability of profit.",
        conditionsSatisfied: item.conditionsSatisfied,
        conditionsMissing: item.conditionsMissing,
        invalidationLevel: item.invalidationLevel,
        dataSource: batch.source,
        freshness: resultFreshness,
        confidenceLimitations: [
          "Detection uses completed daily candles only.",
          "The configured universe is a starter liquid list, not full-market coverage.",
          "Alpaca IEX volume is single-venue volume, not consolidated SIP volume.",
          ...item.limitations,
        ],
        recommendation: "none",
      });
    }
  }
  return scanResult({
    scannedAtUtc,
    provider: description.providerId,
    providerAvailable: true,
    providerReason: null,
    feed: description.feed,
    lastSuccessfulRefreshUtc,
    latestCompletedCandleUtc,
    freshness: symbolsScanned === 0 ? "unknown" : freshness,
    symbolsFetched,
    symbolsScanned,
    universeSize: filtered.instruments.length,
    results: dedupe(results),
    evaluations,
    issues,
  });
}

function dedupe(results: readonly TraderScannerResult[]): TraderScannerResult[] {
  const seen = new Set<string>();
  const unique: TraderScannerResult[] = [];
  for (const result of results) {
    const key = `${result.symbol}|${result.setupType}|${result.latestCompletedCandleUtc}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(result);
  }
  return unique;
}

function scanResult(input: {
  readonly scannedAtUtc: string;
  readonly provider: TraderScannerScan["provider"];
  readonly providerAvailable: boolean;
  readonly providerReason: string | null;
  readonly feed: string | null;
  readonly lastSuccessfulRefreshUtc: string | null;
  readonly latestCompletedCandleUtc: string | null;
  readonly freshness: TraderScannerFreshness;
  readonly symbolsFetched: number;
  readonly symbolsScanned: number;
  readonly universeSize: number;
  readonly results: readonly TraderScannerResult[];
  readonly evaluations: readonly TraderScannerEvaluationRecord[];
  readonly issues: readonly TraderScannerIssue[];
}): TraderScannerScan {
  const liveDataEnabled = input.providerAvailable && input.provider === "alpaca_iex" && input.feed === "iex";
  const scanStatus = !input.providerAvailable || input.symbolsScanned === 0
    ? "DATA_UNAVAILABLE"
    : input.results.length > 0
      ? "SETUPS_FOUND"
      : "NO_SETUP_FOUND";
  return {
    scannedAtUtc: input.scannedAtUtc,
    market: "US",
    provider: input.provider,
    providerName: input.provider === "fixture" ? "fixture" : "Alpaca",
    providerAvailable: input.providerAvailable,
    providerReason: input.providerReason,
    feed: input.feed,
    intendedFeed: "iex",
    liveDataEnabled,
    lastSuccessfulRefreshUtc: input.lastSuccessfulRefreshUtc,
    latestCompletedCandleUtc: input.latestCompletedCandleUtc,
    freshness: input.freshness,
    symbolsFetched: input.symbolsFetched,
    symbolsScanned: input.symbolsScanned,
    validSetups: input.results.length,
    scanStatus,
    universeSize: input.universeSize,
    fullMarketCoverage: false,
    results: input.results,
    evaluations: input.evaluations,
    strategyCounts: countStrategies(input.evaluations),
    issues: input.issues,
    ordersEnabled: false,
    executionAvailable: false,
    note: "A scanner match is a research watchlist result. It is not a BUY or SELL recommendation and not an order.",
  };
}

function countStrategies(evaluations: readonly TraderScannerEvaluationRecord[]): TraderScannerStrategyCount[] {
  return TRADER_SCANNER_SETUPS.map((setupType) => {
    const rows = evaluations.filter((item) => item.setupType === setupType);
    const rejectionReasons: Record<string, number> = {};
    for (const row of rows) {
      if (row.matched || row.rejectionReason === null) continue;
      rejectionReasons[row.rejectionReason] = (rejectionReasons[row.rejectionReason] ?? 0) + 1;
    }
    return {
      setupType,
      scanned: rows.length,
      matched: rows.filter((item) => item.matched).length,
      rejected: rows.filter((item) => !item.matched).length,
      rejectionReasons,
    };
  });
}
