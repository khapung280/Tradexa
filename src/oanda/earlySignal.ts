import { atr, ema, macd, rsi } from "../analysis/indicators.js";
import { wilderAdx, type AdvisoryBar } from "./advisoryScan.js";

/**
 * Advisory early reading. Thresholds are the existing indicator settings and the
 * Phase 11A ADX and swing definitions. They are not fitted to the latest bar.
 * This does not change the five-strategy classifier and it does not approve a trade.
 */
const DEFAULT_PIP = 0.0001;
const STOP_ATR = 1.5;
const TARGET_R = 2;
const SPREADS = [0, 1.4, 2] as const;
const MINIMUM_VOTES = 2;
const OUT_OF_SAMPLE_FLOOR = 30;

export type EarlyVote = "buy" | "sell" | "none";
export type EarlyLabel = "EARLY_BUY" | "EARLY_SELL" | "NO_TRADE";

export type EarlyVotes = {
  readonly emaPosition: EarlyVote;
  readonly adxDirection: EarlyVote;
  readonly rsiMomentum: EarlyVote;
  readonly macdDirection: EarlyVote;
  readonly swingStructure: EarlyVote;
  readonly atrExpanded: boolean | null;
};

export type EarlyStats = {
  readonly trades: number;
  readonly winRate: number | null;
  readonly avgWin: number | null;
  readonly avgLoss: number | null;
  readonly expectancy: number | null;
  readonly maxDrawdownR: number | null;
};

export type EarlySample = {
  readonly inSample: EarlyStats;
  readonly outOfSample: EarlyStats;
};

export type EarlyHistory = {
  readonly spreads: { readonly [spread: string]: EarlySample };
  readonly insufficientOutOfSample: boolean;
};

export type EarlyBarReading = {
  readonly label: EarlyLabel;
  readonly advisory: true;
  readonly approvedTrade: false;
  readonly confirmedSignal: false;
  readonly direction: "BUY" | "SELL" | null;
  readonly timestamp: string;
  readonly entryReference: number | null;
  readonly invalidation: number | null;
  readonly invalidationNote: string;
  readonly atrStopReference: number | null;
  readonly supporting: readonly string[];
  readonly conflicting: readonly string[];
  readonly votes: EarlyVotes;
};

export type EarlySignalReport = {
  readonly label: EarlyLabel;
  readonly advisory: true;
  readonly approvedTrade: false;
  readonly confirmedSignal: false;
  readonly ordersEnabled: false;
  readonly disagreement: boolean;
  readonly h1: EarlyBarReading;
  readonly h4: EarlyBarReading;
  readonly history: { readonly h1: EarlyHistory; readonly h4: EarlyHistory; readonly spreadAssumption: string };
};

type Side = "buy" | "sell";
type SwingPoint = { readonly price: number };

/** Two conditions must agree, and none of the other directional conditions may oppose them. ATR does not vote. */
export function earlyLabelFromVotes(votes: readonly EarlyVote[]): EarlyLabel {
  const buys = votes.filter((vote) => vote === "buy").length;
  const sells = votes.filter((vote) => vote === "sell").length;
  if (buys >= MINIMUM_VOTES && sells === 0) return "EARLY_BUY";
  if (sells >= MINIMUM_VOTES && buys === 0) return "EARLY_SELL";
  return "NO_TRADE";
}

export function evaluateEarlySignal(h1: readonly AdvisoryBar[], h4: readonly AdvisoryBar[], pipSize = DEFAULT_PIP): EarlySignalReport {
  const hourly = scanEarly(h1, pipSize);
  const fourHour = scanEarly(h4, pipSize);
  const disagreement = hourly.latest.label !== "NO_TRADE"
    && fourHour.latest.label !== "NO_TRADE"
    && hourly.latest.label !== fourHour.latest.label;
  const label: EarlyLabel = disagreement
    ? "NO_TRADE"
    : hourly.latest.label !== "NO_TRADE"
      ? hourly.latest.label
      : fourHour.latest.label;
  return {
    label,
    advisory: true,
    approvedTrade: false,
    confirmedSignal: false,
    ordersEnabled: false,
    disagreement,
    h1: hourly.latest,
    h4: fourHour.latest,
    history: {
      h1: hourly.history,
      h4: fourHour.history,
      spreadAssumption: "Backtest spreads are 0, 1.4, and 2.0 pips. 1.4 pips is the last measured quote, not a live price.",
    },
  };
}

export function scanEarly(bars: readonly AdvisoryBar[], pipSize = DEFAULT_PIP): { signals: readonly (Side | null)[]; latest: EarlyBarReading; history: EarlyHistory } {
  if (bars.length === 0) {
    const history = emptyHistory();
    return { signals: [], latest: emptyReading(), history };
  }
  const closes = bars.map((bar) => bar.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const rsi14 = rsi(closes, 14);
  const macdPoints = macd(closes);
  const ranges = atr(bars, 14);
  const directional = wilderAdx(bars, 14);
  const swing = confirmedSwings(bars, 2);
  const signals: (Side | null)[] = Array.from({ length: bars.length }, () => null);
  let lastHigh: SwingPoint | null = null;
  let previousHigh: SwingPoint | null = null;
  let lastLow: SwingPoint | null = null;
  let previousLow: SwingPoint | null = null;
  let latest = emptyReading();

  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    if (bar === undefined) continue;
    if (index >= 2) {
      const high = swing.highs[index - 2];
      const low = swing.lows[index - 2];
      if (high != null) {
        previousHigh = lastHigh;
        lastHigh = { price: high };
      }
      if (low != null) {
        previousLow = lastLow;
        lastLow = { price: low };
      }
    }
    const votes = votesAt(index, bar.close, ema20, ema50, rsi14, macdPoints, directional, ranges, previousHigh, lastHigh, previousLow, lastLow);
    const label = earlyLabelFromVotes([
      votes.emaPosition,
      votes.adxDirection,
      votes.rsiMomentum,
      votes.macdDirection,
      votes.swingStructure,
    ]);
    signals[index] = label === "EARLY_BUY" ? "buy" : label === "EARLY_SELL" ? "sell" : null;
    if (index === bars.length - 1) {
      latest = readingAt(bar, label, votes, lastHigh, lastLow, ema20[index] ?? null, ranges[index] ?? null);
    }
  }
  return { signals, latest, history: historyFor(bars, signals, ranges, pipSize) };
}

function votesAt(
  index: number,
  close: number,
  ema20: readonly (number | null)[],
  ema50: readonly (number | null)[],
  rsi14: readonly (number | null)[],
  macdPoints: readonly { macd: number | null; signal: number | null }[],
  directional: { adx: readonly (number | null)[]; plusDI: readonly (number | null)[]; minusDI: readonly (number | null)[] },
  ranges: readonly (number | null)[],
  previousHigh: SwingPoint | null,
  lastHigh: SwingPoint | null,
  previousLow: SwingPoint | null,
  lastLow: SwingPoint | null,
): EarlyVotes {
  return {
    emaPosition: emaVote(ema20[index] ?? null, ema50[index] ?? null, close),
    adxDirection: adxVote(directional.adx[index] ?? null, directional.plusDI[index] ?? null, directional.minusDI[index] ?? null),
    rsiMomentum: rsiVote(rsi14[index] ?? null, rsi14[index - 1] ?? null),
    macdDirection: macdVote(macdPoints[index]?.macd ?? null, macdPoints[index]?.signal ?? null),
    swingStructure: swingVote(previousHigh, lastHigh, previousLow, lastLow),
    atrExpanded: atrIsExpanded(ranges, index),
  };
}

export function emaVote(ema20: number | null, ema50: number | null, close: number): EarlyVote {
  if (ema20 === null || ema50 === null) return "none";
  if (ema20 > ema50 && close > ema20) return "buy";
  if (ema20 < ema50 && close < ema20) return "sell";
  return "none";
}

export function adxVote(adxValue: number | null, plusDi: number | null, minusDi: number | null): EarlyVote {
  if (adxValue === null || plusDi === null || minusDi === null || adxValue < 25) return "none";
  if (plusDi > minusDi) return "buy";
  if (minusDi > plusDi) return "sell";
  return "none";
}

export function rsiVote(current: number | null, previous: number | null): EarlyVote {
  if (current === null || previous === null) return "none";
  if (current > 50 && current > previous) return "buy";
  if (current < 50 && current < previous) return "sell";
  return "none";
}

export function macdVote(line: number | null, signal: number | null): EarlyVote {
  if (line === null || signal === null) return "none";
  if (line > signal) return "buy";
  if (line < signal) return "sell";
  return "none";
}

function swingVote(
  previousHigh: SwingPoint | null,
  lastHigh: SwingPoint | null,
  previousLow: SwingPoint | null,
  lastLow: SwingPoint | null,
): EarlyVote {
  if (previousHigh === null || lastHigh === null || previousLow === null || lastLow === null) return "none";
  const rising = lastHigh.price > previousHigh.price && lastLow.price > previousLow.price;
  const falling = lastHigh.price < previousHigh.price && lastLow.price < previousLow.price;
  if (rising) return "buy";
  if (falling) return "sell";
  return "none";
}

function atrIsExpanded(ranges: readonly (number | null)[], index: number): boolean | null {
  if (index < 19) return null;
  let sum = 0;
  for (let cursor = index - 19; cursor <= index; cursor += 1) {
    const value = ranges[cursor];
    if (value == null) return null;
    sum += value;
  }
  const current = ranges[index];
  return current == null ? null : current > sum / 20;
}

function readingAt(
  bar: AdvisoryBar,
  label: EarlyLabel,
  votes: EarlyVotes,
  lastHigh: SwingPoint | null,
  lastLow: SwingPoint | null,
  ema20: number | null,
  range: number | null,
): EarlyBarReading {
  const buyText = descriptions(votes, "buy");
  const sellText = descriptions(votes, "sell");
  const direction = label === "EARLY_BUY" ? "BUY" : label === "EARLY_SELL" ? "SELL" : null;
  const atrText = votes.atrExpanded === null
    ? "ATR average is not available yet"
    : votes.atrExpanded
      ? "ATR is above its 20-bar average"
      : "ATR is not above its 20-bar average";
  let supporting: string[] = [];
  let conflicting: string[] = [];
  if (label === "EARLY_BUY") {
    supporting = [...buyText];
    if (votes.atrExpanded === true) supporting.push(atrText);
    if (votes.atrExpanded === false) conflicting.push(atrText);
  } else if (label === "EARLY_SELL") {
    supporting = [...sellText];
    if (votes.atrExpanded === true) supporting.push(atrText);
    if (votes.atrExpanded === false) conflicting.push(atrText);
  } else {
    supporting = buyText.length >= sellText.length ? buyText : sellText;
    conflicting = buyText.length >= sellText.length ? sellText : buyText;
    if (buyText.length > 0 && sellText.length > 0) conflicting = [...conflicting, "Directional conditions disagree"];
    else if (supporting.length < MINIMUM_VOTES) conflicting = [...conflicting, `${supporting.length} supporting condition is below the minimum of ${MINIMUM_VOTES}`, atrText];
    else conflicting = [...conflicting, atrText];
  }
  const active = label !== "NO_TRADE";
  const swingInvalidation = label === "EARLY_BUY" ? lastLow?.price ?? null : label === "EARLY_SELL" ? lastHigh?.price ?? null : null;
  const invalidation = swingInvalidation ?? (active ? ema20 : null);
  return {
    label,
    advisory: true,
    approvedTrade: false,
    confirmedSignal: false,
    direction,
    timestamp: new Date(bar.timeMs).toISOString(),
    entryReference: active ? bar.close : null,
    invalidation,
    invalidationNote: !active
      ? "No early candidate."
      : swingInvalidation !== null
        ? label === "EARLY_BUY"
          ? "Last confirmed swing low."
          : "Last confirmed swing high."
        : "EMA 20. A close back through it removes the EMA position condition.",
    atrStopReference: active && range !== null && range > 0
      ? round(label === "EARLY_BUY" ? bar.close - STOP_ATR * range : bar.close + STOP_ATR * range, 5)
      : null,
    supporting,
    conflicting,
    votes,
  };
}

function descriptions(votes: EarlyVotes, side: Side): string[] {
  const lines: string[] = [];
  if (votes.emaPosition === side) lines.push(side === "buy" ? "EMA 20 is above EMA 50 and the close is above EMA 20" : "EMA 20 is below EMA 50 and the close is below EMA 20");
  if (votes.adxDirection === side) lines.push(side === "buy" ? "ADX is at least 25 and +DI is above -DI" : "ADX is at least 25 and -DI is above +DI");
  if (votes.rsiMomentum === side) lines.push(side === "buy" ? "RSI 14 is above 50 and rising" : "RSI 14 is below 50 and falling");
  if (votes.macdDirection === side) lines.push(side === "buy" ? "MACD line is above its signal line" : "MACD line is below its signal line");
  if (votes.swingStructure === side) lines.push(side === "buy" ? "Confirmed swings are higher highs and higher lows" : "Confirmed swings are lower highs and lower lows");
  return lines;
}

function historyFor(bars: readonly AdvisoryBar[], signals: readonly (Side | null)[], ranges: readonly (number | null)[], pipSize: number): EarlyHistory {
  const split = Math.floor(bars.length * 0.7);
  const spreads: Record<string, EarlySample> = {};
  for (const spread of SPREADS) {
    const trades = simulate(bars, signals, ranges, spread, pipSize);
    spreads[String(spread)] = {
      inSample: tradeStats(trades.filter((trade) => trade.index < split)),
      outOfSample: tradeStats(trades.filter((trade) => trade.index >= split)),
    };
  }
  const outOfSample = spreads["1.4"]?.outOfSample.trades ?? 0;
  return { spreads, insufficientOutOfSample: outOfSample < OUT_OF_SAMPLE_FLOOR };
}

function simulate(
  bars: readonly AdvisoryBar[],
  signals: readonly (Side | null)[],
  ranges: readonly (number | null)[],
  spreadPips: number,
  pipSize: number,
): { index: number; r: number }[] {
  const spread = spreadPips * pipSize;
  const trades: { index: number; r: number }[] = [];
  let index = 0;
  while (index < bars.length - 1) {
    const side = signals[index];
    const range = ranges[index];
    const entryBar = bars[index];
    if (side == null || range == null || range <= 0 || entryBar === undefined) {
      index += 1;
      continue;
    }
    const entryIndex = index;
    const stopDistance = STOP_ATR * range;
    const bid = entryBar.close;
    const entry = side === "buy" ? bid + spread : bid;
    const stop = side === "buy" ? entry - stopDistance : entry + stopDistance;
    const target = side === "buy" ? entry + TARGET_R * stopDistance : entry - TARGET_R * stopDistance;
    let closed = false;
    let result = 0;
    for (let cursor = index + 1; cursor < bars.length; cursor += 1) {
      const bar = bars[cursor];
      if (bar === undefined) continue;
      if (side === "buy") {
        if (bar.low <= stop) {
          result = -1;
          closed = true;
          index = cursor + 1;
          break;
        }
        if (bar.high >= target) {
          result = TARGET_R;
          closed = true;
          index = cursor + 1;
          break;
        }
      } else if (bar.high >= stop - spread) {
        result = -1;
        closed = true;
        index = cursor + 1;
        break;
      } else if (bar.low <= target - spread) {
        result = TARGET_R;
        closed = true;
        index = cursor + 1;
        break;
      }
    }
    if (!closed) {
      const last = bars[bars.length - 1]?.close;
      if (last === undefined) break;
      result = side === "buy" ? (last - entry) / stopDistance : (entry - (last + spread)) / stopDistance;
      trades.push({ index: entryIndex, r: result });
      break;
    }
    trades.push({ index: entryIndex, r: result });
  }
  return trades;
}

function tradeStats(trades: readonly { r: number }[]): EarlyStats {
  if (trades.length === 0) {
    return { trades: 0, winRate: null, avgWin: null, avgLoss: null, expectancy: null, maxDrawdownR: null };
  }
  const wins = trades.filter((trade) => trade.r > 0).map((trade) => trade.r);
  const losses = trades.filter((trade) => trade.r < 0).map((trade) => trade.r);
  let equity = 0;
  let peak = 0;
  let drawdown = 0;
  for (const trade of trades) {
    equity += trade.r;
    peak = Math.max(peak, equity);
    drawdown = Math.max(drawdown, peak - equity);
  }
  return {
    trades: trades.length,
    winRate: round(wins.length / trades.length, 4),
    avgWin: wins.length === 0 ? null : round(wins.reduce((sum, value) => sum + value, 0) / wins.length, 4),
    avgLoss: losses.length === 0 ? null : round(losses.reduce((sum, value) => sum + value, 0) / losses.length, 4),
    expectancy: round(trades.reduce((sum, trade) => sum + trade.r, 0) / trades.length, 4),
    maxDrawdownR: round(drawdown, 4),
  };
}

function confirmedSwings(bars: readonly AdvisoryBar[], wing: number): { highs: (number | null)[]; lows: (number | null)[] } {
  const highs: (number | null)[] = Array.from({ length: bars.length }, () => null);
  const lows: (number | null)[] = Array.from({ length: bars.length }, () => null);
  for (let index = wing; index < bars.length - wing; index += 1) {
    const center = bars[index];
    if (center === undefined) continue;
    let high = true;
    let low = true;
    for (let cursor = index - wing; cursor <= index + wing; cursor += 1) {
      if (cursor === index) continue;
      const other = bars[cursor];
      if (other === undefined || other.high >= center.high) high = false;
      if (other === undefined || other.low <= center.low) low = false;
    }
    if (high) highs[index] = center.high;
    if (low) lows[index] = center.low;
  }
  return { highs, lows };
}

function emptyReading(): EarlyBarReading {
  return {
    label: "NO_TRADE",
    advisory: true,
    approvedTrade: false,
    confirmedSignal: false,
    direction: null,
    timestamp: "",
    entryReference: null,
    invalidation: null,
    invalidationNote: "No early candidate.",
    atrStopReference: null,
    supporting: [],
    conflicting: ["No completed candle."],
    votes: {
      emaPosition: "none",
      adxDirection: "none",
      rsiMomentum: "none",
      macdDirection: "none",
      swingStructure: "none",
      atrExpanded: null,
    },
  };
}

function emptyHistory(): EarlyHistory {
  const sample = { inSample: tradeStats([]), outOfSample: tradeStats([]) };
  return {
    spreads: { "0": sample, "1.4": sample, "2": sample },
    insufficientOutOfSample: true,
  };
}

function round(value: number, digits: number): number {
  return Math.round(value * 10 ** digits) / 10 ** digits;
}
