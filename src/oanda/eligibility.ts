import { MINIMUM_BARS } from "../jforex/liveCandles.js";
import { mapOandaLedger } from "./closeSeries.js";
import { activeOandaSeries, type OandaLedgerRecord } from "./ledger.js";
import { oandaGenuineSignalStatus, resolveCollectionProvider } from "./marketData.js";
import { validateOandaClosedSeries } from "./seriesCheck.js";

export type OandaReadinessDecision = {
  datasetReady: boolean;
  signalEligible: false;
  reason: string;
  h1Count: number;
  h4Count: number;
  ordersEnabled: false;
  orderAuthorized: false;
  executionAvailable: false;
  liveTrading: false;
  activeProvider: "jforex";
  cutover: "not_approved";
  candidate: null;
};

const CLOSED = {
  ordersEnabled: false,
  orderAuthorized: false,
  executionAvailable: false,
  liveTrading: false,
  activeProvider: "jforex",
  cutover: "not_approved",
  candidate: null,
} as const;

/**
 * Dataset gate for OANDA Practice candles.
 * Caller-supplied authorization cannot mint signal eligibility.
 * `oandaGenuineSignalStatus` stays fail-closed, cutover stays unapproved, and orders stay disabled.
 */
export function evaluateOandaReadiness(
  records: readonly OandaLedgerRecord[],
  nowMs: number,
  signalAuthorized: unknown = false,
): OandaReadinessDecision {
  const provider = resolveCollectionProvider({});
  if (provider.activeProvider !== "jforex" || provider.cutover !== "not_approved") {
    return deny("provider_not_jforex", 0, 0);
  }
  const active = activeOandaSeries(records);
  if (active.status !== "ok") {
    return deny(active.reason, 0, 0);
  }
  const mapped = mapOandaLedger([...active.h1, ...active.h4]);
  if (!mapped.ok) {
    return deny(mapped.reason, active.h1.length, active.h4.length);
  }
  const hourly = validateOandaClosedSeries(mapped.h1.candles, "H1", nowMs);
  if (!hourly.ok) {
    return deny(hourly.reason === "insufficient_candles" ? "insufficient_h1" : hourly.reason, hourly.count, mapped.h4.candles.length);
  }
  const fourHour = validateOandaClosedSeries(mapped.h4.candles, "H4", nowMs);
  if (!fourHour.ok) {
    return deny(fourHour.reason === "insufficient_candles" ? "insufficient_h4" : fourHour.reason, hourly.count, fourHour.count);
  }
  const globalGate = oandaGenuineSignalStatus(hourly.count, fourHour.count, MINIMUM_BARS);
  if (globalGate.eligible !== false) {
    return deny("oanda_signal_not_authorized", hourly.count, fourHour.count);
  }
  if (signalAuthorized !== false && signalAuthorized !== true) {
    return {
      ...CLOSED,
      datasetReady: true,
      signalEligible: false,
      reason: "invalid_signal_authorization",
      h1Count: hourly.count,
      h4Count: fourHour.count,
    };
  }
  return {
    ...CLOSED,
    datasetReady: true,
    signalEligible: false,
    reason: "oanda_signal_not_authorized",
    h1Count: hourly.count,
    h4Count: fourHour.count,
  };
}

function deny(reason: string, h1Count: number, h4Count: number): OandaReadinessDecision {
  return {
    ...CLOSED,
    datasetReady: false,
    signalEligible: false,
    reason,
    h1Count,
    h4Count,
  };
}
