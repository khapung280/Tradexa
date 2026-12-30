import { STOCK_QUOTE_MAX_AGE_MS } from "../config/alpaca.js";
import { stockSession } from "../data/session.js";
import { newYorkParts } from "../data/time.js";
import { roundCents } from "../exit/plan.js";
import type { StockTradePlan } from "../exit/types.js";
import { TSLA_INSTRUMENT } from "../instruments/catalog.js";
import type { StockPositionSizeProposal } from "../budget/types.js";
import type { StockQuote } from "../types/market.js";
import { quoteFreshness, validateQuote } from "../validation/records.js";
import { readStockRiskConfig } from "./config.js";
import {
  STOCK_RISK_METHODOLOGY_VERSION,
  type StockAccountSnapshot,
  type StockEmergencyHaltState,
  type StockOpenPosition,
  type StockOrderIntent,
  type StockRiskCheckRecord,
  type StockRiskConfig,
  type StockRiskDecision,
  type StockRiskDecisionStatus,
} from "./types.js";

export class StockRiskManager {
  evaluate(input: {
    plan: StockTradePlan;
    proposal: StockPositionSizeProposal;
    quote: StockQuote | null;
    account: StockAccountSnapshot | null;
    positions: readonly StockOpenPosition[] | null;
    openIntents: readonly StockOrderIntent[] | null;
    config: unknown;
    emergencyHalt: StockEmergencyHaltState | null;
    nowMs: number;
  }): StockRiskDecision {
    const evaluatedAtUtc = new Date(input.nowMs).toISOString();
    const decisionId = `TSLA|risk|${input.proposal.proposalId}|${evaluatedAtUtc}`;
    const checks: StockRiskCheckRecord[] = [];
    const configRead = readStockRiskConfig(input.config);
    if (!configRead.ok) {
      checks.push(fail("missing_or_invalid_configuration", `CONFIGURATION_REQUIRED: ${configRead.missing.join(", ")}.`));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_CONFIGURATION", checks, null, emptyNumbers());
    }
    const config = configRead.config;
    if (input.emergencyHalt === null) {
      checks.push(fail("missing_emergency_halt", "Stock emergency-halt state is missing. Risk evaluation failed closed."));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_EMERGENCY_HALT", checks, config, emptyNumbers());
    }
    if (input.emergencyHalt === "halted") {
      checks.push(fail("emergency_halt", "Stock emergency halt is active. The proposal was not approved."));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_EMERGENCY_HALT", checks, config, emptyNumbers());
    }
    checks.push(pass("emergency_halt", "Stock emergency halt is cleared."));
    if (!config.riskManagerEnabled) {
      checks.push(fail("risk_manager_disabled", "Stock risk manager is disabled. Evaluation failed closed."));
      return finish(input, decisionId, evaluatedAtUtc, "REJECTED", checks, config, emptyNumbers());
    }
    checks.push(pass("risk_manager_enabled", "Stock risk manager is enabled."));

    const quoteBlock = quoteBlockReason(input.quote, input.plan, input.nowMs);
    if (quoteBlock !== null) {
      checks.push(fail(quoteBlock.code, quoteBlock.detail));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_DATA", checks, config, emptyNumbers());
    }
    checks.push(pass("quote_fresh", "A fresh IEX TSLA quote is present."));

    const accountBlock = accountBlockReason(input.account, config, input.nowMs);
    if (accountBlock !== null) {
      checks.push(fail(accountBlock.code, accountBlock.detail));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_ACCOUNT", checks, config, emptyNumbers());
    }
    const account = input.account;
    if (account === null) {
      checks.push(fail("missing_account", "Account snapshot is missing."));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_ACCOUNT", checks, config, emptyNumbers());
    }
    checks.push(pass("account_snapshot", "A reliable account snapshot is present."));

    if (input.positions === null) {
      checks.push(fail("missing_positions", "Open stock positions are missing. Exposure was not invented."));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_ACCOUNT", checks, config, emptyNumbers());
    }
    if (input.openIntents === null) {
      checks.push(fail("missing_order_intents", "Open stock order intents are missing. Duplicate checks cannot be skipped."));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_DATA", checks, config, emptyNumbers());
    }

    const sessionBlock = sessionBlockReason(config, input.nowMs);
    if (sessionBlock !== null) {
      checks.push(fail(sessionBlock.code, sessionBlock.detail));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_MARKET_SESSION", checks, config, emptyNumbers());
    }
    checks.push(pass("market_session", "The US equity regular session is eligible."));

    const numbers = proposalNumbers(input.plan, input.proposal, input.quote, config);
    if (numbers.invalid !== null) {
      checks.push(fail(numbers.invalid.code, numbers.invalid.detail));
      return finish(input, decisionId, evaluatedAtUtc, "REJECTED", checks, config, numbers);
    }
    checks.push(pass("valid_proposal", "Entry, stop, target, and quantity are valid."));

    const reasons: string[] = [];
    if ((numbers.estimatedMaximumLoss ?? 0) > config.maxRiskPerTrade + 1e-9) {
      reasons.push("max_risk_per_trade");
      checks.push(fail("max_risk_per_trade", `Estimated maximum loss ${numbers.estimatedMaximumLoss} exceeds ${config.maxRiskPerTrade}.`));
    } else {
      checks.push(pass("max_risk_per_trade", "Estimated maximum loss is within the configured trade risk."));
    }
    if ((numbers.estimatedPositionValue ?? 0) > config.maxPositionValue + 1e-9) {
      reasons.push("max_position_value");
      checks.push(fail("max_position_value", `Proposed position value ${numbers.estimatedPositionValue} exceeds ${config.maxPositionValue}.`));
    } else {
      checks.push(pass("max_position_value", "Proposed position value is within the configured maximum."));
    }

    const exposureBefore = roundCents(input.positions.reduce((sum, position) => sum + position.marketValue, 0));
    const exposureAfter = roundCents(exposureBefore + (numbers.estimatedPositionValue ?? 0));
    numbers.portfolioExposureBefore = exposureBefore;
    numbers.portfolioExposureAfter = exposureAfter;
    if (exposureAfter > config.maxPortfolioExposure + 1e-9) {
      reasons.push("max_portfolio_exposure");
      checks.push(fail("max_portfolio_exposure", `Portfolio exposure after the proposal ${exposureAfter} exceeds ${config.maxPortfolioExposure}.`));
    } else {
      checks.push(pass("max_portfolio_exposure", "Portfolio exposure remains within the configured maximum."));
    }

    const openSymbols = new Set(input.positions.filter((position) => position.shares > 0).map((position) => position.symbol));
    const simultaneousAfter = openSymbols.has("TSLA") ? openSymbols.size : openSymbols.size + 1;
    if (simultaneousAfter > config.maxSimultaneousPositions) {
      reasons.push("max_simultaneous_positions");
      checks.push(fail("max_simultaneous_positions", `Simultaneous stock positions would become ${simultaneousAfter}, above ${config.maxSimultaneousPositions}.`));
    } else {
      checks.push(pass("max_simultaneous_positions", "Simultaneous position count remains within the configured maximum."));
    }

    const realizedLoss = Math.max(0, -account.realizedPnlToday);
    if (realizedLoss > config.maxDailyRealizedLoss + 1e-9) {
      reasons.push("daily_realized_loss");
      checks.push(fail("daily_realized_loss", `Daily realized loss ${realizedLoss} exceeds ${config.maxDailyRealizedLoss}.`));
    } else {
      checks.push(pass("daily_realized_loss", "Daily realized loss is within the configured limit."));
    }
    if (account.unrealizedPnl === null) {
      checks.push(fail("unrealized_unavailable", "Unrealized P/L is unavailable. Daily total-loss evaluation failed closed."));
      return finish(input, decisionId, evaluatedAtUtc, "BLOCKED_ACCOUNT", checks, config, numbers);
    }
    const totalLoss = Math.max(0, -(account.realizedPnlToday + account.unrealizedPnl));
    if (totalLoss > config.maxDailyTotalLoss + 1e-9) {
      reasons.push("daily_total_loss");
      checks.push(fail("daily_total_loss", `Daily total loss ${totalLoss} exceeds ${config.maxDailyTotalLoss}.`));
    } else {
      checks.push(pass("daily_total_loss", "Daily total loss, including unrealized P/L, is within the configured limit."));
    }

    const buffer = config.stockAccountEquity * (config.buyingPowerSafetyBufferPct / 100);
    const usableBuyingPower = Math.max(0, Math.min(account.buyingPower, account.equity - buffer));
    const requiredCash = (numbers.estimatedPositionValue ?? 0) + (numbers.estimatedFees ?? 0) + (numbers.estimatedSlippage ?? 0);
    if (requiredCash > usableBuyingPower + 1e-9) {
      reasons.push("insufficient_buying_power");
      checks.push(fail("insufficient_buying_power", `Required cash ${roundCents(requiredCash)} exceeds usable buying power ${roundCents(usableBuyingPower)} after the safety buffer.`));
    } else {
      checks.push(pass("buying_power", "Buying power remains available after the configured safety buffer, fees, and slippage."));
    }
    checks.push(pass("fees_and_slippage", `Estimated fees ${numbers.estimatedFees} and slippage ${numbers.estimatedSlippage} are included in maximum loss and cash required.`));

    const duplicate = input.openIntents.find((intent) => intent.symbol === "TSLA" && intent.side === "BUY" && (intent.status === "open" || intent.status === "pending"));
    if (duplicate !== undefined) {
      reasons.push("duplicate_order_intent");
      checks.push(fail("duplicate_order_intent", `An open TSLA BUY intent ${duplicate.intentId} already exists.`));
    } else {
      checks.push(pass("duplicate_order_intent", "No duplicate TSLA BUY intent is open."));
    }
    const conflict = input.openIntents.find((intent) => intent.symbol === "TSLA" && intent.side === "SELL" && (intent.status === "open" || intent.status === "pending"));
    if (conflict !== undefined) {
      reasons.push("conflicting_order_intent");
      checks.push(fail("conflicting_order_intent", `An open TSLA SELL intent ${conflict.intentId} conflicts with the proposed BUY.`));
    } else {
      checks.push(pass("conflicting_order_intent", "No conflicting TSLA order intent is open."));
    }

    const existingTsla = input.positions.filter((position) => position.symbol === "TSLA").reduce((sum, position) => sum + position.marketValue, 0);
    const concentrationValue = existingTsla + (numbers.estimatedPositionValue ?? 0);
    const concentrationCap = config.stockAccountEquity * (config.maxInstrumentConcentrationPct / 100);
    if (existingTsla > 0) {
      checks.push(pass("existing_position", `An existing TSLA position valued at ${roundCents(existingTsla)} is included in concentration.`));
    } else {
      checks.push(pass("existing_position", "No existing TSLA position is open."));
    }
    if (concentrationValue > concentrationCap + 1e-9 || concentrationValue > config.maxPositionValue + 1e-9) {
      reasons.push("instrument_concentration");
      checks.push(fail("instrument_concentration", `TSLA concentration ${roundCents(concentrationValue)} exceeds the configured instrument limit.`));
    } else {
      checks.push(pass("instrument_concentration", "TSLA concentration remains within the configured instrument limit."));
    }

    if (reasons.length > 0) {
      return finish(input, decisionId, evaluatedAtUtc, "REJECTED", checks, config, numbers, reasons);
    }
    checks.push(pass("approved_not_authorized", "APPROVED means the proposal passed risk checks. It does not authorize or submit an order."));
    return finish(input, decisionId, evaluatedAtUtc, "APPROVED", checks, config, numbers);
  }
}

type ProposalNumbers = {
  proposedShares: number | null;
  estimatedPositionValue: number | null;
  estimatedMaximumLoss: number | null;
  estimatedFees: number | null;
  estimatedSlippage: number | null;
  portfolioExposureBefore: number | null;
  portfolioExposureAfter: number | null;
  invalid: { code: string; detail: string } | null;
};

function proposalNumbers(
  plan: StockTradePlan,
  proposal: StockPositionSizeProposal,
  quote: StockQuote | null,
  config: StockRiskConfig,
): ProposalNumbers {
  const empty = emptyNumbers();
  if (plan.status !== "PLAN_CREATED" || proposal.status !== "SIZE_PROPOSED") {
    return { ...empty, invalid: { code: "invalid_proposal_status", detail: "Risk evaluation requires PLAN_CREATED and SIZE_PROPOSED." } };
  }
  if (plan.symbol !== "TSLA" || proposal.symbol !== "TSLA" || plan.feed !== "iex" || proposal.feed !== "iex") {
    return { ...empty, invalid: { code: "invalid_instrument", detail: "Only an IEX TSLA proposal can be evaluated." } };
  }
  const entry = proposal.sizingEntryPrice ?? plan.entryPrice;
  const stop = plan.stopLoss;
  const target = plan.takeProfit;
  const shares = proposal.proposedShares;
  if (entry === null || stop === null || target === null || shares === null) {
    return { ...empty, invalid: { code: "invalid_prices_or_quantity", detail: "Entry, stop, target, or quantity is missing." } };
  }
  if (!(entry > 0) || !(stop > 0) || !(target > 0) || !(shares > 0)) {
    return { ...empty, invalid: { code: "invalid_prices_or_quantity", detail: "Entry, stop, target, and quantity must be positive." } };
  }
  if (!(stop < entry)) {
    return { ...empty, invalid: { code: "invalid_stop_loss", detail: "Stop Loss is not below the proposed entry." } };
  }
  if (!(target > entry)) {
    return { ...empty, invalid: { code: "invalid_target", detail: "Take Profit is not above the proposed entry." } };
  }
  if (!config.fractionalSharePermission && !Number.isInteger(shares)) {
    return { ...empty, invalid: { code: "invalid_quantity", detail: "Fractional shares are not permitted by stock risk configuration." } };
  }
  if (quote?.ask !== null && quote?.ask !== undefined && entry + 1e-9 < quote.ask) {
    return { ...empty, invalid: { code: "invalid_entry", detail: "Sizing entry is below the current ask. No cheaper fill was assumed." } };
  }
  const estimatedFees = roundCents(shares * config.feePerShare * 2);
  const estimatedSlippage = roundCents(shares * config.slippagePerShare);
  const estimatedPositionValue = roundCents(shares * entry);
  const estimatedMaximumLoss = roundCents(shares * (entry - stop) + estimatedFees + estimatedSlippage);
  return {
    proposedShares: shares,
    estimatedPositionValue,
    estimatedMaximumLoss,
    estimatedFees,
    estimatedSlippage,
    portfolioExposureBefore: null,
    portfolioExposureAfter: null,
    invalid: null,
  };
}

function quoteBlockReason(
  quote: StockQuote | null,
  plan: StockTradePlan,
  nowMs: number,
): { code: string; detail: string } | null {
  if (quote === null) {
    return { code: "missing_quote", detail: "Quote is missing. No price was invented." };
  }
  if (quote.timeliness === "historical") {
    return { code: "historical_quote", detail: "A historical quote cannot be used for a current risk decision." };
  }
  if (quote.symbol !== "TSLA" || quote.feed !== "iex" || quote.provider !== plan.provider) {
    return { code: "quote_identity", detail: "Quote identity, provider, or feed does not match the IEX TSLA plan." };
  }
  const issues = validateQuote(quote, { provider: plan.provider, feed: "iex" }, nowMs);
  if (issues.length > 0 || quoteFreshness(quote.providerTimestampUtc, nowMs, STOCK_QUOTE_MAX_AGE_MS) !== "fresh") {
    return { code: "stale_or_invalid_quote", detail: "Quote is stale, incomplete, or inconsistent." };
  }
  return null;
}

function accountBlockReason(
  account: StockAccountSnapshot | null,
  config: StockRiskConfig,
  nowMs: number,
): { code: string; detail: string } | null {
  if (account === null) {
    return { code: "missing_account", detail: "Account snapshot is missing. Forex account data was not substituted." };
  }
  if (!account.reliable) {
    return { code: "unreliable_account", detail: "Account snapshot is marked unreliable." };
  }
  const stamped = Date.parse(account.timestampUtc);
  if (!Number.isFinite(stamped) || stamped > nowMs) {
    return { code: "invalid_account_timestamp", detail: "Account timestamp is missing or in the future." };
  }
  if (nowMs - stamped > config.accountMaxAgeMs) {
    return { code: "stale_account", detail: "Account snapshot is older than the configured maximum age." };
  }
  if (![account.equity, account.buyingPower, account.cash, account.realizedPnlToday].every((value) => Number.isFinite(value))) {
    return { code: "invalid_account_values", detail: "Account equity, buying power, cash, or realized P/L is invalid." };
  }
  if (!(account.equity > 0) || account.buyingPower < 0 || account.cash < 0) {
    return { code: "invalid_account_values", detail: "Account equity must be positive and buying power and cash cannot be negative." };
  }
  return null;
}

function sessionBlockReason(config: StockRiskConfig, nowMs: number): { code: string; detail: string } | null {
  const session = stockSession(TSLA_INSTRUMENT, nowMs);
  if (session.state !== "regular") {
    return { code: "market_session_ineligible", detail: session.note };
  }
  const parts = newYorkParts(nowMs);
  const cutoff = cutoffMinutes(config.tradingSessionCutoff);
  if (parts === null || cutoff === null) {
    return { code: "market_session_ineligible", detail: "Session clock or cutoff could not be read." };
  }
  if (parts.hour * 60 + parts.minute >= cutoff) {
    return { code: "session_cutoff", detail: `New stock entries are blocked at the configured cutoff ${config.tradingSessionCutoff} New York time.` };
  }
  return null;
}

function cutoffMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

function emptyNumbers(): ProposalNumbers {
  return {
    proposedShares: null,
    estimatedPositionValue: null,
    estimatedMaximumLoss: null,
    estimatedFees: null,
    estimatedSlippage: null,
    portfolioExposureBefore: null,
    portfolioExposureAfter: null,
    invalid: null,
  };
}

function pass(code: string, detail: string): StockRiskCheckRecord {
  return { code, passed: true, detail };
}

function fail(code: string, detail: string): StockRiskCheckRecord {
  return { code, passed: false, detail };
}

function finish(
  input: {
    plan: StockTradePlan;
    proposal: StockPositionSizeProposal;
    quote: StockQuote | null;
    account: StockAccountSnapshot | null;
  },
  decisionId: string,
  evaluatedAtUtc: string,
  status: StockRiskDecisionStatus,
  checks: readonly StockRiskCheckRecord[],
  config: StockRiskConfig | null,
  numbers: ProposalNumbers,
  extraReasons: readonly string[] = [],
): StockRiskDecision {
  const reasonCodes = [
    ...checks.filter((check) => !check.passed).map((check) => check.code),
    ...extraReasons.filter((code) => !checks.some((check) => check.code === code && !check.passed)),
  ];
  const explanation = status === "APPROVED"
    ? "APPROVED means the proposal passed the stock risk checks. It does not authorize or submit an order."
    : `${status}: ${reasonCodes.join(", ") || "fail_closed"}. No order was authorized.`;
  return {
    decisionId,
    status,
    reasonCodes,
    configuredLimits: config,
    proposedShares: numbers.proposedShares,
    estimatedPositionValue: numbers.estimatedPositionValue,
    estimatedMaximumLoss: numbers.estimatedMaximumLoss,
    estimatedFees: numbers.estimatedFees,
    estimatedSlippage: numbers.estimatedSlippage,
    portfolioExposureBefore: numbers.portfolioExposureBefore,
    portfolioExposureAfter: numbers.portfolioExposureAfter,
    quoteTimestampUtc: input.quote?.providerTimestampUtc ?? null,
    accountTimestampUtc: input.account?.timestampUtc ?? null,
    provider: input.plan.provider,
    feed: input.plan.feed,
    evaluatedAtUtc,
    explanation,
    audit: {
      decisionId,
      evaluatedAtUtc,
      methodologyVersion: STOCK_RISK_METHODOLOGY_VERSION,
      planId: input.plan.planId,
      proposalId: input.proposal.proposalId,
      quoteTimestampUtc: input.quote?.providerTimestampUtc ?? null,
      accountTimestampUtc: input.account?.timestampUtc ?? null,
      checks,
      note: "Stock risk state is independent of Forex risk state. APPROVED is not execution authorization.",
    },
    orderAuthorized: false,
    executableOrder: false,
    stockExecutionEnabled: false,
  };
}
