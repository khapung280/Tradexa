import { readStockMarketDataConfig } from "../../stocks/config/alpaca.js";
import type { TraderEntryChartProvider } from "./contract.js";
import { createAlpacaTraderEntryProvider, createTraderEntryFetchTransport, type TraderEntryHttpTransport } from "./alpaca.js";
import { createYahooTraderEntryProvider, type YahooHttpTransport } from "./yahoo.js";

export function selectTraderEntryProvider(input: {
  env: NodeJS.ProcessEnv;
  allowNetwork: boolean;
  prefer?: "alpaca" | "yahoo";
  alpacaTransport?: TraderEntryHttpTransport;
  yahooTransport?: YahooHttpTransport;
}): TraderEntryChartProvider {
  const prefer = input.prefer ?? "alpaca";
  const alpaca = readStockMarketDataConfig(input.env);
  if (prefer === "yahoo") {
    return createYahooTraderEntryProvider(input.yahooTransport === undefined ? {} : { transport: input.yahooTransport });
  }
  if (alpaca.ok && input.allowNetwork) {
    return createAlpacaTraderEntryProvider({
      env: input.env,
      transport: input.alpacaTransport ?? createTraderEntryFetchTransport(),
    });
  }
  if (input.allowNetwork && input.prefer === undefined) {
    return createYahooTraderEntryProvider(input.yahooTransport === undefined ? {} : { transport: input.yahooTransport });
  }
  return createAlpacaTraderEntryProvider({
    env: input.env,
    transport: input.alpacaTransport ?? (async () => ({ status: 0, body: "" })),
  });
}
