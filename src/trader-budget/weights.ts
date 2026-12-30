import { TraderBudgetError } from "./errors.js";
import { requireBudget } from "./config.js";
import { asNumber, EPS, moneyText, numText, pythonRound } from "./money.js";
import type { BudgetConfig, WeightOrder, WeightRow, WeightsResult } from "./types.js";

export function parseWeights(data: unknown): WeightRow[] {
  let rows: unknown = data;
  if (data !== null && typeof data === "object" && !Array.isArray(data) && "weights" in data) {
    rows = (data as { weights: unknown }).weights;
  }
  const parsed: WeightRow[] = [];
  if (rows !== null && typeof rows === "object" && !Array.isArray(rows)) {
    for (const [ticker, weight] of Object.entries(rows as Record<string, unknown>)) {
      parsed.push({ ticker, name: "", weight: Number(weight) });
    }
  } else if (Array.isArray(rows)) {
    rows.forEach((row, index) => {
      if (row === null || typeof row !== "object") throw new TraderBudgetError(`weights[${index}] is not an object`);
      const item = row as Record<string, unknown>;
      const ticker = item.ticker ?? item.symbol;
      const weight = item.weight ?? item.weight_pct ?? item.pct;
      if (!ticker || weight === undefined || weight === null) {
        throw new TraderBudgetError(`weights[${index}] needs a ticker and a weight`);
      }
      parsed.push({ ticker: String(ticker), name: typeof item.name === "string" ? item.name : "", weight: Number(weight) });
    });
  } else {
    throw new TraderBudgetError("weights must be a list or an object");
  }
  return parsed.map((row) => {
    if (!Number.isFinite(row.weight)) {
      throw new TraderBudgetError(`weight for ${row.ticker} is not a number: ${JSON.stringify(row.weight)}`);
    }
    return { ticker: row.ticker.trim().toUpperCase(), name: row.name, weight: row.weight };
  });
}

export function weightsFromArg(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split(",")) {
    const item = part.trim();
    if (item === "") continue;
    if (!item.includes("=")) throw new TraderBudgetError(`--weights wants TICKER=WEIGHT pairs, got ${JSON.stringify(item)}`);
    const [ticker, weight] = item.split("=", 2);
    out[(ticker ?? "").trim().toUpperCase()] = (weight ?? "").trim();
  }
  return out;
}

export function normalise(rows: readonly WeightRow[], blocked: readonly string[] = [], top: number | null = null): {
  keep: WeightRow[];
  dropped: Array<{ ticker: string; reason: string }>;
} {
  const blockedSet = new Set(blocked.map((item) => item.toUpperCase()));
  const dropped: Array<{ ticker: string; reason: string }> = [];
  const keep: WeightRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.ticker)) throw new TraderBudgetError(`${row.ticker} is listed twice in the weights`);
    seen.add(row.ticker);
    if (blockedSet.has(row.ticker)) dropped.push({ ticker: row.ticker, reason: "on your blocked list" });
    else if (!(row.weight > 0)) dropped.push({ ticker: row.ticker, reason: "weight is zero or negative" });
    else keep.push({ ...row });
  }
  keep.sort((left, right) => right.weight - left.weight);
  let kept = keep;
  if (top !== null && top > 0) {
    for (const row of keep.slice(top)) dropped.push({ ticker: row.ticker, reason: `outside the top ${top}` });
    kept = keep.slice(0, top);
  }
  const total = kept.reduce((sum, row) => sum + row.weight, 0);
  for (const row of kept) {
    row.source_weight = row.weight;
    row.weight = total ? 100 * row.weight / total : 0;
  }
  return { keep: kept, dropped };
}

export function allocate(rows: readonly WeightRow[], investable: number, cap: number): {
  alloc: Record<string, number>;
  capped: Set<string>;
} {
  const alloc: Record<string, number> = {};
  const capped = new Set<string>();
  let active = [...rows];
  let moneyLeft = investable;
  while (active.length > 0) {
    const weightSum = active.reduce((sum, row) => sum + row.weight, 0);
    const trial: Record<string, number> = {};
    for (const row of active) trial[row.ticker] = moneyLeft * row.weight / weightSum;
    const over = active.filter((row) => (trial[row.ticker] ?? 0) > cap + EPS);
    if (over.length === 0) {
      Object.assign(alloc, trial);
      break;
    }
    for (const row of over) {
      alloc[row.ticker] = cap;
      capped.add(row.ticker);
      moneyLeft -= cap;
    }
    active = active.filter((row) => !capped.has(row.ticker));
    if (moneyLeft <= EPS) {
      for (const row of active) alloc[row.ticker] = 0;
      break;
    }
  }
  return { alloc, capped };
}

export function roundToUnit(
  exact: Record<string, number>,
  capped: Set<string>,
  order: readonly string[],
  cap: number,
  unit: number,
): Record<string, number> {
  const units = (value: number): number => Math.floor(value / unit + EPS);
  const capUnits = units(cap);
  const totalUnits = units(Object.values(exact).reduce((sum, value) => sum + value, 0));
  const out: Record<string, number> = {};
  for (const [ticker, value] of Object.entries(exact)) {
    out[ticker] = capped.has(ticker) ? capUnits : Math.floor(value / unit + 0.5 + EPS);
  }
  let diff = totalUnits - Object.values(out).reduce((sum, value) => sum + value, 0);
  const takers = order.filter((ticker) => !capped.has(ticker));
  let guard = 0;
  while (diff !== 0 && takers.length > 0 && guard < 100000) {
    let moved = false;
    for (const ticker of takers) {
      if (diff === 0) break;
      if (diff > 0 && (out[ticker] ?? 0) + 1 <= capUnits) {
        out[ticker] = (out[ticker] ?? 0) + 1;
        diff -= 1;
        moved = true;
      } else if (diff < 0 && (out[ticker] ?? 0) > 0) {
        out[ticker] = (out[ticker] ?? 0) - 1;
        diff += 1;
        moved = true;
      }
    }
    if (!moved) break;
    guard += 1;
  }
  const rounded: Record<string, number> = {};
  for (const [ticker, value] of Object.entries(out)) rounded[ticker] = pythonRound(value * unit, 2);
  return rounded;
}

export function wholeShares(
  dollars: Record<string, number>,
  prices: Record<string, number>,
  order: readonly string[],
  cap: number,
  cash: number,
): Record<string, number> {
  const shares: Record<string, number> = {};
  for (const ticker of order) {
    shares[ticker] = (dollars[ticker] ?? 0) > 0 ? Math.floor((dollars[ticker] ?? 0) / (prices[ticker] ?? 1) + EPS) : 0;
  }
  let spent = order.reduce((sum, ticker) => sum + (shares[ticker] ?? 0) * (prices[ticker] ?? 0), 0);
  let left = cash - spent;
  while (true) {
    let best: string | null = null;
    let gap: number | null = null;
    for (const ticker of order) {
      const price = prices[ticker] ?? 0;
      if (price > left + EPS || ((shares[ticker] ?? 0) + 1) * price > cap + EPS) continue;
      const currentGap = (dollars[ticker] ?? 0) - (shares[ticker] ?? 0) * price;
      if (best === null || currentGap > (gap ?? 0) + EPS) {
        best = ticker;
        gap = currentGap;
      }
    }
    if (best === null) break;
    shares[best] = (shares[best] ?? 0) + 1;
    left -= prices[best] ?? 0;
  }
  return shares;
}

export function sizeWeights(input: {
  readonly rows: readonly WeightRow[];
  readonly cfg: BudgetConfig;
  readonly budget?: number | null;
  readonly prices?: Record<string, number>;
  readonly whole?: boolean | null;
  readonly cents?: boolean;
  readonly top?: number | null;
}): WeightsResult {
  const budget = requireBudget(input.cfg, input.budget ?? null);
  const bufPct = asNumber(input.cfg.cash_buffer_pct) ?? 10;
  const capPct = asNumber(input.cfg.max_position_pct) ?? 25;
  const minOrder = asNumber(input.cfg.min_order_usd) ?? 5;
  if (!(bufPct >= 0 && bufPct < 100)) throw new TraderBudgetError("cash_buffer_pct must be between 0 and 100");
  if (!(capPct > 0 && capPct <= 100)) throw new TraderBudgetError("max_position_pct must be above 0 and at most 100");
  const whole = input.whole ?? !input.cfg.fractional;
  const prices = input.prices ?? {};

  const normalised = normalise(input.rows, input.cfg.blocked, input.top ?? null);
  let keep = normalised.keep;
  const dropped = [...normalised.dropped];
  if (keep.length === 0) throw new TraderBudgetError("nothing to size: no weights left after the blocked list");

  const cashBuffer = pythonRound(budget * bufPct / 100, 2);
  const investable = pythonRound(budget - cashBuffer, 2);
  const cap = pythonRound(budget * capPct / 100, 2);
  const unit = input.cents || whole ? 0.01 : 1;

  if (whole) {
    const missing = keep.filter((row) => !prices[row.ticker]).map((row) => row.ticker);
    if (missing.length > 0) {
      throw new TraderBudgetError(
        `whole shares need a price for: ${missing.join(", ")} (add them to trader/prices.json)`,
      );
    }
  }

  let live = keep;
  let dollars: Record<string, number> = {};
  let capped = new Set<string>();
  let shares: Record<string, number> | null = null;
  while (true) {
    live = keep.map((row) => ({ ...row }));
    const total = live.reduce((sum, row) => sum + (row.source_weight ?? row.weight), 0);
    for (const row of live) row.weight = 100 * (row.source_weight ?? row.weight) / total;
    const allocated = allocate(live, investable, cap);
    capped = allocated.capped;
    const order = [...live].sort((left, right) => (allocated.alloc[right.ticker] ?? 0) - (allocated.alloc[left.ticker] ?? 0)).map((row) => row.ticker);
    dollars = roundToUnit(allocated.alloc, capped, order, cap, unit);
    shares = null;
    if (whole) {
      shares = wholeShares(dollars, prices, order, cap, Object.values(dollars).reduce((sum, value) => sum + value, 0));
      dollars = Object.fromEntries(order.map((ticker) => [ticker, pythonRound((shares?.[ticker] ?? 0) * (prices[ticker] ?? 0), 2)]));
    }
    const small = live.filter((row) => (dollars[row.ticker] ?? 0) < minOrder - EPS);
    if (small.length === 0) break;
    const worst = [...small].sort((left, right) => {
      const weight = (left.source_weight ?? left.weight) - (right.source_weight ?? right.weight);
      return weight !== 0 ? weight : left.ticker.localeCompare(right.ticker);
    })[0]!;
    const reason = whole && shares !== null && shares[worst.ticker] === 0 && (prices[worst.ticker] ?? 0) > 0
      ? `one share costs $${numText(prices[worst.ticker] ?? 0)}, more than its slice; it cannot be bought in whole shares`
      : `its slice ($${numText(dollars[worst.ticker] ?? 0)}) is under your $${numText(minOrder)} minimum order`;
    dropped.push({ ticker: worst.ticker, reason });
    keep = keep.filter((row) => row.ticker !== worst.ticker);
    if (keep.length === 0) throw new TraderBudgetError("every slice is under your minimum order; raise the budget or hold fewer stocks");
  }

  const positions = [...live].sort((left, right) => right.weight - left.weight).map((row) => {
    const position = {
      ticker: row.ticker,
      name: row.name,
      weight: pythonRound(row.weight, 2),
      source_weight: row.source_weight ?? row.weight,
      dollars: dollars[row.ticker] ?? 0,
      capped: capped.has(row.ticker),
    } as WeightsResult["positions"][number];
    const price = prices[row.ticker];
    if (price !== undefined) {
      position.price = price;
      position.shares = whole && shares !== null ? shares[row.ticker] ?? 0 : pythonRound((dollars[row.ticker] ?? 0) / price, 4);
    }
    return position;
  });
  const invested = pythonRound(positions.reduce((sum, item) => sum + item.dollars, 0), 2);
  return {
    budget,
    cash_buffer_pct: bufPct,
    cash_buffer: cashBuffer,
    investable,
    max_position_pct: capPct,
    cap,
    min_order_usd: minOrder,
    whole_shares: Boolean(whole),
    positions,
    invested,
    idle: pythonRound(investable - invested, 2),
    dropped,
  };
}

export function ordersFrom(result: WeightsResult, source = ""): WeightOrder[] {
  const orders: WeightOrder[] = [];
  for (const position of result.positions) {
    if (!(position.dollars > 0)) continue;
    let why = `${position.weight.toFixed(2)}% of the split`;
    if (source !== "") why = `${why}, weights from ${source}`;
    if (position.capped) why += `; capped at ${numText(result.max_position_pct)}% of the ${moneyText(result.budget)} budget`;
    const order: WeightOrder = {
      symbol: position.ticker,
      side: "buy",
      type: "market",
      time_in_force: "day",
      why,
    };
    if (result.whole_shares) order.qty = String(Math.trunc(position.shares ?? 0));
    else order.notional = numText(position.dollars);
    orders.push(order);
  }
  return orders;
}
