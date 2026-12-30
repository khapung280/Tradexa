import { DEFAULT_TRADER_SCANNER_RULES, type TraderScannerRules } from "./config.js";
import { evaluateTraderScannerStrategies, type TraderScannerStrategyEvaluation } from "./evaluate.js";
import type { TraderScannerCandle, TraderScannerSetupType } from "./types.js";

/**
 * Isolated Phase 35 experiment. These confirmation filters are not production
 * rules and are not mixed into production scan results.
 */
export const EXPERIMENTAL_TRADER_SCANNER_CONFIG = {
  id: "phase35_flag_continuation_required",
  status: "isolated_not_promoted",
  productionPromoted: false,
  flagRequireContinuation: true,
  bounceRequireVolumeConfirmation: false,
  productionRulesUnchanged: true,
  note: "Experimental results require flag continuation. Production detectors still score continuation without requiring it. Bounce volume remains optional.",
} as const;

export type ExperimentalTraderScannerEvaluation = TraderScannerStrategyEvaluation & {
  readonly experimental: true;
  readonly baselineMatched: boolean;
};

export function evaluateExperimentalTraderScannerStrategies(
  candles: readonly TraderScannerCandle[],
  rules: TraderScannerRules = DEFAULT_TRADER_SCANNER_RULES,
): readonly ExperimentalTraderScannerEvaluation[] {
  return evaluateTraderScannerStrategies(candles, rules).map((evaluation) => applyExperimentalFilter(evaluation));
}

export function applyExperimentalFilter(
  evaluation: TraderScannerStrategyEvaluation,
): ExperimentalTraderScannerEvaluation {
  if (!evaluation.matched) {
    return { ...evaluation, experimental: true, baselineMatched: false };
  }
  if (
    EXPERIMENTAL_TRADER_SCANNER_CONFIG.flagRequireContinuation
    && isFlag(evaluation.setupType)
    && evaluation.conditionsMissing.some((label) => label.includes("breaks the flag"))
  ) {
    return {
      ...evaluation,
      matched: false,
      rejectionReason: "continuation_unconfirmed",
      experimental: true,
      baselineMatched: true,
    };
  }
  if (
    EXPERIMENTAL_TRADER_SCANNER_CONFIG.bounceRequireVolumeConfirmation
    && evaluation.setupType === "oversold_bounce"
    && evaluation.conditionsMissing.some((label) => label.includes("recent average"))
  ) {
    return {
      ...evaluation,
      matched: false,
      rejectionReason: "volume_unconfirmed",
      experimental: true,
      baselineMatched: true,
    };
  }
  return { ...evaluation, experimental: true, baselineMatched: true };
}

function isFlag(setupType: TraderScannerSetupType): boolean {
  return setupType === "bull_flag" || setupType === "bear_flag";
}
