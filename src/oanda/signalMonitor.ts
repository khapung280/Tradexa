import { durationMs, type OandaGranularity } from "./candles.js";
import { validateOandaCandidateEvidence, type EvidencedStrategyDecision } from "./candidateEvidence.js";
import type { OandaClosePoint } from "./closeSeries.js";
import { alignH4ToLatestH1 } from "./h4Alignment.js";
import { oandaStrategyDecisions } from "./readSignalReport.js";
import { oandaCandleOpenIsClosed } from "./session.js";
import { validateOandaClosedSeries } from "./seriesCheck.js";
import {
  scanAdvisory,
  type AdvisoryDirection,
  type AdvisoryLatest,
  type AdvisoryMethod,
} from "./advisoryScan.js";
import type { OandaDecisionStatus } from "./decisionAggregate.js";
import { evaluateEarlySignal, type EarlySignalReport } from "./earlySignal.js";

export type MonitorClass = "NO_TRADE" | "ADVISORY_CANDIDATE" | "CONFIRMED_SIGNAL";
export type MonitorDirection = "BUY" | "SELL";

export type SeenAlert = {
  readonly alertKey: string;
  readonly alerted: boolean;
};

export type MonitorCandidate = {
  readonly classification: Exclude<MonitorClass, "NO_TRADE">;
  readonly approvedTrade: false;
  readonly timeframe: "H1" | "H4";
  readonly timestamp: string;
  readonly direction: MonitorDirection;
  readonly source: string;
  readonly entryReference: number;
  readonly invalidation: number | null;
  readonly invalidationNote: string;
  readonly atrStopReference: number | null;
  readonly supporting: readonly string[];
  readonly conflicting: readonly string[];
};

export type StrategyReading = {
  readonly strategyId: string;
  readonly timeframe: "H1" | "H4";
  readonly decision: "BUY" | "SELL" | "NO_SIGNAL";
  readonly timestamp: string;
};

export type MonitorSnapshot = {
  readonly classification: MonitorClass;
  readonly direction: MonitorDirection | null;
  readonly officialStatus: OandaDecisionStatus;
  readonly officialReason: string;
  readonly officialVerdict: string | null;
  readonly candidates: readonly MonitorCandidate[];
  readonly strategies: readonly StrategyReading[];
  readonly ordersEnabled: false;
  readonly orderAuthorized: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly signalEligible: false;
};

export type AlertReason =
  | "state_changed"
  | "candidate_cleared"
  | "unchanged"
  | "duplicate"
  | "not_comparable"
  | "newer_completed_candle_not_stored";

export type MonitorEvaluation = {
  readonly ok: true;
  readonly alert: boolean;
  readonly alertReason: AlertReason;
  readonly alertKey: string;
  readonly approvedTrade: false;
  readonly ordersEnabled: false;
  readonly orderAuthorized: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly signalEligible: false;
  readonly activeProvider: "jforex";
  readonly cutover: "not_approved";
  readonly classification: MonitorClass;
  readonly direction: MonitorDirection | null;
  readonly previousClassification: MonitorClass | null;
  readonly candidates: readonly MonitorCandidate[];
  readonly strategies: readonly StrategyReading[];
  readonly officialStatus: OandaDecisionStatus;
  readonly officialReason: string;
  readonly officialVerdict: string | null;
  readonly advisory: { readonly h1: AdvisoryLatest | null; readonly h4: AdvisoryLatest | null };
  readonly early: EarlySignalReport;
  readonly tail: {
    readonly h1OpenUtc: string | null;
    readonly h4OpenUtc: string | null;
    readonly h1CloseUtc: string | null;
    readonly h4CloseUtc: string | null;
    readonly unstoredH1: boolean;
    readonly unstoredH4: boolean;
  };
  readonly checkpoint: SeenAlert | null;
  readonly limitations: readonly string[];
} | {
  readonly ok: false;
  readonly reason: string;
};

const CLOSED = {
  ordersEnabled: false,
  orderAuthorized: false,
  executionAvailable: false,
  liveTrading: false,
  signalEligible: false,
} as const;

const PROVENANCE = {
  provider: "oanda" as const,
  environment: "practice" as const,
  instrument: "EUR_USD" as const,
  priceComponent: "bid" as const,
  source: "oanda_rest_candle" as const,
};

const LIMITATIONS = [
  "ADVISORY_CANDIDATE uses the pre-defined Phase 11A methods. That test did not establish an out-of-sample edge.",
  "An advisory candidate is not an approved trade and is not a confirmed Tradexa signal.",
  "CONFIRMED_SIGNAL repeats the existing five-strategy classifier. It does not enable orders, clear the halt, or authorize execution.",
  "The monitor reads stored completed candles only. It does not request a missing bar.",
  "EARLY_BUY and EARLY_SELL are advisory. They leave the confirmed classifier unchanged.",
] as const;

const METHOD_NOTE: Record<AdvisoryMethod, string> = {
  adxTrend: "ADX 14 is at least 25, +DI and -DI agree, and the close is on that side of EMA 20.",
  bollingerSqueezeBreakout: "The previous 20-period, 2-standard-deviation band width was the narrowest in the prior window, and this close is outside the current band.",
  swingBreakout: "This is the first close beyond the latest two-bar swing after that swing was confirmed.",
  structurePullback: "Market structure agrees, a breakout was armed, and the bar touched EMA 20 and closed back through it.",
  candlestickConfirmation: "An engulfing bar or a pin bar closed on the EMA 50 side of the pattern.",
  supportResistanceRejection: "Price tested the last confirmed swing within 0.1 ATR and closed back away from it.",
};

export function signalIdentity(snapshot: MonitorSnapshot): string {
  const sources = snapshot.candidates.map((candidate) => `${candidate.timeframe}:${candidate.source}:${candidate.direction}`).sort();
  return `${snapshot.classification}|${snapshot.direction ?? "NONE"}|${sources.join(",")}`;
}

export function decideAlert(input: {
  comparable: boolean;
  changed: boolean;
  current: MonitorClass;
  previous: MonitorClass | null;
  alertKey: string;
  seen: SeenAlert | null;
}): { alert: boolean; reason: AlertReason } {
  if (!input.comparable) return { alert: false, reason: "not_comparable" };
  if (input.seen?.alertKey === input.alertKey) {
    return { alert: false, reason: input.seen.alerted ? "duplicate" : "unchanged" };
  }
  if (!input.changed) return { alert: false, reason: "unchanged" };
  if (input.current === "NO_TRADE" && input.previous !== null && input.previous !== "NO_TRADE") {
    return { alert: true, reason: "candidate_cleared" };
  }
  if (input.current === "NO_TRADE") return { alert: false, reason: "unchanged" };
  return { alert: true, reason: "state_changed" };
}

export function presentMonitor(input: {
  decisions: readonly EvidencedStrategyDecision[];
  officialStatus: OandaDecisionStatus;
  officialReason: string;
  officialVerdict: string | null;
  h1: AdvisoryLatest | null;
  h4: AdvisoryLatest | null;
}): MonitorSnapshot {
  const strategies = input.decisions.map((decision) => ({
    strategyId: decision.strategyId,
    timeframe: decision.timeframe,
    decision: decision.decision === "buy" ? "BUY" as const : decision.decision === "sell" ? "SELL" as const : "NO_SIGNAL" as const,
    timestamp: decision.candleTimeUtc,
  }));
  const confirmedDirection: MonitorDirection | null = input.officialStatus === "CONFIRMED_BUY"
    ? "BUY"
    : input.officialStatus === "CONFIRMED_SELL"
      ? "SELL"
      : null;
  if (confirmedDirection !== null) {
    return snapshot("CONFIRMED_SIGNAL", confirmedDirection, input, strategies, confirmedCandidates(input, strategies, confirmedDirection));
  }
  if (input.officialStatus === "NO_CONFIRMED_SIGNAL") {
    const advisory = advisoryCandidates(input.h1, input.h4, strategies);
    if (advisory.direction !== null) {
      return snapshot("ADVISORY_CANDIDATE", advisory.direction, input, strategies, advisory.candidates);
    }
  }
  return snapshot("NO_TRADE", null, input, strategies, []);
}

export function evaluateSignalSeries(input: {
  h1: readonly OandaClosePoint[];
  h4: readonly OandaClosePoint[];
  nowMs: number;
  seen: SeenAlert | null;
}): MonitorEvaluation {
  const hourly = validateOandaClosedSeries(input.h1, "H1", input.nowMs);
  const fourHour = validateOandaClosedSeries(input.h4, "H4", input.nowMs);
  if (!hourly.ok) return { ok: false, reason: `h1_${hourly.reason}` };
  if (!fourHour.ok) return { ok: false, reason: `h4_${fourHour.reason}` };
  const alignedH4 = alignH4ToLatestH1(input.h1, input.h4).h4;
  const alignedFourHour = validateOandaClosedSeries(alignedH4, "H4", input.nowMs);
  if (!alignedFourHour.ok) return { ok: false, reason: `h4_${alignedFourHour.reason}` };
  const current = snapshotFor(input.h1, alignedH4, hourly.ok, alignedFourHour.ok);
  const h1Close = closeOf(input.h1, "H1");
  const previousH1 = input.h1.filter((candle) => candle.timeMs + durationMs("H1") < h1Close);
  const previousAlignedH4 = alignH4ToLatestH1(previousH1, input.h4).h4;
  const previousHourly = validateOandaClosedSeries(previousH1, "H1", input.nowMs);
  const previousFourHour = validateOandaClosedSeries(previousAlignedH4, "H4", input.nowMs);
  const comparable = previousHourly.ok && previousFourHour.ok;
  const previous = comparable ? snapshotFor(previousH1, previousAlignedH4, true, true) : null;
  const h1Open = input.h1[input.h1.length - 1]?.timeMs ?? null;
  const h4Open = input.h4[input.h4.length - 1]?.timeMs ?? null;
  const alertKey = `${h1Open ?? "none"}|${h4Open ?? "none"}|${signalIdentity(current)}`;
  const decision = decideAlert({
    comparable,
    changed: previous !== null && signalIdentity(current) !== signalIdentity(previous),
    current: current.classification,
    previous: previous?.classification ?? null,
    alertKey,
    seen: input.seen,
  });
  const tail = {
    h1OpenUtc: h1Open === null ? null : new Date(h1Open).toISOString(),
    h4OpenUtc: h4Open === null ? null : new Date(h4Open).toISOString(),
    h1CloseUtc: h1Open === null ? null : new Date(h1Open + durationMs("H1")).toISOString(),
    h4CloseUtc: h4Open === null ? null : new Date(h4Open + durationMs("H4")).toISOString(),
    unstoredH1: h1Open !== null && completedBarIsMissing(h1Open, "H1", input.nowMs),
    unstoredH4: h4Open !== null && completedBarIsMissing(h4Open, "H4", input.nowMs),
  };
  const stale = tail.unstoredH1 || tail.unstoredH4;
  const alert = stale ? false : decision.alert;
  const alertReason: AlertReason = stale ? "newer_completed_candle_not_stored" : decision.reason;
  return {
    ok: true,
    alert,
    alertReason,
    alertKey,
    approvedTrade: false,
    ...CLOSED,
    activeProvider: "jforex",
    cutover: "not_approved",
    classification: current.classification,
    direction: current.direction,
    previousClassification: previous?.classification ?? null,
    candidates: alert ? current.candidates : [],
    strategies: current.strategies,
    officialStatus: current.officialStatus,
    officialReason: current.officialReason,
    officialVerdict: current.officialVerdict,
    advisory: { h1: scanAdvisory(input.h1), h4: scanAdvisory(input.h4) },
    early: evaluateEarlySignal(input.h1, input.h4),
    tail,
    checkpoint: comparable && !stale ? { alertKey, alerted: alert } : null,
    limitations: LIMITATIONS,
  };
}

export function readSeenAlert(value: unknown): SeenAlert | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.alertKey !== "string" || record.alertKey.length === 0 || typeof record.alerted !== "boolean") return null;
  return { alertKey: record.alertKey, alerted: record.alerted };
}

function snapshotFor(
  h1: readonly OandaClosePoint[],
  h4: readonly OandaClosePoint[],
  hourlyOk: boolean,
  fourHourOk: boolean,
): MonitorSnapshot {
  const decisions = [
    ...oandaStrategyDecisions("H1", { candles: h1 }),
    ...oandaStrategyDecisions("H4", { candles: h4 }),
  ];
  const evidence = validateOandaCandidateEvidence({
    provenance: PROVENANCE,
    hourlyStatus: hourlyOk ? "valid" : "invalid",
    fourHourStatus: fourHourOk ? "valid" : "invalid",
    decisions,
  });
  return presentMonitor({
    decisions,
    officialStatus: evidence.status,
    officialReason: evidence.reason,
    officialVerdict: evidence.classifier.verdict,
    h1: scanAdvisory(h1),
    h4: scanAdvisory(h4),
  });
}

function snapshot(
  classification: MonitorClass,
  direction: MonitorDirection | null,
  input: { officialStatus: OandaDecisionStatus; officialReason: string; officialVerdict: string | null },
  strategies: readonly StrategyReading[],
  candidates: readonly MonitorCandidate[],
): MonitorSnapshot {
  return {
    classification,
    direction,
    officialStatus: input.officialStatus,
    officialReason: input.officialReason,
    officialVerdict: input.officialVerdict,
    candidates,
    strategies,
    ...CLOSED,
  };
}

function confirmedCandidates(
  input: { decisions: readonly EvidencedStrategyDecision[]; h1: AdvisoryLatest | null; h4: AdvisoryLatest | null },
  strategies: readonly StrategyReading[],
  direction: MonitorDirection,
): MonitorCandidate[] {
  const side = direction === "BUY" ? "buy" : "sell";
  const evidence = evidenceLines(input.h1, input.h4, strategies, direction);
  return input.decisions.filter((decision) => decision.decision === side).map((decision) => ({
    classification: "CONFIRMED_SIGNAL" as const,
    approvedTrade: false as const,
    timeframe: decision.timeframe,
    timestamp: decision.candleTimeUtc,
    direction,
    source: decision.strategyId,
    entryReference: decision.indicators.close,
    invalidation: decision.strategyId === "EMA_TREND" ? decision.indicators.ema20 : null,
    invalidationNote: decision.strategyId === "EMA_TREND"
      ? "The existing EMA_TREND rule ends when the close crosses back through EMA 20. This is not a new stop."
      : "The existing rule has no price invalidation. No stop was added.",
    atrStopReference: null,
    supporting: evidence.supporting,
    conflicting: evidence.conflicting,
  }));
}

function advisoryCandidates(
  h1: AdvisoryLatest | null,
  h4: AdvisoryLatest | null,
  strategies: readonly StrategyReading[],
): { direction: MonitorDirection | null; candidates: MonitorCandidate[] } {
  const found = [
    ...methodHits("H1", h1),
    ...methodHits("H4", h4),
  ];
  const directions = new Set(found.map((hit) => hit.direction));
  if (directions.size !== 1) return { direction: null, candidates: [] };
  const direction = found[0]?.direction === "buy" ? "BUY" : "SELL";
  const evidence = evidenceLines(h1, h4, strategies, direction);
  return {
    direction,
    candidates: found.map((hit) => ({
      classification: "ADVISORY_CANDIDATE" as const,
      approvedTrade: false as const,
      timeframe: hit.timeframe,
      timestamp: new Date(hit.timeMs).toISOString(),
      direction,
      source: hit.method,
      entryReference: hit.close,
      invalidation: direction === "BUY" ? hit.invalidationBuy : hit.invalidationSell,
      invalidationNote: direction === "BUY"
        ? "Invalidation is the last confirmed swing low from the Phase 11A rule."
        : "Invalidation is the last confirmed swing high from the Phase 11A rule.",
      atrStopReference: direction === "BUY" ? hit.atrStopBuy : hit.atrStopSell,
      supporting: [...evidence.supporting, METHOD_NOTE[hit.method]],
      conflicting: evidence.conflicting,
    })),
  };
}

function methodHits(timeframe: "H1" | "H4", latest: AdvisoryLatest | null): {
  timeframe: "H1" | "H4";
  method: AdvisoryMethod;
  direction: AdvisoryDirection;
  timeMs: number;
  close: number;
  invalidationBuy: number | null;
  invalidationSell: number | null;
  atrStopBuy: number | null;
  atrStopSell: number | null;
}[] {
  if (latest === null) return [];
  return ADVISORY_METHOD_LIST.flatMap((method) => {
    const direction = latest.readings[method];
    if (direction === "NO_TRADE") return [];
    return [{
      timeframe,
      method,
      direction,
      timeMs: latest.timeMs,
      close: latest.close,
      invalidationBuy: latest.invalidationBuy,
      invalidationSell: latest.invalidationSell,
      atrStopBuy: latest.atrStopBuy,
      atrStopSell: latest.atrStopSell,
    }];
  });
}

const ADVISORY_METHOD_LIST: readonly AdvisoryMethod[] = [
  "adxTrend",
  "bollingerSqueezeBreakout",
  "swingBreakout",
  "structurePullback",
  "candlestickConfirmation",
  "supportResistanceRejection",
];

function evidenceLines(
  h1: AdvisoryLatest | null,
  h4: AdvisoryLatest | null,
  strategies: readonly StrategyReading[],
  direction: MonitorDirection,
): { supporting: string[]; conflicting: string[] } {
  const side = direction === "BUY" ? "BUY" : "SELL";
  const supporting: string[] = [];
  const conflicting: string[] = [];
  for (const strategy of strategies) {
    if (strategy.decision === "NO_SIGNAL") continue;
    const line = `${strategy.timeframe} ${strategy.strategyId} ${strategy.decision}`;
    if (strategy.decision === side) supporting.push(line);
    else conflicting.push(line);
  }
  for (const [timeframe, latest] of [["H1", h1], ["H4", h4]] as const) {
    if (latest === null) continue;
    for (const method of ADVISORY_METHOD_LIST) {
      const reading = latest.readings[method];
      if (reading === "NO_TRADE") continue;
      const line = `${timeframe} ${method} ${reading === "buy" ? "BUY" : "SELL"}`;
      if ((reading === "buy" && direction === "BUY") || (reading === "sell" && direction === "SELL")) supporting.push(line);
      else conflicting.push(line);
    }
  }
  return { supporting, conflicting };
}

function closeOf(candles: readonly OandaClosePoint[], timeframe: OandaGranularity): number {
  const last = candles[candles.length - 1];
  return last === undefined ? 0 : last.timeMs + durationMs(timeframe);
}

function completedBarIsMissing(lastOpenMs: number, timeframe: OandaGranularity, nowMs: number): boolean {
  const duration = durationMs(timeframe);
  let open = lastOpenMs + duration;
  for (let step = 0; step < 24 * 7; step += 1) {
    if (!oandaCandleOpenIsClosed(open)) {
      return open + duration <= nowMs;
    }
    open += duration;
  }
  return false;
}
