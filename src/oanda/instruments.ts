import { findPair, JPY_PIP_SIZE, STANDARD_PIP_SIZE } from "../risk/pairs.js";
import { OANDA_PRACTICE_LEDGER_RELATIVE_PATH } from "./ledger.js";

/**
 * Practice instruments the read-only scanner can visit.
 * EUR/USD stays on the existing combined ledger. The other five use separate H1 and H4 files.
 */
export const PRACTICE_INSTRUMENTS = ["EUR_USD", "GBP_USD", "USD_JPY", "AUD_USD", "USD_CHF", "USD_CAD"] as const;

export type PracticeInstrument = (typeof PRACTICE_INSTRUMENTS)[number];
export type SplitInstrument = Exclude<PracticeInstrument, "EUR_USD">;

export function isPracticeInstrument(value: unknown): value is PracticeInstrument {
  return typeof value === "string" && (PRACTICE_INSTRUMENTS as readonly string[]).includes(value);
}

export function pipSizeFor(instrument: PracticeInstrument): number {
  const pair = findPair(instrument);
  if (pair === undefined) {
    throw new Error(`Unknown practice instrument ${instrument}.`);
  }
  return pair.pipSize;
}

/** OANDA prints one extra digit beyond the pip. EUR/USD is 0.00001. USD/JPY is 0.001. */
export function priceIncrementFor(instrument: PracticeInstrument): number {
  return pipSizeFor(instrument) / 10;
}

export function spreadPrice(instrument: PracticeInstrument, pips: number): number {
  return pips * pipSizeFor(instrument);
}

export function isJpyQuote(instrument: PracticeInstrument): boolean {
  return pipSizeFor(instrument) === JPY_PIP_SIZE;
}

export function priceOnIncrement(value: number, increment: number): boolean {
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(increment) || increment <= 0) return false;
  const steps = Math.round(value / increment);
  return Math.abs(value - steps * increment) <= increment * 1e-6;
}

export type PracticeLedgerLayout =
  | { readonly layout: "combined"; readonly instrument: "EUR_USD"; readonly path: string }
  | { readonly layout: "split"; readonly instrument: SplitInstrument; readonly h1: string; readonly h4: string };

export function practiceLedgerLayout(instrument: PracticeInstrument): PracticeLedgerLayout {
  if (instrument === "EUR_USD") {
    return { layout: "combined", instrument, path: OANDA_PRACTICE_LEDGER_RELATIVE_PATH };
  }
  const slug = instrument.toLowerCase().replace("_", "-");
  return {
    layout: "split",
    instrument,
    h1: `output/oanda-practice-candles/${slug}-h1-bid.jsonl`,
    h4: `output/oanda-practice-candles/${slug}-h4-bid.jsonl`,
  };
}

export function standardPipSize(): number {
  return STANDARD_PIP_SIZE;
}
