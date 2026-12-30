/** Simple moving average of the last `period` values ending at `endIndex` inclusive. */
export function smaAt(values: readonly number[], period: number, endIndex: number): number | null {
  if (period <= 0 || endIndex < period - 1 || endIndex >= values.length) {
    return null;
  }
  let sum = 0;
  for (let index = endIndex - period + 1; index <= endIndex; index += 1) {
    const value = values[index];
    if (value === undefined || !Number.isFinite(value)) {
      return null;
    }
    sum += value;
  }
  return sum / period;
}

/**
 * Wilder RSI series. The first average gain and loss are arithmetic means of the
 * first `period` close-to-close changes. Later averages use
 * (previous * (period - 1) + current) / period.
 * RSI is 100 when average loss is 0. The first RSI is at index `period`.
 */
export function wilderRsi(closes: readonly number[], period = 14): (number | null)[] {
  const result: (number | null)[] = Array.from({ length: closes.length }, () => null);
  if (period <= 0 || closes.length <= period) {
    return result;
  }
  let gainSum = 0;
  let lossSum = 0;
  for (let index = 1; index <= period; index += 1) {
    const current = closes[index];
    const previous = closes[index - 1];
    if (current === undefined || previous === undefined) {
      return result;
    }
    const change = current - previous;
    if (change > 0) {
      gainSum += change;
    } else if (change < 0) {
      lossSum -= change;
    }
  }
  let averageGain = gainSum / period;
  let averageLoss = lossSum / period;
  result[period] = rsiFromAverages(averageGain, averageLoss);
  for (let index = period + 1; index < closes.length; index += 1) {
    const current = closes[index];
    const previous = closes[index - 1];
    if (current === undefined || previous === undefined) {
      return result;
    }
    const change = current - previous;
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    averageGain = (averageGain * (period - 1) + gain) / period;
    averageLoss = (averageLoss * (period - 1) + loss) / period;
    result[index] = rsiFromAverages(averageGain, averageLoss);
  }
  return result;
}

function rsiFromAverages(averageGain: number, averageLoss: number): number {
  if (averageLoss === 0) {
    return averageGain === 0 ? 50 : 100;
  }
  return 100 - 100 / (1 + averageGain / averageLoss);
}
