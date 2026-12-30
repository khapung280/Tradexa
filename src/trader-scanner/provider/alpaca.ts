import { ALPACA_DATA_ORIGIN, readStockMarketDataConfig, redactStockSecrets } from "../../stocks/config/alpaca.js";
import { normalizeTraderScannerSymbol, readTraderScannerUniverse } from "../universe.js";
import type { TraderScannerCandle, TraderScannerInstrument, TraderScannerQuote } from "../types.js";
import type { TraderScannerCandleBatch, TraderScannerDataProvider } from "./contract.js";
import {
  completedDailyCandles,
  normalizeAlpacaDailyBars,
  readAlpacaBarsBySymbol,
  readAlpacaLatestBarsBySymbol,
} from "./normalize.js";

export type TraderScannerHttpRequest = {
  readonly method: "GET";
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type TraderScannerHttpResponse = {
  readonly status: number;
  readonly body: string;
  readonly headers?: Readonly<Record<string, string>>;
};

export type TraderScannerHttpTransport = (request: TraderScannerHttpRequest) => Promise<TraderScannerHttpResponse>;

const MAX_PAGES = 20;
const MAX_RETRIES = 2;
const LOOKBACK_MS = 120 * 24 * 60 * 60 * 1000;
const ALLOWED_QUERY = new Set(["symbols", "timeframe", "start", "end", "feed", "adjustment", "limit", "sort", "page_token"]);

export function traderScannerAlpacaUrlAllowed(urlText: string, allowedSymbols?: ReadonlySet<string>): boolean {
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    return false;
  }
  if (url.origin !== ALPACA_DATA_ORIGIN || url.protocol !== "https:") return false;
  if (url.searchParams.get("feed") !== "iex") return false;
  for (const key of url.searchParams.keys()) {
    if (!ALLOWED_QUERY.has(key)) return false;
  }
  const allowed = allowedSymbols ?? new Set(readTraderScannerUniverse({}).map((item) => item.symbol));
  const multiBars = url.pathname === "/v2/stocks/bars";
  const latestBars = url.pathname === "/v2/stocks/bars/latest";
  const latestQuotes = url.pathname === "/v2/stocks/quotes/latest";
  if (multiBars || latestBars || latestQuotes) {
    if (multiBars && url.searchParams.get("timeframe") !== "1Day") return false;
    return symbolsAllowed(url.searchParams.get("symbols"), allowed);
  }
  const bars = url.pathname.match(/^\/v2\/stocks\/([A-Z.]+)\/bars$/);
  const quote = url.pathname.match(/^\/v2\/stocks\/([A-Z.]+)\/quotes\/latest$/);
  const symbol = bars?.[1] ?? quote?.[1] ?? null;
  if (bars !== null && url.searchParams.get("timeframe") !== "1Day") return false;
  return symbol !== null && allowed.has(symbol);
}

export function createAlpacaFetchTransport(): TraderScannerHttpTransport {
  return async (request) => {
    const response = await fetch(request.url, { method: "GET", headers: request.headers });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, body: await response.text(), headers };
  };
}

/** Read-only Alpaca IEX adapter for the configured starter universe. It does not call a trading host. */
export function createAlpacaTraderScannerProvider(input: {
  env: NodeJS.ProcessEnv;
  transport: TraderScannerHttpTransport;
  sleep?: (ms: number) => Promise<void>;
}): TraderScannerDataProvider {
  const config = readStockMarketDataConfig(input.env);
  const universe = readTraderScannerUniverse(input.env);
  const allowed = new Set(universe.map((item) => item.symbol));
  const sleep = input.sleep ?? defaultSleep;
  let cacheNowMs: number | null = null;
  let cache = new Map<string, TraderScannerCandleBatch | { readonly error: string }>();

  async function getJson(url: string): Promise<{ ok: true; value: unknown } | { ok: false; reason: string }> {
    if (!config.ok) return { ok: false, reason: config.reason };
    if (!traderScannerAlpacaUrlAllowed(url, allowed)) return { ok: false, reason: "endpoint_rejected" };
    let lastReason = "provider_error";
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      try {
        const response = await input.transport({
          method: "GET",
          url,
          headers: {
            "APCA-API-KEY-ID": config.keyId,
            "APCA-API-SECRET-KEY": config.secretKey,
          },
        });
        if (response.status === 401) return { ok: false, reason: "auth_rejected" };
        if (response.status === 403) return { ok: false, reason: "auth_or_subscription_rejected" };
        if (response.status === 429 || response.status >= 500) {
          lastReason = response.status === 429 ? "rate_limited" : "provider_error";
          if (attempt < MAX_RETRIES) {
            await sleep(retryDelayMs(response));
            continue;
          }
          return { ok: false, reason: lastReason };
        }
        if (response.status < 200 || response.status >= 300) return { ok: false, reason: "provider_error" };
        try {
          return { ok: true, value: JSON.parse(response.body) as unknown };
        } catch {
          return { ok: false, reason: "invalid_json" };
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "transport_failed";
        lastReason = redactStockSecrets(message, [config.keyId, config.secretKey]);
        if (attempt < MAX_RETRIES) {
          await sleep(200);
          continue;
        }
        return { ok: false, reason: lastReason };
      }
    }
    return { ok: false, reason: lastReason };
  }

  async function loadDaily(symbols: readonly string[], nowMs: number): Promise<void> {
    if (cacheNowMs !== nowMs) {
      cacheNowMs = nowMs;
      cache = new Map();
    }
    const requested = uniqueAllowed(symbols, allowed).filter((symbol) => !cache.has(symbol));
    if (!config.ok) {
      for (const symbol of uniqueAllowed(symbols, allowed)) cache.set(symbol, { error: config.reason });
      return;
    }
    if (requested.length === 0) return;
    const collected = new Map<string, unknown[]>();
    for (const symbol of requested) collected.set(symbol, []);
    const end = new Date(nowMs).toISOString();
    const start = new Date(nowMs - LOOKBACK_MS).toISOString();
    let pageToken: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = new URL(`${ALPACA_DATA_ORIGIN}/v2/stocks/bars`);
      url.searchParams.set("symbols", requested.join(","));
      url.searchParams.set("timeframe", "1Day");
      url.searchParams.set("start", start);
      url.searchParams.set("end", end);
      url.searchParams.set("feed", "iex");
      url.searchParams.set("adjustment", "raw");
      url.searchParams.set("limit", "10000");
      url.searchParams.set("sort", "asc");
      if (pageToken !== null) url.searchParams.set("page_token", pageToken);
      const body = await getJson(url.toString());
      if (!body.ok) {
        for (const symbol of requested) cache.set(symbol, { error: body.reason });
        return;
      }
      const parsed = readAlpacaBarsBySymbol(body.value);
      if (parsed === null) {
        for (const symbol of requested) cache.set(symbol, { error: "invalid_history" });
        return;
      }
      for (const [symbol, rows] of Object.entries(parsed.bars)) {
        const bucket = collected.get(symbol);
        if (bucket === undefined) {
          for (const item of requested) cache.set(item, { error: "invalid_history" });
          return;
        }
        bucket.push(...rows);
      }
      pageToken = parsed.nextPageToken;
      if (pageToken === null) break;
      if (page === MAX_PAGES - 1) {
        for (const symbol of requested) cache.set(symbol, { error: "pagination_incomplete" });
        return;
      }
    }
    for (const symbol of requested) {
      const rows = collected.get(symbol) ?? [];
      if (rows.length === 0) {
        cache.set(symbol, { error: "missing_history" });
        continue;
      }
      const normalized = normalizeAlpacaDailyBars(rows, symbol, nowMs);
      if (!normalized.ok) {
        cache.set(symbol, { error: normalized.reason });
        continue;
      }
      cache.set(symbol, { candles: completedDailyCandles(normalized.candles), source: "alpaca_iex" });
    }
  }

  return {
    describe() {
      return {
        providerId: "alpaca_iex",
        available: config.ok,
        reason: config.ok ? null : config.reason,
        feed: "iex",
        historicalOhlcv: config.ok,
        fullMarketCoverage: false,
        licensingNote: "Alpaca IEX is a single-venue feed covering about 2.5% of US volume. It is not consolidated SIP coverage of NASDAQ or NYSE.",
      };
    },
    listUniverse() {
      return universe;
    },
    async prefetchDailyCandles(symbols, nowMs) {
      await loadDaily(symbols, nowMs);
    },
    async getDailyCandles(symbol, nowMs) {
      if (!config.ok) return { error: config.reason };
      const key = normalizeTraderScannerSymbol(symbol);
      if (key === null || !allowed.has(key)) return { error: "invalid_symbol" };
      await loadDaily([key], nowMs);
      return cache.get(key) ?? { error: "missing_history" };
    },
    async getLatestCompletedDailyBar(symbol, nowMs) {
      const batch = await this.getDailyCandles(symbol, nowMs);
      if ("error" in batch) return batch;
      const latest = batch.candles[batch.candles.length - 1];
      return latest ?? null;
    },
    async getLatestQuote(symbol, _nowMs) {
      if (!config.ok) return null;
      const key = normalizeTraderScannerSymbol(symbol);
      if (key === null || !allowed.has(key)) return null;
      const url = `${ALPACA_DATA_ORIGIN}/v2/stocks/${key}/quotes/latest?feed=iex`;
      const body = await getJson(url);
      if (!body.ok) return null;
      return parseQuote(body.value, key, Date.now());
    },
  };
}

export async function fetchAlpacaLatestMinuteBars(input: {
  env: NodeJS.ProcessEnv;
  transport: TraderScannerHttpTransport;
  symbols: readonly string[];
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ ok: true; bars: Readonly<Record<string, unknown>> } | { ok: false; reason: string }> {
  const provider = createAlpacaTraderScannerProvider(input);
  const description = provider.describe();
  if (!description.available) return { ok: false, reason: description.reason ?? "stock_data_disabled" };
  const universe = new Set(provider.listUniverse().map((item: TraderScannerInstrument) => item.symbol));
  const symbols = uniqueAllowed(input.symbols, universe);
  if (symbols.length === 0) return { ok: false, reason: "invalid_symbol" };
  const config = readStockMarketDataConfig(input.env);
  if (!config.ok) return { ok: false, reason: config.reason };
  const url = new URL(`${ALPACA_DATA_ORIGIN}/v2/stocks/bars/latest`);
  url.searchParams.set("symbols", symbols.join(","));
  url.searchParams.set("feed", "iex");
  if (!traderScannerAlpacaUrlAllowed(url.toString(), universe)) return { ok: false, reason: "endpoint_rejected" };
  try {
    const response = await input.transport({
      method: "GET",
      url: url.toString(),
      headers: {
        "APCA-API-KEY-ID": config.keyId,
        "APCA-API-SECRET-KEY": config.secretKey,
      },
    });
    if (response.status === 401) return { ok: false, reason: "auth_rejected" };
    if (response.status === 403) return { ok: false, reason: "auth_or_subscription_rejected" };
    if (response.status === 429) return { ok: false, reason: "rate_limited" };
    if (response.status < 200 || response.status >= 300) return { ok: false, reason: "provider_error" };
    const parsed = readAlpacaLatestBarsBySymbol(JSON.parse(response.body) as unknown);
    if (parsed === null) return { ok: false, reason: "invalid_history" };
    return { ok: true, bars: parsed };
  } catch (error) {
    const message = error instanceof Error ? error.message : "transport_failed";
    return { ok: false, reason: redactStockSecrets(message, [config.keyId, config.secretKey]) };
  }
}

function symbolsAllowed(value: string | null, allowed: ReadonlySet<string>): boolean {
  if (value === null || value.trim() === "") return false;
  const symbols = value.split(",").map((item) => item.trim().toUpperCase()).filter((item) => item !== "");
  return symbols.length > 0 && symbols.every((symbol) => allowed.has(symbol));
}

function uniqueAllowed(symbols: readonly string[], allowed: ReadonlySet<string>): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const symbol of symbols) {
    const key = normalizeTraderScannerSymbol(symbol);
    if (key === null || !allowed.has(key) || seen.has(key)) continue;
    seen.add(key);
    unique.push(key);
  }
  return unique;
}

function retryDelayMs(response: TraderScannerHttpResponse): number {
  const retryAfter = response.headers?.["retry-after"];
  if (retryAfter !== undefined) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 2_000);
  }
  return 200;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function parseQuote(value: unknown, symbol: string, nowMs: number): TraderScannerQuote | null {
  if (value === null || typeof value !== "object" || !("quote" in value) || value.quote === null || typeof value.quote !== "object") {
    return null;
  }
  const quote = value.quote as Record<string, unknown>;
  const timestampUtc = typeof quote.t === "string" ? quote.t : null;
  const bid = numberOf(quote.bp);
  const ask = numberOf(quote.ap);
  const lastPrice = bid !== null && ask !== null && bid > 0 && ask > 0 ? (bid + ask) / 2 : null;
  const stamped = timestampUtc === null ? Number.NaN : Date.parse(timestampUtc);
  const freshness = !Number.isFinite(stamped) ? "unknown" : nowMs - stamped > 15_000 || stamped > nowMs ? "stale" : "fresh";
  return { symbol, lastPrice, timestampUtc, freshness };
}

function numberOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
