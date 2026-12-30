import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { parseNow } from "../src/trader-entry/time.ts";
import { check } from "../src/trader-risk/check.ts";
import { runTraderRisk } from "../src/trader-risk/cli.ts";
import { loadRiskConfig } from "../src/trader-risk/config.ts";
import { fingerprint } from "../src/trader-risk/fingerprint.ts";
import { assessFromFiles } from "../src/trader-risk/run.ts";
import type { RiskConfig, RiskOrder } from "../src/trader-risk/types.ts";

const CFG = "tests/fixtures/trader-risk/config.example.json";
const TSLA_PATH = "tests/fixtures/trader-risk/orders-tsla.json";
const NOW = "2026-10-19 10:15";
const TODAY = "2026-10-19";
const QUOTE_MS = Date.parse("2026-10-19T14:52:13Z");
const FRESH_ACCOUNT = { cash: 5000, positions: [] };
const EMPTY_BROKER = { orders: [] as unknown[] };

function cfg(over: Record<string, unknown> = {}): RiskConfig {
  return { ...loadRiskConfig(CFG), ...over } as RiskConfig;
}

function tsla(over: Record<string, unknown> = {}): RiskOrder {
  const order = JSON.parse(readFileSync(TSLA_PATH, "utf8")).orders[0] as RiskOrder;
  return { ...order, ...over };
}

function bracket(sym: string, qty: number, entry: number, stop: number, target: number): RiskOrder {
  return {
    symbol: sym,
    side: "buy",
    qty: String(qty),
    type: "market",
    time_in_force: "day",
    order_class: "bracket",
    take_profit_limit_price: target.toFixed(2),
    stop_loss_stop_price: stop.toFixed(2),
    plan: { entry, stop, target },
  };
}

function placed(sym: string, side = "buy", day = TODAY, maxLoss: number | null = 46.88, kind?: string, status = "placed") {
  const rec: Record<string, unknown> = { symbol: sym, side, status, date: day, at: `${day}T10:20:00-04:00` };
  if (maxLoss !== null) rec.max_loss = maxLoss;
  if (kind) rec.kind = kind;
  return rec;
}

function run(orders: RiskOrder[], over: Record<string, unknown> = {}, extra: {
  now?: string;
  prices?: Record<string, number>;
  priceTimes?: Record<string, number | null>;
  portfolio?: unknown;
  state?: unknown;
  today?: string;
} = {}) {
  return check({
    orders,
    cfg: cfg(over),
    portfolio: extra.portfolio ?? FRESH_ACCOUNT,
    prices: extra.prices ?? {},
    state: extra.state ?? EMPTY_BROKER,
    today: extra.today ?? null,
    nowMs: parseNow(extra.now ?? NOW),
    priceTimes: extra.priceTimes ?? null,
  });
}

function reasons(res: ReturnType<typeof check>, i = 0): string {
  return (res.results[i]?.reasons ?? []).join(" | ");
}

function warnings(res: ReturnType<typeof check>, i = 0): string {
  return (res.results[i]?.warnings ?? []).join(" | ");
}

function tempFiles() {
  const dir = mkdtempSync(join(tmpdir(), "trader-risk-"));
  return {
    dir,
    orders: join(dir, "orders.json"),
    config: join(dir, "config.json"),
    portfolio: join(dir, "portfolio.json"),
    prices: join(dir, "prices.json"),
    state: join(dir, "broker.json"),
    out: join(dir, "state", "risk.json"),
  };
}

function writeReady(files: ReturnType<typeof tempFiles>, orders: unknown = JSON.parse(readFileSync(TSLA_PATH, "utf8"))) {
  writeFileSync(files.orders, JSON.stringify(orders));
  writeFileSync(files.config, readFileSync(CFG));
  writeFileSync(files.portfolio, JSON.stringify(FRESH_ACCOUNT));
  writeFileSync(files.prices, JSON.stringify({ prices: {} }));
  writeFileSync(files.state, JSON.stringify(EMPTY_BROKER));
}

async function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runTraderRisk(argv, { log: (line) => out.push(line), error: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("trader-risk reel", () => {
  it("passes the valid TSLA bracket", () => {
    const res = run([tsla()]);
    const row = res.results[0]!;
    expect(row.verdict).toBe("PASS");
    expect(row.reasons).toEqual([]);
    expect(row.kind).toBe("entry");
    expect(row.entry_ref).toBe(364.18);
    expect(row.stop).toBe(358.32);
    expect(row.target).toBe(370.04);
    expect(row.risk_per_share).toBe(5.86);
    expect(row.max_loss).toBe(46.88);
    expect(row.reward_risk).toBe(1);
    expect(row.value_usd).toBe(2913.44);
    expect(row.fingerprint).toBe("c38dc9bf3e621b26");
    expect(res.cash_after).toBe(2086.56);
    expect(res.date).toBe(TODAY);
    expect(res.paper).toBe(true);
    expect(res.ordersEnabled).toBe(false);
  });

  it("blocks one extra share over the max loss", () => {
    const res = run([tsla({ qty: "9" })]);
    expect(res.results[0]?.verdict).toBe("BLOCK");
    expect(res.results[0]?.reasons).toEqual([
      "loss: 9 shares x 5.86 risk a share = $52.74 at the stop, over your $50 max loss per trade",
    ]);
  });
});

describe("trader-risk prices and stops", () => {
  it("uses a fresh higher price and increases measured risk", () => {
    const res = run([tsla()], {}, {
      now: "2026-10-19 10:55",
      prices: { TSLA: 366.475 },
      priceTimes: { TSLA: QUOTE_MS },
    });
    const row = res.results[0]!;
    expect(row.entry_ref).toBe(366.48);
    expect(row.entry_ref_from).toBe("price");
    expect(row.risk_per_share).toBe(8.16);
    expect(reasons(res)).toContain("loss: 8 shares x 8.16 risk a share = $65.28");
  });

  it("ignores a stale price and warns", () => {
    for (const now of ["2026-10-19 11:30", "2026-10-19 10:15"]) {
      const res = run([tsla()], {}, { now, prices: { TSLA: 366.475 }, priceTimes: { TSLA: QUOTE_MS } });
      expect(res.results[0]?.verdict).toBe("PASS");
      expect(res.results[0]?.entry_ref).toBe(364.18);
      expect(warnings(res)).toContain("older than 15 minutes");
    }
  });

  it("blocks a missing stop", () => {
    const order = tsla();
    delete order.order_class;
    delete order.take_profit_limit_price;
    delete order.stop_loss_stop_price;
    order.plan = { entry: 364.18 };
    expect(reasons(run([order]))).toContain("stop: no stop");
  });

  it("blocks a wrong-side stop", () => {
    expect(reasons(run([tsla({ stop_loss_stop_price: "365.00" })]))).toContain("must be below the entry 364.18");
  });

  it("blocks a missing or wrong-side target when reward:risk is required", () => {
    const missing = tsla();
    delete missing.take_profit_limit_price;
    missing.plan = { entry: 364.18, stop: 358.32 };
    missing.order_class = "bracket";
    missing.stop_loss_stop_price = "358.32";
    expect(reasons(run([missing]))).toMatch(/take_profit_limit_price|no target/);
    expect(reasons(run([tsla({ take_profit_limit_price: "364.00" })]))).toContain("target: the target 364.00 must be above the entry 364.18");
  });

  it("blocks reward:risk below the minimum", () => {
    expect(reasons(run([tsla({ take_profit_limit_price: "368.00" })]))).toContain("reward:risk: 0.65");
  });
});

describe("trader-risk daily limits", () => {
  it("blocks when daily cumulative risk is exceeded", () => {
    const res = run([tsla()], {}, { state: { orders: [placed("AAPL"), placed("AMD"), placed("NVDA")] } });
    expect(reasons(res)).toContain("daily loss: $140.64 already at risk today plus $46.88 for this one = $187.52, over your $150");
  });

  it("blocks when the trade count is exceeded", () => {
    const res = run([tsla()], {}, { state: { orders: [placed("AAPL"), placed("AMD"), placed("NVDA")] } });
    expect(reasons(res)).toContain("trades: 3 entries placed today");
  });

  it("blocks when the daily order limit is exceeded", () => {
    const state = { orders: Array.from({ length: 10 }, (_, i) => placed(`T${i}`, "buy", TODAY, 1)) };
    expect(reasons(run([tsla()], { max_trades_per_day: 0, max_daily_loss_usd: 0 }, { state }))).toContain("daily limit");
  });

  it("blocks a duplicate within the batch", () => {
    const res = run([tsla(), tsla()]);
    expect(res.results[1]?.verdict).toBe("BLOCK");
    expect(reasons(res, 1)).toContain("duplicate: a second buy TSLA in this batch");
  });

  it("blocks a duplicate already placed today", () => {
    expect(reasons(run([tsla()], {}, { state: { orders: [placed("TSLA")] } }))).toContain("already placed today");
  });

  it("blocks a batch that collectively exceeds the limits", () => {
    const orders = ["AAA", "BBB", "CCC", "DDD"].map((sym) => bracket(sym, 1, 50, 10, 90));
    const res = run(orders);
    expect(res.results.map((row) => row.verdict)).toEqual(["PASS", "PASS", "PASS", "BLOCK"]);
    expect(reasons(res, 3)).toContain("trades: 0 entries placed today plus 3 passed earlier");
    expect(reasons(res, 3)).toContain("daily loss: $120 already at risk today plus $40 for this one = $160");
  });
});

describe("trader-risk account and asset rules", () => {
  it("blocks a blocked ticker", () => {
    expect(reasons(run([tsla()], { blocked: ["TSLA"] }))).toContain("blocked list");
  });

  it("blocks a position cap breach", () => {
    expect(reasons(run([tsla()], { max_position_pct: 25 }))).toContain("position:");
  });

  it("blocks a cash buffer breach", () => {
    expect(reasons(run([tsla()], { cash_buffer_pct: 50 }))).toContain("cash:");
  });

  it("blocks a buy that would need margin", () => {
    const res = run(
      [{ symbol: "KO", side: "buy", notional: "1500", type: "market", time_in_force: "day", plan: { entry: 90, stop: 80, target: 100 } }],
      { cash_buffer_pct: 0, max_position_pct: 100, require_stop: true, max_order_usd: 4000 },
      { portfolio: { cash: 1000, positions: [] }, prices: { KO: 90 } },
    );
    expect(reasons(res)).toContain("margin");
  });

  it("rejects a short sale", () => {
    const sell = { symbol: "TSLA", side: "sell", qty: "8", type: "market", time_in_force: "day" };
    expect(reasons(run([sell]))).toContain("short: selling more TSLA than you hold");
  });

  it("rejects a malformed bracket", () => {
    const order = tsla();
    delete order.take_profit_limit_price;
    expect(reasons(run([order]))).toContain("needs both take_profit_limit_price and stop_loss_stop_price");
  });

  it("rejects a fractional bracket quantity", () => {
    expect(reasons(run([tsla({ qty: "8.5" })]))).toContain("whole shares only");
  });

  it("rejects options and crypto by default", () => {
    const opt = { symbol: "BE270617C00100000", side: "buy", qty: "1", type: "limit", limit_price: "12.50", time_in_force: "day", plan: { entry: 12.5, stop: 1, target: 20 } };
    expect(reasons(run([opt]))).toContain("option");
    const crypto = { symbol: "BTC/USD", side: "buy", notional: "50", type: "market", time_in_force: "day" };
    expect(reasons(run([crypto]))).toContain("stocks and ETFs only");
  });
});

describe("trader-risk exits", () => {
  const portfolio = { cash: 2086.56, positions: [{ ticker: "TSLA", shares: 8, lots: [{ date: TODAY, shares: 8, cost: 2913.44 }] }] };
  const sell = { symbol: "TSLA", side: "sell", qty: "8", type: "market", time_in_force: "day" };

  it("lets a genuine holding-reducing exit pass after the entry cutoff", () => {
    const res = run([sell], { blocked: ["TSLA"], max_order_usd: 100, max_daily_loss_usd: 50 }, {
      now: "2026-10-19 15:58",
      portfolio,
      state: { orders: [placed("TSLA"), placed("AMD"), placed("NVDA")] },
    });
    expect(res.results[0]?.verdict).toBe("PASS");
    expect(res.results[0]?.kind).toBe("exit");
  });

  it("turns entry-only violations on an exit into warnings", () => {
    const res = run([sell], { blocked: ["TSLA"], max_order_usd: 100 }, {
      now: "2026-10-19 15:58",
      portfolio,
      state: { orders: [placed("TSLA"), placed("TSLA", "sell", TODAY, null, "exit")] },
    });
    expect(res.results[0]?.verdict).toBe("PASS");
    expect(warnings(res)).toContain("exit, not blocked: blocked:");
    expect(warnings(res)).toContain("exit, not blocked: duplicate:");
  });

  it("does not treat a sell that opens a short as an exit", () => {
    const res = run([{ ...sell, qty: "9" }], {}, { portfolio });
    expect(res.results[0]?.kind).toBe("entry");
    expect(reasons(res)).toContain("short: selling more TSLA than you hold (8 shares)");
  });
});

describe("trader-risk calendar", () => {
  it("rejects weekend and NYSE holiday entries", () => {
    expect(reasons(run([tsla()], {}, { now: "2026-10-17 10:15" }))).toContain("weekend");
    expect(reasons(run([tsla()], {}, { now: "2026-11-26 10:15" }))).toContain("Thanksgiving");
  });

  it("applies the early-close entry window", () => {
    expect(reasons(run([tsla()], {}, { now: "2026-11-27 12:31" }))).toContain("no new entries after 12:30");
    expect(run([tsla()], {}, { now: "2026-11-27 12:30" }).results[0]?.verdict).toBe("PASS");
    expect(run([tsla()], {}, { now: "2026-11-27 12:30" }).warnings.join(" ")).toContain("early close");
  });

  it("handles New York DST boundaries", () => {
    expect(run([tsla()], {}, { now: "2026-03-09T13:50:00Z" }).results[0]?.verdict).toBe("PASS");
    expect(run([tsla()], {}, { now: "2026-10-30T14:40:00Z" }).results[0]?.verdict).toBe("PASS");
    expect(reasons(run([tsla()], {}, { now: "2026-11-02T14:40:00Z" }))).toContain("no new entries before 09:45 New York (it is 09:40)");
  });
});

describe("trader-risk PDT and fingerprints", () => {
  it("applies the PDT guard only when configured", () => {
    const trade = (day: string) => [
      placed(`X${day.slice(-2)}`, "buy", day),
      placed(`X${day.slice(-2)}`, "sell", day, null, "exit", "filled"),
    ];
    const state = { orders: [...trade("2026-10-13"), ...trade("2026-10-14"), ...trade("2026-10-15")] };
    expect(run([tsla()], {}, { state }).results[0]?.verdict).toBe("PASS");
    expect(reasons(run([tsla()], { pdt_guard: true }, { state }))).toContain("pdt: 3 day trades in the last 5 business days");
  });

  it("changes the fingerprint when an order changes", () => {
    const order = tsla();
    expect(fingerprint(order)).toBe(fingerprint({ ...order, why: "anything", plan: {} }));
    expect(fingerprint({ ...order, qty: "9" })).not.toBe(fingerprint(order));
    expect(fingerprint({ ...order, stop_loss_stop_price: "358.00" })).not.toBe(fingerprint(order));
  });
});

describe("trader-risk files and dashboard", () => {
  it("fails closed on missing or invalid required inputs", async () => {
    const files = tempFiles();
    writeReady(files);
    const missingOrders = await cli(["--orders", join(files.dir, "none.json"), "--config", files.config, "--portfolio", files.portfolio, "--prices", files.prices, "--state", files.state, "--no-write", "--now", NOW]);
    expect(missingOrders.code).toBe(1);
    expect(missingOrders.err).toMatch(/no orders file/);
    writeFileSync(files.orders, "{");
    const invalid = await cli(["--orders", files.orders, "--config", files.config, "--portfolio", files.portfolio, "--prices", files.prices, "--state", files.state, "--no-write", "--now", NOW]);
    expect(invalid.code).toBe(1);
    expect(invalid.err).toMatch(/not valid JSON/);
    writeReady(files);
    const missingBroker = await cli(["--orders", files.orders, "--config", files.config, "--portfolio", files.portfolio, "--prices", files.prices, "--state", join(files.dir, "missing-broker.json"), "--no-write", "--now", NOW]);
    expect(missingBroker.code).toBe(1);
    expect(missingBroker.err).toMatch(/broker state/);
    const missingMaxLoss = join(files.dir, "config-no-loss.json");
    writeFileSync(missingMaxLoss, JSON.stringify({ budget: 5000, paper: true }));
    const noLoss = await cli(["--orders", files.orders, "--config", missingMaxLoss, "--portfolio", files.portfolio, "--prices", files.prices, "--state", files.state, "--no-write", "--now", NOW]);
    expect(noLoss.code).toBe(1);
    expect(noLoss.err).toMatch(/max loss/);
  });

  it("writes verdicts atomically and supports CLI flags", async () => {
    const files = tempFiles();
    writeReady(files);
    const result = await cli([
      "--orders", files.orders, "--config", files.config, "--portfolio", files.portfolio,
      "--prices", files.prices, "--state", files.state, "--now", NOW, "--out", files.out,
    ]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("PASS  #1 buy TSLA 8 shares, entry");
    expect(result.out).toContain("entry 364.18 (the plan's entry), stop 358.32, target 370.04: risk 5.86 a share");
    const rec = JSON.parse(readFileSync(files.out, "utf8")) as { date: string; results: Array<{ fingerprint: string; kind: string }> };
    expect(rec.date).toBe(TODAY);
    expect(rec.results[0]?.kind).toBe("entry");
    expect(rec.results[0]?.fingerprint).toBe(fingerprint(tsla()));
    const json = await cli([
      "--orders", files.orders, "--config", files.config, "--portfolio", files.portfolio,
      "--prices", files.prices, "--state", files.state, "--now", NOW, "--json", "--no-write",
    ]);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out).results[0].verdict).toBe("PASS");
  });

  it("serves a read-only dashboard and rejects POST", async () => {
    const files = tempFiles();
    writeReady(files);
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-risk",
      search: new URLSearchParams(`now=${NOW}`),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
      traderRiskOrdersPath: files.orders,
      traderRiskConfigPath: files.config,
      traderRiskPortfolioPath: files.portfolio,
      traderRiskPricesPath: files.prices,
      traderRiskStatePath: files.state,
      traderRiskPath: files.out,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { assessment: { pass: number; results: Array<{ verdict: string }> } | null; ordersEnabled: boolean; error: string | null };
    expect(body.error).toBeNull();
    expect(body.assessment?.pass).toBe(1);
    expect(body.assessment?.results[0]?.verdict).toBe("PASS");
    expect(body.ordersEnabled).toBe(false);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-risk",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
    });
    expect(blocked.status).toBe(405);
  });

  it("does not treat a previous day's verdict as current", () => {
    const files = tempFiles();
    writeReady(files);
    const first = assessFromFiles({
      ordersPath: files.orders,
      configPath: files.config,
      portfolioPath: files.portfolio,
      pricesPath: files.prices,
      statePath: files.state,
      outPath: files.out,
      nowText: NOW,
      write: true,
    });
    expect(first.date).toBe(TODAY);
    const next = assessFromFiles({
      ordersPath: files.orders,
      configPath: files.config,
      portfolioPath: files.portfolio,
      pricesPath: files.prices,
      statePath: files.state,
      outPath: files.out,
      nowText: "2026-10-20 10:15",
      write: true,
    });
    expect(next.date).toBe("2026-10-20");
    expect(next.results[0]?.fingerprint).toBe(first.results[0]?.fingerprint);
  });
});
