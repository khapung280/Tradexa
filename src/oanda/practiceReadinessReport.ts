import type { EvidenceStatus } from "./candidateEvidence.js";
import type { OandaAggregateDecision, OandaStrategyDecision } from "./decisionAggregate.js";
import type { FreshnessClass } from "./marketIntelligence.js";
import { practiceCandidateRejection } from "./orderReadiness.js";
import { EURUSD_PIP_PRICE } from "../jforex/conversion.js";
import type { PracticeDailyLoss } from "./practicePricing.js";
import { PRACTICE_ORDER_NETWORK_ENABLED } from "./practiceExecution.js";
import type { EurUsdInstrumentMetadata, PracticeAccountSummary } from "./practiceRead.js";
import type { PracticeEnvironmentStatus, PracticeReadinessReaders, PracticeReaderOutcome } from "./practiceReadinessLoad.js";
import {
  buildPracticeReadinessSnapshot,
  type PracticeReadinessQuote,
  type PracticeReadinessSnapshot,
  type PracticeReadinessSnapshotInput,
} from "./practiceReadinessSnapshot.js";
import { assessPracticeSnapshotRisk, type PracticeSnapshotRiskResult } from "./practiceSnapshotRisk.js";
import {
  evaluatePracticeReadinessCalculation,
  type PracticeReadinessCalculation,
  type PracticeStopCandle,
} from "./practiceStopTarget.js";
import type { PracticeTransactionRetrieval } from "./practiceTransactionOrchestrator.js";
import { assessPracticeDailyRealizedLoss, type PracticeTransactionRange } from "./practiceDailyLoss.js";
import type { OandaSignalReport, ReportRow } from "./signalReport.js";

const STRATEGY_IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;

const CLOSED = {
  ordersEnabled: false as const,
  orderAuthorized: false as const,
  executionAvailable: false as const,
  liveTrading: false as const,
  liveTradingEnabled: false as const,
  signalEligible: false as const,
  signalAuthorized: false as const,
  executableOrder: false as const,
  practiceOrderNetworkEnabled: PRACTICE_ORDER_NETWORK_ENABLED,
};

export type PracticeGateStatus = "PASS" | "BLOCKED" | "NOT VERIFIED";
export type PracticeQuoteQuality = "fresh" | "stale" | "missing" | "invalid" | "unavailable";

export type PracticeReadinessReportStatus =
  | "NO_CONFIRMED_SIGNAL"
  | "MARKET_DATA_NOT_READY"
  | "ACCOUNT_DATA_NOT_READY"
  | "RISK_BLOCKED"
  | "AWAITING_MANUAL_REVIEW"
  | "EXECUTION_DISABLED";

export type PracticeReadinessBlocker = {
  readonly section: "strategy" | "account" | "market" | "risk" | "execution";
  readonly code: string;
};

export type PracticeReadinessReport = typeof CLOSED & {
  readonly generatedAtUtc: string;
  readonly status: PracticeReadinessReportStatus;
  readonly overallReadiness: PracticeGateStatus;
  readonly tradeReady: false;
  readonly blockers: readonly PracticeReadinessBlocker[];
  readonly remainingBlockers: readonly string[];
  readonly environment: PracticeEnvironmentStatus;
  readonly readers: PracticeReadinessReaders;
  readonly components: {
    readonly marketData: PracticeGateStatus;
    readonly signalEligibility: PracticeGateStatus;
    readonly risk: PracticeGateStatus;
    readonly providerCutover: PracticeGateStatus;
    readonly emergencyHalt: PracticeGateStatus;
    readonly execution: PracticeGateStatus;
  };
  readonly strategy: {
    readonly h1: readonly { readonly strategyId: string; readonly decision: string; readonly candleTimeUtc: string }[];
    readonly h4: readonly { readonly strategyId: string; readonly decision: string; readonly candleTimeUtc: string }[];
    readonly buyCount: number;
    readonly sellCount: number;
    readonly noSignalCount: number;
    readonly classifierVerdict: string | null;
    readonly classifierReason: string;
    readonly finalStatus: OandaSignalReport["combined"]["finalStatus"];
    readonly evidenceStatus: EvidenceStatus;
    readonly disagreement: boolean;
    readonly intelligenceSummary: string | null;
    readonly intelligenceCanAuthorizeOrder: false;
  };
  readonly account: {
    readonly status: PracticeReadinessSnapshot["account"]["status"];
    readonly currency: string | null;
    readonly balance: number | null;
    readonly nav: number | null;
    readonly marginUsed: number | null;
    readonly marginAvailable: number | null;
    readonly openTradeCount: number | null;
    readonly observation: PracticeReadinessSnapshot["observations"]["account"];
  };
  readonly instrument: {
    readonly status: PracticeReadinessSnapshot["instrument"]["status"];
    readonly name: "EUR_USD" | null;
    readonly displayPrecision: number | null;
    readonly pipLocation: number | null;
    readonly minimumTradeSize: number | null;
    readonly tradeUnitsPrecision: number | null;
    readonly maximumOrderUnits: number | null;
    readonly marginRate: number | null;
    readonly tradeable: boolean | null;
  };
  readonly market: {
    readonly instrumentStatus: PracticeReadinessSnapshot["instrument"]["status"];
    readonly bid: number | null;
    readonly ask: number | null;
    readonly spread: number | null;
    readonly spreadPips: number | null;
    readonly quoteObservedAtUtc: string | null;
    readonly quoteAgeMs: number | null;
    readonly quoteFresh: boolean;
    readonly quoteQuality: PracticeQuoteQuality;
    readonly tradeable: boolean | null;
    readonly h1LatestCandleUtc: string | null;
    readonly h4LatestCandleUtc: string | null;
  };
  readonly risk: {
    readonly status: PracticeSnapshotRiskResult["status"] | "not_run";
    readonly dailyLossStatus: PracticeReadinessSnapshot["dailyLoss"]["status"];
    readonly conversionStatus: PracticeReadinessSnapshot["conversion"]["status"];
    readonly quoteToAccountRate: number | null;
    readonly emergencyHalt: PracticeReadinessSnapshot["emergencyHalt"]["status"];
    readonly limits: PracticeReadinessSnapshot["limits"];
    readonly reasons: readonly string[];
    readonly prerequisites: readonly { readonly code: string; readonly nextAction: string }[];
  };
  readonly calculation: PracticeReadinessCalculation;
  readonly dailyRealized: {
    readonly utcDate: string | null;
    readonly rangeComplete: boolean;
    readonly uniqueTransactions: number | null;
    readonly netRealized: number | null;
    readonly loss: number | null;
    readonly validation: "passed" | "blocked";
    readonly reason: string | null;
    readonly discovery: "not_executed" | "incomplete" | "exceeds_supported_size" | "unavailable" | "validated";
    readonly requests: number | null;
    readonly pagesDiscovered: number | null;
    readonly pagesRetrieved: number | null;
    readonly expectedCount: number | null;
  };
  readonly activeProvider: "jforex";
  readonly cutover: "not_approved";
  readonly providerReason: string;
};

/**
 * Read-only view of the existing signal, snapshot, and risk results.
 * Missing account or quote values stay null. Intelligence cannot change the classifier.
 */
export function buildPracticeReadinessReport(input: {
  readonly generatedAtUtc: string;
  readonly signal: OandaSignalReport;
  readonly readiness: PracticeReadinessSnapshotInput;
  readonly stopLossPrice: number | null;
  readonly takeProfitPrice: number | null;
  readonly riskPercent: number | null;
  readonly idempotencyKey: string | null;
  readonly existingIntentKeys: readonly string[];
  readonly transactionRange?: PracticeTransactionRange | null;
  readonly transactionRetrieval?: PracticeTransactionRetrieval | null;
  readonly readers?: PracticeReadinessReaders;
  readonly environment?: PracticeEnvironmentStatus;
  readonly providerReason?: string;
  readonly h1Candles?: readonly PracticeStopCandle[] | null;
  readonly h1CandleReasons?: readonly string[];
}): PracticeReadinessReport {
  const retrieval = input.transactionRetrieval ?? null;
  const realized = retrieval === null
    ? assessPracticeDailyRealizedLoss({
        accountCurrency: input.readiness.summary?.currency ?? "USD",
        nowMs: input.readiness.nowMs,
        range: input.transactionRange ?? null,
      })
    : null;
  const retrievalLoss = retrieval !== null && retrieval.loss !== null && retrieval.currency !== null && (retrieval.ok || retrieval.reason === "daily_loss_limit")
    ? { currency: retrieval.currency, loss: retrieval.loss }
    : null;
  const readiness = retrieval !== null
    ? { ...input.readiness, dailyLoss: retrievalLoss }
    : input.transactionRange == null
      ? input.readiness
      : realized !== null && realized.ok && realized.currency !== null && realized.loss !== null
        ? { ...input.readiness, dailyLoss: { currency: realized.currency, loss: realized.loss } }
        : { ...input.readiness, dailyLoss: null };
  const snapshot = buildPracticeReadinessSnapshot(readiness);
  const aggregate = aggregateFromSignal(input.signal);
  const h1Freshness = frameFreshness(input.signal.intelligence.h1?.freshness);
  const h4Freshness = frameFreshness(input.signal.intelligence.h4?.freshness);
  const calculation = evaluatePracticeReadinessCalculation({
    direction: confirmedDirection(input.signal),
    bid: readiness.quote?.bid ?? null,
    ask: readiness.quote?.ask ?? null,
    displayPrecision: readiness.instrument?.displayPrecision ?? null,
    candles: input.h1Candles ?? null,
    candleReasons: input.h1CandleReasons ?? (input.h1Candles === undefined ? ["missing_candles"] : []),
    nowMs: readiness.nowMs,
    quoteObservedAtMs: readiness.quote?.quoteObservedAtMs ?? null,
    nav: readiness.summary?.nav ?? null,
    balance: readiness.summary?.balance ?? null,
    dailyLoss: readiness.dailyLoss?.loss ?? null,
    summary: readiness.summary,
    instrument: readiness.instrument,
    quoteToAccountRate: snapshot.conversion.quoteToAccountRate,
    accountObservedAtMs: readiness.accountObservedAtMs,
    dailyLossRecord: readiness.dailyLoss,
    emergencyHalt: snapshot.emergencyHalt.status === "cleared" ? "separately_cleared" : "fail_closed",
    idempotencyKey: input.idempotencyKey ?? "",
    existingIntentKeys: input.existingIntentKeys,
  });
  const stopLossPrice = input.stopLossPrice ?? calculation.stopLossPrice;
  const takeProfitPrice = input.takeProfitPrice ?? calculation.takeProfitPrice;
  const riskPercent = input.riskPercent ?? calculation.effectiveRiskPercent;
  const assessed = assessPracticeSnapshotRisk({
    snapshot,
    readiness,
    aggregate,
    evidenceStatus: input.signal.combined.evidenceStatus,
    h1Freshness,
    h4Freshness,
    intelligenceDirection: input.signal.intelligence.h1?.direction === "up" || input.signal.intelligence.h1?.direction === "down" || input.signal.intelligence.h1?.direction === "flat"
      ? input.signal.intelligence.h1.direction
      : null,
    stopLossPrice,
    takeProfitPrice,
    riskPercent: riskPercent ?? Number.NaN,
    idempotencyKey: input.idempotencyKey ?? "",
    existingIntentKeys: input.existingIntentKeys,
  });
  const blockers = blockersFor({ ...input, stopLossPrice, takeProfitPrice, riskPercent }, snapshot, assessed, h1Freshness, h4Freshness, calculation);
  const readers = input.readers ?? derivedReaders(input.readiness, input.signal, retrieval);
  const environment = input.environment ?? {
    selected: "practice",
    marketDataEnabled: true,
    status: "PASS",
    reason: null,
  };
  const components = componentStatuses(input.signal, snapshot, assessed, readers, environment, h1Freshness, h4Freshness);
  const overallReadiness = Object.values(components).every((status) => status === "PASS") ? "PASS" : "BLOCKED";
  return {
    ...CLOSED,
    generatedAtUtc: input.generatedAtUtc,
    status: overallStatus(input.signal, snapshot, assessed, h1Freshness, h4Freshness),
    overallReadiness,
    tradeReady: false,
    blockers,
    remainingBlockers: blockers.map((item) => item.code),
    environment,
    readers,
    components,
    strategy: {
      h1: rows(input.signal.h1),
      h4: rows(input.signal.h4),
      buyCount: input.signal.combined.buyCount,
      sellCount: input.signal.combined.sellCount,
      noSignalCount: input.signal.combined.noSignalCount,
      classifierVerdict: input.signal.combined.classifierVerdict,
      classifierReason: input.signal.combined.classifierReason,
      finalStatus: input.signal.combined.finalStatus,
      evidenceStatus: input.signal.combined.evidenceStatus,
      disagreement: input.signal.combined.classifierReason === "strategy_disagreement",
      intelligenceSummary: input.signal.intelligence.summary,
      intelligenceCanAuthorizeOrder: false,
    },
    account: {
      status: snapshot.account.status,
      currency: input.readiness.summary?.currency ?? null,
      balance: input.readiness.summary?.balance ?? null,
      nav: input.readiness.summary?.nav ?? null,
      marginUsed: input.readiness.summary?.marginUsed ?? null,
      marginAvailable: input.readiness.summary?.marginAvailable ?? null,
      openTradeCount: input.readiness.summary?.openTradeCount.available === true ? input.readiness.summary.openTradeCount.value : null,
      observation: snapshot.observations.account,
    },
    instrument: instrumentSection(input.readiness, snapshot),
    market: marketSection(input.readiness, snapshot, input.signal, readers),
    risk: {
      status: assessed.status,
      dailyLossStatus: snapshot.dailyLoss.status,
      conversionStatus: snapshot.conversion.status,
      quoteToAccountRate: snapshot.conversion.quoteToAccountRate,
      emergencyHalt: snapshot.emergencyHalt.status,
      limits: snapshot.limits,
      reasons: assessed.reasons,
      prerequisites: prerequisitesFor(blockers),
    },
    calculation,
    dailyRealized: retrieval !== null
      ? {
          utcDate: retrieval.dayStartMs === null ? null : new Date(retrieval.dayStartMs).toISOString().slice(0, 10),
          rangeComplete: retrieval.rangeComplete,
          uniqueTransactions: retrieval.uniqueTransactions,
          netRealized: retrieval.ok || retrieval.reason === "daily_loss_limit" ? retrieval.netRealized : null,
          loss: retrieval.ok || retrieval.reason === "daily_loss_limit" ? retrieval.loss : null,
          validation: retrieval.ok ? "passed" : "blocked",
          reason: retrieval.reason,
          discovery: retrieval.ok ? "validated" : retrieval.reason === "transaction_range_too_large" ? "exceeds_supported_size" : retrieval.requests === 0 ? "not_executed" : "incomplete",
          requests: retrieval.requests,
          pagesDiscovered: retrieval.pagesDiscovered,
          pagesRetrieved: retrieval.pagesRetrieved,
          expectedCount: retrieval.expectedCount,
        }
      : {
          utcDate: realized?.dayStartMs === null || realized === null ? null : new Date(realized.dayStartMs).toISOString().slice(0, 10),
          rangeComplete: realized?.rangeComplete ?? false,
          uniqueTransactions: realized?.uniqueTransactions ?? null,
          netRealized: realized?.netRealized ?? null,
          loss: realized?.loss ?? null,
          validation: realized?.ok ? "passed" : "blocked",
          reason: realized?.reason ?? "transaction_range_not_executed",
          discovery: realized === null ? "not_executed" : dailyDiscovery(input.transactionRange ?? null, realized),
          requests: null,
          pagesDiscovered: null,
          pagesRetrieved: null,
          expectedCount: null,
        },
    activeProvider: "jforex",
    cutover: "not_approved",
    providerReason: input.providerReason ?? "oanda_configured_not_active",
  };
}

export function emptyPracticeReadiness(nowMs: number, halt: unknown): PracticeReadinessSnapshotInput {
  return {
    nowMs,
    summary: null,
    instrument: null,
    quote: null,
    dailyLoss: null,
    quoteToAccountRate: null,
    accountObservedAtMs: null,
    instrumentObservedAtMs: null,
    halt,
  };
}

function overallStatus(
  signal: OandaSignalReport,
  snapshot: PracticeReadinessSnapshot,
  assessed: PracticeSnapshotRiskResult,
  h1Freshness: FreshnessClass,
  h4Freshness: FreshnessClass,
): PracticeReadinessReportStatus {
  const confirmed = signal.combined.finalStatus === "CONFIRMED_BUY" || signal.combined.finalStatus === "CONFIRMED_SELL";
  if (!confirmed || signal.combined.evidenceStatus !== "EVIDENCE_VALID") return "NO_CONFIRMED_SIGNAL";
  if (h1Freshness !== "fresh" || h4Freshness !== "fresh" || snapshot.instrument.status !== "valid" || snapshot.quote.status !== "valid" || snapshot.observations.quote !== "fresh") {
    return "MARKET_DATA_NOT_READY";
  }
  if (snapshot.account.status !== "valid" || snapshot.observations.account !== "fresh") return "ACCOUNT_DATA_NOT_READY";
  if (assessed.status !== "RISK_PASSED_REQUIRES_MANUAL_REVIEW") return "RISK_BLOCKED";
  return "AWAITING_MANUAL_REVIEW";
}

function confirmedDirection(signal: OandaSignalReport): "BUY" | "SELL" | null {
  if (signal.combined.finalStatus === "CONFIRMED_BUY") return "BUY";
  if (signal.combined.finalStatus === "CONFIRMED_SELL") return "SELL";
  return null;
}

function blockersFor(
  input: Parameters<typeof buildPracticeReadinessReport>[0],
  snapshot: PracticeReadinessSnapshot,
  assessed: PracticeSnapshotRiskResult,
  h1Freshness: FreshnessClass,
  h4Freshness: FreshnessClass,
  calculation: PracticeReadinessCalculation,
): PracticeReadinessBlocker[] {
  const blockers: PracticeReadinessBlocker[] = [];
  if (input.signal.combined.finalStatus !== "CONFIRMED_BUY" && input.signal.combined.finalStatus !== "CONFIRMED_SELL") {
    blockers.push({ section: "strategy", code: input.signal.combined.classifierReason });
  }
  if (input.signal.combined.evidenceStatus !== "EVIDENCE_VALID") blockers.push({ section: "strategy", code: "invalid_evidence" });
  if (h1Freshness !== "fresh") blockers.push({ section: "strategy", code: `h1_${h1Freshness}` });
  if (h4Freshness !== "fresh") blockers.push({ section: "strategy", code: `h4_${h4Freshness}` });
  for (const code of snapshot.account.reasons) blockers.push({ section: "account", code });
  if (snapshot.observations.account !== "fresh") blockers.push({ section: "account", code: `account_observation_${snapshot.observations.account}` });
  for (const code of snapshot.instrument.reasons) blockers.push({ section: "market", code });
  for (const code of snapshot.quote.reasons) blockers.push({ section: "market", code });
  if (snapshot.observations.quote !== "fresh") blockers.push({ section: "market", code: `quote_observation_${snapshot.observations.quote}` });
  for (const code of snapshot.dailyLoss.reasons) blockers.push({ section: "risk", code });
  for (const code of snapshot.conversion.reasons) blockers.push({ section: "risk", code });
  for (const code of snapshot.emergencyHalt.reasons) blockers.push({ section: "risk", code });
  if (input.stopLossPrice === null || !Number.isFinite(input.stopLossPrice)) blockers.push({ section: "risk", code: "missing_stop_loss" });
  if (input.takeProfitPrice === null || !Number.isFinite(input.takeProfitPrice)) blockers.push({ section: "risk", code: "missing_take_profit" });
  if (input.riskPercent === null || !Number.isFinite(input.riskPercent)) blockers.push({ section: "risk", code: "missing_risk_percent" });
  for (const code of assessed.reasons) {
    if (!blockers.some((item) => item.code === code)) blockers.push({ section: "risk", code });
  }
  for (const code of calculation.reasons) {
    if (!blockers.some((item) => item.code === code)) blockers.push({ section: "risk", code });
  }
  blockers.push({ section: "execution", code: "execution_disabled" });
  blockers.push({ section: "strategy", code: "oanda_signal_not_authorized" });
  blockers.push({ section: "execution", code: "cutover_not_approved" });
  blockers.push({ section: "execution", code: "practice_order_network_disabled" });
  return blockers;
}

function prerequisitesFor(blockers: readonly PracticeReadinessBlocker[]): { readonly code: string; readonly nextAction: string }[] {
  const seen = new Set<string>();
  const actions: { code: string; nextAction: string }[] = [];
  for (const blocker of blockers) {
    if (seen.has(blocker.code)) continue;
    seen.add(blocker.code);
    actions.push({ code: blocker.code, nextAction: nextAction(blocker.code) });
  }
  return actions;
}

function dailyDiscovery(
  range: PracticeTransactionRange | null,
  realized: ReturnType<typeof assessPracticeDailyRealizedLoss>,
): "not_executed" | "incomplete" | "exceeds_supported_size" | "unavailable" | "validated" {
  if (range === null) return "not_executed";
  if (realized.ok) return "validated";
  if (realized.reason === "transaction_range_too_large") return "exceeds_supported_size";
  if (realized.reason === "missing_transaction_id" || realized.reason === "transaction_range_unproven" || realized.reason === "transaction_gap" || realized.reason === "transaction_window_incomplete" || realized.reason === "transaction_page_boundary" || realized.reason === "incomplete_transaction_range" || realized.reason === "transaction_range_not_discovered") {
    return "incomplete";
  }
  return "unavailable";
}

function nextAction(code: string): string {
  if (code === "daily_loss_unvalidated" || code === "transaction_range_not_executed") return "Supply the realized USD loss for the current UTC day from a complete Practice transaction id range. Unrealized P/L is not that figure, and this report does not assume the loss is zero.";
  if (code === "emergency_halt" || code === "missing_emergency_halt") return "A separate halt_clear reference is required before risk assessment. This report does not clear the halt.";
  if (code === "strategy_disagreement" || code === "no_entries") return "The classifier has no confirmed BUY or SELL. Do not force a direction.";
  if (code === "execution_disabled") return "Execution stays disabled. A readiness report is not an order.";
  if (code === "missing_stop_loss" || code === "missing_take_profit" || code === "missing_risk_percent") return "A stop, target, and risk percent must be supplied before risk assessment. This report does not choose them.";
  return "Resolve this blocker before risk assessment. This report does not authorize an order.";
}

function instrumentSection(readiness: PracticeReadinessSnapshotInput, snapshot: PracticeReadinessSnapshot): PracticeReadinessReport["instrument"] {
  const instrument = readiness.instrument;
  return {
    status: snapshot.instrument.status,
    name: instrument?.name ?? null,
    displayPrecision: instrument?.displayPrecision ?? null,
    pipLocation: instrument?.pipLocation ?? null,
    minimumTradeSize: instrument?.minimumTradeSize ?? null,
    tradeUnitsPrecision: instrument?.tradeUnitsPrecision ?? null,
    maximumOrderUnits: instrument?.maximumOrderUnits.available === true ? instrument.maximumOrderUnits.value : null,
    marginRate: instrument?.marginRate.available === true ? instrument.marginRate.value : null,
    tradeable: readiness.quote?.tradeable ?? null,
  };
}

function marketSection(
  readiness: PracticeReadinessSnapshotInput,
  snapshot: PracticeReadinessSnapshot,
  signal: OandaSignalReport,
  readers: PracticeReadinessReaders,
): PracticeReadinessReport["market"] {
  const bid = readiness.quote?.bid ?? null;
  const ask = readiness.quote?.ask ?? null;
  const spread = bid === null || ask === null ? null : Math.round((ask - bid) * 1e8) / 1e8;
  const quoteObservedAtMs = readiness.quote?.quoteObservedAtMs ?? null;
  return {
    instrumentStatus: snapshot.instrument.status,
    bid,
    ask,
    spread,
    spreadPips: spread === null ? null : Math.round((spread / EURUSD_PIP_PRICE) * 1000) / 1000,
    quoteObservedAtUtc: quoteObservedAtMs === null ? null : new Date(quoteObservedAtMs).toISOString(),
    quoteAgeMs: quoteObservedAtMs === null ? null : readiness.nowMs - quoteObservedAtMs,
    quoteFresh: snapshot.observations.quote === "fresh" && snapshot.quote.status === "valid",
    quoteQuality: quoteQuality(readiness, snapshot, readers),
    tradeable: readiness.quote?.tradeable ?? null,
    h1LatestCandleUtc: signal.metadata.h1LatestCandleUtc ?? signal.h1[0]?.candleTimeUtc ?? null,
    h4LatestCandleUtc: signal.metadata.h4LatestCandleUtc ?? signal.h4[0]?.candleTimeUtc ?? null,
  };
}

function quoteQuality(
  readiness: PracticeReadinessSnapshotInput,
  snapshot: PracticeReadinessSnapshot,
  readers: PracticeReadinessReaders,
): PracticeQuoteQuality {
  if (!readers.quote.attempted || readers.quote.quality === "unavailable") return "unavailable";
  if (readiness.quote === null) return readers.quote.quality === "missing" ? "missing" : "unavailable";
  if (readers.quote.quality === "stale" || snapshot.quote.reasons.includes("stale_quote")) return "stale";
  if (snapshot.quote.reasons.includes("future_quote")) return "invalid";
  if (snapshot.quote.status === "missing") return "missing";
  if (snapshot.quote.status !== "valid" || snapshot.observations.quote !== "fresh") return "invalid";
  return "fresh";
}

function derivedReaders(
  readiness: PracticeReadinessSnapshotInput,
  signal: OandaSignalReport,
  retrieval: PracticeTransactionRetrieval | null,
): PracticeReadinessReaders {
  return {
    account: readiness.summary === null ? missingReader("missing_account_summary") : validReader(),
    instrument: readiness.instrument === null ? missingReader("missing_instrument") : validReader(),
    quote: readiness.quote === null ? missingReader("missing_quote") : validReader(),
    dailyLoss: retrieval === null
      ? (readiness.dailyLoss === null ? missingReader("daily_loss_unvalidated") : validReader())
      : retrieval.ok && retrieval.loss !== null
        ? validReader()
        : { attempted: retrieval.requests > 0, ok: false, reason: retrieval.reason, quality: "unavailable" },
    signal: signal.metadata.ledgerStatus !== "ok"
      ? { attempted: true, ok: false, reason: signal.metadata.ledgerStatus, quality: "unavailable" }
      : (signal.metadata.h1LatestCandleUtc ?? signal.h1[0]?.candleTimeUtc) === undefined || (signal.metadata.h1LatestCandleUtc ?? signal.h1[0]?.candleTimeUtc) === null
        ? missingReader("missing_candle")
        : validReader(),
  };
}

function componentStatuses(
  signal: OandaSignalReport,
  snapshot: PracticeReadinessSnapshot,
  assessed: PracticeSnapshotRiskResult,
  readers: PracticeReadinessReaders,
  environment: PracticeEnvironmentStatus,
  h1Freshness: FreshnessClass,
  h4Freshness: FreshnessClass,
): PracticeReadinessReport["components"] {
  const candlesPresent = (signal.metadata.h1LatestCandleUtc ?? signal.h1[0]?.candleTimeUtc ?? null) !== null
    && (signal.metadata.h4LatestCandleUtc ?? signal.h4[0]?.candleTimeUtc ?? null) !== null;
  const marketData: PracticeGateStatus = environment.status !== "PASS" || (!readers.instrument.attempted && !readers.quote.attempted)
    ? "NOT VERIFIED"
    : snapshot.instrument.status === "valid"
      && snapshot.quote.status === "valid"
      && snapshot.observations.quote === "fresh"
      && snapshot.observations.instrument === "fresh"
      && candlesPresent
      && h1Freshness === "fresh"
      && h4Freshness === "fresh"
      ? "PASS"
      : "BLOCKED";
  const signalEligibility: PracticeGateStatus = "BLOCKED";
  const risk: PracticeGateStatus = !readers.account.attempted
    ? "NOT VERIFIED"
    : assessed.status === "RISK_PASSED_REQUIRES_MANUAL_REVIEW" && snapshot.emergencyHalt.status === "cleared" && snapshot.dailyLoss.status === "valid"
      ? "PASS"
      : "BLOCKED";
  return {
    marketData,
    signalEligibility,
    risk,
    providerCutover: "BLOCKED",
    emergencyHalt: snapshot.emergencyHalt.status === "cleared" ? "PASS" : snapshot.emergencyHalt.status === "missing" ? "NOT VERIFIED" : "BLOCKED",
    execution: "BLOCKED",
  };
}

function validReader(): PracticeReaderOutcome {
  return { attempted: true, ok: true, reason: null, quality: "valid" };
}

function missingReader(reason: string): PracticeReaderOutcome {
  return { attempted: true, ok: false, reason, quality: "missing" };
}

function rows(items: readonly ReportRow[]): PracticeReadinessReport["strategy"]["h1"] {
  return items.map((item) => ({ strategyId: item.strategyId, decision: item.decision, candleTimeUtc: item.candleTimeUtc }));
}

function aggregateFromSignal(signal: OandaSignalReport): OandaAggregateDecision {
  const decisions = [...signal.h1, ...signal.h4].flatMap((row) => {
    const strategyId = STRATEGY_IDS.find((id) => id === row.strategyId);
    if (strategyId === undefined) return [];
    const decision: OandaStrategyDecision = {
      strategyId,
      timeframe: row.timeframe,
      decision: side(row),
      candleTimeUtc: row.candleTimeUtc,
      evidence: "oanda-signal-report",
    };
    return [decision];
  });
  return {
    verdict: signal.combined.classifierVerdict as OandaAggregateDecision["verdict"],
    status: signal.combined.finalStatus,
    reason: signal.combined.classifierReason,
    decisions,
    buyStrategies: signal.combined.uniqueBuyStrategies,
    sellStrategies: signal.combined.uniqueSellStrategies,
    ordersEnabled: false,
    orderAuthorized: false,
    executionAvailable: false,
    liveTrading: false,
    signalEligible: false,
    activeProvider: "jforex",
    cutover: "not_approved",
  };
}

function side(row: ReportRow): OandaStrategyDecision["decision"] {
  if (row.originalDecision === "buy" || row.originalDecision === "sell" || row.originalDecision === "hold" || row.originalDecision === "flat") return row.originalDecision;
  if (row.decision === "BUY") return "buy";
  if (row.decision === "SELL") return "sell";
  return "hold";
}

function frameFreshness(value: FreshnessClass | undefined): FreshnessClass {
  if (value === "fresh" || value === "stale" || value === "incomplete" || value === "insufficient") return value;
  return "insufficient";
}

export type { PracticeAccountSummary, EurUsdInstrumentMetadata, PracticeDailyLoss, PracticeReadinessQuote };
