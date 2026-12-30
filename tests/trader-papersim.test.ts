import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { newYorkLocalToUtcMs, parseNow } from "../src/trader-entry/time.ts";
import { fingerprint } from "../src/trader-risk/fingerprint.ts";
import { emptyState } from "../src/trader-papersim/engine.ts";
import { loadPaperSimConfig } from "../src/trader-papersim/config.ts";
import { paperSimPerformance } from "../src/trader-papersim/performance.ts";
import { paperSimPaths } from "../src/trader-papersim/paths.ts";
import { writePaperSimState } from "../src/trader-papersim/persist.ts";
import { runTraderPaperSim } from "../src/trader-papersim/run.ts";
import type { TraderEntryBar, TraderEntryChart } from "../src/trader-entry/types.ts";
import type { RiskOrder } from "../src/trader-risk/types.ts";

const NOW = "2026-10-19 10:36";
const TODAY = "2026-10-19";
const CFG = "tests/fixtures/trader-papersim/config.example.json";
const ORDER = JSON.parse(readFileSync("tests/fixtures/trader-risk/orders-tsla.json", "utf8")) as {
  orders: RiskOrder[];
};
const PLAN = JSON.parse(readFileSync("tests/fixtures/trader-budget/plan-tsla.json", "utf8")) as Record<string, unknown>;

function bar(hour: number, minute: number, o: number, h: number, l: number, c: number, v: number | null = 10_000): TraderEntryBar {
  return { t: Math.floor(newYorkLocalToUtcMs(TODAY, hour, minute) / 1000), o, h, l, c, v };
}

function chart(symbol: string, bars: TraderEntryBar[], source = "fixture", feed = "fixture"): TraderEntryChart {
  const last = bars[bars.length - 1];
  return {
    symbol,
    bars,
    prevClose: 354.72,
    dataTime: last === undefined ? null : last.t + 300,
    source,
    feed,
    unofficial: false,
    granularity: "5m",
  };
}

function quietBars(): TraderEntryBar[] {
  return [
    bar(10, 15, 364.2, 365.0, 363.8, 364.6),
    bar(10, 20, 364.6, 365.2, 364.1, 364.8),
    bar(10, 25, 364.8, 365.4, 364.3, 365.0),
    bar(10, 30, 365.0, 365.5, 364.5, 365.1),
  ];
}

function work(extra: {
  order?: RiskOrder;
  verdict?: "PASS" | "BLOCK";
  riskDate?: string;
  plan?: Record<string, unknown>;
  config?: Record<string, unknown> | null;
  bars?: TraderEntryBar[];
  symbol?: string;
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "trader-papersim-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  mkdirSync(join(dir, "papersim"), { recursive: true });
  const order = extra.order ?? ORDER.orders[0]!;
  const orders = { ...JSON.parse(readFileSync("tests/fixtures/trader-risk/orders-tsla.json", "utf8")), orders: [order] };
  writeFileSync(join(dir, "orders.json"), JSON.stringify(orders));
  writeFileSync(join(dir, "plan.json"), JSON.stringify(extra.plan ?? PLAN));
  writeFileSync(join(dir, "state", "risk.json"), JSON.stringify({
    date: extra.riskDate ?? TODAY,
    now_new_york: "2026-10-19 10:15",
    paper: true,
    results: [{
      index: 1,
      symbol: String(order.symbol),
      side: "buy",
      kind: "entry",
      fingerprint: fingerprint(order),
      verdict: extra.verdict ?? "PASS",
      reasons: extra.verdict === "BLOCK" ? ["blocked"] : [],
      warnings: [],
      info: [],
    }],
    pass: extra.verdict === "BLOCK" ? 0 : 1,
    block: extra.verdict === "BLOCK" ? 1 : 0,
    warnings: [],
    cash_after: 5000,
    today: { orders_placed: 0, entries_placed: 0, loss_at_risk: 0, day_trades_5d: null },
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
  }));
  if (extra.config !== null) {
    writeFileSync(join(dir, "papersim", "config.json"), JSON.stringify(extra.config ?? JSON.parse(readFileSync(CFG, "utf8"))));
  }
  const symbol = extra.symbol ?? "TSLA";
  return {
    dir,
    paths: paperSimPaths({ workDir: dir }),
    charts: { [symbol]: chart(symbol, extra.bars ?? quietBars()) },
  };
}

function run(files: ReturnType<typeof work>, extra: Record<string, unknown> = {}) {
  return runTraderPaperSim({
    workDir: files.dir,
    nowText: NOW,
    charts: files.charts,
    ...extra,
  });
}

describe("trader-papersim validation", () => {
  it("simulates a valid Risk PASS order", async () => {
    const files = work();
    const result = await run(files);
    expect(result.orderAuthorized).toBe(false);
    expect(result.state.ledger[0]?.order_fingerprint).toBe(fingerprint(ORDER.orders[0]!));
    expect(result.state.ledger[0]?.status).toBe("OPEN");
    expect(result.state.ledger[0]?.broker_order_id).toBeNull();
    expect(result.state.ledger[0]?.id.startsWith("sim-")).toBe(true);
    expect(JSON.parse(readFileSync("trader/config.json", "utf8"))).toMatchObject({
      no_entries_before: "09:45",
      no_entries_after: "15:30",
      flat_by: "15:55",
      min_reward_risk: 1,
      budget: 10000,
      max_loss_per_trade_usd: 50,
      max_position_pct: 20,
      max_order_usd: 2000,
      cash_buffer_pct: 20,
    });
  });

  it("does not accept a Risk BLOCK order", async () => {
    await expect(run(work({ verdict: "BLOCK" }))).rejects.toThrow(/not PASS/);
  });

  it("fails closed when the risk file is missing", async () => {
    const files = work();
    await expect(runTraderPaperSim({
      workDir: files.dir,
      nowText: NOW,
      charts: files.charts,
      paths: { risk: join(files.dir, "missing-risk.json") },
    })).rejects.toThrow(/risk file/);
  });

  it("rejects a stale Risk verdict", async () => {
    await expect(run(work({ riskDate: "2026-10-16" }))).rejects.toThrow(/stale Risk verdict/);
  });

  it("rejects a changed order fingerprint", async () => {
    const files = work();
    const changed = { ...ORDER.orders[0]!, qty: "9" };
    writeFileSync(join(files.dir, "orders.json"), JSON.stringify({ orders: [changed] }));
    await expect(run(files)).rejects.toThrow(/fingerprint/);
  });

  it("rejects a changed plan", async () => {
    await expect(run(work({ plan: { ...PLAN, stop: 350 } }))).rejects.toThrow(/plan changed/);
  });

  it("requires explicit PaperSim configuration", async () => {
    await expect(run(work({ config: null }))).rejects.toThrow(/initial_cash|PaperSim config/);
  });
});

describe("trader-papersim market data", () => {
  it("fails when market data is missing", async () => {
    const files = work();
    await expect(runTraderPaperSim({ workDir: files.dir, nowText: NOW, charts: {} })).rejects.toThrow(/no fixture chart|market data/);
  });

  it("fails when market data is stale", async () => {
    await expect(run(work(), { nowText: "2026-10-19 11:30" })).rejects.toThrow(/stale market data/);
  });

  it("does not fill from an incomplete candle", async () => {
    const files = work({ bars: [bar(10, 10, 363.5, 364.0, 363.2, 363.8), bar(10, 15, 364.2, 365, 363.8, 364.6)] });
    const result = await run(files, { nowText: "2026-10-19 10:16" });
    expect(result.state.ledger[0]?.status).toBe("PENDING");
    expect(result.state.ledger[0]?.fills).toEqual([]);
  });
});

describe("trader-papersim fills", () => {
  it("fills an entry on the next completed bar open", async () => {
    const result = await run(work());
    const trade = result.state.ledger[0]!;
    expect(trade.entry_fill_price).toBeGreaterThan(364.2);
    expect(trade.fills[0]?.kind).toBe("entry");
    expect(trade.fills[0]?.market_price).toBe(364.2);
    expect(trade.planned_entry).toBe(364.18);
    expect(trade.planned_stop).toBe(358.32);
    expect(trade.planned_target).toBe(370.04);
  });

  it("fills a stop-loss", async () => {
    const result = await run(work({
      bars: [
        bar(10, 15, 364.2, 365, 363.8, 364.6),
        bar(10, 20, 364.0, 364.2, 358.0, 358.5),
        bar(10, 25, 358.5, 359, 358.2, 358.8),
        bar(10, 30, 358.8, 359.1, 358.4, 358.9),
      ],
    }));
    expect(result.state.ledger[0]?.status).toBe("CLOSED");
    expect(result.state.ledger[0]?.exit_reason).toBe("stop");
    expect(result.state.ledger[0]?.net_pnl).toBeLessThan(0);
  });

  it("fills a take-profit only after the target is traded through", async () => {
    const result = await run(work({
      bars: [
        bar(10, 15, 364.2, 365, 363.8, 364.6),
        bar(10, 20, 365.0, 370.04, 364.8, 369.9),
        bar(10, 25, 369.9, 370.5, 369.5, 370.2),
        bar(10, 30, 370.2, 370.6, 369.8, 370.3),
      ],
    }));
    expect(result.state.ledger[0]?.exit_reason).toBe("target");
    expect(result.state.ledger[0]?.exit_fill_price).toBe(370.04);
    expect(result.state.ledger[0]?.net_pnl).toBeGreaterThan(0);
  });

  it("uses stop-first when one candle touches stop and target", async () => {
    const result = await run(work({
      bars: [
        bar(10, 15, 364.2, 365, 363.8, 364.6),
        bar(10, 20, 364.5, 371.0, 358.0, 360.0),
        bar(10, 25, 360.0, 360.5, 359.5, 360.1),
        bar(10, 30, 360.1, 360.4, 359.8, 360.2),
      ],
    }));
    expect(result.state.ledger[0]?.exit_reason).toMatch(/stop/);
    expect(result.state.ledger[0]?.exit_fill_price).toBeLessThan(364);
  });

  it("handles an opening gap through the stop conservatively", async () => {
    const result = await run(work({
      bars: [
        bar(10, 15, 364.2, 365, 363.8, 364.6),
        bar(10, 20, 357.0, 357.5, 356.5, 357.2),
        bar(10, 25, 357.2, 357.6, 356.8, 357.1),
        bar(10, 30, 357.1, 357.4, 356.9, 357.0),
      ],
    }));
    expect(result.state.ledger[0]?.exit_reason).toMatch(/gap through stop/);
    expect(result.state.ledger[0]?.fills[1]?.market_price).toBe(357);
  });
});

describe("trader-papersim accounting and persistence", () => {
  it("rejects an order when simulated cash is insufficient", async () => {
    const result = await run(work({ config: { ...JSON.parse(readFileSync(CFG, "utf8")), initial_cash: 10 } }));
    expect(result.state.ledger[0]?.status).toBe("REJECTED");
    expect(result.state.ledger[0]?.reject_reason).toMatch(/insufficient/);
  });

  it("accounts for fees and slippage", async () => {
    const result = await run(work());
    const trade = result.state.ledger[0]!;
    expect(trade.fees).toBeGreaterThan(0);
    expect(trade.slippage).toBeGreaterThan(0);
    expect(result.state.cash).toBeLessThan(10000);
    expect(result.performance.total_fees).toBeGreaterThan(0);
    expect(result.performance.total_slippage).toBeGreaterThan(0);
  });

  it("does not duplicate the same order", async () => {
    const files = work();
    const first = await run(files);
    const second = await run(files);
    expect(second.state.ledger).toHaveLength(1);
    expect(second.state.ledger[0]?.id).toBe(first.state.ledger[0]?.id);
    expect(second.state.cash).toBe(first.state.cash);
  });

  it("does not duplicate the same candle", async () => {
    const files = work();
    const first = await run(files);
    const second = await run(files);
    expect(second.state.processed_candles).toEqual(first.state.processed_candles);
    expect(second.state.ledger[0]?.fills).toHaveLength(first.state.ledger[0]?.fills.length ?? 0);
  });

  it("recovers after restart and can close the open trade", async () => {
    const files = work();
    const first = await run(files);
    expect(first.state.ledger[0]?.status).toBe("OPEN");
    const later = {
      TSLA: chart("TSLA", [
        ...quietBars(),
        bar(10, 35, 365.1, 365.4, 358.0, 358.4),
      ]),
    };
    const resumed = await runTraderPaperSim({ workDir: files.dir, nowText: "2026-10-19 10:41", charts: later });
    expect(resumed.state.ledger).toHaveLength(1);
    expect(resumed.state.ledger[0]?.status).toBe("CLOSED");
    expect(resumed.state.ledger[0]?.exit_reason).toBe("stop");
  });

  it("fails closed on corrupted persistence", async () => {
    const files = work();
    await run(files);
    writeFileSync(files.paths.state, "{");
    await expect(run(files)).rejects.toThrow(/corrupted|not reset/);
  });

  it("can hold multiple simulated positions", async () => {
    const files = work();
    const aapl = {
      symbol: "AAPL",
      side: "buy",
      qty: "2",
      type: "market",
      time_in_force: "day",
      order_class: "bracket",
      take_profit_limit_price: "190.00",
      stop_loss_stop_price: "180.00",
      plan: { entry: 185, stop: 180, target: 190, entry_time: "10:15 AM", flat_by: "15:55" },
    };
    writeFileSync(join(files.dir, "orders.json"), JSON.stringify({ orders: [ORDER.orders[0], aapl] }));
    const risk = JSON.parse(readFileSync(join(files.dir, "state", "risk.json"), "utf8")) as { results: unknown[] };
    risk.results.push({
      index: 2,
      symbol: "AAPL",
      side: "buy",
      kind: "entry",
      fingerprint: fingerprint(aapl),
      verdict: "PASS",
      reasons: [],
      warnings: [],
      info: [],
    });
    writeFileSync(join(files.dir, "state", "risk.json"), JSON.stringify(risk));
    const result = await runTraderPaperSim({
      workDir: files.dir,
      nowText: NOW,
      charts: {
        TSLA: chart("TSLA", quietBars()),
        AAPL: chart("AAPL", [
          bar(10, 15, 185.1, 185.4, 184.8, 185.2),
          bar(10, 20, 185.2, 185.5, 184.9, 185.3),
          bar(10, 25, 185.3, 185.6, 185.0, 185.4),
          bar(10, 30, 185.4, 185.7, 185.1, 185.5),
        ]),
      },
    });
    expect(result.state.positions).toHaveLength(2);
  });

  it("supports partial fills only for the volume_partial model", async () => {
    const result = await run(work({
      config: { ...JSON.parse(readFileSync(CFG, "utf8")), fill_model: "volume_partial", volume_participation: 0.1 },
      bars: [
        bar(10, 15, 364.2, 365, 363.8, 364.6, 20),
        bar(10, 20, 364.6, 365.2, 364.1, 364.8, 20),
        bar(10, 25, 364.8, 365.4, 364.3, 365.0, 20),
        bar(10, 30, 365.0, 365.5, 364.5, 365.1, 20),
      ],
    }));
    expect(result.state.ledger[0]?.qty_filled).toBe(8);
    expect(result.state.ledger[0]?.fills.filter((fill) => fill.kind === "entry").length).toBeGreaterThan(1);
  });

  it("records a rejected simulated order", async () => {
    const result = await run(work({ config: { ...JSON.parse(readFileSync(CFG, "utf8")), max_position_shares: 1 } }));
    expect(result.state.ledger[0]?.status).toBe("REJECTED");
  });

  it("computes closed-trade P&L", async () => {
    const result = await run(work({
      bars: [
        bar(10, 15, 364.2, 365, 363.8, 364.6),
        bar(10, 20, 365.0, 370.5, 364.8, 370.2),
        bar(10, 25, 370.2, 370.6, 369.8, 370.3),
        bar(10, 30, 370.3, 370.7, 369.9, 370.4),
      ],
    }));
    const trade = result.state.ledger[0]!;
    expect(trade.status).toBe("CLOSED");
    expect(trade.gross_pnl).toBeCloseTo((trade.exit_fill_price! - trade.entry_fill_price!) * 8, 2);
    expect(trade.net_pnl).toBeCloseTo(trade.gross_pnl! - trade.fees, 2);
  });

  it("computes drawdown from the simulated equity curve", async () => {
    const result = await run(work({
      bars: [
        bar(10, 15, 364.2, 365, 363.8, 364.6),
        bar(10, 20, 364.0, 364.2, 358.0, 358.5),
        bar(10, 25, 358.5, 359, 358.2, 358.8),
        bar(10, 30, 358.8, 359.1, 358.4, 358.9),
      ],
    }));
    expect(result.performance.max_drawdown).toBeGreaterThan(0);
  });

  it("reports zero-trade performance without division errors", () => {
    const config = loadPaperSimConfig(CFG);
    const state = writePaperSimState(join(mkdtempSync(join(tmpdir(), "papersim-empty-")), "state.json"), emptyState(config, parseNow(NOW)));
    const perf = paperSimPerformance(state);
    expect(perf.total_trades).toBe(0);
    expect(perf.win_rate).toBeNull();
    expect(perf.profit_factor).toBeNull();
    expect(perf.expectancy).toBeNull();
    expect(perf.max_drawdown).toBe(0);
  });

  it("refuses mixed market-data providers", async () => {
    const files = work();
    await run(files);
    await expect(runTraderPaperSim({
      workDir: files.dir,
      nowText: NOW,
      provider: {
        describe: () => ({
          providerId: "alpaca_iex",
          feed: "iex",
          available: true,
          reason: null,
          unofficial: false,
          note: "test",
        }),
        getChart: async () => chart("TSLA", quietBars(), "alpaca_iex", "iex"),
      },
    })).rejects.toThrow(/provider mismatch|never mixed/);
  });
});

describe("trader-papersim dashboard", () => {
  it("serves a read-only simulated dashboard and rejects POST", async () => {
    const files = work();
    const result = await run(files);
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-papersim",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
      traderPaperSimStatePath: files.paths.state,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { simulated: boolean; orderAuthorized: boolean; state: { cash: number } | null };
    expect(body.simulated).toBe(true);
    expect(body.orderAuthorized).toBe(false);
    expect(body.state?.cash).toBe(result.state.cash);
    const blocked = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-papersim",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: parseNow(NOW),
      token: null,
    });
    expect(blocked.status).toBe(405);
  });
});
