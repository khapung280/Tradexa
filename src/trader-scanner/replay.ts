import { DEFAULT_TRADER_SCANNER_RULES, type TraderScannerRules } from "./config.js";
import { evaluateTraderScannerStrategies, type TraderScannerStrategyEvaluation } from "./evaluate.js";
import type {
  TraderScannerCandle,
  TraderScannerExchange,
  TraderScannerProviderId,
  TraderScannerSetupType,
} from "./types.js";

export const TRADER_SCANNER_REPLAY_FOLLOWTHROUGH_BARS = 5;

export type TraderScannerReplayOutcome =
  | "continued"
  | "invalidated"
  | "unconfirmed"
  | "insufficient_followthrough";

export type TraderScannerReplayDetection = {
  readonly symbol: string;
  readonly exchange: TraderScannerExchange;
  readonly setupType: TraderScannerSetupType;
  readonly detectionTimestampUtc: string;
  readonly evaluation: TraderScannerStrategyEvaluation;
  readonly followthroughBars: number;
  readonly outcome: TraderScannerReplayOutcome;
  readonly outcomeNote: string;
};

export type TraderScannerReplayResult = {
  readonly symbol: string;
  readonly exchange: TraderScannerExchange;
  readonly provider: TraderScannerProviderId;
  readonly feed: string | null;
  readonly completedBars: number;
  readonly evaluatedCloses: number;
  readonly detections: readonly TraderScannerReplayDetection[];
  readonly lookAheadUsed: false;
};

/**
 * Chronological replay of completed candles. Detection at index i uses only
 * candles[0..i]. Later bars are used only for a separate outcome label.
 */
export function replayTraderScannerHistory(input: {
  readonly symbol: string;
  readonly exchange: TraderScannerExchange;
  readonly candles: readonly TraderScannerCandle[];
  readonly provider: TraderScannerProviderId;
  readonly feed: string | null;
  readonly rules?: TraderScannerRules;
}): TraderScannerReplayResult {
  const rules = input.rules ?? DEFAULT_TRADER_SCANNER_RULES;
  const detections: TraderScannerReplayDetection[] = [];
  let evaluatedCloses = 0;
  for (let index = rules.minDailyBars - 1; index < input.candles.length; index += 1) {
    const prefix = input.candles.slice(0, index + 1);
    const latest = prefix[prefix.length - 1];
    if (latest === undefined || latest.completion !== "complete") continue;
    evaluatedCloses += 1;
    const evaluations = evaluateTraderScannerStrategies(prefix, rules);
    for (const evaluation of evaluations) {
      if (!evaluation.matched) continue;
      detections.push({
        symbol: input.symbol,
        exchange: input.exchange,
        setupType: evaluation.setupType,
        detectionTimestampUtc: latest.timestampUtc,
        evaluation,
        ...classifyFollowthrough(input.candles, index, evaluation),
      });
    }
  }
  return {
    symbol: input.symbol,
    exchange: input.exchange,
    provider: input.provider,
    feed: input.feed,
    completedBars: input.candles.length,
    evaluatedCloses,
    detections,
    lookAheadUsed: false,
  };
}

function classifyFollowthrough(
  candles: readonly TraderScannerCandle[],
  detectionIndex: number,
  evaluation: TraderScannerStrategyEvaluation,
): { readonly followthroughBars: number; readonly outcome: TraderScannerReplayOutcome; readonly outcomeNote: string } {
  const future = candles.slice(detectionIndex + 1, detectionIndex + 1 + TRADER_SCANNER_REPLAY_FOLLOWTHROUGH_BARS);
  if (future.length < TRADER_SCANNER_REPLAY_FOLLOWTHROUGH_BARS) {
    return {
      followthroughBars: future.length,
      outcome: "insufficient_followthrough",
      outcomeNote: "Fewer than 5 later completed candles were available. The outcome was left unconfirmed.",
    };
  }
  const last = future[future.length - 1];
  const detectionPrice = evaluation.detectionPrice;
  const invalidation = evaluation.invalidationLevel;
  if (last === undefined || detectionPrice === null || invalidation === null) {
    return {
      followthroughBars: future.length,
      outcome: "unconfirmed",
      outcomeNote: "Follow-through could not be classified from the available completed candles.",
    };
  }
  if (evaluation.direction === "bearish") {
    if (future.some((candle) => candle.high > invalidation) || last.close > invalidation) {
      return {
        followthroughBars: future.length,
        outcome: "invalidated",
        outcomeNote: "A later completed candle traded through the recorded invalidation level.",
      };
    }
    if (last.close < detectionPrice) {
      return {
        followthroughBars: future.length,
        outcome: "continued",
        outcomeNote: "The close 5 completed candles later was below the detection close and invalidation was not traded.",
      };
    }
    return {
      followthroughBars: future.length,
      outcome: "unconfirmed",
      outcomeNote: "Later completed candles neither continued nor invalidated the recorded setup.",
    };
  }
  if (future.some((candle) => candle.low < invalidation) || last.close < invalidation) {
    return {
      followthroughBars: future.length,
      outcome: "invalidated",
      outcomeNote: "A later completed candle traded through the recorded invalidation level.",
    };
  }
  if (last.close > detectionPrice) {
    return {
      followthroughBars: future.length,
      outcome: "continued",
      outcomeNote: "The close 5 completed candles later was above the detection close and invalidation was not traded.",
    };
  }
  return {
    followthroughBars: future.length,
    outcome: "unconfirmed",
    outcomeNote: "Later completed candles neither continued nor invalidated the recorded setup.",
  };
}
