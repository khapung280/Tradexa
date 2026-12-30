import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { classifyStrategyDecisions, type CandleSeriesStatus, type StrategyVerdict } from "../jforex/liveCandles.js";
import { OANDA_CANDLE_ORIGIN } from "./marketData.js";
import { scanAdvisory, type AdvisoryLatest } from "./advisoryScan.js";
import type { OandaClosePoint } from "./closeSeries.js";
import { mapOandaLedger } from "./closeSeries.js";
import type { OandaDecisionStatus } from "./decisionAggregate.js";
import { evaluateEarlySignal, type EarlyLabel } from "./earlySignal.js";
import { readInstrumentLedger } from "./instrumentLedger.js";
import {
  pipSizeFor,
  practiceLedgerLayout,
  PRACTICE_INSTRUMENTS,
  priceIncrementFor,
  type PracticeInstrument,
} from "./instruments.js";
import { activeOandaSeries, OANDA_PRACTICE_LEDGER_RELATIVE_PATH, readOandaLedger } from "./ledger.js";
import { alignH4ToLatestH1 } from "./h4Alignment.js";
import { oandaStrategyDecisions } from "./readSignalReport.js";
import { validateOandaClosedSeries } from "./seriesCheck.js";

export type PairAvailability = "ready" | "missing" | "insufficient" | "incomplete" | "corrupt";

export type PracticePairScan = {
  readonly instrument: PracticeInstrument;
  readonly pipSize: number;
  readonly priceIncrement: number;
  readonly availability: PairAvailability;
  readonly reason: string;
  readonly h1Count: number;
  readonly h4Count: number;
  readonly h1LatestOpen: string | null;
  readonly h4LatestOpen: string | null;
  readonly h1Sha256: string | null;
  readonly h4Sha256: string | null;
  readonly confirmed: "CONFIRMED_BUY" | "CONFIRMED_SELL" | "NO_CONFIRMED_SIGNAL" | "NOT_EVALUATED";
  readonly confirmedReason: string;
  readonly confirmedVerdict: StrategyVerdict | null;
  readonly early: EarlyLabel | "NO_DATA";
  readonly advisory: { readonly h1: AdvisoryLatest | null; readonly h4: AdvisoryLatest | null };
  readonly approvedTrade: false;
  readonly ordersEnabled: false;
  readonly signalEligible: false;
};

export type PracticeCandle = {
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
};

export function confirmPracticeDecisions(
  decisions: readonly { strategyId: string; decision: "buy" | "sell" | "hold" | "flat" }[],
  hourlyStatus: CandleSeriesStatus,
  fourHourStatus: CandleSeriesStatus,
): { verdict: StrategyVerdict | null; status: OandaDecisionStatus; reason: string } {
  const verdict = classifyStrategyDecisions(
    hourlyStatus,
    fourHourStatus,
    decisions.map((item) => ({ id: item.strategyId, decision: item.decision })),
  );
  if (verdict === "INSUFFICIENT DATA") return { verdict, status: "NOT_EVALUATED", reason: "insufficient_data" };
  if (verdict === "STRATEGY DISAGREEMENT") return { verdict, status: "NO_CONFIRMED_SIGNAL", reason: "strategy_disagreement" };
  const entries = decisions.filter((item) => item.decision === "buy" || item.decision === "sell");
  if (entries.length === 0) return { verdict, status: "NO_CONFIRMED_SIGNAL", reason: "no_entries" };
  if (entries.every((item) => item.strategyId === "EMA_TREND")) return { verdict, status: "NO_CONFIRMED_SIGNAL", reason: "ema_trend_only" };
  if (entries.length === 1) return { verdict, status: "NO_CONFIRMED_SIGNAL", reason: "single_entry" };
  if (verdict === "BUY CANDIDATE") return { verdict, status: "CONFIRMED_BUY", reason: "confirmed" };
  if (verdict === "SELL CANDIDATE") return { verdict, status: "CONFIRMED_SELL", reason: "confirmed" };
  return { verdict, status: "NO_CONFIRMED_SIGNAL", reason: "no_confirmed_signal" };
}

type LoadedSeries = {
  readonly h1: readonly PracticeCandle[];
  readonly h4: readonly PracticeCandle[];
  readonly h1Sha256?: string | null;
  readonly h4Sha256?: string | null;
  readonly corruptReason?: string | null;
};

export function scanPracticePairs(
  nowMs: number,
  series: Partial<Record<PracticeInstrument, LoadedSeries | null>>,
): PracticePairScan[] {
  return PRACTICE_INSTRUMENTS.map((instrument) => scanOne(instrument, nowMs, series[instrument] ?? null));
}

export function scanPracticeDirectory(root: string, nowMs: number): PracticePairScan[] {
  const loaded: Partial<Record<PracticeInstrument, LoadedSeries | null>> = {};
  for (const instrument of PRACTICE_INSTRUMENTS) {
    loaded[instrument] = loadInstrument(root, instrument);
  }
  return scanPracticePairs(nowMs, loaded);
}

function scanOne(
  instrument: PracticeInstrument,
  nowMs: number,
  series: LoadedSeries | null,
): PracticePairScan {
  const base = {
    instrument,
    pipSize: pipSizeFor(instrument),
    priceIncrement: priceIncrementFor(instrument),
    approvedTrade: false as const,
    ordersEnabled: false as const,
    signalEligible: false as const,
    h1Sha256: series?.h1Sha256 ?? null,
    h4Sha256: series?.h4Sha256 ?? null,
  };
  if (series?.corruptReason) {
    return {
      ...base,
      availability: "corrupt",
      reason: series.corruptReason,
      h1Count: series.h1.length,
      h4Count: series.h4.length,
      h1LatestOpen: null,
      h4LatestOpen: null,
      confirmed: "NOT_EVALUATED",
      confirmedReason: series.corruptReason,
      confirmedVerdict: null,
      early: "NO_DATA",
      advisory: { h1: null, h4: null },
    };
  }
  if (series === null || (series.h1.length === 0 && series.h4.length === 0)) {
    return {
      ...base,
      availability: "missing",
      reason: "no_baseline",
      h1Count: series?.h1.length ?? 0,
      h4Count: series?.h4.length ?? 0,
      h1LatestOpen: null,
      h4LatestOpen: null,
      confirmed: "NOT_EVALUATED",
      confirmedReason: "no_baseline",
      confirmedVerdict: null,
      early: "NO_DATA",
      advisory: { h1: null, h4: null },
    };
  }
  const hourly = validateOandaClosedSeries(asClosePoints(series.h1), "H1", nowMs);
  const fourHour = validateOandaClosedSeries(asClosePoints(series.h4), "H4", nowMs);
  const latest = {
    h1LatestOpen: series.h1.length === 0 ? null : new Date(series.h1[series.h1.length - 1]?.timeMs ?? 0).toISOString(),
    h4LatestOpen: series.h4.length === 0 ? null : new Date(series.h4[series.h4.length - 1]?.timeMs ?? 0).toISOString(),
  };
  if ((hourly.ok === false && hourly.reason === "incomplete") || (fourHour.ok === false && fourHour.reason === "incomplete")) {
    return {
      ...base,
      ...latest,
      availability: "incomplete",
      reason: "incomplete",
      h1Count: series.h1.length,
      h4Count: series.h4.length,
      confirmed: "NOT_EVALUATED",
      confirmedReason: "incomplete",
      confirmedVerdict: null,
      early: "NO_DATA",
      advisory: { h1: null, h4: null },
    };
  }
  const structural = structuralFailure(hourly, fourHour);
  if (structural !== null) {
    return {
      ...base,
      ...latest,
      availability: "corrupt",
      reason: structural,
      h1Count: series.h1.length,
      h4Count: series.h4.length,
      confirmed: "NOT_EVALUATED",
      confirmedReason: structural,
      confirmedVerdict: null,
      early: "NO_DATA",
      advisory: { h1: null, h4: null },
    };
  }
  const pipSize = pipSizeFor(instrument);
  const early = series.h1.length > 0 && series.h4.length > 0
    ? evaluateEarlySignal(series.h1, series.h4, pipSize).label
    : "NO_DATA" as const;
  const advisory = {
    h1: series.h1.length === 0 ? null : scanAdvisory(series.h1, pipSize),
    h4: series.h4.length === 0 ? null : scanAdvisory(series.h4, pipSize),
  };
  if (!hourly.ok || !fourHour.ok) {
    let reason = "insufficient_candles";
    if (!hourly.ok) reason = hourly.reason;
    else if (!fourHour.ok) reason = fourHour.reason;
    return {
      ...base,
      ...latest,
      availability: "insufficient",
      reason,
      h1Count: series.h1.length,
      h4Count: series.h4.length,
      confirmed: "NOT_EVALUATED",
      confirmedReason: "insufficient_data",
      confirmedVerdict: "INSUFFICIENT DATA",
      early,
      advisory,
    };
  }
  const alignedH4 = alignH4ToLatestH1(series.h1, series.h4).h4;
  const alignedFourHour = validateOandaClosedSeries(asClosePoints(alignedH4), "H4", nowMs);
  if (!alignedFourHour.ok) {
    return {
      ...base,
      ...latest,
      availability: "insufficient",
      reason: alignedFourHour.reason,
      h1Count: series.h1.length,
      h4Count: series.h4.length,
      confirmed: "NOT_EVALUATED",
      confirmedReason: "insufficient_data",
      confirmedVerdict: "INSUFFICIENT DATA",
      early,
      advisory,
    };
  }
  const decisions = [
    ...oandaStrategyDecisions("H1", { candles: series.h1 }),
    ...oandaStrategyDecisions("H4", { candles: alignedH4 }),
  ];
  const confirmed = confirmPracticeDecisions(decisions, "valid", "valid");
  return {
    ...base,
    ...latest,
    availability: "ready",
    reason: confirmed.reason,
    h1Count: series.h1.length,
    h4Count: series.h4.length,
    confirmed: confirmed.status,
    confirmedReason: confirmed.reason,
    confirmedVerdict: confirmed.verdict,
    early,
    advisory,
  };
}

function structuralFailure(
  hourly: { ok: true } | { ok: false; reason: string },
  fourHour: { ok: true } | { ok: false; reason: string },
): string | null {
  for (const result of [hourly, fourHour]) {
    if (result.ok) continue;
    if (result.reason === "insufficient_candles" || result.reason === "incomplete") continue;
    return result.reason;
  }
  return null;
}

function asClosePoints(candles: readonly PracticeCandle[]): OandaClosePoint[] {
  return candles.map((candle) => ({
    timeMs: candle.timeMs,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    source: OANDA_CANDLE_ORIGIN,
    epochId: "scan",
  }));
}

function loadInstrument(root: string, instrument: PracticeInstrument): LoadedSeries | null {
  if (instrument === "EUR_USD") return loadEurUsd(root);
  const layout = practiceLedgerLayout(instrument);
  if (layout.layout !== "split") return null;
  const h1 = readInstrumentLedger(join(root, layout.h1), instrument, "H1");
  const h4 = readInstrumentLedger(join(root, layout.h4), instrument, "H4");
  if (h1.status === "corrupt" || h4.status === "corrupt") {
    return {
      h1: [],
      h4: [],
      h1Sha256: h1.status === "ok" ? h1.sha256 : null,
      h4Sha256: h4.status === "ok" ? h4.sha256 : null,
      corruptReason: h1.status === "corrupt" ? h1.reason : h4.status === "corrupt" ? h4.reason : "corrupt",
    };
  }
  if (h1.status === "missing" && h4.status === "missing") return null;
  return {
    h1: h1.status === "ok" ? h1.records.map(toCandle) : [],
    h4: h4.status === "ok" ? h4.records.map(toCandle) : [],
    h1Sha256: h1.status === "ok" ? h1.sha256 : null,
    h4Sha256: h4.status === "ok" ? h4.sha256 : null,
  };
}

function loadEurUsd(root: string): LoadedSeries | null {
  const path = join(root, OANDA_PRACTICE_LEDGER_RELATIVE_PATH);
  let sha256: string | null = null;
  try {
    sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
  const read = readOandaLedger(path);
  if (read.status !== "ok") {
    return { h1: [], h4: [], h1Sha256: sha256, h4Sha256: sha256, corruptReason: read.status === "missing" ? "no_baseline" : read.reason };
  }
  const active = activeOandaSeries(read.records);
  if (active.status !== "ok") return { h1: [], h4: [], h1Sha256: sha256, h4Sha256: sha256, corruptReason: active.reason };
  const mapped = mapOandaLedger([...active.h1, ...active.h4]);
  if (!mapped.ok) return { h1: [], h4: [], h1Sha256: sha256, h4Sha256: sha256, corruptReason: mapped.reason };
  return {
    h1: mapped.h1.candles.map(toCandle),
    h4: mapped.h4.candles.map(toCandle),
    h1Sha256: sha256,
    h4Sha256: sha256,
  };
}

function toCandle(candle: { timeMs: number; open: number; high: number; low: number; close: number; volume: number }): PracticeCandle {
  return { timeMs: candle.timeMs, open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: candle.volume };
}
