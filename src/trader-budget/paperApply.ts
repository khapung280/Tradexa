import type { RiskConfig } from "../trader-risk/types.js";
import type { PaperBudgetConfig } from "./paperConfig.js";
import type { BudgetConfig } from "./types.js";

export function applyPaperBudgetToBudgetConfig(cfg: BudgetConfig, paper: PaperBudgetConfig): BudgetConfig {
  return {
    ...cfg,
    budget: paper.budget,
    max_loss_per_trade_usd: paper.max_loss_per_trade_usd,
    max_position_pct: paper.max_position_pct,
    max_order_usd: paper.max_order_usd,
    cash_buffer_pct: paper.cash_buffer_pct,
    min_reward_risk: paper.min_reward_risk,
    max_daily_loss_usd: paper.max_daily_loss_usd,
    max_trades_per_day: paper.max_trades_per_day,
    paper: true,
    fractional: false,
    allow_options: false,
    allow_margin: false,
    allow_short: false,
  };
}

export function applyPaperBudgetToRiskConfig(cfg: RiskConfig, paper: PaperBudgetConfig): RiskConfig {
  return {
    ...cfg,
    budget: paper.budget,
    max_loss_per_trade_usd: paper.max_loss_per_trade_usd,
    max_position_pct: paper.max_position_pct,
    max_order_usd: paper.max_order_usd,
    cash_buffer_pct: paper.cash_buffer_pct,
    min_reward_risk: paper.min_reward_risk,
    max_daily_loss_usd: paper.max_daily_loss_usd,
    max_trades_per_day: paper.max_trades_per_day,
    paper: true,
    allow_options: false,
    allow_margin: false,
    allow_short: false,
  };
}

export function paperSymbolAllowed(paper: PaperBudgetConfig, symbol: string): boolean {
  return paper.allowed_symbols.includes(symbol.trim().toUpperCase());
}

export function requiresLivePaperBudget(configPath: string, paperFlag: boolean): boolean {
  if (paperFlag) return true;
  const normalized = configPath.replace(/\\/g, "/");
  return normalized === "trader/config.json" || normalized.endsWith("/trader/config.json");
}
