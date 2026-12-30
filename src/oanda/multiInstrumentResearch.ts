import { h1CloseMs, h4CloseMs } from "./h4Alignment.js";

/**
 * Research-only helpers for multi-instrument replay.
 * Production evaluation does not import this file.
 */

export type ResearchCandle = {
  readonly timeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
};

export type InstrumentBook = {
  readonly instrument: string;
  readonly h1: readonly ResearchCandle[];
  readonly h4: readonly ResearchCandle[];
};

export function pairH4ForH1Close<T extends { readonly timeMs: number }>(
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
    const paired = pairH4ForH1Close(h4, bar.timeMs);
    if (paired !== null && h4CloseMs(paired.timeMs) > h1CloseMs(bar.timeMs)) return true;
  }
  return false;
}

export function sharedClockSplit(
  startMs: number,
  endMs: number,
  inSampleFraction = 0.7,
): { startMs: number; splitMs: number; endMs: number } {
  if (!(endMs > startMs)) throw new Error("Shared clock end must be after start.");
  if (!(inSampleFraction > 0) || !(inSampleFraction < 1)) throw new Error("In-sample fraction must be between 0 and 1.");
  return {
    startMs,
    splitMs: startMs + (endMs - startMs) * inSampleFraction,
    endMs,
  };
}

export function candlesInWindow(
  candles: readonly ResearchCandle[],
  startMs: number,
  endMs: number,
  durationMs: number,
): ResearchCandle[] {
  return candles.filter((candle) => candle.timeMs >= startMs && candle.timeMs + durationMs <= endMs);
}

export function booksAreIsolated(books: readonly InstrumentBook[]): boolean {
  const seen = new Set<string>();
  for (const book of books) {
    if (seen.has(book.instrument)) return false;
    seen.add(book.instrument);
    const h1Times = new Set(book.h1.map((candle) => candle.timeMs));
    if (h1Times.size !== book.h1.length) return false;
  }
  return books.length === seen.size;
}

export function decisionsBelongToInstrument(
  instrument: string,
  rows: readonly { readonly instrument: string }[],
): boolean {
  return rows.every((row) => row.instrument === instrument);
}
