import { ema, macd, rsi } from "../analysis/indicators.js";
import { listStrategies } from "../backtest/strategies.js";
import type { StrategyBar } from "../backtest/types.js";
import { validateOandaCandidateEvidence, type EvidencedStrategyDecision } from "./candidateEvidence.js";
import { mapOandaLedger } from "./closeSeries.js";
import { OANDA_PRACTICE_LEDGER_RELATIVE_PATH, activeOandaSeries, readOandaLedger } from "./ledger.js";
import { alignH4ToLatestH1 } from "./h4Alignment.js";
import { validateOandaClosedSeries } from "./seriesCheck.js";
import { buildOandaSignalReport, unavailableOandaSignalReport, type OandaSignalReport } from "./signalReport.js";

export { OANDA_PRACTICE_LEDGER_RELATIVE_PATH };

/** Reads a ledger and formats the existing strategy, aggregate, and evidence results. It does not write. */
export function readOandaSignalReport(path: string, nowMs: number, generatedAtUtc: string): OandaSignalReport {
  const read = readOandaLedger(path);
  if (read.status !== "ok") {
    return unavailableOandaSignalReport({ generatedAtUtc, ledgerStatus: read.status === "missing" ? "missing" : read.reason, reason: "ledger_unreadable" });
  }
  const active = activeOandaSeries(read.records);
  if (active.status !== "ok") {
    return unavailableOandaSignalReport({ generatedAtUtc, ledgerStatus: active.reason, reason: "restart_validation_failed" });
  }
  const mapped = mapOandaLedger([...active.h1, ...active.h4]);
  if (!mapped.ok) {
    return unavailableOandaSignalReport({ generatedAtUtc, ledgerStatus: "ok", reason: mapped.reason });
  }
  const hourly = validateOandaClosedSeries(mapped.h1.candles, "H1", nowMs);
  const storedFourHour = validateOandaClosedSeries(mapped.h4.candles, "H4", nowMs);
  const aligned = alignH4ToLatestH1(mapped.h1.candles, mapped.h4.candles);
  const fourHour = storedFourHour.ok
    ? validateOandaClosedSeries(aligned.h4, "H4", nowMs)
    : storedFourHour;
  const decisions = [
    ...oandaStrategyDecisions("H1", mapped.h1),
    ...oandaStrategyDecisions("H4", { candles: aligned.h4 }),
  ];
  const evidence = validateOandaCandidateEvidence({
    provenance: {
      provider: "oanda",
      environment: "practice",
      instrument: "EUR_USD",
      priceComponent: "bid",
      source: "oanda_rest_candle",
    },
    hourlyStatus: hourly.ok ? "valid" : "invalid",
    fourHourStatus: fourHour.ok ? "valid" : "invalid",
    decisions,
  });
  return buildOandaSignalReport({
    generatedAtUtc,
    provenance: { ...evidenceProvenance(), acquisition: mapped.h1.acquisition },
    ledgerStatus: "ok",
    accountFingerprint: mapped.h1.accountFingerprint,
    decisions,
    evidence,
    candles: { h1: mapped.h1.candles, h4: aligned.h4, nowMs },
  });
}

function evidenceProvenance() {
  return {
    provider: "oanda" as const,
    environment: "practice" as const,
    instrument: "EUR_USD" as const,
    priceComponent: "bid" as const,
    source: "oanda_rest_candle" as const,
  };
}

/** Latest-bar decisions from the unchanged strategy list. The position passed in is flat, matching the OANDA report. */
export function oandaStrategyDecisions(timeframe: "H1" | "H4", series: { candles: readonly { timeMs: number; open: number; high: number; low: number; close: number; volume: number }[] }): EvidencedStrategyDecision[] {
  const closes = series.candles.map((candle) => candle.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsi14 = rsi(closes, 14);
  const points = macd(closes);
  const index = closes.length - 1;
  const candle = series.candles[index];
  if (candle === undefined) return [];
  const indicators = {
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    ema20: ema20[index] ?? null,
    ema50: ema50[index] ?? null,
    ema200: ema200[index] ?? null,
    previousEma20: ema20[index - 1] ?? null,
    previousEma50: ema50[index - 1] ?? null,
    previousEma200: ema200[index - 1] ?? null,
    previousClose: series.candles[index - 1]?.close ?? null,
    rsi14: rsi14[index] ?? null,
    previousRsi14: rsi14[index - 1] ?? null,
    macd: points[index]?.macd ?? null,
    macdSignal: points[index]?.signal ?? null,
    previousMacd: points[index - 1]?.macd ?? null,
    previousMacdSignal: points[index - 1]?.signal ?? null,
  };
  const bar: StrategyBar = { index, timeMs: candle.timeMs, ...indicators };
  return listStrategies().map((strategy) => ({
    strategyId: strategy.id,
    timeframe,
    decision: strategy.onBar(bar, "flat"),
    candleTimeUtc: new Date(candle.timeMs).toISOString(),
    evidence: "oanda-ledger",
    indicators,
  }));
}
