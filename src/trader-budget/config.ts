import { existsSync, readFileSync } from "node:fs";
import { TraderBudgetError } from "./errors.js";
import { asNumber } from "./money.js";
import type { BudgetConfig } from "./types.js";

/** Schema defaults from the supplied config.example.json. Budget and max loss stay unset until configured. */
export const CONFIG_DEFAULTS: BudgetConfig = {
  budget: null,
  cash_buffer_pct: 10,
  max_position_pct: 75,
  max_order_usd: 4000,
  min_order_usd: 5,
  max_loss_per_trade_usd: null,
  max_daily_loss_usd: 150,
  max_trades_per_day: 3,
  max_orders_per_day: 10,
  min_reward_risk: 1,
  require_stop: true,
  no_entries_before: "09:45",
  no_entries_after: "15:30",
  flat_by: "15:55",
  fractional: false,
  broker: "alpaca",
  paper: true,
  blocked: [],
  allow_options: false,
  allow_margin: false,
  allow_short: false,
  pdt_guard: false,
};

export function readJson(path: string, what: string): unknown {
  if (!existsSync(path)) throw new TraderBudgetError(`no ${what} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderBudgetError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
}

export function loadConfig(path: string | null): BudgetConfig {
  const cfg: BudgetConfig = { ...CONFIG_DEFAULTS, blocked: [...CONFIG_DEFAULTS.blocked] };
  if (path !== null && existsSync(path)) {
    const raw = readJson(path, "config");
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      throw new TraderBudgetError(`${path} is not a config object`);
    }
    Object.assign(cfg, raw);
  }
  cfg.paper = cfg.paper !== false;
  cfg.allow_options = false;
  cfg.allow_margin = false;
  cfg.allow_short = false;
  if (!Array.isArray(cfg.blocked)) cfg.blocked = [];
  return cfg;
}

export function requireBudget(cfg: BudgetConfig, override: number | null): number {
  const budget = override ?? asNumber(cfg.budget);
  if (budget === null || !(budget > 0)) {
    throw new TraderBudgetError("no budget: pass --budget or set \"budget\" in trader/config.json");
  }
  return budget;
}

export function requireMaxLoss(cfg: BudgetConfig): number {
  const maxLoss = asNumber(cfg.max_loss_per_trade_usd);
  if (maxLoss === null || !(maxLoss > 0)) {
    throw new TraderBudgetError("no max loss per trade: set \"max_loss_per_trade_usd\" in trader/config.json");
  }
  return maxLoss;
}
