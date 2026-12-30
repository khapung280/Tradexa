import type { StockFeedId, StockProviderId } from "../types/market.js";
import type { StockSetupType } from "../scanner/types.js";
import type { StockTradePlan } from "../exit/types.js";

export const STOCK_TIMEMACHINE_VERSION = "tradexa-stock-timemachine-v1";
export const STOCK_TIMEMACHINE_MIN_SESSIONS = 20;
export const STOCK_TIMEMACHINE_MIN_TRADES = 20;
export const STOCK_TIMEMACHINE_DEFAULT_REPLAYS = 10_000;
export const STOCK_TIMEMACHINE_DEFAULT_SEED = 19;

export type StockEvidenceState =
  | "INSUFFICIENT_DATA"
  | "INSUFFICIENT_EVIDENCE"
  | "NEGATIVE_HISTORICAL_RESULT"
  | "MIXED_HISTORICAL_RESULT"
  | "POSITIVE_HISTORICAL_RESULT";

export type StockTimeMachineConfig = {
  readonly seed: number;
  readonly monteCarloReplays: number;
  readonly minSessions: number;
  readonly minTrades: number;
  readonly inSampleFraction: number;
  readonly higherSlippagePerShare: number;
  readonly modeledSpread: number;
  readonly walkForwardBlocks: number;
};

export type StockFillResolution = "next_5m_open" | "next_session_5m_open" | "next_daily_open_lower_resolution";

export type StockHistoricalExitReason = "stop" | "target" | "time" | "unfilled";

export type StockHistoricalTrade = {
  readonly tradeId: string;
  readonly signalId: string;
  readonly symbol: "TSLA";
  readonly setupType: StockSetupType;
  readonly triggerCandleTimestampUtc: string;
  readonly planId: string;
  readonly plannedEntry: number;
  readonly stopLoss: number;
  readonly takeProfit: number;
  readonly targetR: number;
  readonly fillStatus: "filled" | "unfilled";
  readonly fillResolution: StockFillResolution | null;
  readonly fillTimestampUtc: string | null;
  readonly fillPrice: number | null;
  readonly exitReason: StockHistoricalExitReason;
  readonly exitTimestampUtc: string | null;
  readonly exitPrice: number | null;
  readonly rMultiple: number | null;
  readonly netRAfterCosts: number | null;
  readonly mfe: number | null;
  readonly mae: number | null;
  readonly holdingMs: number | null;
  readonly ambiguousSameCandle: boolean;
  readonly gapThroughStop: boolean;
  readonly costAssumption: string;
  readonly sourceCandleTimestamps: readonly string[];
  readonly note: string;
};

export type StockSetupMetrics = {
  readonly setupType: StockSetupType | "combined";
  readonly detections: number;
  readonly confirmedTriggers: number;
  readonly filledTrades: number;
  readonly unfilledOpportunities: number;
  readonly stopFirst: number;
  readonly targetFirst: number;
  readonly timeExits: number;
  readonly winRate: number | null;
  readonly averageWinningR: number | null;
  readonly averageLosingR: number | null;
  readonly expectancyR: number | null;
  readonly profitFactor: number | null;
  readonly netRAfterCosts: number | null;
  readonly maxDrawdownR: number | null;
  readonly maxConsecutiveLosses: number;
  readonly averageHoldingMs: number | null;
  readonly averageMfe: number | null;
  readonly averageMae: number | null;
  readonly sampleSize: number;
};

export type StockMonteCarloResult = {
  readonly status: "COMPLETED" | "INSUFFICIENT_DATA";
  readonly seed: number;
  readonly replays: number;
  readonly sourceWindow: string;
  readonly eligibleSessions: number;
  readonly eligibleTrades: number;
  readonly expectancyP05: number | null;
  readonly expectancyMedian: number | null;
  readonly expectancyP95: number | null;
  readonly maxDrawdownP05: number | null;
  readonly maxDrawdownMedian: number | null;
  readonly maxDrawdownP95: number | null;
  readonly losingStreakP05: number | null;
  readonly losingStreakMedian: number | null;
  readonly losingStreakP95: number | null;
  readonly note: string;
};

export type StockWalkForwardBlock = {
  readonly blockId: string;
  readonly startUtc: string;
  readonly endUtc: string;
  readonly tradeCount: number;
  readonly expectancyR: number | null;
};

export type StockOutOfSampleResult = {
  readonly inSampleTrades: number;
  readonly outOfSampleTrades: number;
  readonly inSampleExpectancyR: number | null;
  readonly outOfSampleExpectancyR: number | null;
  readonly walkForward: readonly StockWalkForwardBlock[];
  readonly winRateInterval: { readonly low: number; readonly high: number } | null;
  readonly expectancyInterval: { readonly low: number; readonly high: number } | null;
  readonly status: "COMPLETED" | "INSUFFICIENT_EVIDENCE";
};

export type StockCostScenarioResult = {
  readonly name: "base" | "higher_slippage" | "wider_modeled_spread";
  readonly slippagePerShare: number;
  readonly modeledSpread: number;
  readonly spreadObserved: false;
  readonly expectancyR: number | null;
  readonly netRAfterCosts: number | null;
};

export type StockHistoryInventory = {
  readonly databasePresent: boolean;
  readonly symbol: "TSLA";
  readonly feed: StockFeedId | null;
  readonly provider: StockProviderId | null;
  readonly candles1m: number;
  readonly candles5m: number;
  readonly candles1d: number;
  readonly range1m: { readonly startUtc: string; readonly endUtc: string } | null;
  readonly range5m: { readonly startUtc: string; readonly endUtc: string } | null;
  readonly range1d: { readonly startUtc: string; readonly endUtc: string } | null;
  readonly missing5mIntervals: number;
  readonly incompleteSessions: readonly string[];
  readonly iexCoverage: string;
  readonly newsItems: number;
  readonly volumeScopeNote: string;
  readonly sufficientForRealEvaluation: boolean;
  readonly status: "INSUFFICIENT_DATA" | "AVAILABLE";
};

export type StockTimeMachineReport = {
  readonly runId: string;
  readonly symbol: "TSLA";
  readonly setupType: StockSetupType | "combined";
  readonly evidence: StockEvidenceState;
  readonly plan: StockTradePlan | null;
  readonly metrics: StockSetupMetrics;
  readonly trades: readonly StockHistoricalTrade[];
  readonly monteCarlo: StockMonteCarloResult;
  readonly outOfSample: StockOutOfSampleResult;
  readonly costScenarios: readonly StockCostScenarioResult[];
  readonly conclusionsChangeAcrossCosts: boolean;
  readonly provider: StockProviderId;
  readonly feed: StockFeedId;
  readonly sourceStartUtc: string | null;
  readonly sourceEndUtc: string | null;
  readonly limitations: readonly string[];
  readonly methodologyVersion: string;
  readonly note: string;
  readonly orderAuthorized: false;
};

export type StockTimeMachineRun = {
  readonly runId: string;
  readonly startedAtUtc: string;
  readonly inventory: StockHistoryInventory;
  readonly reports: readonly StockTimeMachineReport[];
  readonly fixtureLabeled: boolean;
  readonly orderAuthorized: false;
};
