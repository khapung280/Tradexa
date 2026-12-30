import { atr, ema } from "../analysis/indicators.js";

/**
 * Phase 11A advisory readings.
 * The thresholds below were fixed before that test. This module does not retune them,
 * does not confirm a Tradexa signal, and does not place an order.
 */
const DEFAULT_PIP = 0.0001;
const ADVISORY_METHODS = [
  "adxTrend",
  "bollingerSqueezeBreakout",
  "swingBreakout",
  "structurePullback",
  "candlestickConfirmation",
  "supportResistanceRejection",
] as const;

export type AdvisoryMethod = (typeof ADVISORY_METHODS)[number];
export type AdvisoryDirection = "buy" | "sell";
export type AdvisoryRegime = "trending" | "ranging" | "uncertain";

export type AdvisoryBar = {
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
};

export type AdvisoryLatest = {
  readonly timeMs: number;
  readonly close: number;
  readonly regime: AdvisoryRegime;
  readonly directionalMovement: "up" | "down" | null;
  readonly atrExpanded: boolean | null;
  readonly atrPips: number | null;
  readonly swingHigh: number | null;
  readonly swingLow: number | null;
  readonly readings: Readonly<Record<AdvisoryMethod, AdvisoryDirection | "NO_TRADE">>;
  readonly invalidationBuy: number | null;
  readonly invalidationSell: number | null;
  readonly atrStopBuy: number | null;
  readonly atrStopSell: number | null;
};

type SwingPoint = { readonly price: number };

/** ADX 14 at or above 25, directional movement in agreement, and the close on the EMA 20 side of that direction. */
export function adxTrendDirection(
  adxValue: number,
  plusDi: number,
  minusDi: number,
  close: number,
  ema20: number,
): AdvisoryDirection | null {
  if (adxValue >= 25 && plusDi > minusDi && close > ema20) return "buy";
  if (adxValue >= 25 && minusDi > plusDi && close < ema20) return "sell";
  return null;
}

/** The previous bar's band width is the lowest finite width in the prior 120-bar window, with at least 20 comparison bars. */
export function isPriorBandSqueeze(widths: readonly (number | null)[], index: number): boolean {
  if (index <= 0) return false;
  const prior = widths[index - 1];
  if (prior === undefined || prior === null) return false;
  const start = Math.max(0, index - 121);
  if (index - 1 - start < 20) return false;
  for (let cursor = start; cursor < index - 1; cursor += 1) {
    const width = widths[cursor];
    if (width !== undefined && width !== null && width < prior) return false;
  }
  return true;
}

export function scanAdvisory(bars: readonly AdvisoryBar[], pipSize = DEFAULT_PIP): AdvisoryLatest | null {
  if (bars.length === 0) return null;
  const closes = bars.map((bar) => bar.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ranges = atr(bars, 14);
  const directional = wilderAdx(bars, 14);
  const bands = bollinger(closes, 20, 2);
  const swing = swings(bars, 2);
  const readings: Record<AdvisoryMethod, (AdvisoryDirection | null)[]> = {
    adxTrend: empty(bars.length),
    bollingerSqueezeBreakout: empty(bars.length),
    swingBreakout: empty(bars.length),
    structurePullback: empty(bars.length),
    candlestickConfirmation: empty(bars.length),
    supportResistanceRejection: empty(bars.length),
  };
  let lastHigh: SwingPoint | null = null;
  let previousHigh: SwingPoint | null = null;
  let lastLow: SwingPoint | null = null;
  let previousLow: SwingPoint | null = null;
  let brokeHigh = false;
  let brokeLow = false;
  let armHigh = false;
  let armLow = false;

  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    if (bar === undefined) continue;
    if (index >= 2 && swing.highs[index - 2] !== null && swing.highs[index - 2] !== undefined) {
      const price = swing.highs[index - 2];
      if (price !== null && price !== undefined) {
        previousHigh = lastHigh;
        lastHigh = { price };
        brokeHigh = false;
        armHigh = false;
      }
    }
    if (index >= 2 && swing.lows[index - 2] !== null && swing.lows[index - 2] !== undefined) {
      const price = swing.lows[index - 2];
      if (price !== null && price !== undefined) {
        previousLow = lastLow;
        lastLow = { price };
        brokeLow = false;
        armLow = false;
      }
    }
    const adxValue = directional.adx[index];
    const plusDi = directional.plusDI[index];
    const minusDi = directional.minusDI[index];
    const ema20Value = ema20[index];
    if (adxValue != null && plusDi != null && minusDi != null && ema20Value != null) {
      readings.adxTrend[index] = adxTrendDirection(adxValue, plusDi, minusDi, bar.close, ema20Value);
    }
    if (isPriorBandSqueeze(bands.width, index) && bands.upper[index] != null && bands.lower[index] != null) {
      const upper = bands.upper[index];
      const lower = bands.lower[index];
      if (upper != null && bar.close > upper) readings.bollingerSqueezeBreakout[index] = "buy";
      if (lower != null && bar.close < lower) readings.bollingerSqueezeBreakout[index] = "sell";
    }
    if (lastHigh !== null && !brokeHigh && bar.close > lastHigh.price) {
      readings.swingBreakout[index] = "buy";
      brokeHigh = true;
      armHigh = true;
    }
    if (lastLow !== null && !brokeLow && bar.close < lastLow.price) {
      readings.swingBreakout[index] = "sell";
      brokeLow = true;
      armLow = true;
    }
    const rising = previousHigh !== null && lastHigh !== null && previousLow !== null && lastLow !== null
      && lastHigh.price > previousHigh.price && lastLow.price > previousLow.price;
    const falling = previousHigh !== null && lastHigh !== null && previousLow !== null && lastLow !== null
      && lastHigh.price < previousHigh.price && lastLow.price < previousLow.price;
    if (ema20Value != null) {
      if (rising && armHigh && bar.low <= ema20Value && bar.close > ema20Value && bar.close > bar.open) {
        readings.structurePullback[index] = "buy";
        armHigh = false;
      }
      if (falling && armLow && bar.high >= ema20Value && bar.close < ema20Value && bar.close < bar.open) {
        readings.structurePullback[index] = "sell";
        armLow = false;
      }
    }
    const ema50Value = ema50[index];
    const previousBar = bars[index - 1];
    if (index > 0 && previousBar !== undefined && ema50Value != null) {
      readings.candlestickConfirmation[index] = candleDirection(previousBar, bar, ema50Value, pipSize);
    }
    const range = ranges[index];
    if (range != null && lastLow !== null && bar.low <= lastLow.price + 0.1 * range && bar.close > lastLow.price && bar.close > bar.open) {
      readings.supportResistanceRejection[index] = "buy";
    } else if (range != null && lastHigh !== null && bar.high >= lastHigh.price - 0.1 * range && bar.close < lastHigh.price && bar.close < bar.open) {
      readings.supportResistanceRejection[index] = "sell";
    }
  }

  const last = bars.length - 1;
  const bar = bars[last];
  if (bar === undefined) return null;
  const latestRange = ranges[last] ?? null;
  const stopDistance = latestRange === null ? null : 1.5 * latestRange;
  let atrSum = 0;
  let atrCount = 0;
  for (let cursor = last - 19; cursor <= last; cursor += 1) {
    const value = cursor >= 0 ? ranges[cursor] : null;
    if (value != null) {
      atrSum += value;
      atrCount += 1;
    }
  }
  const adxValue = directional.adx[last] ?? null;
  const plusDi = directional.plusDI[last] ?? null;
  const minusDi = directional.minusDI[last] ?? null;
  const displayed: Record<AdvisoryMethod, AdvisoryDirection | "NO_TRADE"> = {
    adxTrend: readings.adxTrend[last] ?? "NO_TRADE",
    bollingerSqueezeBreakout: readings.bollingerSqueezeBreakout[last] ?? "NO_TRADE",
    swingBreakout: readings.swingBreakout[last] ?? "NO_TRADE",
    structurePullback: readings.structurePullback[last] ?? "NO_TRADE",
    candlestickConfirmation: readings.candlestickConfirmation[last] ?? "NO_TRADE",
    supportResistanceRejection: readings.supportResistanceRejection[last] ?? "NO_TRADE",
  };
  return {
    timeMs: bar.timeMs,
    close: bar.close,
    regime: adxValue === null ? "uncertain" : adxValue >= 25 ? "trending" : adxValue < 20 ? "ranging" : "uncertain",
    directionalMovement: plusDi === null || minusDi === null ? null : plusDi > minusDi ? "up" : "down",
    atrExpanded: atrCount === 20 && latestRange !== null ? latestRange > atrSum / 20 : null,
    atrPips: latestRange === null ? null : round(latestRange / pipSize, 2),
    swingHigh: lastHigh === null ? null : lastHigh.price,
    swingLow: lastLow === null ? null : lastLow.price,
    readings: displayed,
    invalidationBuy: lastLow === null ? null : lastLow.price,
    invalidationSell: lastHigh === null ? null : lastHigh.price,
    atrStopBuy: stopDistance === null ? null : round(bar.close - stopDistance, 5),
    atrStopSell: stopDistance === null ? null : round(bar.close + stopDistance, 5),
  };
}

function candleDirection(previous: AdvisoryBar, current: AdvisoryBar, ema50Value: number, pipSize: number): AdvisoryDirection | null {
  const previousBody = Math.abs(previous.close - previous.open);
  const currentBody = Math.abs(current.close - current.open);
  const bullishEngulf = previous.close < previous.open
    && current.close > current.open
    && current.open <= previous.close
    && current.close >= previous.open
    && currentBody > previousBody
    && current.close > ema50Value;
  const bearishEngulf = previous.close > previous.open
    && current.close < current.open
    && current.open >= previous.close
    && current.close <= previous.open
    && currentBody > previousBody
    && current.close < ema50Value;
  const range = current.high - current.low;
  const bullishPin = range > 0
    && Math.min(current.open, current.close) - current.low >= 2 * Math.max(currentBody, pipSize)
    && current.close > current.open
    && current.high - Math.max(current.open, current.close) <= range / 3
    && current.close > ema50Value;
  const bearishPin = range > 0
    && current.high - Math.max(current.open, current.close) >= 2 * Math.max(currentBody, pipSize)
    && current.close < current.open
    && Math.min(current.open, current.close) - current.low <= range / 3
    && current.close < ema50Value;
  if (bullishEngulf || bullishPin) return "buy";
  if (bearishEngulf || bearishPin) return "sell";
  return null;
}

function empty(length: number): (AdvisoryDirection | null)[] {
  return Array.from({ length }, () => null);
}

function round(value: number, digits: number): number {
  return Math.round(value * 10 ** digits) / 10 ** digits;
}

function finiteOrNull(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

export function wilderAdx(bars: readonly AdvisoryBar[], period: number): {
  adx: (number | null)[];
  plusDI: (number | null)[];
  minusDI: (number | null)[];
} {
  const count = bars.length;
  const trueRange: (number | null)[] = Array.from({ length: count }, () => null);
  const plusDm = Array.from({ length: count }, () => 0);
  const minusDm = Array.from({ length: count }, () => 0);
  for (let index = 1; index < count; index += 1) {
    const current = bars[index];
    const previous = bars[index - 1];
    if (current === undefined || previous === undefined) continue;
    const up = current.high - previous.high;
    const down = previous.low - current.low;
    plusDm[index] = up > down && up > 0 ? up : 0;
    minusDm[index] = down > up && down > 0 ? down : 0;
    trueRange[index] = Math.max(current.high - current.low, Math.abs(current.high - previous.close), Math.abs(current.low - previous.close));
  }
  const smoothedRange: (number | null)[] = Array.from({ length: count }, () => null);
  const smoothedPlus: (number | null)[] = Array.from({ length: count }, () => null);
  const smoothedMinus: (number | null)[] = Array.from({ length: count }, () => null);
  if (count > period) {
    let rangeSum = 0;
    let plusSum = 0;
    let minusSum = 0;
    for (let index = 1; index <= period; index += 1) {
      rangeSum += trueRange[index] ?? 0;
      plusSum += plusDm[index] ?? 0;
      minusSum += minusDm[index] ?? 0;
    }
    smoothedRange[period] = rangeSum;
    smoothedPlus[period] = plusSum;
    smoothedMinus[period] = minusSum;
    for (let index = period + 1; index < count; index += 1) {
      const previousRange = smoothedRange[index - 1] ?? 0;
      const previousPlus = smoothedPlus[index - 1] ?? 0;
      const previousMinus = smoothedMinus[index - 1] ?? 0;
      smoothedRange[index] = previousRange - previousRange / period + (trueRange[index] ?? 0);
      smoothedPlus[index] = previousPlus - previousPlus / period + (plusDm[index] ?? 0);
      smoothedMinus[index] = previousMinus - previousMinus / period + (minusDm[index] ?? 0);
    }
  }
  const plusDI: (number | null)[] = Array.from({ length: count }, () => null);
  const minusDI: (number | null)[] = Array.from({ length: count }, () => null);
  const dx: (number | null)[] = Array.from({ length: count }, () => null);
  for (let index = period; index < count; index += 1) {
    const rangeValue = smoothedRange[index];
    const plusValue = smoothedPlus[index];
    const minusValue = smoothedMinus[index];
    if (rangeValue == null || plusValue == null || minusValue == null || rangeValue === 0) continue;
    const plus = finiteOrNull(100 * plusValue / rangeValue);
    const minus = finiteOrNull(100 * minusValue / rangeValue);
    plusDI[index] = plus;
    minusDI[index] = minus;
    if (plus === null || minus === null) continue;
    const sum = plus + minus;
    dx[index] = sum === 0 ? 0 : finiteOrNull(100 * Math.abs(plus - minus) / sum);
  }
  const adx: (number | null)[] = Array.from({ length: count }, () => null);
  const first = period * 2;
  if (count > first) {
    let sum = 0;
    for (let index = period + 1; index <= first; index += 1) sum += dx[index] ?? 0;
    adx[first] = finiteOrNull(sum / period);
    for (let index = first + 1; index < count; index += 1) {
      const previous = adx[index - 1];
      if (previous == null) continue;
      adx[index] = finiteOrNull((previous * (period - 1) + (dx[index] ?? 0)) / period);
    }
  }
  return { adx, plusDI, minusDI };
}

function bollinger(closes: readonly number[], period: number, multiplier: number): {
  upper: (number | null)[];
  lower: (number | null)[];
  width: (number | null)[];
} {
  const upper: (number | null)[] = Array.from({ length: closes.length }, () => null);
  const lower: (number | null)[] = Array.from({ length: closes.length }, () => null);
  const width: (number | null)[] = Array.from({ length: closes.length }, () => null);
  for (let index = period - 1; index < closes.length; index += 1) {
    let sum = 0;
    for (let cursor = index - period + 1; cursor <= index; cursor += 1) sum += closes[cursor] ?? 0;
    const mean = sum / period;
    let squares = 0;
    for (let cursor = index - period + 1; cursor <= index; cursor += 1) {
      const close = closes[cursor] ?? mean;
      squares += (close - mean) ** 2;
    }
    const deviation = Math.sqrt(squares / period);
    const upperBand = mean + multiplier * deviation;
    const lowerBand = mean - multiplier * deviation;
    upper[index] = upperBand;
    lower[index] = lowerBand;
    width[index] = mean === 0 ? null : (upperBand - lowerBand) / mean;
  }
  return { upper, lower, width };
}

function swings(bars: readonly AdvisoryBar[], wing: number): { highs: (number | null)[]; lows: (number | null)[] } {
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
