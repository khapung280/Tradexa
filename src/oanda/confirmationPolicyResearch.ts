import { ema, macd, rsi } from "../analysis/indicators.js";
import { listStrategies } from "../backtest/strategies.js";
import type { Decision, StrategyBar } from "../backtest/types.js";
import { classifyStrategyDecisions } from "../jforex/liveCandles.js";
import { durationMs } from "./candles.js";
import { h1CloseMs, h4CloseMs } from "./h4Alignment.js";

/**
 * Phase 28 shadow confirmation policies.
 * Production evaluation continues to call `classifyStrategyDecisions`.
 * These functions do not authorize a signal or an order.
 *
 * Policy A is the current production classifier.
 * Policy B keeps Policy A confirmations and reviews EMA_TREND-only bars
 * with independently defined MACD-state evidence. It does not accept
 * EMA_TREND-only bars automatically.
 * Policy C persists post-cross inequalities, then applies Policy A.
 */

export const PHASE28_STRATEGY_IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;
export type Phase28StrategyId = (typeof PHASE28_STRATEGY_IDS)[number];
export type Phase28PolicyId = "A" | "B" | "C";
export type Phase28Side = "buy" | "sell" | "hold";
export type Phase28Decision = Decision;

export type Phase28ResearchDecision = {
  readonly strategyId: Phase28StrategyId;
  readonly timeframe: "H1" | "H4";
  readonly decision: Phase28Decision;
};

export type Phase28Candle = {
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
};

export type Phase28IndicatorBar = StrategyBar & {
  readonly volume: number;
};

export type Phase28MacdState = "buy" | "sell" | "flat";

export type Phase28PersistState = {
  ema: "buy" | "sell" | null;
  macd: "buy" | "sell" | null;
  rsi: "buy" | "sell" | null;
  emaRsi: "buy" | "sell" | null;
};

export type Phase28EvaluatedBar = {
  readonly h1TimeMs: number;
  readonly h4TimeMs: number;
  readonly warmed: boolean;
  readonly production: readonly Phase28ResearchDecision[];
  readonly persistent: readonly Phase28ResearchDecision[];
  readonly h1MacdState: Phase28MacdState;
  readonly h4MacdState: Phase28MacdState;
  readonly h1Trend: Phase28Decision;
  readonly h4Trend: Phase28Decision;
  readonly policyA: Phase28Side;
  readonly policyB: Phase28Side;
  readonly policyC: Phase28Side;
  readonly autoAcceptTrendOnly: Phase28Side;
  readonly trendOnly: boolean;
  readonly rsiCross: "buy" | "sell" | null;
  readonly emaRsiDecision: Phase28Decision;
  readonly h1Ema20AboveEma50: boolean | null;
  readonly h4Ema20AboveEma50: boolean | null;
  readonly h1Rsi14: number | null;
  readonly h1PreviousRsi14: number | null;
};

const EVENT_IDS: readonly Phase28StrategyId[] = ["EMA_CROSSOVER", "RSI", "MACD", "EMA_RSI"];

export function emptyPersistState(): Phase28PersistState {
  return { ema: null, macd: null, rsi: null, emaRsi: null };
}

export function macdState(macdLine: number | null, signal: number | null): Phase28MacdState {
  if (macdLine === null || signal === null) return "flat";
  if (macdLine > signal) return "buy";
  if (macdLine < signal) return "sell";
  return "flat";
}

export function buildIndicatorBars(candles: readonly Phase28Candle[]): Phase28IndicatorBar[] {
  const closes = candles.map((candle) => candle.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsi14 = rsi(closes, 14);
  const points = macd(closes, 12, 26, 9);
  return candles.map((candle, index) => ({
    index,
    timeMs: candle.timeMs,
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
    previousClose: candles[index - 1]?.close ?? null,
    rsi14: rsi14[index] ?? null,
    previousRsi14: rsi14[index - 1] ?? null,
    macd: points[index]?.macd ?? null,
    macdSignal: points[index]?.signal ?? null,
    previousMacd: points[index - 1]?.macd ?? null,
    previousMacdSignal: points[index - 1]?.signal ?? null,
  }));
}

export function barIsWarmed(bar: Phase28IndicatorBar): boolean {
  return bar.ema20 !== null
    && bar.ema50 !== null
    && bar.ema200 !== null
    && bar.previousEma20 !== null
    && bar.previousEma50 !== null
    && bar.rsi14 !== null
    && bar.previousRsi14 !== null
    && bar.macd !== null
    && bar.macdSignal !== null
    && bar.previousMacd !== null
    && bar.previousMacdSignal !== null;
}

export function productionDecisions(bar: Phase28IndicatorBar): Record<Phase28StrategyId, Phase28Decision> {
  const strategies = listStrategies();
  const decisions = {} as Record<Phase28StrategyId, Phase28Decision>;
  for (const strategy of strategies) {
    decisions[strategy.id] = strategy.onBar(bar, "flat");
  }
  return decisions;
}

export function persistEventDecisions(
  bar: Phase28IndicatorBar,
  production: Record<Phase28StrategyId, Phase28Decision>,
  state: Phase28PersistState,
): { decisions: Record<Phase28StrategyId, Phase28Decision>; state: Phase28PersistState } {
  const next: Phase28PersistState = { ...state };
  const decisions: Record<Phase28StrategyId, Phase28Decision> = {
    EMA_CROSSOVER: persistEmaCross(bar, production.EMA_CROSSOVER, next),
    EMA_TREND: production.EMA_TREND,
    RSI: persistRsi(bar, production.RSI, next),
    MACD: persistMacd(bar, production.MACD, next),
    EMA_RSI: persistEmaRsi(bar, production.EMA_RSI, next),
  };
  return { decisions, state: next };
}

export function persistSeries(bars: readonly Phase28IndicatorBar[]): Record<Phase28StrategyId, Phase28Decision>[] {
  let state = emptyPersistState();
  const rows: Record<Phase28StrategyId, Phase28Decision>[] = [];
  for (const bar of bars) {
    const production = productionDecisions(bar);
    const persisted = persistEventDecisions(bar, production, state);
    state = persisted.state;
    rows.push(persisted.decisions);
  }
  return rows;
}

export function tenDecisions(
  h1: Record<Phase28StrategyId, Phase28Decision>,
  h4: Record<Phase28StrategyId, Phase28Decision>,
): Phase28ResearchDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => PHASE28_STRATEGY_IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: (timeframe === "H1" ? h1 : h4)[strategyId],
  })));
}

/** Current production classifier. */
export function classifyPhase28PolicyA(decisions: readonly Phase28ResearchDecision[]): Phase28Side {
  const verdict = classifyStrategyDecisions(
    "valid",
    "valid",
    decisions.map((item) => ({ id: item.strategyId, decision: item.decision })),
  );
  if (verdict === "BUY CANDIDATE") return "buy";
  if (verdict === "SELL CANDIDATE") return "sell";
  return "hold";
}

export function emaTrendOnly(decisions: readonly Phase28ResearchDecision[]): boolean {
  const entries = decisions.filter((item) => item.decision === "buy" || item.decision === "sell");
  return entries.length > 0 && entries.every((item) => item.strategyId === "EMA_TREND");
}

export function uniqueTrendSide(decisions: readonly Phase28ResearchDecision[]): "buy" | "sell" | null {
  const trends = decisions.filter((item) => item.strategyId === "EMA_TREND" && (item.decision === "buy" || item.decision === "sell"));
  if (trends.length === 0) return null;
  const sides = new Set(trends.map((item) => item.decision));
  if (sides.size !== 1) return null;
  const side = trends[0]?.decision;
  return side === "buy" || side === "sell" ? side : null;
}

/**
 * Policy B keeps Policy A confirmations.
 * EMA_TREND-only bars stay unconfirmed unless H1 and H4 MACD state both
 * agree with the trend direction. MACD state uses the existing MACD line
 * versus its signal line. Market-intelligence direction is not used,
 * because it repeats the EMA_TREND stack.
 */
export function classifyPhase28PolicyB(
  decisions: readonly Phase28ResearchDecision[],
  h1MacdState: Phase28MacdState,
  h4MacdState: Phase28MacdState,
): Phase28Side {
  const baseline = classifyPhase28PolicyA(decisions);
  if (baseline !== "hold") return baseline;
  if (!emaTrendOnly(decisions)) return "hold";
  const trend = uniqueTrendSide(decisions);
  if (trend === null) return "hold";
  if (h1MacdState === trend && h4MacdState === trend) return trend;
  return "hold";
}

/** Diagnostic only. Automatic EMA_TREND-only acceptance is not Policy B. */
export function autoAcceptTrendOnlyDiagnostic(decisions: readonly Phase28ResearchDecision[]): Phase28Side {
  const baseline = classifyPhase28PolicyA(decisions);
  if (baseline !== "hold") return baseline;
  if (!emaTrendOnly(decisions)) return "hold";
  return uniqueTrendSide(decisions) ?? "hold";
}

/** Persistent event decisions, then the production classifier. */
export function classifyPhase28PolicyC(persistentDecisions: readonly Phase28ResearchDecision[]): Phase28Side {
  return classifyPhase28PolicyA(persistentDecisions);
}

export function pairH4BarForH1Close<T extends { readonly timeMs: number }>(
  h4: readonly T[],
  h1OpenMs: number,
): T | null {
  const closeMs = h1CloseMs(h1OpenMs);
  let chosen: T | null = null;
  for (const candle of h4) {
    if (h4CloseMs(candle.timeMs) <= closeMs) chosen = candle;
    else break;
  }
  return chosen;
}

export function pairingUsesFutureH4(
  h1: readonly { readonly timeMs: number }[],
  h4: readonly { readonly timeMs: number }[],
): boolean {
  for (const bar of h1) {
    const paired = pairH4BarForH1Close(h4, bar.timeMs);
    if (paired !== null && h4CloseMs(paired.timeMs) > h1CloseMs(bar.timeMs)) return true;
  }
  return false;
}

export function evaluateInstrumentBars(
  h1Candles: readonly Phase28Candle[],
  h4Candles: readonly Phase28Candle[],
): Phase28EvaluatedBar[] {
  const h1Bars = buildIndicatorBars(h1Candles);
  const h4Bars = buildIndicatorBars(h4Candles);
  const h1Persistent = persistSeries(h1Bars);
  const h4Persistent = persistSeries(h4Bars);
  const h4ByTime = new Map(h4Bars.map((bar, index) => [bar.timeMs, { bar, persistent: h4Persistent[index] }]));
  const rows: Phase28EvaluatedBar[] = [];
  for (let index = 0; index < h1Bars.length; index += 1) {
    const h1 = h1Bars[index];
    const h1Persist = h1Persistent[index];
    if (h1 === undefined || h1Persist === undefined) continue;
    const paired = pairH4BarForH1Close(h4Bars, h1.timeMs);
    if (paired === null) continue;
    const h4Pack = h4ByTime.get(paired.timeMs);
    if (h4Pack === undefined || h4Pack.persistent === undefined) continue;
    const h4 = h4Pack.bar;
    const productionH1 = productionDecisions(h1);
    const productionH4 = productionDecisions(h4);
    const production = tenDecisions(productionH1, productionH4);
    const persistent = tenDecisions(h1Persist, h4Pack.persistent);
    const h1Macd = macdState(h1.macd, h1.macdSignal);
    const h4Macd = macdState(h4.macd, h4.macdSignal);
    const rsiCross = productionH1.RSI === "buy" || productionH1.RSI === "sell" ? productionH1.RSI : null;
    rows.push({
      h1TimeMs: h1.timeMs,
      h4TimeMs: h4.timeMs,
      warmed: barIsWarmed(h1) && barIsWarmed(h4),
      production,
      persistent,
      h1MacdState: h1Macd,
      h4MacdState: h4Macd,
      h1Trend: productionH1.EMA_TREND,
      h4Trend: productionH4.EMA_TREND,
      policyA: classifyPhase28PolicyA(production),
      policyB: classifyPhase28PolicyB(production, h1Macd, h4Macd),
      policyC: classifyPhase28PolicyC(persistent),
      autoAcceptTrendOnly: autoAcceptTrendOnlyDiagnostic(production),
      trendOnly: emaTrendOnly(production),
      rsiCross,
      emaRsiDecision: productionH1.EMA_RSI,
      h1Ema20AboveEma50: h1.ema20 === null || h1.ema50 === null ? null : h1.ema20 > h1.ema50,
      h4Ema20AboveEma50: h4.ema20 === null || h4.ema50 === null ? null : h4.ema20 > h4.ema50,
      h1Rsi14: h1.rsi14,
      h1PreviousRsi14: h1.previousRsi14,
    });
  }
  return rows;
}

export function firstBarOfRun(sides: readonly Phase28Side[]): Phase28Side[] {
  let previous: Phase28Side = "hold";
  return sides.map((side) => {
    const entry = side !== "hold" && side !== previous ? side : "hold";
    previous = side;
    return entry;
  });
}

export function countRuns(sides: readonly Phase28Side[]): number {
  return firstBarOfRun(sides).filter((side) => side !== "hold").length;
}

export function h1CloseDurationMs(): number {
  return durationMs("H1");
}

export function eventEntryCount(decisions: readonly Phase28ResearchDecision[]): number {
  return decisions.filter((item) => EVENT_IDS.includes(item.strategyId) && (item.decision === "buy" || item.decision === "sell")).length;
}

function persistEmaCross(
  bar: Phase28IndicatorBar,
  production: Phase28Decision,
  state: Phase28PersistState,
): Phase28Decision {
  if (production === "buy" || production === "sell") {
    state.ema = production;
    return production;
  }
  if (state.ema === "buy" && bar.ema20 !== null && bar.ema50 !== null && bar.ema20 > bar.ema50) return "buy";
  if (state.ema === "sell" && bar.ema20 !== null && bar.ema50 !== null && bar.ema20 < bar.ema50) return "sell";
  state.ema = null;
  return "hold";
}

function persistMacd(
  bar: Phase28IndicatorBar,
  production: Phase28Decision,
  state: Phase28PersistState,
): Phase28Decision {
  if (production === "buy" || production === "sell") {
    state.macd = production;
    return production;
  }
  if (state.macd === "buy" && bar.macd !== null && bar.macdSignal !== null && bar.macd > bar.macdSignal) return "buy";
  if (state.macd === "sell" && bar.macd !== null && bar.macdSignal !== null && bar.macd < bar.macdSignal) return "sell";
  state.macd = null;
  return "hold";
}

function persistRsi(
  bar: Phase28IndicatorBar,
  production: Phase28Decision,
  state: Phase28PersistState,
): Phase28Decision {
  if (production === "buy" || production === "sell") {
    state.rsi = production;
    return production;
  }
  if (state.rsi === "buy" && bar.rsi14 !== null && bar.rsi14 > 30) return "buy";
  if (state.rsi === "sell" && bar.rsi14 !== null && bar.rsi14 < 70) return "sell";
  state.rsi = null;
  return "hold";
}

function persistEmaRsi(
  bar: Phase28IndicatorBar,
  production: Phase28Decision,
  state: Phase28PersistState,
): Phase28Decision {
  if (production === "buy" || production === "sell") {
    state.emaRsi = production;
    return production;
  }
  const longAligned = bar.ema20 !== null && bar.ema50 !== null && bar.ema20 > bar.ema50;
  const shortAligned = bar.ema20 !== null && bar.ema50 !== null && bar.ema20 < bar.ema50;
  if (state.emaRsi === "buy" && bar.rsi14 !== null && bar.rsi14 > 30 && longAligned) return "buy";
  if (state.emaRsi === "sell" && bar.rsi14 !== null && bar.rsi14 < 70 && shortAligned) return "sell";
  state.emaRsi = null;
  return "hold";
}
