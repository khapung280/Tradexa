import { createAlpacaTraderEntryProvider, createTraderEntryFetchTransport } from "../trader-entry/provider/alpaca.js";
import type { TraderEntryChartProvider } from "../trader-entry/provider/contract.js";
import { createOfflineTraderEntryProvider } from "../trader-entry/provider/offline.js";
import { createYahooTraderEntryProvider } from "../trader-entry/provider/yahoo.js";
import { readStockMarketDataConfig } from "../stocks/config/alpaca.js";
import { TraderExitError } from "./errors.js";

export type TraderExitAtrSource = "offline" | "alpaca" | "yahoo";

export function resolveAtrSource(input: {
  readonly offline: string | null;
  readonly provider: string | null;
  readonly entrySource: string | null;
}): TraderExitAtrSource {
  if (input.offline !== null && input.provider !== null) {
    throw new TraderExitError("use --offline or --provider for ATR, not both: Alpaca and Yahoo candles are never mixed");
  }
  if (input.offline !== null) return "offline";
  const named = normalizeProvider(input.provider);
  if (named !== null) {
    refuseMixedEntrySource(named, input.entrySource);
    return named;
  }
  const fromEntry = normalizeProvider(input.entrySource);
  if (fromEntry !== null) return fromEntry;
  throw new TraderExitError("ATR needs an explicit data source: --offline FILE, or --provider alpaca|yahoo");
}

export function createAtrProvider(input: {
  readonly source: TraderExitAtrSource;
  readonly offline: string | null;
  readonly env: NodeJS.ProcessEnv;
  readonly allowNetwork: boolean;
  readonly provider?: TraderEntryChartProvider;
}): TraderEntryChartProvider {
  if (input.provider !== undefined) return input.provider;
  if (input.source === "offline") {
    if (input.offline === null) throw new TraderExitError("an offline ATR stop needs --offline FILE");
    return createOfflineTraderEntryProvider(input.offline);
  }
  if (!input.allowNetwork) throw new TraderExitError("ATR network reads are disabled");
  if (input.source === "yahoo") return createYahooTraderEntryProvider();
  const alpaca = readStockMarketDataConfig(input.env);
  if (!alpaca.ok) throw new TraderExitError(alpaca.reason);
  return createAlpacaTraderEntryProvider({
    env: input.env,
    transport: createTraderEntryFetchTransport(),
  });
}

function normalizeProvider(value: string | null): TraderExitAtrSource | null {
  if (value === null) return null;
  const text = value.trim().toLowerCase();
  if (text === "offline") return "offline";
  if (text === "alpaca" || text === "alpaca_iex" || text === "iex") return "alpaca";
  if (text === "yahoo") return "yahoo";
  return null;
}

function refuseMixedEntrySource(requested: TraderExitAtrSource, entrySource: string | null): void {
  const fromEntry = normalizeProvider(entrySource);
  if (fromEntry === null) return;
  if (fromEntry !== requested) {
    throw new TraderExitError(
      `the entry used ${fromEntry} bars; ATR must use the same source and never mix Alpaca and Yahoo candles`,
    );
  }
}
