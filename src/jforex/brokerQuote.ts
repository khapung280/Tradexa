import { QUOTE_MAX_AGE_MS, FUTURE_SKEW_MS } from "./conversion.js";

export const PIP_VALUE_USD_PER_STANDARD_LOT = 10;
export const VERIFIED_MIN_STANDARD_LOTS = 0.01;

export type BrokerQuote = {
  symbol: string | null;
  bid: number | null;
  ask: number | null;
  brokerTimestamp: number | null;
  receivedAt: number | null;
  source: string | null;
};

export type QuoteDecision =
  | { ok: true; bid: number; ask: number; ageMs: number }
  | { ok: false; reason: "missing_quote" | "invalid_price" | "crossed" | "missing_timestamp" | "future_timestamp" | "stale_quote" | "wrong_instrument" | "wrong_source" };

export function assessBrokerQuote(quote: BrokerQuote, expectedSymbol: string, nowMs: number, maxAgeMs = QUOTE_MAX_AGE_MS): QuoteDecision {
  if (quote.symbol !== expectedSymbol) {
    return { ok: false, reason: "wrong_instrument" };
  }
  if (quote.source !== "dukascopy_jforex_demo") {
    return { ok: false, reason: "wrong_source" };
  }
  if (quote.bid === null || quote.ask === null || !Number.isFinite(quote.bid) || !Number.isFinite(quote.ask) || quote.bid <= 0 || quote.ask <= 0) {
    return { ok: false, reason: quote.bid === null || quote.ask === null ? "missing_quote" : "invalid_price" };
  }
  if (quote.ask <= quote.bid) {
    return { ok: false, reason: "crossed" };
  }
  if (quote.brokerTimestamp === null || quote.receivedAt === null || !Number.isFinite(quote.brokerTimestamp) || !Number.isFinite(quote.receivedAt)) {
    return { ok: false, reason: "missing_timestamp" };
  }
  const brokerAge = nowMs - quote.brokerTimestamp;
  const receiptAge = nowMs - quote.receivedAt;
  if (brokerAge < -FUTURE_SKEW_MS || receiptAge < -FUTURE_SKEW_MS) {
    return { ok: false, reason: "future_timestamp" };
  }
  if (brokerAge > maxAgeMs || receiptAge > maxAgeMs) {
    return { ok: false, reason: "stale_quote" };
  }
  return { ok: true, bid: quote.bid, ask: quote.ask, ageMs: Math.max(0, brokerAge, receiptAge) };
}
