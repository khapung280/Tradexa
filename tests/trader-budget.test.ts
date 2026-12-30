import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runTraderBudget } from "../src/trader-budget/cli.ts";
import { loadConfig } from "../src/trader-budget/config.ts";
import { TraderBudgetError } from "../src/trader-budget/errors.ts";
import { bracketOrder, sizeTrade } from "../src/trader-budget/sizeTrade.ts";
import { ordersFrom, parseWeights, sizeWeights, weightsFromArg } from "../src/trader-budget/weights.ts";
import type { BudgetConfig } from "../src/trader-budget/types.ts";

const CFG = "tests/fixtures/trader-budget/config.example.json";
const PLAN = "tests/fixtures/trader-budget/plan-tsla.json";
const TARGETS = "tests/fixtures/trader-budget/targets.example.json";
const TOP5 = "tests/fixtures/trader-budget/berkshire-q2-2026-top5.json";
const ORDERS = "tests/fixtures/trader-risk/orders-tsla.json";
const NOW = "2026-10-19 10:15";
const TODAY = "2026-10-19";
const REEL_V1 = { AAPL: 1250, AXP: 1119, GOOGL: 823, KO: 708, BAC: 600 };
const PRICES = { AAPL: 341.27, AXP: 309.84, GOOGL: 353.78, KO: 90.11, BAC: 53.96 };
const V1 = {
  budget: 5000,
  cash_buffer_pct: 10,
  max_position_pct: 25,
  max_order_usd: 2000,
  min_order_usd: 5,
  fractional: true,
  paper: true,
  blocked: [] as string[],
};

function cfg(over: Record<string, unknown> = {}): BudgetConfig {
  return { ...loadConfig(CFG), ...over } as BudgetConfig;
}

function v1(over: Record<string, unknown> = {}): BudgetConfig {
  return { ...loadConfig(null), ...V1, ...over } as BudgetConfig;
}

function plan(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...JSON.parse(readFileSync(PLAN, "utf8")) as Record<string, unknown>, ...over };
}

function rows(path: string) {
  return parseWeights(JSON.parse(readFileSync(path, "utf8")));
}

function dollars(result: { positions: Array<{ ticker: string; dollars: number }> }) {
  return Object.fromEntries(result.positions.map((item) => [item.ticker, item.dollars]));
}

async function cli(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runTraderBudget(argv, {
    log: (line) => out.push(line),
    error: (line) => err.push(line),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function pricesDoc(price: number, quoteTime = "2026-10-19T14:52:13Z") {
  return {
    as_of: quoteTime,
    source: "yahoo",
    prices: { TSLA: price },
    detail: { TSLA: { prev_close: 354.72, time: quoteTime, source: "yahoo" } },
  };
}

describe("trader-budget reel sizing", () => {
  it("sizes the TSLA example to 8 shares bound by the max loss", () => {
    const sizing = sizeTrade({ plan: plan(), cfg: cfg(), today: TODAY });
    expect(sizing.qty).toBe(8);
    expect(sizing.bound_by).toBe("max loss");
    expect(sizing.risk_per_share).toBe(5.86);
    expect(sizing.cost).toBe(2913.44);
    expect(sizing.max_loss).toBe(46.88);
    expect(sizing.reward_risk).toBe(1);
    expect(sizing.cash_buffer).toBe(500);
    expect(sizing.limits.map((item) => [item.name, item.shares])).toEqual([
      ["max loss", 8],
      ["position cap", 10],
      ["max order", 10],
      ["cash", 12],
    ]);
    expect(sizing.limits.filter((item) => item.binds).map((item) => item.name)).toEqual(["max loss"]);
    expect(sizing.refusal).toBeNull();
  });

  it("writes the Alpaca bracket proposal shape", () => {
    const order = bracketOrder(sizeTrade({ plan: plan(), cfg: cfg(), today: TODAY }));
    expect(order).not.toBeNull();
    const fixture = JSON.parse(readFileSync(ORDERS, "utf8")) as { orders: unknown[] };
    expect(order).toEqual(fixture.orders[0]);
    expect(order?.why).toContain("bound by your $50 max loss");
    expect(order?.why).toContain("$46.88");
  });

  it("sizes a limit order at the plan entry or a named price", () => {
    const atPlan = bracketOrder(sizeTrade({ plan: plan(), cfg: cfg(), limit: 364.18, today: TODAY }));
    expect([atPlan?.type, atPlan?.limit_price, atPlan?.qty]).toEqual(["limit", "364.18", "8"]);
    const named = sizeTrade({ plan: plan(), cfg: cfg(), limit: 364, today: TODAY });
    expect([named.risk_per_share, named.qty, named.max_loss]).toEqual([5.68, 8, 45.44]);
    expect(bracketOrder(named)?.limit_price).toBe("364.00");
  });
});

describe("trader-budget plan rules", () => {
  it("lets each of the four limits bind on its own", () => {
    expect(sizeTrade({ plan: plan(), cfg: cfg({ max_order_usd: 1000 }), today: TODAY }).bound_by).toBe("max order");
    const cap = sizeTrade({ plan: plan(), cfg: cfg({ max_position_pct: 20 }), today: TODAY });
    expect([cap.qty, cap.bound_by]).toEqual([2, "position cap"]);
    const cash = sizeTrade({ plan: plan(), cfg: cfg(), cash: 1200, today: TODAY });
    expect([cash.qty, cash.bound_by, cash.cash_available]).toEqual([1, "cash", 700]);
    const loss = sizeTrade({ plan: plan(), cfg: cfg({ max_loss_per_trade_usd: 100 }), today: TODAY });
    expect([loss.qty, loss.bound_by]).toEqual([10, "position cap"]);
    const maxLossOnly = sizeTrade({
      plan: plan(),
      cfg: cfg({ max_loss_per_trade_usd: 20, max_position_pct: 100, max_order_usd: 10000 }),
      today: TODAY,
    });
    expect(maxLossOnly.bound_by).toBe("max loss");
    expect(maxLossOnly.qty).toBe(3);
  });

  it("refuses zero shares and a stop that risks more than the max loss", async () => {
    const sizing = sizeTrade({ plan: plan({ stop: 300 }), cfg: cfg(), today: TODAY });
    expect(sizing.qty).toBe(0);
    expect(sizing.refusal).toContain("more than your $50 max loss per trade");
    expect(bracketOrder(sizing)).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), "trader-budget-"));
    const planPath = join(dir, "plan.json");
    const out = join(dir, "orders.json");
    writeFileSync(planPath, JSON.stringify(plan({ stop: 300 })));
    const ran = await cli(["--plan", planPath, "--config", CFG, "--portfolio", join(dir, "none"), "--now", NOW, "--write", out]);
    expect(ran.code).toBe(1);
    expect(ran.out).toContain("No order:");
    expect(existsSync(out)).toBe(false);
  });

  it("uses a fresh higher price and ignores a lower or stale price", async () => {
    const higher = sizeTrade({ plan: plan(), cfg: cfg({ min_reward_risk: 0 }), price: 366.475, today: TODAY });
    expect([higher.entry, higher.entry_from, higher.risk_per_share]).toEqual([366.48, "price", 8.16]);
    expect([higher.qty, higher.max_loss, higher.reward_risk]).toEqual([6, 48.96, 0.44]);
    expect(higher.refusal).toBeNull();
    const refused = sizeTrade({ plan: plan(), cfg: cfg(), price: 366.475, today: TODAY });
    expect(refused.refusal).toContain("reward:risk 0.44 (target 370.04, entry 366.48, stop 358.32) is under your minimum 1");
    expect(bracketOrder(refused)).toBeNull();
    const lower = sizeTrade({ plan: plan(), cfg: cfg(), price: 363, today: TODAY });
    expect([lower.entry, lower.qty]).toEqual([364.18, 8]);

    const dir = mkdtempSync(join(tmpdir(), "trader-budget-px-"));
    const prices = join(dir, "prices.json");
    writeFileSync(prices, JSON.stringify(pricesDoc(366.475)));
    const base = ["--plan", PLAN, "--config", CFG, "--portfolio", join(dir, "none"), "--prices", prices, "--json"];
    const fresh = JSON.parse((await cli([...base, "--now", "2026-10-19 10:55"])).out) as {
      sizing: { qty: number };
      orders: unknown[];
      notes: string[];
    };
    expect(fresh.sizing.qty).toBe(6);
    expect(fresh.orders).toEqual([]);
    expect(fresh.notes[0]).toContain("above the plan's entry");
    const stale = JSON.parse((await cli([...base, "--now", "2026-10-19 11:30"])).out) as {
      sizing: { qty: number };
      notes: string[];
    };
    expect(stale.sizing.qty).toBe(8);
    expect(stale.notes[0]).toContain("not used");
    const missing = await cli(["--plan", PLAN, "--config", CFG, "--portfolio", join(dir, "none"), "--now", NOW, "--json"]);
    expect(JSON.parse(missing.out).sizing.qty).toBe(8);
  });

  it("caps size with portfolio cash and refuses invalid plans", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trader-budget-pf-"));
    const portfolio = join(dir, "portfolio.json");
    writeFileSync(portfolio, JSON.stringify({ cash: 1200, positions: [] }));
    const sized = JSON.parse((await cli(["--plan", PLAN, "--config", CFG, "--portfolio", portfolio, "--now", NOW, "--json"])).out) as {
      sizing: { qty: number; bound_by: string };
    };
    expect([sized.sizing.qty, sized.sizing.bound_by]).toEqual([1, "cash"]);

    const cases: Array<[Record<string, unknown>, string]> = [
      [{ stop: 365 }, "not below the entry"],
      [{ target: 360 }, "already happened"],
      [{ target: null }, "positive target"],
      [{ side: "sell" }, "long (buy) day trades only"],
      [{ symbol: "" }, "no symbol"],
    ];
    for (const [change, words] of cases) {
      expect(() => sizeTrade({ plan: plan(change), cfg: cfg(), today: TODAY })).toThrow(TraderBudgetError);
      try {
        sizeTrade({ plan: plan(change), cfg: cfg(), today: TODAY });
      } catch (error) {
        expect(String(error)).toContain(words);
      }
    }
    expect(() => sizeTrade({ plan: plan(), cfg: cfg(), price: 371, today: TODAY })).toThrow(/already happened/);
    expect(() => sizeTrade({ plan: plan(), cfg: cfg({ blocked: ["tsla"] }), today: TODAY })).toThrow(/blocked list/);
    expect(() => sizeTrade({ plan: plan(), cfg: cfg(), today: "2026-10-20" })).toThrow(/make a new plan/);
  });

  it("refuses an order under the minimum and a missing explicit budget", async () => {
    const cheap = sizeTrade({
      plan: plan({ symbol: "ABC", entry: 4, stop: 3, target: 5 }),
      cfg: cfg({ max_loss_per_trade_usd: 1 }),
      today: TODAY,
    });
    expect(cheap.qty).toBe(1);
    expect(cheap.refusal).toContain("under your $5 minimum order");
    expect(bracketOrder(cheap)).toBeNull();

    const dir = mkdtempSync(join(tmpdir(), "trader-budget-nobudget-"));
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, JSON.stringify({ cash_buffer_pct: 10, max_loss_per_trade_usd: 50 }));
    const missingBudget = await cli(["--plan", PLAN, "--config", configPath, "--now", NOW]);
    expect(missingBudget.code).toBe(1);
    expect(missingBudget.err).toContain("no budget");
    const missingLoss = await cli(["--plan", PLAN, "--config", configPath, "--budget", "5000", "--now", NOW]);
    writeFileSync(configPath, JSON.stringify({ budget: 5000, cash_buffer_pct: 10 }));
    const noLoss = await cli(["--plan", PLAN, "--config", configPath, "--now", NOW]);
    expect(noLoss.code).toBe(1);
    expect(noLoss.err).toContain("no max loss");
    expect(missingLoss.code).toBe(0);
  });
});

describe("trader-budget CLI writes and weights", () => {
  it("writes one proposed bracket order atomically", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trader-budget-write-"));
    const out = join(dir, "trader", "orders.json");
    const ran = await cli(["--plan", PLAN, "--config", CFG, "--portfolio", join(dir, "none"), "--now", NOW, "--write", out]);
    expect(ran.code, ran.err).toBe(0);
    expect(ran.out).toContain("Size: 8 shares of TSLA = $2,913.44 at 364.18");
    expect(ran.out).toContain("8 x 5.86 = $46.88");
    expect(ran.out).toContain("<- binds");
    expect(ran.out).toContain("Nothing was placed");
    const doc = JSON.parse(readFileSync(out, "utf8")) as {
      status: string;
      paper: boolean;
      created_at: string;
      orders: Array<{ plan: { max_loss: number } }>;
      ordersEnabled: boolean;
    };
    expect(doc.status).toBe("proposed");
    expect(doc.paper).toBe(true);
    expect(doc.created_at).toBe("2026-10-19T14:15:00Z");
    expect(doc.orders).toHaveLength(1);
    expect(doc.orders[0]?.plan.max_loss).toBe(46.88);
    expect(doc.ordersEnabled).toBe(false);
    const limited = JSON.parse((await cli(["--plan", PLAN, "--config", CFG, "--portfolio", join(dir, "none"), "--now", NOW, "--limit", "--json"])).out) as {
      sizing: { qty: number };
      orders: Array<{ limit_price: string }>;
    };
    expect(limited.sizing.qty).toBe(8);
    expect(limited.orders[0]?.limit_price).toBe("364.18");
  });

  it("allocates the weights reel, caps, redistributes, and keeps whole shares separate", async () => {
    const checkReel = (result: ReturnType<typeof sizeWeights>) => {
      expect(dollars(result)).toEqual(REEL_V1);
      expect(result.cash_buffer).toBe(500);
      expect(result.invested).toBe(4500);
      expect(result.idle).toBe(0);
      expect(result.cap).toBe(1250);
      expect(result.positions.filter((item) => item.capped).map((item) => item.ticker)).toEqual(["AAPL"]);
    };
    checkReel(sizeWeights({ rows: rows(TOP5), cfg: v1() }));
    checkReel(sizeWeights({ rows: rows(TARGETS), cfg: v1() }));
    checkReel(sizeWeights({
      rows: parseWeights(weightsFromArg("AAPL=22.04,AXP=17.14,GOOGL=12.62,KO=10.86,BAC=9.20")),
      cfg: v1(),
    }));
    const shown = Object.fromEntries(sizeWeights({ rows: rows(TOP5), cfg: v1() }).positions.map((item) => [item.ticker, Math.round(item.weight * 10) / 10]));
    expect(shown).toEqual({ AAPL: 30.7, AXP: 23.9, GOOGL: 17.6, KO: 15.1, BAC: 12.8 });

    const orders = ordersFrom(sizeWeights({ rows: rows(TOP5), cfg: v1() }), "a 13F");
    expect(orders[0]).toMatchObject({ symbol: "AAPL", side: "buy", notional: "1250", type: "market", time_in_force: "day" });
    expect(orders[0]?.why).toContain("capped at 25%");
    expect(orders.map((item) => item.notional)).toEqual(["1250", "1119", "823", "708", "600"]);
    expect(orders.every((item) => item.qty === undefined)).toBe(true);

    const cents = sizeWeights({ rows: rows(TOP5), cfg: v1(), cents: true });
    expect(dollars(cents).AAPL).toBe(1250);
    expect(Object.values(dollars(cents)).reduce((sum, value) => sum + value, 0)).toBeCloseTo(4500, 2);
    expect(dollars(cents).AXP).toBeCloseTo(1118.13, 2);

    const redistributed = sizeWeights({
      rows: parseWeights({ A: 60, B: 30, C: 10 }),
      cfg: v1({ budget: 1000, cash_buffer_pct: 0, max_position_pct: 40, min_order_usd: 1 }),
    });
    expect(dollars(redistributed)).toEqual({ A: 400, B: 400, C: 200 });

    const idle = sizeWeights({ rows: parseWeights({ AAPL: 50, KO: 50 }), cfg: v1() });
    expect(dollars(idle)).toEqual({ AAPL: 1250, KO: 1250 });
    expect(idle.idle).toBe(2000);

    const dropped = sizeWeights({
      rows: parseWeights({ A: 90, B: 7, C: 3 }),
      cfg: v1({ budget: 100, cash_buffer_pct: 10, max_position_pct: 100, min_order_usd: 5 }),
    });
    expect(dollars(dropped).C).toBeUndefined();
    expect(Object.values(dollars(dropped)).reduce((sum, value) => sum + value, 0)).toBe(90);
    expect(dropped.dropped[0]?.ticker).toBe("C");

    const blocked = sizeWeights({ rows: rows(TOP5), cfg: v1({ blocked: ["ko"] }) });
    expect(dollars(blocked).KO).toBeUndefined();
    expect(blocked.invested).toBe(4500);

    expect(() => sizeWeights({ rows: rows(TOP5), cfg: v1({ fractional: false }) })).toThrow(/whole shares need a price/);
    const whole = sizeWeights({ rows: rows(TOP5), cfg: v1({ fractional: false }), prices: PRICES });
    expect(whole.whole_shares).toBe(true);
    for (const position of whole.positions) {
      expect(position.shares).toBe(Math.trunc(position.shares ?? 0));
      expect(position.dollars).toBeCloseTo((position.shares ?? 0) * PRICES[position.ticker as keyof typeof PRICES], 2);
      expect(position.dollars).toBeLessThanOrEqual(1250);
    }
    expect(whole.invested + whole.idle).toBeCloseTo(4500, 2);
    expect(ordersFrom(whole).every((item) => item.qty !== undefined && item.notional === undefined)).toBe(true);
  });

  it("keeps weights CLI separate from bracket sizing and makes no broker calls", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trader-budget-w-"));
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, JSON.stringify(V1));
    const out = join(dir, "trader", "orders.json");
    const ran = await cli(["--targets", TARGETS, "--config", configPath, "--write", out]);
    expect(ran.code, ran.err).toBe(0);
    expect(ran.out).toContain("left idle");
    expect(ran.out).toContain("require_stop");
    const doc = JSON.parse(readFileSync(out, "utf8")) as { orders: Array<{ symbol: string; order_class?: string }> };
    expect(doc.orders.map((item) => item.symbol)).toEqual(["AAPL", "AXP", "GOOGL", "KO", "BAC"]);
    expect(doc.orders.every((item) => item.order_class === undefined)).toBe(true);
    const mixed = await cli(["--weights", "AAPL=40,KO=60", "--config", configPath, "--limit", "--write", out]);
    expect(mixed.code).toBe(1);
    expect(mixed.err).toContain("never mixed");
    const source = readFileSync("src/trader-budget/cli.ts", "utf8") + readFileSync("src/trader-budget/sizeTrade.ts", "utf8");
    expect(source).not.toMatch(/fetch\(|alpaca\.markets|submitOrder|place_stock_order\(/);
  });
});
