import { sealObservedDataset, type CandleDataset, type DatasetLineage } from "../src/jforex/candleProvenance.js";
import { evaluateVerifiedBars, type LiveCandle } from "../src/jforex/liveCandles.js";
import { computePreviewIdentity, type ManualPreviewCapture } from "../src/jforex/manualPreviewCapture.js";
import type { ReadinessPreviewPlan, SignalReadinessInput } from "../src/jforex/signalReadiness.js";

const HOUR = 3_600_000;

function bars(start: number, closes: number[], step: number): LiveCandle[] {
  return closes.map((close, index) => ({
    timeMs: start + index * step,
    open: close,
    high: close + 0.0002,
    low: close - 0.0002,
    close,
    volume: 1,
  }));
}

function sellPath(count: number): number[] {
  const values: number[] = [];
  for (let index = 0; index < count; index += 1) {
    if (index < count - 30) {
      values.push(1.2 - index * 0.0004);
    } else if (index < count - 1) {
      values.push(values[values.length - 1]! + 0.0015);
    } else {
      values.push(values[values.length - 1]! - 0.02);
    }
  }
  return values;
}

/** Labeled fixture bars. The seal is FIXTURE, never live Dukascopy provenance. */
export function strategyEvidence(
  nowMs: number,
  kind: "sell_candidate" | "standing_trend" = "sell_candidate",
  ingestedAtMs = nowMs,
): Pick<SignalReadinessInput, "dataset" | "hourlyStatus" | "fourHourStatus" | "decisions" | "hourlyCloseMs" | "fourHourCloseMs"> & {
  hourlyBars: LiveCandle[];
  fourHourBars: LiveCandle[];
} {
  const count = 250;
  const closes = kind === "standing_trend"
    ? Array.from({ length: count }, (_, index) => 1.1 + index * 0.00001)
    : sellPath(count);
  const hourlyBars = bars(nowMs - count * HOUR, closes, HOUR);
  const fourHourBars = bars(nowMs - 4 * HOUR - (count - 1) * 4 * HOUR, closes, 4 * HOUR);
  const dataset = sealFixtureBars(hourlyBars, fourHourBars, ingestedAtMs);
  const evaluated = evaluateVerifiedBars({ dataset, nowMs });
  return {
    dataset,
    hourlyBars,
    fourHourBars,
    hourlyStatus: evaluated.hourlyStatus,
    fourHourStatus: evaluated.fourHourStatus,
    decisions: evaluated.decisions,
    hourlyCloseMs: evaluated.hourlyClose === null ? null : Date.parse(evaluated.hourlyClose),
    fourHourCloseMs: evaluated.fourHourClose === null ? null : Date.parse(evaluated.fourHourClose),
  };
}

export function sealFixtureBars(
  hourly: readonly LiveCandle[],
  fourHour: readonly LiveCandle[],
  ingestedAtMs: number,
  lineage: DatasetLineage = "fixture",
): CandleDataset {
  const dataset = sealObservedDataset({
    lineage,
    instrument: "EURUSD",
    hourly,
    fourHour,
    ingestedAtMs,
    ingestionRunId: null,
  });
  if (dataset === null) {
    throw new Error("fixture seal failed");
  }
  return dataset;
}

export function baseUnitsForLots(lots: number): string {
  return String(Math.round(lots * 1_000) * 100);
}

/** Raw preview evidence. The readiness function recomputes validity from these fields. */
export function readinessEvidence(
  accountFingerprint: string,
  nowMs: number,
  lots: number,
  mutate?: (capture: ManualPreviewCapture, plan: ReadinessPreviewPlan) => void,
): Pick<SignalReadinessInput, "previewCapture" | "previewPlan"> {
  const amount = baseUnitsForLots(lots);
  const capture: ManualPreviewCapture = {
    instrument: "EURUSD",
    accountIdentity: accountFingerprint,
    accountType: "DEMO",
    accountCurrency: "CHF",
    displayedAmount: amount,
    amountUnit: "base_units",
    normalRequiredMarginChf: 9,
    weekendRequiredMarginChf: 18,
    captureTimestampMs: nowMs - 1_000,
    eurusdBid: 1.0998,
    eurusdAsk: 1.1,
    eurusdQuoteTimestampMs: nowMs - 1_000,
    usdchfBid: 0.8998,
    usdchfAsk: 0.9,
    usdchfQuoteTimestampMs: nowMs - 1_000,
    marginScenario: "normal",
    sourceClassification: "TIMESTAMPED_BROKER_UI",
    previewIdentity: null,
    verificationStatus: "matched_to_quote",
  };
  const plan: ReadinessPreviewPlan = {
    displayedAmount: amount,
    marginScenario: "normal",
    eurusdBid: capture.eurusdBid,
    eurusdAsk: capture.eurusdAsk,
    usdchfBid: capture.usdchfBid,
    usdchfAsk: capture.usdchfAsk,
    planPreviewIdentity: null,
  };
  mutate?.(capture, plan);
  if (capture.previewIdentity === null) {
    capture.previewIdentity = computePreviewIdentity(capture);
  }
  if (plan.planPreviewIdentity === null) {
    plan.planPreviewIdentity = capture.previewIdentity;
  }
  return { previewCapture: capture, previewPlan: plan };
}
