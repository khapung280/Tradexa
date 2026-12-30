import type { TraderScannerCondition } from "./types.js";

export type TraderScannerScore = {
  readonly setupScore: number;
  readonly conditionsSatisfied: readonly string[];
  readonly conditionsMissing: readonly string[];
};

/** Transparent heuristic score. This is not a probability of profit. */
export function scoreTraderScannerConditions(
  conditions: readonly TraderScannerCondition[],
  satisfiedIds: ReadonlySet<string>,
): TraderScannerScore {
  const total = conditions.reduce((sum, item) => sum + item.weight, 0);
  const earned = conditions.reduce((sum, item) => sum + (satisfiedIds.has(item.id) ? item.weight : 0), 0);
  const setupScore = total <= 0 ? 0 : Math.round((earned / total) * 100);
  return {
    setupScore,
    conditionsSatisfied: conditions.filter((item) => satisfiedIds.has(item.id)).map((item) => item.label),
    conditionsMissing: conditions.filter((item) => !satisfiedIds.has(item.id)).map((item) => item.label),
  };
}
