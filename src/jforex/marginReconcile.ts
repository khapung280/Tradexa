export type MarginComparison = {
  brokerVerified: false;
  comparison: "not_compared" | "preview_timestamp_missing" | "numeric_only";
  normalDifferenceChf: number | null;
  weekendDifferenceChf: number | null;
  estimatedNormalRoundedChf: number | null;
  estimatedWeekendRoundedChf: number | null;
};

/**
 * Subtracts a desktop preview from an estimate.
 * A missing preview time means the numbers are not contemporaneous.
 * The result is never broker-verified, including when the rounded francs match.
 */
export function compareEstimateToPreview(input: {
  estimatedNormalMarginChf: number | null;
  estimatedWeekendMarginChf: number | null;
  displayedNormalMarginChf: number | null;
  displayedWeekendMarginChf: number | null;
  previewTimestamp: number | null;
}): MarginComparison {
  const comparable = finite(input.estimatedNormalMarginChf)
    && finite(input.estimatedWeekendMarginChf)
    && finite(input.displayedNormalMarginChf)
    && finite(input.displayedWeekendMarginChf);
  if (!comparable) {
    return empty("not_compared");
  }
  return {
    brokerVerified: false,
    comparison: input.previewTimestamp === null ? "preview_timestamp_missing" : "numeric_only",
    normalDifferenceChf: input.estimatedNormalMarginChf! - input.displayedNormalMarginChf!,
    weekendDifferenceChf: input.estimatedWeekendMarginChf! - input.displayedWeekendMarginChf!,
    estimatedNormalRoundedChf: Math.round(input.estimatedNormalMarginChf!),
    estimatedWeekendRoundedChf: Math.round(input.estimatedWeekendMarginChf!),
  };
}

function finite(value: number | null): value is number {
  return value !== null && Number.isFinite(value);
}

function empty(comparison: "not_compared"): MarginComparison {
  return {
    brokerVerified: false,
    comparison,
    normalDifferenceChf: null,
    weekendDifferenceChf: null,
    estimatedNormalRoundedChf: null,
    estimatedWeekendRoundedChf: null,
  };
}
