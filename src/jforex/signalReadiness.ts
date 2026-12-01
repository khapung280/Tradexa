import { DEFAULT_LIVE_MAX_AGE_MS } from "../decision/freshness.js";
import { QUOTE_MAX_AGE_MS } from "./conversion.js";
import { openAdapterDatasetForReadiness, type CandleDataset } from "./candleProvenance.js";
import { accountObservationIsFresh, DEFAULT_EQUITY_MAX_AGE_MS } from "./demoProtocol.js";
import { inspectHistoricalWarmup } from "./historicalWarmup.js";
import { joinWithCompatibilityGate } from "./historicalLiveCompatibility.js";
import {
  classifyStrategyDecisions,
  evaluateClosedCandleStrategies,
  evaluateVerifiedBars,
  type CandleSeriesStatus,
  type StrategyVerdict,
} from "./liveCandles.js";
import { assessManualPreview, type ManualPreviewCapture } from "./manualPreviewCapture.js";
import { openProductionObservation, type ProductionCustody } from "./productionCustody.js";

export const READINESS_STATES = [
  "STANDBY_NO_VALID_SIGNAL",
  "SIGNAL_CANDIDATE",
  "PREFLIGHT_BLOCKED",
  "PREVIEW_REQUIRED",
  "READINESS_REVIEW_REQUIRED",
] as const;

export type ReadinessState = (typeof READINESS_STATES)[number];

export const STRATEGY_VERSION = "closed-candle-rules-v1";

export type SignalDecision = {
  timeframe: "H1" | "H4" | string;
  id: string;
  decision: string;
};

export type SignalProvenance = {
  instrument: "EURUSD";
  timeframe: "H1_H4";
  direction: "BUY" | "SELL";
  signalTimestampMs: number;
  candleCloseMs: number;
  hourlyCloseMs: number;
  fourHourCloseMs: number;
  strategyId: string;
  strategyVersion: typeof STRATEGY_VERSION;
  source: "deterministic_closed_candles";
  datasetDigest: string;
  freshCrossover: true;
};

/** Quotes and size the readiness boundary compares with a preview capture. Success flags are not accepted. */
export type ReadinessPreviewPlan = {
  displayedAmount: string;
  marginScenario: "normal" | "weekend";
  eurusdBid: number | null;
  eurusdAsk: number | null;
  usdchfBid: number | null;
  usdchfAsk: number | null;
  planPreviewIdentity: string | null;
};

export type SignalReadinessInput = {
  hourlyStatus: CandleSeriesStatus;
  fourHourStatus: CandleSeriesStatus;
  decisions: readonly SignalDecision[];
  hourlyCloseMs: number | null;
  fourHourCloseMs: number | null;
  nowMs: number;
  /** Verified candle evidence. A provenance string is not an input. */
  dataset: CandleDataset | null;
  formingBarIncluded: boolean;
  geminiRecommended: "BUY" | "SELL" | "WAIT" | null;
  preflightRequested: boolean;
  seenSignalIds: readonly string[];
  accountFingerprint: string | null;
  quoteTimestampMs: number | null;
  quoteFresh: boolean | null;
  bookKnown: boolean | null;
  bookObservedAtMs: number | null;
  previewCapture: ManualPreviewCapture | null;
  previewPlan: ReadinessPreviewPlan | null;
  userDecisionsComplete: boolean;
  riskPercent: number | null;
  positionLots: number | null;
  projectedUtilizationPercent: number | null;
  marginClaimedBrokerConfirmed: boolean;
  quoteSessionId: string | null;
  bookSessionId: string | null;
  /** Private production-session custody. A label or a copied object is not accepted. */
  sessionObservation?: unknown;
  emergencyHaltObserved?: string;
};

export type SignalReadinessResult = {
  state: ReadinessState;
  explanation: string;
  reasonCodes: string[];
  signal: SignalProvenance | null;
  signalId: string | null;
  freshCrossover: boolean;
  preflightAppropriate: boolean;
  preflightPermitted: boolean;
  brokerSessionStarted: false;
  manualPreviewRequested: false;
  tradePlanCreated: false;
  authorizationIssued: false;
  orderAuthorized: false;
  executionAvailable: false;
  manualDemoExecutionEnabled: false;
  liveTradingEnabled: false;
  emergencyHalt: "fail_closed";
  recordsWritten: 0;
  planningMode: "DEMO PLANNING ONLY";
  orderSubmission: "NO ORDER SUBMISSION";
  liveTradingLabel: "LIVE TRADING UNAVAILABLE";
  custodyReport?: {
    demoEngineVerified: boolean;
    processObservedLiveSession: boolean;
    historicalWarmup: "unavailable" | "verified_historical";
    historicalWarmupReason: string;
    cryptographicAttestation: "unavailable";
    brokerSigned: false;
    liveHourlyTimeMs: number | null;
    liveFourHourTimeMs: number | null;
    equityFresh: boolean;
    equitySequence: number | null;
    strategyVerdict: string;
  };
};

const CLOSED = {
  brokerSessionStarted: false,
  manualPreviewRequested: false,
  tradePlanCreated: false,
  authorizationIssued: false,
  orderAuthorized: false,
  executionAvailable: false,
  manualDemoExecutionEnabled: false,
  liveTradingEnabled: false,
  emergencyHalt: "fail_closed",
  recordsWritten: 0,
  planningMode: "DEMO PLANNING ONLY",
  orderSubmission: "NO ORDER SUBMISSION",
  liveTradingLabel: "LIVE TRADING UNAVAILABLE",
} as const;

const EXPLANATIONS: Record<string, string> = {
  no_valid_signal: "The deterministic strategies did not agree on a fresh entry.",
  standing_ema_not_crossover: "A standing EMA alignment is not a fresh crossover.",
  insufficient_data: "The closed-candle series is not valid.",
  strategy_disagreement: "H1 and H4 do not agree on one direction.",
  stale_signal: "The closed candle is older than the live freshness window.",
  forming_bar: "A forming candle cannot create a signal.",
  future_candle: "A candle close after the evaluation clock is rejected.",
  wrong_provenance: "Historical candles are not a live signal.",
  historical_warmup_unavailable: "Verified historical warm-up is not available, so live bars must stand on their own.",
  live_trigger_not_observed: "Historical warm-up cannot create a signal without a new completed live bar.",
  warmup_not_adjacent: "Verified historical warm-up does not meet the new live bar without an unclassified gap.",
  historical_warmup_short: "Verified historical warm-up is shorter than the indicator requirement.",
  equity_not_fresh: "Equity is missing, cached, or older than 10 seconds.",
  usdchf_not_fresh: "USDCHF is missing or older than 15 seconds.",
  halt_not_fail_closed: "Emergency halt is not fail closed.",
  readiness_review_required: "The DEMO planning gates that were observed are ready for review. This is not an order.",
  gemini_cannot_create_signal: "Gemini cannot create or upgrade a signal.",
  preflight_without_valid_signal: "A read-only preflight is not requested without a valid signal.",
  ACCOUNT_ID_UNAVAILABLE: "The account identity fingerprint is missing.",
  expired_quote: "The quote is missing or outside the freshness window.",
  broker_book_unreconciled: "The broker order book has not been reconciled.",
  preview_required: "A matching timestamped preview is still required.",
  user_reported_preview_not_authorization_input: "A user-reported preview is not API-confirmed and cannot match.",
  manual_preview_not_api_confirmed: "A manual preview cannot be labeled broker-API-confirmed.",
  broker_book_stale: "The order-book snapshot is outside the freshness window.",
  broker_book_session_mismatch: "The order book is not from the same session as the quote.",
  user_decisions_incomplete: "Spread, slippage, commission, horizon, and the other user decisions are still missing.",
  risk_above_limit: "Risk is missing or above the 2% demo planning cap.",
  size_above_limit: "Position size is missing or above the 2 lot demo planning cap.",
  utilization_above_policy: "Projected margin utilization is missing or above 25%.",
  estimated_margin_not_broker_confirmed: "An estimate cannot be labeled as broker-confirmed required margin.",
  position_size_mismatch: "The preview amount does not match the position size.",
  contradictory_preview_claim: "A preview cannot be usable while it still carries blockers or a broker-confirmation claim.",
  preview_not_usable: "The preview evidence did not pass validation.",
  candles_not_supplied: "Readiness cannot use a signal unless the closed-candle series is supplied.",
  provenance_unverified: "The candle dataset has no trusted content binding.",
  stale_ingestion: "The candle dataset is older than the live evidence window.",
  forged_signal: "The supplied signal does not match the closed-candle strategy result.",
  duplicate_candle: "A duplicate candle cannot create a signal.",
  out_of_order_candle: "Out-of-order candles cannot create a signal.",
  missing_candle_interval: "A missing candle interval cannot create a signal.",
  missing_bars: "The candle series is empty.",
};

/** Evaluates readiness without opening a broker session, writing a record, or authorizing an order. */
export function evaluateSignalReadiness(input: SignalReadinessInput): SignalReadinessResult {
  const live = openProductionObservation(input.sessionObservation);
  if (live !== null) {
    return evaluateProductionCustody(live, input);
  }
  const reasons: string[] = [];
  if (input.geminiRecommended === "BUY" || input.geminiRecommended === "SELL") {
    reasons.push("gemini_cannot_create_signal");
  }
  if (input.dataset === null) {
    reasons.push("candles_not_supplied");
    return standby(reasons);
  }
  const gated = openAdapterDatasetForReadiness(input.dataset);
  if (gated.dataset === null) {
    reasons.push("provenance_unverified");
    return standby(reasons);
  }
  const verified = gated.dataset;
  if (verified.ingestedAtMs > input.nowMs || input.nowMs - verified.ingestedAtMs > DEFAULT_LIVE_MAX_AGE_MS) {
    reasons.push("stale_ingestion");
    return standby(reasons);
  }
  const evaluated = evaluateVerifiedBars({
    dataset: verified,
    nowMs: input.nowMs,
  });
  if (input.formingBarIncluded || evaluated.hourlyStatus === "forming_bar" || evaluated.fourHourStatus === "forming_bar") {
    reasons.push("forming_bar");
    return standby(reasons);
  }
  if (evaluated.hourlyStatus !== "valid" || evaluated.fourHourStatus !== "valid") {
    reasons.push(seriesReason(evaluated.hourlyStatus), seriesReason(evaluated.fourHourStatus));
    return standby(reasons);
  }
  const hourlyCloseMs = evaluated.hourlyClose === null ? null : Date.parse(evaluated.hourlyClose);
  const fourHourCloseMs = evaluated.fourHourClose === null ? null : Date.parse(evaluated.fourHourClose);
  if (
    input.hourlyStatus !== evaluated.hourlyStatus
    || input.fourHourStatus !== evaluated.fourHourStatus
    || input.hourlyCloseMs !== hourlyCloseMs
    || input.fourHourCloseMs !== fourHourCloseMs
    || !sameDecisions(input.decisions, evaluated.decisions)
  ) {
    reasons.push("forged_signal");
    return standby(reasons);
  }
  const derived = classifyStrategyDecisions(evaluated.hourlyStatus, evaluated.fourHourStatus, evaluated.decisions);
  if (derived !== "BUY CANDIDATE" && derived !== "SELL CANDIDATE") {
    reasons.push(standbyCode(derived, input.decisions));
    if (input.preflightRequested) {
      reasons.push("preflight_without_valid_signal");
    }
    return standby(reasons);
  }
  // verifyCandleDataset rejects DUKASCOPY_LIVE, so this candidate cannot be promoted.
  reasons.push("wrong_provenance");
  if (input.preflightRequested) {
    reasons.push(...preflightBlockers(input), ...previewReasonsFor(input), ...planningBlockers(input));
  }
  return standby(reasons);
}

function evaluateProductionCustody(live: ProductionCustody, input: SignalReadinessInput): SignalReadinessResult {
  const warmup = inspectHistoricalWarmup();
  const reasons: string[] = [];
  if (input.geminiRecommended === "BUY" || input.geminiRecommended === "SELL") {
    reasons.push("gemini_cannot_create_signal");
  }
  const equityFresh = accountObservationIsFresh(
    live.account?.observationSource,
    live.account?.observedAt,
    input.nowMs,
    DEFAULT_EQUITY_MAX_AGE_MS,
    live.account?.equity,
  );
  if (equityFresh !== true) {
    reasons.push("equity_not_fresh");
  }
  if (!freshTick(live.eurusd, input.nowMs)) {
    reasons.push("expired_quote");
  }
  if (!freshTick(live.usdchf, input.nowMs)) {
    reasons.push("usdchf_not_fresh");
  }
  if (live.book === null || live.book.known !== true || live.book.observedAt === null) {
    reasons.push("broker_book_unreconciled");
  } else if (input.nowMs < live.book.observedAt || input.nowMs - live.book.observedAt > QUOTE_MAX_AGE_MS) {
    reasons.push("broker_book_stale");
  }
  if (input.emergencyHaltObserved !== "fail_closed") {
    reasons.push("halt_not_fail_closed");
  }
  // Historical warmup and live DEMO bars are different sources. They merge only behind the
  // compatibility gate, which demands overlapping completed bars with equal OHLC. Matching
  // timestamps alone never open it, so an unproven merge fails closed to live bars only.
  const joined = warmup.available
    ? joinWithCompatibilityGate({
      historical: warmup.verifiedDataset,
      warmupHourly: warmup.hourly,
      warmupFourHour: warmup.fourHour,
      liveHourly: live.hourly,
      liveFourHour: live.fourHour,
    })
    : { hourly: [...live.hourly], fourHour: [...live.fourHour], joined: false, reason: warmup.reason };
  const evaluated = evaluateClosedCandleStrategies({
    hourly: joined.hourly,
    fourHour: joined.fourHour,
    nowMs: input.nowMs,
  });
  const hourlyCandle = live.hourly[live.hourly.length - 1];
  const fourHourCandle = live.fourHour[live.fourHour.length - 1];
  const report = {
    demoEngineVerified: live.demoEngineVerified,
    processObservedLiveSession: true,
    historicalWarmup: warmup.available ? "verified_historical" as const : "unavailable" as const,
    historicalWarmupReason: warmup.available ? joined.reason : warmup.reason,
    cryptographicAttestation: "unavailable" as const,
    brokerSigned: false as const,
    liveHourlyTimeMs: hourlyCandle?.timeMs ?? null,
    liveFourHourTimeMs: fourHourCandle?.timeMs ?? null,
    equityFresh: equityFresh === true,
    equitySequence: live.account?.observationSequence ?? null,
    strategyVerdict: evaluated.hourlyStatus === "valid" && evaluated.fourHourStatus === "valid" ? evaluated.verdict : "NO VALID SIGNAL" as const,
  };
  if (evaluated.hourlyStatus !== "valid" || evaluated.fourHourStatus !== "valid") {
    const warmupCode = warmup.available ? joined.reason : "historical_warmup_unavailable";
    reasons.push(seriesReason(evaluated.hourlyStatus), seriesReason(evaluated.fourHourStatus), joined.joined ? "insufficient_data" : warmupCode);
    return { ...standby(reasons), custodyReport: { ...report, strategyVerdict: "NO VALID SIGNAL" } };
  }
  if (evaluated.verdict !== "BUY CANDIDATE" && evaluated.verdict !== "SELL CANDIDATE") {
    reasons.push(standbyCode(evaluated.verdict, evaluated.decisions));
    return { ...standby(reasons), custodyReport: report };
  }
  reasons.push(...previewReasonsFor(input), ...planningBlockers(input));
  if (reasons.length > 0) {
    return { ...standby(reasons), custodyReport: report };
  }
  const hourlyCloseMs = hourlyCandle === undefined ? input.nowMs : hourlyCandle.timeMs + 3_600_000;
  const fourHourCloseMs = fourHourCandle === undefined ? input.nowMs : fourHourCandle.timeMs + 14_400_000;
  const direction: "BUY" | "SELL" = evaluated.verdict === "BUY CANDIDATE" ? "BUY" : "SELL";
  const signal = {
    instrument: "EURUSD" as const,
    timeframe: "H1_H4" as const,
    direction,
    signalTimestampMs: Math.max(hourlyCloseMs, fourHourCloseMs),
    candleCloseMs: Math.max(hourlyCloseMs, fourHourCloseMs),
    hourlyCloseMs,
    fourHourCloseMs,
    strategyId: evaluated.decisions.filter((item) => item.decision === "buy" || item.decision === "sell").map((item) => item.id).join("+"),
    strategyVersion: "closed-candle-rules-v1" as const,
    source: "deterministic_closed_candles" as const,
    datasetDigest: `process-observed:${hourlyCandle?.timeMs ?? 0}:${fourHourCandle?.timeMs ?? 0}`,
    freshCrossover: true as const,
  };
  return {
    ...blocked("READINESS_REVIEW_REQUIRED", ["readiness_review_required"], signal, `${signal.datasetDigest}:${direction}`, false),
    custodyReport: report,
  };
}

function freshTick(tick: { timestamp: number } | null, nowMs: number): boolean {
  return tick !== null && nowMs >= tick.timestamp && nowMs - tick.timestamp <= QUOTE_MAX_AGE_MS && tick.timestamp - nowMs <= 2_000;
}

function standby(reasonCodes: string[]): SignalReadinessResult {
  return blocked("STANDBY_NO_VALID_SIGNAL", reasonCodes, null, null, false);
}

function blocked(
  state: ReadinessState,
  reasonCodes: string[],
  signal: SignalProvenance | null,
  signalId: string | null,
  preflightPermitted: boolean,
): SignalReadinessResult {
  const unique = [...new Set(reasonCodes)];
  return {
    ...CLOSED,
    state,
    explanation: unique.map((code) => EXPLANATIONS[code] ?? code).join(" "),
    reasonCodes: unique,
    signal,
    signalId,
    freshCrossover: signal !== null && state !== "STANDBY_NO_VALID_SIGNAL" && !unique.includes("duplicate_signal"),
    preflightAppropriate: state === "SIGNAL_CANDIDATE",
    preflightPermitted,
  };
}

function sameDecisions(
  supplied: readonly SignalDecision[],
  evaluated: readonly { timeframe: "H1" | "H4"; id: string; decision: string }[],
): boolean {
  if (supplied.length !== evaluated.length) {
    return false;
  }
  return supplied.every((item, index) => {
    const other = evaluated[index];
    return other !== undefined
      && item.timeframe === other.timeframe
      && item.id === other.id
      && item.decision === other.decision;
  });
}

function seriesReason(status: CandleSeriesStatus): string {
  switch (status) {
    case "forming_bar":
      return "forming_bar";
    case "stale":
      return "stale_signal";
    case "duplicate":
      return "duplicate_candle";
    case "out_of_order":
      return "out_of_order_candle";
    case "excessive_gap":
      return "missing_candle_interval";
    case "wrong_provenance":
      return "wrong_provenance";
    case "future_timestamp":
      return "future_candle";
    case "missing_bars":
      return "missing_bars";
    default:
      return "insufficient_data";
  }
}

function standbyCode(verdict: StrategyVerdict, decisions: readonly SignalDecision[]): string {
  if (verdict === "INSUFFICIENT DATA") {
    return "insufficient_data";
  }
  if (verdict === "STRATEGY DISAGREEMENT") {
    return "strategy_disagreement";
  }
  const entries = decisions.filter((item) => item.decision === "buy" || item.decision === "sell");
  if (entries.length > 0 && entries.every((item) => item.id === "EMA_TREND")) {
    return "standing_ema_not_crossover";
  }
  return "no_valid_signal";
}

function previewReasonsFor(input: SignalReadinessInput): string[] {
  if (input.previewCapture === null || input.previewPlan === null) {
    return ["preview_required"];
  }
  return validatedPreviewBlockers(input.previewCapture, input.previewPlan, input);
}

function preflightBlockers(input: SignalReadinessInput): string[] {
  const reasons: string[] = [];
  if (input.accountFingerprint === null || !/^[0-9a-f]{64}$/.test(input.accountFingerprint)) {
    reasons.push("ACCOUNT_ID_UNAVAILABLE");
  }
  if (input.quoteFresh !== true || input.quoteTimestampMs === null || input.nowMs - input.quoteTimestampMs > QUOTE_MAX_AGE_MS || input.quoteTimestampMs > input.nowMs) {
    reasons.push("expired_quote");
  }
  if (input.bookKnown !== true || input.bookObservedAtMs === null) {
    reasons.push("broker_book_unreconciled");
  } else if (
    input.bookObservedAtMs > input.nowMs
    || input.nowMs - input.bookObservedAtMs > QUOTE_MAX_AGE_MS
  ) {
    reasons.push("broker_book_stale");
  }
  if (
    input.quoteSessionId === null
    || input.bookSessionId === null
    || input.quoteSessionId.length === 0
    || input.quoteSessionId !== input.bookSessionId
  ) {
    reasons.push("broker_book_session_mismatch");
  }
  return reasons;
}

function validatedPreviewBlockers(
  capture: ManualPreviewCapture,
  plan: ReadinessPreviewPlan,
  input: SignalReadinessInput,
): string[] {
  const assessed = assessManualPreview(capture, {
    instrument: "EURUSD",
    accountIdentity: input.accountFingerprint,
    accountType: "DEMO",
    accountCurrency: "CHF",
    displayedAmount: plan.displayedAmount,
    amountUnit: "base_units",
    marginScenario: plan.marginScenario,
    eurusdBid: plan.eurusdBid,
    eurusdAsk: plan.eurusdAsk,
    usdchfBid: plan.usdchfBid,
    usdchfAsk: plan.usdchfAsk,
    nowMs: input.nowMs,
    planPreviewIdentity: plan.planPreviewIdentity,
  });
  const reasons = [...assessed.blockers];
  const claimed = capture as ManualPreviewCapture & {
    usableForCurrentPreflight?: unknown;
    brokerApiConfirmed?: unknown;
    blockers?: unknown;
  };
  const claimedBlockers = Array.isArray(claimed.blockers)
    ? claimed.blockers.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  if (claimed.brokerApiConfirmed === true || capture.sourceClassification === "BROKER_API_CONFIRMED") {
    reasons.push("manual_preview_not_api_confirmed");
  }
  if (claimedBlockers.length > 0) {
    reasons.push(...claimedBlockers);
  }
  if (claimed.usableForCurrentPreflight === true && (claimed.brokerApiConfirmed === true || claimedBlockers.length > 0)) {
    reasons.push("contradictory_preview_claim");
  }
  if (!assessed.usableForCurrentPreflight && reasons.length === 0) {
    reasons.push("preview_not_usable");
  }
  const units = baseUnitsForLots(input.positionLots);
  if (units === null || plan.displayedAmount !== units || capture.displayedAmount !== units) {
    reasons.push("position_size_mismatch");
  }
  return reasons;
}

function baseUnitsForLots(lots: number | null): string | null {
  if (lots === null || !Number.isFinite(lots) || lots <= 0 || lots > 2) {
    return null;
  }
  const milliLots = Math.round(lots * 1_000);
  if (Math.abs(lots * 1_000 - milliLots) > 1e-6 || milliLots <= 0 || milliLots > 2_000) {
    return null;
  }
  return String(milliLots * 100);
}

function planningBlockers(input: SignalReadinessInput): string[] {
  const reasons: string[] = [];
  if (input.userDecisionsComplete !== true) {
    reasons.push("user_decisions_incomplete");
  }
  if (input.riskPercent === null || !Number.isFinite(input.riskPercent) || input.riskPercent <= 0 || input.riskPercent > 2) {
    reasons.push("risk_above_limit");
  }
  if (input.positionLots === null || !Number.isFinite(input.positionLots) || input.positionLots <= 0 || input.positionLots > 2) {
    reasons.push("size_above_limit");
  }
  if (
    input.projectedUtilizationPercent === null
    || !Number.isFinite(input.projectedUtilizationPercent)
    || input.projectedUtilizationPercent < 0
    || input.projectedUtilizationPercent > 25
  ) {
    reasons.push("utilization_above_policy");
  }
  if (input.marginClaimedBrokerConfirmed) {
    reasons.push("estimated_margin_not_broker_confirmed");
  }
  return reasons;
}
