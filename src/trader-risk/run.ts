import { isoUtc, parseNow } from "../trader-entry/time.js";
import { TraderEntryError } from "../trader-entry/errors.js";
import { check } from "./check.js";
import { applyPaperBudgetToRiskConfig, paperSymbolAllowed } from "../trader-budget/paperApply.js";
import { inspectPaperBudgetConfig } from "../trader-budget/paperConfig.js";
import { loadRiskConfig, ordersFrom, readJson, requireMaxLoss } from "./config.js";
import { TraderRiskError } from "./errors.js";
import { writeRiskDocument } from "./persist.js";
import { loadPrices } from "./prices.js";
import {
  DEFAULT_BROKER_PATH,
  DEFAULT_CONFIG_PATH,
  DEFAULT_ORDERS_PATH,
  DEFAULT_PORTFOLIO_PATH,
  DEFAULT_PRICES_PATH,
  DEFAULT_RISK_PATH,
  type RiskAssessment,
} from "./types.js";

export type AssessFiles = {
  readonly ordersPath?: string;
  readonly configPath?: string;
  readonly portfolioPath?: string;
  readonly pricesPath?: string;
  readonly statePath?: string;
  readonly outPath?: string;
  readonly nowText?: string | null;
  readonly today?: string | null;
  readonly write?: boolean;
  readonly nowMs?: number;
  readonly requirePaperBudget?: boolean;
};

export function assessFromFiles(input: AssessFiles = {}): RiskAssessment {
  const ordersPath = input.ordersPath ?? DEFAULT_ORDERS_PATH;
  const configPath = input.configPath ?? DEFAULT_CONFIG_PATH;
  const portfolioPath = input.portfolioPath ?? DEFAULT_PORTFOLIO_PATH;
  const pricesPath = input.pricesPath ?? DEFAULT_PRICES_PATH;
  const statePath = input.statePath ?? DEFAULT_BROKER_PATH;
  const outPath = input.outPath ?? DEFAULT_RISK_PATH;
  let nowMs: number;
  try {
    nowMs = input.nowMs ?? parseNow(input.nowText);
  } catch (error) {
    if (error instanceof TraderEntryError) throw new TraderRiskError(error.message);
    throw error;
  }
  if (input.today && !/^\d{4}-\d{2}-\d{2}$/.test(input.today)) {
    throw new TraderRiskError("--today wants a date like 2026-10-19");
  }
  const orders = ordersFrom(readJson(ordersPath, "orders file (run trader-budget first)"), ordersPath);
  let cfg = loadRiskConfig(configPath);
  if (input.requirePaperBudget === true) {
    const paper = inspectPaperBudgetConfig(configPath);
    if (paper.config === null) {
      throw new TraderRiskError(paper.blockers[0] ?? "paper budget configuration is missing or invalid");
    }
    cfg = applyPaperBudgetToRiskConfig(cfg, paper.config);
    for (const order of orders) {
      const symbol = String(order.symbol ?? "").toUpperCase();
      if (symbol !== "" && !paperSymbolAllowed(paper.config, symbol)) {
        throw new TraderRiskError(`${symbol} is not in allowed_symbols`);
      }
    }
  }
  requireMaxLoss(cfg);
  const portfolio = readJson(portfolioPath, "portfolio");
  const pricesDoc = readJson(pricesPath, "prices");
  const loaded = loadPrices(pricesDoc);
  const state = readJson(statePath, "broker state");
  if (state === null || typeof state !== "object" || Array.isArray(state)) {
    throw new TraderRiskError(`${statePath} is not a broker state object`);
  }
  const assessment = check({
    orders,
    cfg,
    portfolio,
    prices: loaded.prices,
    state,
    today: input.today ?? null,
    nowMs,
    priceTimes: loaded.times,
  });
  if (pricesDoc !== null && typeof pricesDoc === "object" && typeof (pricesDoc as { as_of?: unknown }).as_of === "string") {
    assessment.prices_as_of = (pricesDoc as { as_of: string }).as_of;
  }
  if (input.write !== false) return writeRiskDocument(outPath, assessment, nowMs, ordersPath);
  return { ...assessment, checked_at: isoUtc(nowMs), orders_file: ordersPath };
}
