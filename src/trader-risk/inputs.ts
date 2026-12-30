import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { selectPaperIexEnv } from "../trader-alpaca-auth/run.js";
import { inspectPaperBudgetConfig } from "../trader-budget/paperConfig.js";
import { isoUtc, newYorkStamp } from "../trader-entry/time.js";
import { sessionTimes } from "../trader-entry/calendar.js";
import { selectTraderEntryProvider } from "../trader-entry/provider/select.js";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { fetchFreshPaperAccount } from "../trader-papervalidation/account.js";
import { runTraderPaperBroker } from "../trader-paperbroker/run.js";
import { readPaperBrokerState } from "../trader-paperbroker/persist.js";
import type { PaperBrokerHttpTransport, PaperBrokerOrder, PaperBrokerState } from "../trader-paperbroker/types.js";
import { fetchAlpacaLatestMinuteBars } from "../trader-scanner/provider/alpaca.js";
import { createAlpacaFetchTransport } from "../trader-scanner/provider/alpaca.js";
import { selectTraderScannerProvider } from "../trader-scanner/provider/select.js";
import { DEFAULT_TRADER_SCANNER_UNIVERSE, normalizeTraderScannerSymbol } from "../trader-scanner/universe.js";
import { TraderRiskError } from "./errors.js";
import { FRESH_MINUTES } from "./types.js";

export type RiskInputMode = "live" | "historical";

export type RiskInputPaths = {
  readonly workDir: string;
  readonly config: string;
  readonly portfolio: string;
  readonly prices: string;
  readonly broker: string;
  readonly paperbrokerConfig: string;
  readonly paperbrokerState: string;
};

export type RiskInputWriteResult = {
  readonly mode: RiskInputMode;
  readonly wrotePortfolio: boolean;
  readonly wrotePrices: boolean;
  readonly wroteBroker: boolean;
  readonly portfolioPath: string;
  readonly pricesPath: string;
  readonly brokerPath: string;
  readonly retrievedAt: string | null;
  readonly priceSymbols: readonly string[];
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
};

const LIVE_CLOCK_SKEW_MS = 15 * 60_000;
const INPUT_FLAGS = {
  ordersEnabled: false as const,
  executionAvailable: false as const,
  liveTrading: false as const,
  orderAuthorized: false as const,
};

export function riskInputPaths(workDir: string, overrides: Partial<RiskInputPaths> = {}): RiskInputPaths {
  return {
    workDir,
    config: overrides.config ?? join(workDir, "config.json"),
    portfolio: overrides.portfolio ?? join(workDir, "portfolio.json"),
    prices: overrides.prices ?? join(workDir, "prices.json"),
    broker: overrides.broker ?? join(workDir, "state", "broker.json"),
    paperbrokerConfig: overrides.paperbrokerConfig ?? join(workDir, "paperbroker", "config.json"),
    paperbrokerState: overrides.paperbrokerState ?? join(workDir, "paperbroker", "state.json"),
  };
}

export function resolveRiskInputMode(nowMs: number, explicit?: RiskInputMode | null): RiskInputMode {
  if (explicit === "live" || explicit === "historical") return explicit;
  return Math.abs(Date.now() - nowMs) <= LIVE_CLOCK_SKEW_MS ? "live" : "historical";
}

export function readRiskInputDocument(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
    return raw as Record<string, unknown>;
  } catch {
    throw new TraderRiskError(`${path} is not valid JSON`);
  }
}

export async function writeLiveRiskInputs(input: {
  readonly workDir?: string;
  readonly nowMs: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly symbols?: readonly string[];
  readonly transport?: PaperBrokerHttpTransport;
  readonly scannerTransport?: Parameters<typeof selectTraderScannerProvider>[0]["transport"];
  readonly paths?: Partial<RiskInputPaths>;
  readonly syncBroker?: boolean;
}): Promise<RiskInputWriteResult> {
  if (Math.abs(Date.now() - input.nowMs) > LIVE_CLOCK_SKEW_MS) {
    throw new TraderRiskError("live Risk inputs refused a historical clock. Today's paper account was not substituted.");
  }
  const paths = riskInputPaths(input.workDir ?? "trader", input.paths);
  mkdirSync(paths.workDir, { recursive: true });
  mkdirSync(dirname(paths.broker), { recursive: true });
  const env = input.env ?? process.env;
  if (input.syncBroker !== false) {
    await runTraderPaperBroker({
      action: "sync",
      workDir: paths.workDir,
      nowMs: input.nowMs,
      write: true,
      env,
      ...(input.transport !== undefined ? { transport: input.transport } : {}),
      paths: {
        config: paths.paperbrokerConfig,
        state: paths.paperbrokerState,
      },
    });
  }
  const fresh = await fetchFreshPaperAccount({
    nowMs: input.nowMs,
    env,
    configPath: paths.paperbrokerConfig,
    ...(input.transport !== undefined ? { transport: input.transport } : {}),
  });
  const local = readPaperBrokerState(paths.paperbrokerState);
  if (local === null) {
    throw new TraderRiskError("PaperBroker state is missing after sync. Broker activity was not treated as zero.");
  }
  if (local.account !== null && local.account.account_id !== fresh.account.account_id) {
    throw new TraderRiskError("local PaperBroker account identity does not match the fresh paper account.");
  }
  const paper = inspectPaperBudgetConfig(paths.config);
  const allocatedBudget = paper.config?.budget ?? null;
  const portfolio = {
    created_by: "trader-risk-inputs",
    mode: "live",
    source: "alpaca_paper",
    retrieved_at: fresh.account.retrieved_at,
    cash: fresh.account.cash,
    equity: fresh.account.equity,
    buying_power: fresh.account.buying_power,
    allocated_budget: allocatedBudget,
    positions: fresh.positions.map((row) => ({
      ticker: row.symbol,
      symbol: row.symbol,
      shares: row.qty,
      qty: row.qty,
      market_value: row.market_value,
      avg_entry_price: row.avg_entry_price,
      current_price: row.current_price,
    })),
    open_orders: fresh.openOrders.map((row) => ({
      symbol: row.symbol,
      side: row.side,
      qty: row.qty,
      status: row.status,
      client_order_id: row.client_order_id,
    })),
    ...INPUT_FLAGS,
  };
  const broker = brokerStateFromPaper(local, fresh.account.retrieved_at);
  const symbols = uniqueSymbols([
    ...(input.symbols ?? []),
    ...fresh.positions.map((row) => row.symbol),
    ...DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol),
  ]);
  const prices = await fetchLiveIexPrices({
    symbols,
    nowMs: input.nowMs,
    env: selectPaperIexEnv(env),
    ...(input.scannerTransport !== undefined ? { transport: input.scannerTransport } : {}),
  });
  atomicWriteJson(paths.portfolio, portfolio);
  atomicWriteJson(paths.prices, prices);
  atomicWriteJson(paths.broker, broker);
  return {
    mode: "live",
    wrotePortfolio: true,
    wrotePrices: true,
    wroteBroker: true,
    portfolioPath: paths.portfolio,
    pricesPath: paths.prices,
    brokerPath: paths.broker,
    retrievedAt: fresh.account.retrieved_at,
    priceSymbols: Object.keys(prices.prices),
    ...INPUT_FLAGS,
  };
}

export async function writeHistoricalRiskPrices(input: {
  readonly workDir?: string;
  readonly nowMs: number;
  readonly symbol: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly paths?: Partial<RiskInputPaths>;
}): Promise<RiskInputWriteResult> {
  const paths = riskInputPaths(input.workDir ?? "trader", input.paths);
  mkdirSync(paths.workDir, { recursive: true });
  const symbol = normalizeTraderScannerSymbol(input.symbol);
  if (symbol === null) throw new TraderRiskError("historical price symbol is invalid");
  const env = selectPaperIexEnv(input.env ?? process.env);
  const provider = selectTraderEntryProvider({ env, allowNetwork: true, prefer: "alpaca" });
  const chart = await provider.getChart(symbol, "5m", input.nowMs);
  const completed = chart.bars.filter((bar) => (bar.t + 300) * 1000 <= input.nowMs);
  const last = completed[completed.length - 1];
  if (last === undefined || !(last.c > 0)) {
    throw new TraderRiskError(`no completed historical IEX 5-minute bar for ${symbol}. No price was invented.`);
  }
  const stamp = new Date((last.t + 300) * 1000).toISOString();
  const prices = {
    created_by: "trader-risk-inputs",
    mode: "historical",
    source: "alpaca_iex",
    feed: "iex",
    as_of: stamp,
    prices: { [symbol]: last.c },
    detail: {
      [symbol]: {
        time: stamp,
        fetched: isoUtc(input.nowMs),
        bar_start: new Date(last.t * 1000).toISOString(),
        kind: "completed_5m_close",
      },
    },
    ...INPUT_FLAGS,
  };
  atomicWriteJson(paths.prices, prices);
  return {
    mode: "historical",
    wrotePortfolio: false,
    wrotePrices: true,
    wroteBroker: false,
    portfolioPath: paths.portfolio,
    pricesPath: paths.prices,
    brokerPath: paths.broker,
    retrievedAt: stamp,
    priceSymbols: [symbol],
    ...INPUT_FLAGS,
  };
}

export function historicalRiskLimitation(paths: RiskInputPaths): string | null {
  const missing: string[] = [];
  if (!existsSync(paths.portfolio)) missing.push("portfolio.json");
  if (!existsSync(paths.broker)) missing.push("state/broker.json");
  if (missing.length === 0) return null;
  return `historical Risk evidence is unavailable for ${missing.join(" and ")}. Today's paper account was not substituted.`;
}

export function brokerStateFromPaper(state: PaperBrokerState, asOf: string): Record<string, unknown> {
  const orders = [
    ...state.open_orders.map((row) => riskOrderFromBroker(row, "placed")),
    ...state.recent_orders
      .filter((row) => row.status === "FILLED" || row.status === "PARTIALLY_FILLED")
      .map((row) => riskOrderFromBroker(row, "filled")),
  ];
  return {
    created_by: "trader-risk-inputs",
    mode: "live",
    source: "trader-paperbroker",
    as_of: asOf,
    last_successful_sync: state.last_successful_sync,
    paperbroker_checksum: state.checksum,
    orders,
    ...INPUT_FLAGS,
  };
}

async function fetchLiveIexPrices(input: {
  readonly symbols: readonly string[];
  readonly nowMs: number;
  readonly env: NodeJS.ProcessEnv;
  readonly transport?: Parameters<typeof selectTraderScannerProvider>[0]["transport"];
}): Promise<{
  created_by: string;
  mode: "live";
  source: "alpaca_iex";
  feed: "iex";
  as_of: string;
  prices: Record<string, number>;
  detail: Record<string, Record<string, unknown>>;
  ordersEnabled: false;
  executionAvailable: false;
  liveTrading: false;
  orderAuthorized: false;
}> {
  const provider = selectTraderScannerProvider({
    env: input.env,
    allowNetwork: true,
    ...(input.transport !== undefined ? { transport: input.transport } : {}),
  });
  const description = provider.describe();
  if (!description.available) {
    throw new TraderRiskError(description.reason ?? "Alpaca IEX prices are unavailable. No price was invented.");
  }
  const stamp = newYorkStamp(input.nowMs);
  const session = stamp === null ? null : sessionTimes(stamp.dateKey);
  const minuteOfDay = stamp === null ? 0 : stamp.hour * 60 + stamp.minute;
  const sessionOpen = session !== null
    && minuteOfDay >= session.openHour * 60 + session.openMinute
    && minuteOfDay < session.closeHour * 60 + session.closeMinute;
  const prices: Record<string, number> = {};
  const detail: Record<string, Record<string, unknown>> = {};
  const missing: string[] = [];
  for (const symbol of input.symbols) {
    const quote = await provider.getLatestQuote(symbol, input.nowMs);
    let price = quote?.lastPrice ?? null;
    let time = quote?.timestampUtc ?? null;
    let kind = "iex_quote_mid";
    if (price === null || !(price > 0) || time === null) {
      const bars = await fetchAlpacaLatestMinuteBars({
        env: input.env,
        transport: input.transport ?? createAlpacaFetchTransport(),
        symbols: [symbol],
      });
      const bar = bars.ok ? asBar(bars.bars[symbol]) : null;
      if (bar !== null) {
        price = bar.close;
        time = bar.timestampUtc;
        kind = "iex_latest_bar_close";
      }
    }
    if (price === null || !(price > 0) || time === null) {
      missing.push(symbol);
      continue;
    }
    const timeMs = Date.parse(time);
    const ageMs = Number.isFinite(timeMs) ? Date.now() - timeMs : Number.POSITIVE_INFINITY;
    const fresh = Number.isFinite(timeMs) && ageMs >= -60_000 && ageMs <= FRESH_MINUTES * 60_000;
    if (sessionOpen && !fresh) {
      throw new TraderRiskError(`stale IEX price for ${symbol}. Live Risk inputs were not written.`);
    }
    prices[symbol] = price;
    detail[symbol] = {
      time,
      fetched: isoUtc(Date.now()),
      kind,
      freshness: fresh ? "fresh" : "stale",
      feed: "iex",
    };
  }
  if (Object.keys(prices).length === 0) {
    throw new TraderRiskError(`no Alpaca IEX prices were available${missing.length > 0 ? ` for ${missing.join(", ")}` : ""}. No price was invented.`);
  }
  return {
    created_by: "trader-risk-inputs",
    mode: "live",
    source: "alpaca_iex",
    feed: "iex",
    as_of: isoUtc(Date.now()),
    prices,
    detail,
    ...INPUT_FLAGS,
  };
}

function riskOrderFromBroker(order: PaperBrokerOrder, status: "placed" | "filled"): Record<string, unknown> {
  const at = order.filled_at ?? order.submitted_at ?? order.updated_at;
  return {
    symbol: order.symbol,
    side: order.side,
    status,
    date: typeof at === "string" ? at.slice(0, 10) : null,
    at,
    qty: order.qty,
    client_order_id: order.client_order_id,
    broker_order_id: order.broker_order_id,
  };
}

function uniqueSymbols(symbols: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of symbols) {
    const symbol = normalizeTraderScannerSymbol(raw);
    if (symbol === null || seen.has(symbol)) continue;
    seen.add(symbol);
    out.push(symbol);
  }
  return out;
}

function asBar(value: unknown): { close: number; timestampUtc: string } | null {
  if (value === null || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const close = typeof row.c === "number" ? row.c : null;
  const timestampUtc = typeof row.t === "string" ? row.t : null;
  if (close === null || !(close > 0) || timestampUtc === null) return null;
  return { close, timestampUtc };
}
