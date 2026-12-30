import { existsSync, readFileSync } from "node:fs";
import { TraderRiskError } from "./errors.js";
import { asNumber } from "./money.js";
import type { RiskConfig } from "./types.js";

export const RISK_DEFAULTS: RiskConfig = {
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
  paper: true,
  blocked: [],
  allow_options: false,
  allow_margin: false,
  allow_short: false,
  pdt_guard: false,
};

export function readJson(path: string, what: string, required = true): unknown {
  if (!existsSync(path)) {
    if (required) throw new TraderRiskError(`no ${what} at ${path}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderRiskError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
}

export function loadRiskConfig(path: string): RiskConfig {
  const raw = readJson(path, "config");
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderRiskError(`${path} is not a config object`);
  }
  const cfg: RiskConfig = { ...RISK_DEFAULTS, blocked: [...RISK_DEFAULTS.blocked] };
  Object.assign(cfg, raw);
  cfg.paper = cfg.paper !== false;
  if (!Array.isArray(cfg.blocked)) cfg.blocked = [];
  if (cfg.no_entries_before === "") cfg.no_entries_before = null;
  if (cfg.no_entries_after === "") cfg.no_entries_after = null;
  return cfg;
}

export function requireBudget(cfg: RiskConfig): number {
  const budget = asNumber(cfg.budget);
  if (budget === null || !(budget > 0)) {
    throw new TraderRiskError("no trader/portfolio.json and no budget in the config: nothing to check the orders against");
  }
  return budget;
}

export function requireMaxLoss(cfg: RiskConfig): void {
  if (asNumber(cfg.max_loss_per_trade_usd) === null) {
    throw new TraderRiskError("no max loss per trade: set \"max_loss_per_trade_usd\" in trader/config.json");
  }
}

export function ordersFrom(doc: unknown, path: string): Record<string, unknown>[] {
  const orders = doc !== null && typeof doc === "object" && !Array.isArray(doc) && "orders" in doc
    ? (doc as { orders: unknown }).orders
    : doc;
  if (!Array.isArray(orders) || orders.length === 0) {
    throw new TraderRiskError(`no orders in ${path}`);
  }
  return orders.map((item, index) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      throw new TraderRiskError(`order ${index + 1} in ${path} is not an object`);
    }
    return item as Record<string, unknown>;
  });
}
