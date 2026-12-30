import { mkdirSync } from "node:fs";
import { isoUtc, parseNow } from "../trader-entry/time.js";
import { createFixtureTraderEntryProvider } from "../trader-entry/provider/fixture.js";
import { createOfflineTraderEntryProvider } from "../trader-entry/provider/offline.js";
import { selectTraderEntryProvider } from "../trader-entry/provider/select.js";
import type { TraderEntryChart } from "../trader-entry/types.js";
import type { TraderEntryChartProvider } from "../trader-entry/provider/contract.js";
import { loadPaperSimConfig } from "./config.js";
import { emptyState, simulateOrders } from "./engine.js";
import { TraderPaperSimError } from "./errors.js";
import { assertFresh, assertProvider, completedBars } from "./market.js";
import { paperSimPaths, type PaperSimPaths } from "./paths.js";
import { readPaperSimState, writePaperSimState } from "./persist.js";
import { paperSimPerformance } from "./performance.js";
import type { PaperSimBar, PaperSimRunResult } from "./types.js";
import { PAPERSIM_NOTE } from "./types.js";
import { validatePaperSimInputs } from "./validate.js";

export type PaperSimRequest = {
  readonly workDir?: string;
  readonly dir?: string;
  readonly nowText?: string | null;
  readonly nowMs?: number;
  readonly write?: boolean;
  readonly allowNetwork?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly provider?: TraderEntryChartProvider;
  readonly charts?: Readonly<Record<string, TraderEntryChart>>;
  readonly offlinePath?: string | null;
  readonly paths?: Partial<PaperSimPaths>;
};

export async function runTraderPaperSim(request: PaperSimRequest = {}): Promise<PaperSimRunResult> {
  const paths = paperSimPaths({
    ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
    ...(request.dir !== undefined ? { dir: request.dir } : {}),
    ...request.paths,
  });
  mkdirSync(paths.dir, { recursive: true });
  const nowMs = request.nowMs ?? parseNow(request.nowText);
  const config = loadPaperSimConfig(paths.config);
  const validated = validatePaperSimInputs({ paths, nowMs });
  const prior = readPaperSimState(paths.state);
  const state = prior ?? writeIf(request.write !== false, paths.state, emptyState(config, nowMs));
  if (prior !== null && prior.initial_cash !== config.initial_cash) {
    throw new TraderPaperSimError("PaperSim config initial_cash does not match the persisted simulated portfolio. The portfolio was not reset.");
  }

  const provider = resolveProvider(request);
  const description = provider.describe();
  if (!description.available) {
    throw new TraderPaperSimError(description.reason ?? "market-data provider unavailable. No candle was invented.");
  }

  const barsBySymbol: Record<string, PaperSimBar[]> = {};
  let source = prior?.provider ?? null;
  let feed = prior?.feed ?? null;
  for (const order of validated.orders) {
    const chart = await provider.getChart(order.symbol, "5m", nowMs);
    assertProvider(chart, source, feed);
    source = chart.source;
    feed = chart.feed;
    const bars = completedBars(chart, nowMs);
    if (config.simulation_mode === "session") assertFresh(bars, nowMs, config.freshness_minutes, order.symbol);
    else {
      const last = bars.filter((bar) => bar.complete).at(-1);
      if (last === undefined) throw new TraderPaperSimError(`no completed candle for ${order.symbol}. Incomplete candles are not used for fills.`);
      const ageMs = nowMs - (last.t + 300) * 1000;
      if (ageMs > config.freshness_minutes * 60_000) {
        throw new TraderPaperSimError(`stale market data for ${order.symbol}: last completed bar is older than ${config.freshness_minutes} minutes. No price was invented.`);
      }
    }
    barsBySymbol[order.symbol] = bars;
  }
  if (source === null || feed === null) {
    throw new TraderPaperSimError("market-data provider identity is missing. Providers are never mixed.");
  }

  const next = simulateOrders({
    state: prior ?? { ...emptyState(config, nowMs), checksum: "" },
    orders: validated.orders,
    barsBySymbol,
    config,
    nowMs,
    provider: source,
    feed,
  });
  const saved = request.write === false ? { ...next, checksum: "" } : writePaperSimState(paths.state, next);
  const performance = paperSimPerformance(saved.checksum === "" ? { ...saved, checksum: "nowrite" } : saved);
  const rejected = saved.ledger.filter((trade) => trade.status === "REJECTED" || trade.status === "EXPIRED").length;
  return {
    state: saved,
    performance,
    accepted: saved.ledger.filter((trade) => trade.status === "OPEN" || trade.status === "CLOSED" || trade.status === "PARTIALLY_FILLED").length,
    rejected,
    reasons: saved.ledger.map((trade) => trade.reject_reason).filter((item): item is string => item !== null),
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    note: PAPERSIM_NOTE,
  };
}

function writeIf(write: boolean, path: string, state: ReturnType<typeof emptyState>) {
  if (!write) return { ...state, checksum: "" };
  return writePaperSimState(path, state);
}

function resolveProvider(request: PaperSimRequest): TraderEntryChartProvider {
  if (request.provider !== undefined) return request.provider;
  if (request.charts !== undefined) return createFixtureTraderEntryProvider({ charts: request.charts });
  if (request.offlinePath) return createOfflineTraderEntryProvider(request.offlinePath);
  if (request.allowNetwork) {
    return selectTraderEntryProvider({
      env: request.env ?? process.env,
      allowNetwork: true,
      prefer: "alpaca",
    });
  }
  throw new TraderPaperSimError("PaperSim needs an explicit data source: --offline FILE, fixture bars, or --network for Alpaca IEX. No candle was invented.");
}

export function paperSimNow(nowText?: string | null, nowMs?: number): number {
  return nowMs ?? parseNow(nowText);
}

export { isoUtc };
