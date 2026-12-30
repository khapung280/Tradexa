import { durationMs } from "./candles.js";

/**
 * H1 evaluation uses only H4 candles that have already closed by the H1 close.
 * A later H4 close is left unused. Incomplete candles stay the caller's check.
 */
export function h1CloseMs(h1OpenMs: number): number {
  return h1OpenMs + durationMs("H1");
}

export function h4CloseMs(h4OpenMs: number): number {
  return h4OpenMs + durationMs("H4");
}

export function h4CandlesClosedBy<T extends { readonly timeMs: number }>(
  h4: readonly T[],
  evaluationCloseMs: number,
): T[] {
  return h4.filter((candle) => h4CloseMs(candle.timeMs) <= evaluationCloseMs);
}

export function alignH4ToLatestH1<H1 extends { readonly timeMs: number }, H4 extends { readonly timeMs: number }>(
  h1: readonly H1[],
  h4: readonly H4[],
): { h1CloseMs: number | null; h4: H4[] } {
  const latest = h1[h1.length - 1];
  if (latest === undefined) {
    return { h1CloseMs: null, h4: [] };
  }
  const closeMs = h1CloseMs(latest.timeMs);
  return { h1CloseMs: closeMs, h4: h4CandlesClosedBy(h4, closeMs) };
}
