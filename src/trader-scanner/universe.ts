import type { TraderScannerExchange, TraderScannerInstrument, TraderScannerMarket } from "./types.js";

/**
 * Starter liquid US equity universe. This is not full NASDAQ or NYSE coverage.
 * Exchange labels are the expected listing, not a live exchange lookup.
 */
export const DEFAULT_TRADER_SCANNER_UNIVERSE: readonly TraderScannerInstrument[] = [
  equity("AAPL", "Apple Inc.", "NASDAQ"),
  equity("MSFT", "Microsoft Corporation", "NASDAQ"),
  equity("NVDA", "NVIDIA Corporation", "NASDAQ"),
  equity("AMZN", "Amazon.com, Inc.", "NASDAQ"),
  equity("GOOGL", "Alphabet Inc.", "NASDAQ"),
  equity("META", "Meta Platforms, Inc.", "NASDAQ"),
  equity("TSLA", "Tesla, Inc.", "NASDAQ"),
  equity("AVGO", "Broadcom Inc.", "NASDAQ"),
  equity("COST", "Costco Wholesale Corporation", "NASDAQ"),
  equity("NFLX", "Netflix, Inc.", "NASDAQ"),
  equity("JPM", "JPMorgan Chase & Co.", "NYSE"),
  equity("V", "Visa Inc.", "NYSE"),
  equity("JNJ", "Johnson & Johnson", "NYSE"),
  equity("XOM", "Exxon Mobil Corporation", "NYSE"),
  equity("UNH", "UnitedHealth Group Incorporated", "NYSE"),
  equity("WMT", "Walmart Inc.", "NYSE"),
  equity("PG", "Procter & Gamble Company", "NYSE"),
  equity("HD", "Home Depot, Inc.", "NYSE"),
  equity("BAC", "Bank of America Corporation", "NYSE"),
  equity("DIS", "Walt Disney Company", "NYSE"),
];

const KNOWN_ETFS = new Set(["SPY", "QQQ", "IWM", "DIA", "VTI", "VOO"]);

export function normalizeTraderScannerSymbol(symbol: string): string | null {
  const key = symbol.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(key)) return null;
  return key;
}

export function isKnownEtf(symbol: string): boolean {
  return KNOWN_ETFS.has(symbol.trim().toUpperCase());
}

/**
 * Starter universe, optionally narrowed by TRADER_SCANNER_UNIVERSE.
 * Unknown symbols are ignored. This never expands to full-market coverage.
 */
export function readTraderScannerUniverse(env: NodeJS.ProcessEnv = {}): readonly TraderScannerInstrument[] {
  const raw = env.TRADER_SCANNER_UNIVERSE;
  if (typeof raw !== "string" || raw.trim() === "") return DEFAULT_TRADER_SCANNER_UNIVERSE;
  const wanted = new Set<string>();
  for (const part of raw.split(",")) {
    const symbol = normalizeTraderScannerSymbol(part);
    if (symbol !== null) wanted.add(symbol);
  }
  return DEFAULT_TRADER_SCANNER_UNIVERSE.filter((item) => wanted.has(item.symbol));
}

export function filterTraderScannerUniverse(input: {
  readonly universe?: readonly TraderScannerInstrument[];
  readonly market?: TraderScannerMarket | "ALL";
  readonly exchange?: TraderScannerExchange | "ALL";
  readonly symbol?: string | null;
  readonly includeEtfs?: boolean;
}): { readonly instruments: readonly TraderScannerInstrument[]; readonly invalidSymbol: boolean } {
  const universe = input.universe ?? DEFAULT_TRADER_SCANNER_UNIVERSE;
  const includeEtfs = input.includeEtfs === true;
  let symbol: string | null = null;
  if (input.symbol !== undefined && input.symbol !== null && input.symbol.trim() !== "") {
    symbol = normalizeTraderScannerSymbol(input.symbol);
    if (symbol === null) return { instruments: [], invalidSymbol: true };
  }
  const instruments = universe.filter((item) => {
    if (!item.listed) return false;
    if (item.etf && !includeEtfs) return false;
    if (isKnownEtf(item.symbol) && !includeEtfs) return false;
    if (input.market !== undefined && input.market !== "ALL" && item.market !== input.market) return false;
    if (input.exchange !== undefined && input.exchange !== "ALL" && item.exchange !== input.exchange) return false;
    if (symbol !== null && item.symbol !== symbol) return false;
    return true;
  });
  if (symbol !== null && instruments.length === 0) {
    return { instruments: [], invalidSymbol: true };
  }
  return { instruments, invalidSymbol: false };
}

function equity(symbol: string, name: string, exchange: TraderScannerExchange): TraderScannerInstrument {
  return {
    symbol,
    name,
    exchange,
    market: "US",
    assetClass: "us_equity",
    etf: false,
    listed: true,
  };
}
