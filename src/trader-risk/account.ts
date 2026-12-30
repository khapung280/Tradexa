import { TraderRiskError } from "./errors.js";
import { asNumber, moneyText } from "./money.js";
import type { RiskConfig } from "./types.js";

export type Account = {
  cash: number;
  shares: Record<string, number>;
  values: Record<string, number>;
};

export function buildAccount(
  cfg: RiskConfig,
  portfolio: unknown,
  prices: Record<string, number>,
): { account: Account; warnings: string[] } {
  const warnings: string[] = [];
  if (portfolio === null || portfolio === undefined) {
    const budget = asNumber(cfg.budget);
    if (budget === null || !(budget > 0)) {
      throw new TraderRiskError("no trader/portfolio.json and no budget in the config: nothing to check the orders against");
    }
    return { account: { cash: budget, shares: {}, values: {} }, warnings };
  }
  if (typeof portfolio !== "object" || Array.isArray(portfolio)) {
    throw new TraderRiskError("portfolio.json needs a \"cash\" number");
  }
  const cash = asNumber((portfolio as { cash?: unknown }).cash);
  if (cash === null) throw new TraderRiskError("portfolio.json needs a \"cash\" number");
  const shares: Record<string, number> = {};
  const values: Record<string, number> = {};
  const positions = Array.isArray((portfolio as { positions?: unknown }).positions)
    ? (portfolio as { positions: unknown[] }).positions
    : [];
  for (const item of positions) {
    if (item === null || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const ticker = String(row.ticker ?? row.symbol ?? "").toUpperCase();
    if (ticker === "") continue;
    const lots = Array.isArray(row.lots) ? row.lots : [];
    const qty = asNumber(row.shares ?? row.qty)
      ?? lots.reduce((sum, lot) => sum + (asNumber((lot as { shares?: unknown }).shares) ?? 0), 0);
    const held = (shares[ticker] ?? 0) + qty;
    shares[ticker] = held;
    const live = prices[ticker];
    if (live !== undefined) {
      values[ticker] = held * live;
    } else {
      const basis = lots.reduce((sum, lot) => sum + (asNumber((lot as { cost?: unknown }).cost) ?? 0), 0);
      values[ticker] = basis;
      warnings.push(`no price for ${ticker}: valued at its cost basis ${moneyText(basis)}`);
    }
  }
  return { account: { cash, shares, values }, warnings };
}
