import type { StockInstrument } from "../types/market.js";

/** Local catalog record. Exchange is the expected listing and is not a live broker lookup. */
export const TSLA_INSTRUMENT: StockInstrument = {
  symbol: "TSLA",
  name: "Tesla, Inc.",
  assetClass: "us_equity",
  exchange: "NASDAQ",
  currency: "USD",
  sessionCalendar: "us_equity_regular",
  provider: "tradexa_catalog",
  sourceTimestampUtc: null,
};

const CATALOG: Readonly<Record<string, StockInstrument>> = {
  TSLA: TSLA_INSTRUMENT,
};

export function stockInstrument(symbol: string): StockInstrument | null {
  const key = symbol.trim().toUpperCase();
  return CATALOG[key] ?? null;
}
