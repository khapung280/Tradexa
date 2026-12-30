import { existsSync, readFileSync } from "node:fs";
import { DEFAULT_TRADER_SCANNER_UNIVERSE, normalizeTraderScannerSymbol } from "../trader-scanner/universe.js";
import { TraderBudgetError } from "./errors.js";
import { asNumber } from "./money.js";

export const PAPER_BUDGET_REQUIRED_FIELDS = [
  "budget",
  "max_loss_per_trade_usd",
  "max_position_pct",
  "max_order_usd",
  "cash_buffer_pct",
  "min_reward_risk",
  "max_daily_loss_usd",
  "max_trades_per_day",
  "max_concurrent_positions",
  "allowed_symbols",
] as const;

export type PaperBudgetRequiredField = (typeof PAPER_BUDGET_REQUIRED_FIELDS)[number];

export type PaperBudgetConfig = {
  readonly budget: number;
  readonly max_loss_per_trade_usd: number;
  readonly max_position_pct: number;
  readonly max_order_usd: number;
  readonly cash_buffer_pct: number;
  readonly min_reward_risk: number;
  readonly max_daily_loss_usd: number;
  readonly max_trades_per_day: number;
  readonly max_concurrent_positions: number;
  readonly allowed_symbols: readonly string[];
  readonly paper: true;
  readonly fractional: false;
};

export type PaperBudgetInspection = {
  readonly status: "MISSING" | "INVALID" | "VALID";
  readonly missing: readonly PaperBudgetRequiredField[];
  readonly blockers: readonly string[];
  readonly config: PaperBudgetConfig | null;
};

export function inspectPaperBudgetConfig(path: string): PaperBudgetInspection {
  if (!existsSync(path)) {
    return missingAll(`no paper budget config at ${path}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    return {
      status: "INVALID",
      missing: [],
      blockers: [`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`],
      config: null,
    };
  }
  return validatePaperBudgetDocument(raw, path);
}

export function validatePaperBudgetDocument(raw: unknown, path = "paper budget config"): PaperBudgetInspection {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { status: "INVALID", missing: [], blockers: [`${path} is not a config object`], config: null };
  }
  const doc = raw as Record<string, unknown>;
  const missing = PAPER_BUDGET_REQUIRED_FIELDS.filter((field) => doc[field] === undefined || doc[field] === null || doc[field] === "");
  if (missing.length > 0) {
    return {
      status: "MISSING",
      missing,
      blockers: missing.map((field) => `missing required paper budget field: ${field}`),
      config: null,
    };
  }
  const blockers: string[] = [];
  const budget = positive(doc.budget, "budget", blockers);
  const maxLoss = positive(doc.max_loss_per_trade_usd, "max_loss_per_trade_usd", blockers);
  const maxPositionPct = bounded(doc.max_position_pct, "max_position_pct", 0.0001, 100, blockers);
  const maxOrder = positive(doc.max_order_usd, "max_order_usd", blockers);
  const cashBufferPct = bounded(doc.cash_buffer_pct, "cash_buffer_pct", 0, 99.999, blockers);
  const minRewardRisk = positive(doc.min_reward_risk, "min_reward_risk", blockers);
  const maxDailyLoss = positive(doc.max_daily_loss_usd, "max_daily_loss_usd", blockers);
  const maxTrades = positiveInt(doc.max_trades_per_day, "max_trades_per_day", blockers);
  const maxConcurrent = positiveInt(doc.max_concurrent_positions, "max_concurrent_positions", blockers);
  const allowed = allowedSymbols(doc.allowed_symbols, blockers);
  if (doc.paper === false) blockers.push("paper budget configuration requires paper: true");
  if (doc.fractional === true) blockers.push("fractional shares are not allowed");
  if (doc.allow_margin === true || doc.allow_short === true || doc.allow_options === true) {
    blockers.push("margin, short selling, and options are not allowed");
  }
  if (budget !== null && maxOrder !== null && maxOrder > budget) {
    blockers.push("max_order_usd cannot exceed the paper trading allocation");
  }
  if (budget !== null && maxLoss !== null && maxLoss > budget) {
    blockers.push("max_loss_per_trade_usd cannot exceed the paper trading allocation");
  }
  if (maxLoss !== null && maxDailyLoss !== null && maxLoss > maxDailyLoss) {
    blockers.push("max_loss_per_trade_usd cannot exceed max_daily_loss_usd");
  }
  if (budget !== null && maxDailyLoss !== null && maxDailyLoss > budget) {
    blockers.push("max_daily_loss_usd cannot exceed the paper trading allocation");
  }
  if (budget !== null && cashBufferPct !== null && budget * (1 - cashBufferPct / 100) <= 0) {
    blockers.push("cash buffer leaves no investable paper allocation");
  }
  const blocked = Array.isArray(doc.blocked) ? doc.blocked.map((item) => String(item).toUpperCase()) : [];
  if (allowed.some((symbol) => blocked.includes(symbol))) {
    blockers.push("an allowed symbol is also on the blocked list");
  }
  if (blockers.length > 0 || budget === null || maxLoss === null || maxPositionPct === null || maxOrder === null || cashBufferPct === null || minRewardRisk === null || maxDailyLoss === null || maxTrades === null || maxConcurrent === null) {
    return { status: "INVALID", missing: [], blockers, config: null };
  }
  return {
    status: "VALID",
    missing: [],
    blockers: [],
    config: {
      budget,
      max_loss_per_trade_usd: maxLoss,
      max_position_pct: maxPositionPct,
      max_order_usd: maxOrder,
      cash_buffer_pct: cashBufferPct,
      min_reward_risk: minRewardRisk,
      max_daily_loss_usd: maxDailyLoss,
      max_trades_per_day: maxTrades,
      max_concurrent_positions: maxConcurrent,
      allowed_symbols: allowed,
      paper: true,
      fractional: false,
    },
  };
}

export function requirePaperBudgetConfig(path: string): PaperBudgetConfig {
  const inspected = inspectPaperBudgetConfig(path);
  if (inspected.config === null) {
    throw new TraderBudgetError(inspected.blockers[0] ?? "paper budget configuration is missing or invalid");
  }
  return inspected.config;
}

function missingAll(reason: string): PaperBudgetInspection {
  return {
    status: "MISSING",
    missing: [...PAPER_BUDGET_REQUIRED_FIELDS],
    blockers: [reason, ...PAPER_BUDGET_REQUIRED_FIELDS.map((field) => `missing required paper budget field: ${field}`)],
    config: null,
  };
}

function positive(value: unknown, name: string, blockers: string[]): number | null {
  const parsed = asNumber(value);
  if (parsed === null || !(parsed > 0)) {
    blockers.push(`${name} must be greater than 0`);
    return null;
  }
  return parsed;
}

function bounded(value: unknown, name: string, min: number, max: number, blockers: string[]): number | null {
  const parsed = asNumber(value);
  if (parsed === null || parsed < min || parsed > max) {
    blockers.push(`${name} must be between ${min} and ${max}`);
    return null;
  }
  return parsed;
}

function positiveInt(value: unknown, name: string, blockers: string[]): number | null {
  const parsed = asNumber(value);
  if (parsed === null || !Number.isInteger(parsed) || parsed < 1) {
    blockers.push(`${name} must be a whole number of at least 1`);
    return null;
  }
  return parsed;
}

function allowedSymbols(value: unknown, blockers: string[]): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    blockers.push("allowed_symbols must be a non-empty list");
    return [];
  }
  const universe = new Set(DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol));
  const symbols: string[] = [];
  for (const item of value) {
    const symbol = typeof item === "string" ? normalizeTraderScannerSymbol(item) : null;
    if (symbol === null || !universe.has(symbol)) {
      blockers.push(`allowed symbol ${String(item)} is invalid or outside the configured universe`);
      continue;
    }
    if (!symbols.includes(symbol)) symbols.push(symbol);
  }
  return symbols;
}
