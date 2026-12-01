import { QUOTE_MAX_AGE_MS } from "./conversion.js";
import { DEFAULT_EQUITY_MAX_AGE_MS } from "./demoProtocol.js";

/**
 * Last completed read-only DEMO snapshot.
 * This is evidence from that session. It is not a live quote and not an authorization input.
 * A later session replaces this record. CHF margin figures are not stored here.
 */
export const LAST_READ_ONLY_DEMO_OBSERVATION = {
  kind: "READ_ONLY_API_SNAPSHOT",
  source: "dukascopy_jforex_demo",
  accountType: "DEMO",
  accountCurrency: "CHF",
  accountState: "OK",
  global: false,
  accountIdentity: null,
  equityChf: 10_000,
  usedMargin: 0,
  leverage: 100,
  weekendLeverage: 50,
  accountObservedAt: "2026-11-20T13:27:05.629Z",
  accountObservedAtMs: 1_795_181_225_629,
  eurusdBid: 1.09979,
  eurusdAsk: 1.09983,
  eurusdBrokerTimestamp: "2026-11-20T13:27:09.786Z",
  eurusdBrokerTimestampMs: 1_795_181_229_786,
  eurusdAgeAtReceiptMs: 126,
  usdchfBid: 0.83767,
  usdchfAsk: 0.83777,
  usdchfBrokerTimestamp: "2026-11-20T13:27:09.734Z",
  usdchfBrokerTimestampMs: 1_795_181_229_734,
  filledOrderCount: 0,
  pendingOrderCount: 0,
  strategyVerdict: "NO VALID SIGNAL",
  hourlyClose: "2026-11-20T13:00:00.000Z",
  fourHourClose: "2026-11-20T12:00:00.000Z",
  strategyDecisions: [
    { timeframe: "H1", id: "EMA_CROSSOVER", decision: "hold" },
    { timeframe: "H1", id: "EMA_TREND", decision: "flat" },
    { timeframe: "H1", id: "RSI", decision: "hold" },
    { timeframe: "H1", id: "MACD", decision: "hold" },
    { timeframe: "H1", id: "EMA_RSI", decision: "hold" },
    { timeframe: "H4", id: "EMA_CROSSOVER", decision: "hold" },
    { timeframe: "H4", id: "EMA_TREND", decision: "sell" },
    { timeframe: "H4", id: "RSI", decision: "hold" },
    { timeframe: "H4", id: "MACD", decision: "hold" },
    { timeframe: "H4", id: "EMA_RSI", decision: "hold" },
  ],
  requiredMargin: "unavailable",
  accountIdStatus: "available",
  accountIdDisplayed: false,
  connectionShutdown: "stopped",
  freshAtReceipt: true,
  matchesUserReportedPreview: false,
  orderAuthorized: false,
  executionAvailable: false,
} as const;

export type SnapshotFreshness = "fresh" | "expired" | "ahead_of_clock";

export function snapshotFreshness(timestampMs: number, nowMs: number, maxAgeMs: number): SnapshotFreshness {
  if (timestampMs > nowMs + 2_000) {
    return "ahead_of_clock";
  }
  if (nowMs - timestampMs > maxAgeMs) {
    return "expired";
  }
  return "fresh";
}

export function lastObservationFreshness(nowMs: number): {
  account: SnapshotFreshness;
  eurusd: SnapshotFreshness;
  usdchf: SnapshotFreshness;
  usableForAuthorization: false;
} {
  return {
    account: snapshotFreshness(LAST_READ_ONLY_DEMO_OBSERVATION.accountObservedAtMs, nowMs, DEFAULT_EQUITY_MAX_AGE_MS),
    eurusd: snapshotFreshness(LAST_READ_ONLY_DEMO_OBSERVATION.eurusdBrokerTimestampMs, nowMs, QUOTE_MAX_AGE_MS),
    usdchf: snapshotFreshness(LAST_READ_ONLY_DEMO_OBSERVATION.usdchfBrokerTimestampMs, nowMs, QUOTE_MAX_AGE_MS),
    usableForAuthorization: false,
  };
}
