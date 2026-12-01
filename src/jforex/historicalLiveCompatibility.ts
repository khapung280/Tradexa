import { verifyCandleDataset, type CandleDataset } from "./candleProvenance.js";
import { candleValueIssue, type LiveCandle } from "./liveCandles.js";
import { joinHistoricalWarmup } from "./historicalWarmup.js";

/**
 * Compatibility gate between DUKASCOPY_HISTORICAL candles and process-observed DEMO live bars.
 *
 * Known semantics of the two sources:
 * - Historical H1/H4 bars are aggregated in this repository from verified Dukascopy M1 BID
 *   files (open of first minute, max high, min low, close of last minute, summed volume).
 * - Live H1/H4 bars are BID bars delivered by IStrategy.onBar in a DEMO session and carry
 *   the broker's own aggregation. They are process custody, not broker-signed.
 * - Equal open timestamps alone prove nothing about price continuity. The feeds can only be
 *   treated as one continuous series after completed bars from BOTH sources at the SAME open
 *   timestamps have matching OHLC values.
 * - Volume semantics are NOT verified to match (summed M1 volume versus the SDK bar volume),
 *   so volume is excluded from the equality check and `volumeSemanticsVerified` stays false.
 *
 * Until an overlap proves compatibility, the continuity gate stays closed and the datasets
 * must not be merged as verified continuous data.
 */
export const COMPATIBILITY_REQUIRED_EVIDENCE = Object.freeze([
  "completed H1 and H4 live DEMO bars whose open timestamps fall inside the verified historical coverage",
  "equal open, high, low and close at every overlapping open timestamp (BID side on both feeds)",
  "at least 3 overlapping completed bars per timeframe from the same authenticated DEMO session",
  "a separate decision about volume semantics, which this gate does not verify",
] as const);

export const DEFAULT_MINIMUM_OVERLAP = 3;

export type CompatibilityVerdict =
  | "COMPATIBLE_OVERLAP_VERIFIED"
  | "INCOMPATIBLE_OHLC_MISMATCH"
  | "UNVERIFIED_NO_OVERLAP"
  | "UNVERIFIED_INPUT";

export type CompatibilityMismatch = {
  timeframe: "H1" | "H4";
  timeMs: number;
  field: "open" | "high" | "low" | "close";
  historical: number;
  live: number;
};

export type CompatibilityAssessment = {
  verdict: CompatibilityVerdict;
  /** True only for COMPATIBLE_OVERLAP_VERIFIED. Everything else keeps the gate closed. */
  continuityGateOpen: boolean;
  reason: string;
  overlapHourly: number;
  overlapFourHour: number;
  mismatches: CompatibilityMismatch[];
  volumeSemanticsVerified: false;
  requiredEvidence: readonly string[];
};

export function assessHistoricalLiveCompatibility(input: {
  historical: unknown;
  liveHourly: readonly LiveCandle[];
  liveFourHour: readonly LiveCandle[];
  minimumOverlapPerTimeframe?: number;
}): CompatibilityAssessment {
  const minimum = input.minimumOverlapPerTimeframe ?? DEFAULT_MINIMUM_OVERLAP;
  const historical = verifyCandleDataset(input.historical);
  if (historical === null || historical.classification !== "DUKASCOPY_HISTORICAL" || historical.lineage !== "historical_file") {
    return closed("UNVERIFIED_INPUT", "historical_dataset_not_verified", 0, 0, []);
  }
  for (const candle of [...input.liveHourly, ...input.liveFourHour]) {
    if (candleValueIssue(candle) !== "ok") {
      return closed("UNVERIFIED_INPUT", "live_candle_invalid", 0, 0, []);
    }
  }
  const hourly = compareOverlap("H1", historical.hourly, input.liveHourly);
  const fourHour = compareOverlap("H4", historical.fourHour, input.liveFourHour);
  const mismatches = [...hourly.mismatches, ...fourHour.mismatches];
  if (mismatches.length > 0) {
    return closed(
      "INCOMPATIBLE_OHLC_MISMATCH",
      "overlapping_bars_disagree_on_ohlc",
      hourly.overlap,
      fourHour.overlap,
      mismatches,
    );
  }
  if (hourly.overlap < minimum || fourHour.overlap < minimum) {
    return closed(
      "UNVERIFIED_NO_OVERLAP",
      `overlap_below_minimum:h1=${hourly.overlap}:h4=${fourHour.overlap}:required=${minimum}`,
      hourly.overlap,
      fourHour.overlap,
      [],
    );
  }
  return {
    verdict: "COMPATIBLE_OVERLAP_VERIFIED",
    continuityGateOpen: true,
    reason: "overlapping_completed_bars_match_on_ohlc",
    overlapHourly: hourly.overlap,
    overlapFourHour: fourHour.overlap,
    mismatches: [],
    volumeSemanticsVerified: false,
    requiredEvidence: COMPATIBILITY_REQUIRED_EVIDENCE,
  };
}

/**
 * The only approved historical-to-live merge. Without a COMPATIBLE assessment the gate
 * stays closed and the caller receives the live bars alone, never a merged series.
 * This wraps joinHistoricalWarmup; it does not relax any of its adjacency checks.
 */
export function joinWithCompatibilityGate(input: {
  historical: unknown;
  warmupHourly: readonly LiveCandle[];
  warmupFourHour: readonly LiveCandle[];
  liveHourly: readonly LiveCandle[];
  liveFourHour: readonly LiveCandle[];
  minimumOverlapPerTimeframe?: number;
}): {
  hourly: LiveCandle[];
  fourHour: LiveCandle[];
  joined: boolean;
  reason: string;
  compatibility: CompatibilityAssessment;
} {
  const assessmentInput: Parameters<typeof assessHistoricalLiveCompatibility>[0] = {
    historical: input.historical,
    liveHourly: input.liveHourly,
    liveFourHour: input.liveFourHour,
  };
  if (input.minimumOverlapPerTimeframe !== undefined) {
    assessmentInput.minimumOverlapPerTimeframe = input.minimumOverlapPerTimeframe;
  }
  const compatibility = assessHistoricalLiveCompatibility(assessmentInput);
  if (!compatibility.continuityGateOpen) {
    return {
      hourly: [...input.liveHourly],
      fourHour: [...input.liveFourHour],
      joined: false,
      reason: `continuity_gate_closed:${compatibility.verdict}`,
      compatibility,
    };
  }
  const joined = joinHistoricalWarmup(input.warmupHourly, input.warmupFourHour, input.liveHourly, input.liveFourHour);
  return { ...joined, compatibility };
}

function compareOverlap(
  timeframe: "H1" | "H4",
  historical: readonly LiveCandle[],
  live: readonly LiveCandle[],
): { overlap: number; mismatches: CompatibilityMismatch[] } {
  const byOpen = new Map<number, LiveCandle>();
  for (const candle of historical) {
    byOpen.set(candle.timeMs, candle);
  }
  let overlap = 0;
  const mismatches: CompatibilityMismatch[] = [];
  for (const candle of live) {
    const stored = byOpen.get(candle.timeMs);
    if (stored === undefined) {
      continue;
    }
    overlap += 1;
    for (const field of ["open", "high", "low", "close"] as const) {
      if (stored[field] !== candle[field]) {
        mismatches.push({ timeframe, timeMs: candle.timeMs, field, historical: stored[field], live: candle[field] });
      }
    }
  }
  return { overlap, mismatches };
}

function closed(
  verdict: Exclude<CompatibilityVerdict, "COMPATIBLE_OVERLAP_VERIFIED">,
  reason: string,
  overlapHourly: number,
  overlapFourHour: number,
  mismatches: CompatibilityMismatch[],
): CompatibilityAssessment {
  return {
    verdict,
    continuityGateOpen: false,
    reason,
    overlapHourly,
    overlapFourHour,
    mismatches,
    volumeSemanticsVerified: false,
    requiredEvidence: COMPATIBILITY_REQUIRED_EVIDENCE,
  };
}
