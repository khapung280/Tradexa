import { DEMO_RISK_POLICY } from "../jforex/demoRiskPolicy.js";
import { QUOTE_MAX_AGE_MS } from "../jforex/conversion.js";
import { DEFAULT_MAX_DAILY_LOSS, DEFAULT_MAX_LOTS, DEFAULT_MAX_RISK_PERCENT } from "../risk/limits.js";
import { interpretEmergencyHalt } from "./practiceAuthorization.js";
import { practiceAccountConversion, validatePracticeDailyLoss, type PracticeDailyLoss } from "./practicePricing.js";
import type { EurUsdInstrumentMetadata, PracticeAccountSummary } from "./practiceRead.js";
import {
  classifyPracticeObservation,
  eurUsdPipLocationAccepted,
  validatePracticeAccountSummary,
  validatePracticeBidAsk,
} from "./practiceRisk.js";

const CLOSED = {
  ordersEnabled: false as const,
  orderAuthorized: false as const,
  executionAvailable: false as const,
  liveTrading: false as const,
  signalEligible: false as const,
  signalAuthorized: false as const,
  activeProvider: "jforex" as const,
  cutover: "not_approved" as const,
  executableOrder: false as const,
};

export type PracticeReadinessSnapshotStatus = "READY_FOR_RISK_ASSESSMENT" | "NOT_READY" | "INVALID_DATA";
type FieldStatus = "valid" | "missing" | "invalid";
type ObservationStatus = "fresh" | "missing" | "invalid";

export type PracticeReadinessQuote = {
  readonly bid: number | null;
  readonly ask: number | null;
  readonly tradeable: boolean | null;
  readonly quoteObservedAtMs: number | null;
};

export type PracticeReadinessSnapshotInput = {
  readonly nowMs: number;
  readonly summary: PracticeAccountSummary | null;
  readonly instrument: EurUsdInstrumentMetadata | null;
  readonly quote: PracticeReadinessQuote | null;
  readonly dailyLoss: PracticeDailyLoss | null;
  readonly quoteToAccountRate: number | null;
  readonly accountObservedAtMs: number | null;
  readonly instrumentObservedAtMs: number | null;
  readonly halt: unknown;
};

export type PracticeReadinessSnapshot = typeof CLOSED & {
  readonly status: PracticeReadinessSnapshotStatus;
  readonly reasons: readonly string[];
  readonly account: { readonly status: FieldStatus; readonly reasons: readonly string[] };
  readonly instrument: { readonly status: FieldStatus; readonly reasons: readonly string[] };
  readonly quote: { readonly status: FieldStatus; readonly reasons: readonly string[]; readonly bid: number | null; readonly ask: number | null };
  readonly dailyLoss: { readonly status: FieldStatus; readonly reasons: readonly string[] };
  readonly conversion: { readonly status: FieldStatus; readonly reasons: readonly string[]; readonly quoteToAccountRate: number | null };
  readonly emergencyHalt: { readonly status: "cleared" | "missing" | "fail_closed"; readonly reasons: readonly string[] };
  readonly observations: {
    readonly account: ObservationStatus;
    readonly instrument: ObservationStatus;
    readonly quote: ObservationStatus;
  };
  readonly limits: {
    readonly maxRiskPercent: typeof DEFAULT_MAX_RISK_PERCENT;
    readonly maxLots: typeof DEFAULT_MAX_LOTS;
    readonly maxDailyLoss: typeof DEFAULT_MAX_DAILY_LOSS;
    readonly maxProjectedMarginUtilizationPercent: typeof DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent;
    readonly marginSafetyFactor: typeof DEMO_RISK_POLICY.marginSafetyFactor;
    readonly quoteMaxAgeMs: typeof QUOTE_MAX_AGE_MS;
  };
};

/**
 * Combines practice account, instrument, quote, daily-loss, conversion, and halt inputs.
 * It decides whether a later risk assessment has the data it needs.
 * It does not size a trade, authorize an order, or call a broker.
 */
export function buildPracticeReadinessSnapshot(input: PracticeReadinessSnapshotInput): PracticeReadinessSnapshot {
  const account = accountSection(input.summary);
  const instrument = instrumentSection(input.instrument);
  const quote = quoteSection(input);
  const observations = {
    account: observationStatus(classifyPracticeObservation(input.accountObservedAtMs, input.nowMs)),
    instrument: observationStatus(classifyPracticeObservation(input.instrumentObservedAtMs, input.nowMs)),
    quote: observationStatus(classifyPracticeObservation(input.quote?.quoteObservedAtMs ?? null, input.nowMs)),
  };
  const observationReasons = observationReasonsFor(input);
  const dailyLoss = dailyLossSection(input.summary, input.dailyLoss);
  const conversion = conversionSection(input.summary, input.quoteToAccountRate);
  const emergencyHalt = haltSection(input.halt);
  const reasons = [
    ...account.reasons,
    ...instrument.reasons,
    ...quote.reasons,
    ...observationReasons,
    ...dailyLoss.reasons,
    ...conversion.reasons,
    ...emergencyHalt.reasons,
  ];
  const invalid = account.status === "invalid"
    || instrument.status === "invalid"
    || quote.status === "invalid"
    || dailyLoss.status === "invalid"
    || conversion.status === "invalid"
    || emergencyHalt.status === "fail_closed"
    || observations.account === "invalid"
    || observations.instrument === "invalid"
    || observations.quote === "invalid";
  const missing = account.status === "missing"
    || instrument.status === "missing"
    || quote.status === "missing"
    || dailyLoss.status === "missing"
    || conversion.status === "missing"
    || emergencyHalt.status === "missing"
    || observations.account === "missing"
    || observations.instrument === "missing"
    || observations.quote === "missing";
  return {
    ...CLOSED,
    status: invalid ? "INVALID_DATA" : missing ? "NOT_READY" : "READY_FOR_RISK_ASSESSMENT",
    reasons,
    account,
    instrument,
    quote,
    dailyLoss,
    conversion,
    emergencyHalt,
    observations,
    limits: {
      maxRiskPercent: DEFAULT_MAX_RISK_PERCENT,
      maxLots: DEFAULT_MAX_LOTS,
      maxDailyLoss: DEFAULT_MAX_DAILY_LOSS,
      maxProjectedMarginUtilizationPercent: DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent,
      marginSafetyFactor: DEMO_RISK_POLICY.marginSafetyFactor,
      quoteMaxAgeMs: QUOTE_MAX_AGE_MS,
    },
  };
}

function accountSection(summary: PracticeAccountSummary | null): PracticeReadinessSnapshot["account"] {
  if (summary === null) return { status: "missing", reasons: ["missing_account_summary"] };
  const reasons = [...validatePracticeAccountSummary(summary)];
  if (!summary.openTradeCount.available) reasons.push("open_trade_count_unavailable");
  return { status: fieldStatus(reasons, ["open_trade_count_unavailable"]), reasons };
}

function instrumentSection(instrument: EurUsdInstrumentMetadata | null): PracticeReadinessSnapshot["instrument"] {
  if (instrument === null) return { status: "missing", reasons: ["missing_instrument"] };
  const reasons: string[] = [];
  if (instrument.name !== "EUR_USD") reasons.push("unexpected_instrument");
  if (!eurUsdPipLocationAccepted(instrument.pipLocation)) reasons.push("invalid_pip_location");
  if (!instrument.marginRate.available) reasons.push("missing_margin_rate");
  if (!instrument.maximumOrderUnits.available) reasons.push("maximum_order_units_unavailable");
  if (!Number.isInteger(instrument.displayPrecision) || instrument.displayPrecision < 0 || instrument.displayPrecision > 8) reasons.push("invalid_display_precision");
  if (!Number.isFinite(instrument.minimumTradeSize) || instrument.minimumTradeSize <= 0) reasons.push("invalid_minimum_trade_size");
  if (!Number.isInteger(instrument.tradeUnitsPrecision) || instrument.tradeUnitsPrecision < 0 || instrument.tradeUnitsPrecision > 8) reasons.push("invalid_trade_units_precision");
  return { status: fieldStatus(reasons, ["missing_margin_rate", "maximum_order_units_unavailable"]), reasons };
}

function quoteSection(input: PracticeReadinessSnapshotInput): PracticeReadinessSnapshot["quote"] {
  const quote = input.quote;
  if (quote === null) return { status: "missing", reasons: ["missing_quote"], bid: null, ask: null };
  const reasons: string[] = [];
  if (quote.tradeable === null) reasons.push("missing_tradeable");
  else if (quote.tradeable !== true) reasons.push("not_tradeable");
  if (quote.bid === null) reasons.push("missing_bid");
  if (quote.ask === null) reasons.push("missing_ask");
  if (quote.bid !== null && quote.ask !== null && input.instrument !== null) {
    const issue = validatePracticeBidAsk(quote.bid, quote.ask, input.instrument.displayPrecision);
    if (issue !== null) reasons.push(issue);
  }
  const age = classifyPracticeObservation(quote.quoteObservedAtMs, input.nowMs);
  if (age === "missing") reasons.push("missing_quote_observation");
  else if (age === "invalid") reasons.push("invalid_quote_time");
  else if (age === "future") reasons.push("future_quote");
  else if (age === "stale") reasons.push("stale_quote");
  return {
    status: fieldStatus(reasons, ["missing_tradeable", "missing_bid", "missing_ask", "missing_quote_observation"]),
    reasons,
    bid: quote.bid,
    ask: quote.ask,
  };
}

function observationReasonsFor(input: PracticeReadinessSnapshotInput): string[] {
  return [
    ...observationReason("account", classifyPracticeObservation(input.accountObservedAtMs, input.nowMs)),
    ...observationReason("instrument", classifyPracticeObservation(input.instrumentObservedAtMs, input.nowMs)),
  ];
}

function observationReason(name: "account" | "instrument", age: ReturnType<typeof classifyPracticeObservation>): string[] {
  if (age === "fresh") return [];
  if (age === "missing") return [`missing_${name}_observation`];
  if (age === "future") return [`future_${name}_observation`];
  if (age === "stale") return [`stale_${name}`];
  return [`invalid_${name}_observation`];
}

function observationStatus(age: ReturnType<typeof classifyPracticeObservation>): ObservationStatus {
  if (age === "fresh") return "fresh";
  if (age === "missing") return "missing";
  return "invalid";
}

function dailyLossSection(summary: PracticeAccountSummary | null, dailyLoss: PracticeDailyLoss | null): PracticeReadinessSnapshot["dailyLoss"] {
  if (summary === null) return { status: "missing", reasons: [] };
  const validated = validatePracticeDailyLoss(summary.currency, dailyLoss);
  if (validated.ok) return { status: "valid", reasons: [] };
  const missing = validated.reason === "daily_loss_unvalidated";
  return { status: missing ? "missing" : "invalid", reasons: [validated.reason] };
}

function conversionSection(summary: PracticeAccountSummary | null, quoteToAccountRate: number | null): PracticeReadinessSnapshot["conversion"] {
  if (summary === null) return { status: "missing", reasons: [], quoteToAccountRate: null };
  if (!/^[A-Z]{3}$/.test(summary.currency)) return { status: "invalid", reasons: [], quoteToAccountRate: null };
  const converted = practiceAccountConversion(summary.currency, quoteToAccountRate);
  if (!converted.required) return { status: "valid", reasons: [], quoteToAccountRate: converted.quoteToAccountRate };
  if (converted.reason === "conversion_supplied" && converted.quoteToAccountRate !== null) {
    return { status: "valid", reasons: [], quoteToAccountRate: converted.quoteToAccountRate };
  }
  if (quoteToAccountRate === null) return { status: "missing", reasons: ["conversion_required"], quoteToAccountRate: null };
  return { status: "invalid", reasons: ["invalid_conversion_rate"], quoteToAccountRate: null };
}

function haltSection(halt: unknown): PracticeReadinessSnapshot["emergencyHalt"] {
  if (halt === null || halt === undefined) return { status: "missing", reasons: ["missing_emergency_halt"] };
  if (interpretEmergencyHalt(halt) === "separately_cleared") return { status: "cleared", reasons: [] };
  return { status: "fail_closed", reasons: ["emergency_halt"] };
}

function fieldStatus(reasons: readonly string[], missingReasons: readonly string[]): FieldStatus {
  if (reasons.length === 0) return "valid";
  if (reasons.every((reason) => missingReasons.includes(reason))) return "missing";
  if (reasons.some((reason) => !missingReasons.includes(reason))) return "invalid";
  return "missing";
}
