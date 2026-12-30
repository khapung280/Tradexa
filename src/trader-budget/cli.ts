import { existsSync } from "node:fs";
import { newYorkStamp, parseNow } from "../trader-entry/time.js";
import { TraderEntryError } from "../trader-entry/errors.js";
import { loadConfig, readJson, requireBudget } from "./config.js";
import { TraderBudgetError } from "./errors.js";
import { applyPaperBudgetToBudgetConfig, paperSymbolAllowed, requiresLivePaperBudget } from "./paperApply.js";
import { requirePaperBudgetConfig } from "./paperConfig.js";
import { asNumber, priceText, roundCent } from "./money.js";
import { writeOrders } from "./persist.js";
import { freshPrice, loadPriceMap } from "./prices.js";
import { planReport, weightsReport } from "./report.js";
import { bracketOrder, sizeTrade } from "./sizeTrade.js";
import {
  DEFAULT_CONFIG_PATH,
  DEFAULT_ORDERS_PATH,
  DEFAULT_PLAN_PATH,
  DEFAULT_PORTFOLIO_PATH,
  DEFAULT_PRICES_PATH,
  FRESH_MINUTES,
} from "./types.js";
import { ordersFrom, parseWeights, sizeWeights, weightsFromArg } from "./weights.js";

type Flags = Record<string, string | boolean>;

export async function runTraderBudget(argv: string[], io: {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
} = {}): Promise<number> {
  const log = io.log ?? ((line: string) => console.log(line));
  const error = io.error ?? ((line: string) => console.error(line));
  try {
    const flags = parseArgs(argv);
    const configPath = flag(flags, "config") ?? DEFAULT_CONFIG_PATH;
    let cfg = loadConfig(configPath);
    if (requiresLivePaperBudget(configPath, flags.paper === true)) {
      const paper = requirePaperBudgetConfig(configPath);
      cfg = applyPaperBudgetToBudgetConfig(cfg, paper);
    }
    const budgetFlag = numberFlag(flags, "budget");
    if (flags.weights === true || flags.targets === true || flags.limit === true || flags.write === true) {
      // presence checks happen below
    }
    if (typeof flags.weights === "string" || typeof flags.targets === "string") {
      if (flags.limit !== undefined) {
        throw new TraderBudgetError("weights mode and single-trade bracket sizing are never mixed");
      }
      return runWeights(flags, cfg, budgetFlag, log);
    }
    if (flags.top !== undefined || flags["whole-shares"] === true || flags.cents === true) {
      throw new TraderBudgetError("--top, --whole-shares and --cents work with --weights or --targets");
    }
    return runPlan(flags, cfg, budgetFlag, log);
  } catch (caught) {
    const message = caught instanceof TraderBudgetError || caught instanceof TraderEntryError
      ? caught.message
      : caught instanceof Error ? caught.message : "trader-budget failed";
    error(`trader-budget: ${message}`);
    return 1;
  }
}

function runPlan(flags: Flags, cfg: ReturnType<typeof loadConfig>, budgetFlag: number | null, log: (line: string) => void): number {
  requireBudget(cfg, budgetFlag);
  const nowMs = parseNow(flag(flags, "now"));
  const today = newYorkStamp(nowMs)?.dateKey ?? null;
  const planPath = flag(flags, "plan") ?? DEFAULT_PLAN_PATH;
  const plan = readJson(planPath, "plan (run trader-exit first, or use --weights for a split)");
  let limit: number | null = null;
  if (flags.limit !== undefined) {
    if (flags.limit === true || flags.limit === "plan") {
      limit = asNumber((plan as { entry?: unknown }).entry);
    } else {
      limit = asNumber(flags.limit);
      if (limit === null || !(limit > 0)) throw new TraderBudgetError("--limit wants a price, like --limit 364.00");
    }
  }
  const symbol = String((plan as { symbol?: unknown }).symbol ?? "").toUpperCase();
  if (requiresLivePaperBudget(flag(flags, "config") ?? DEFAULT_CONFIG_PATH, flags.paper === true)) {
    const paper = requirePaperBudgetConfig(flag(flags, "config") ?? DEFAULT_CONFIG_PATH);
    if (symbol !== "" && !paperSymbolAllowed(paper, symbol)) {
      throw new TraderBudgetError(`${symbol} is not in allowed_symbols`);
    }
  }
  const notes: string[] = [];
  let price: number | null = null;
  const pricesPath = flag(flags, "prices") ?? (existsSync(DEFAULT_PRICES_PATH) ? DEFAULT_PRICES_PATH : null);
  if (pricesPath !== null && limit === null && symbol !== "") {
    const doc = readJson(pricesPath, "prices");
    const fresh = freshPrice(doc, symbol, nowMs);
    if (fresh.price !== null && fresh.fresh) {
      price = fresh.price;
      const planEntry = asNumber((plan as { entry?: unknown }).entry) ?? 0;
      if (roundCent(fresh.price) > roundCent(planEntry)) {
        const stamp = fresh.timeMs === null ? null : newYorkStamp(fresh.timeMs);
        const hhmm = stamp === null ? "" : `${String(stamp.hour).padStart(2, "0")}:${String(stamp.minute).padStart(2, "0")}`;
        notes.push(
          `${symbol} last ${priceText(fresh.price)} (as of ${hhmm} New York) is above the plan's entry ${priceText(planEntry)}, so the risk is bigger: sized at ${priceText(fresh.price)}.`,
        );
      }
    } else if (fresh.price !== null) {
      const stamp = fresh.timeMs === null ? null : newYorkStamp(fresh.timeMs);
      const when = stamp === null
        ? "undated"
        : `from ${stamp.dateKey} ${String(stamp.hour).padStart(2, "0")}:${String(stamp.minute).padStart(2, "0")} New York`;
      notes.push(`${symbol} in ${pricesPath} is ${when}: not used (older than ${FRESH_MINUTES} minutes). Sized at the plan's entry.`);
    }
  }
  let cash: number | null = null;
  const portfolioPath = flag(flags, "portfolio") ?? DEFAULT_PORTFOLIO_PATH;
  if (existsSync(portfolioPath)) {
    const portfolio = readJson(portfolioPath, "portfolio");
    cash = portfolio !== null && typeof portfolio === "object" ? asNumber((portfolio as { cash?: unknown }).cash) : null;
  }
  const sizing = sizeTrade({ plan, cfg, budget: budgetFlag, limit, price, cash, today });
  const order = bracketOrder(sizing);
  const writePath = flags.write === true ? DEFAULT_ORDERS_PATH : typeof flags.write === "string" ? flags.write : null;
  if (order !== null && writePath !== null) {
    writeOrders(writePath, [order], cfg, `trader/plan.json (${sizing.symbol} ${sizing.setup || "plan"} ${sizing.date ?? today})`, nowMs);
  }
  if (flags.json === true) {
    log(JSON.stringify({ sizing, orders: order === null ? [] : [order], notes }, null, 2));
  } else {
    for (const line of planReport(sizing, order, notes)) log(line);
    if (order !== null && writePath !== null) log(`Wrote 1 proposed bracket order to ${writePath}`);
  }
  return order === null ? 1 : 0;
}

function runWeights(flags: Flags, cfg: ReturnType<typeof loadConfig>, budgetFlag: number | null, log: (line: string) => void): number {
  requireBudget(cfg, budgetFlag);
  let source = "";
  const rows = typeof flags.weights === "string"
    ? parseWeights(weightsFromArg(flags.weights))
    : (() => {
      const data = readJson(String(flags.targets), "weights file");
      if (data !== null && typeof data === "object" && !Array.isArray(data) && typeof (data as { source?: unknown }).source === "string") {
        source = (data as { source: string }).source;
      }
      return parseWeights(data);
    })();
  let prices = typeof flags.prices === "string" ? loadPriceMap(readJson(flags.prices, "prices")) : {};
  if (Object.keys(prices).length === 0 && existsSync(DEFAULT_PRICES_PATH) && flags.prices === undefined) {
    prices = loadPriceMap(readJson(DEFAULT_PRICES_PATH, "prices"));
  }
  const whole = flags["whole-shares"] === true ? true : null;
  const result = sizeWeights({
    rows,
    cfg,
    budget: budgetFlag,
    prices,
    whole,
    cents: flags.cents === true,
    top: intFlag(flags, "top"),
  });
  const orders = ordersFrom(result, source);
  const writePath = flags.write === true ? DEFAULT_ORDERS_PATH : typeof flags.write === "string" ? flags.write : null;
  if (writePath !== null) writeOrders(writePath, orders, cfg, source, parseNow(flag(flags, "now")));
  if (flags.json === true) log(JSON.stringify({ result, orders }, null, 2));
  else {
    for (const line of weightsReport(result, orders, source)) log(line);
    if (writePath !== null) log(`Wrote ${orders.length} proposed orders to ${writePath}`);
  }
  return 0;
}

function parseArgs(argv: string[]): Flags {
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i] ?? "";
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    const next = argv[i + 1];
    if ((key === "write" || key === "limit" || key === "json" || key === "whole-shares" || key === "cents" || key === "paper") && (next === undefined || next.startsWith("--"))) {
      flags[key] = key === "limit" ? "plan" : true;
    } else if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return flags;
}

function flag(flags: Flags, name: string): string | null {
  const value = flags[name];
  return typeof value === "string" ? value : null;
}

function numberFlag(flags: Flags, name: string): number | null {
  const value = flag(flags, name);
  if (value === null) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new TraderBudgetError(`--${name} is not a number: ${JSON.stringify(value)}`);
  return parsed;
}

function intFlag(flags: Flags, name: string): number | null {
  const value = numberFlag(flags, name);
  if (value === null) return null;
  if (!Number.isInteger(value)) throw new TraderBudgetError(`--${name} wants a whole number`);
  return value;
}
