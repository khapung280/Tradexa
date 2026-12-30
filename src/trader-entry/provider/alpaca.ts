import { ALPACA_DATA_ORIGIN, readStockMarketDataConfig, redactStockSecrets } from "../../stocks/config/alpaca.js";
import { TraderEntryError } from "../errors.js";
import { newYorkLocalToUtcMs, newYorkStamp } from "../time.js";
import type { TraderEntryBar, TraderEntryChart, TraderEntryInterval } from "../types.js";
import type { TraderEntryChartProvider, TraderEntryProviderDescription } from "./contract.js";

export type TraderEntryHttpRequest = {
  readonly method: "GET";
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type TraderEntryHttpResponse = {
  readonly status: number;
  readonly body: string;
  readonly headers?: Readonly<Record<string, string>>;
};

export type TraderEntryHttpTransport = (request: TraderEntryHttpRequest) => Promise<TraderEntryHttpResponse>;

const MAX_RETRIES = 2;
const MAX_PAGES = 10;

export function createTraderEntryFetchTransport(timeoutMs = 15_000): TraderEntryHttpTransport {
  return async (request) => {
    const response = await fetch(request.url, {
      method: "GET",
      headers: request.headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, body: await response.text(), headers };
  };
}

export function traderEntryAlpacaUrlAllowed(urlText: string): boolean {
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    return false;
  }
  if (url.origin !== ALPACA_DATA_ORIGIN || url.protocol !== "https:") return false;
  if (url.pathname !== "/v2/stocks/bars") return false;
  if (url.searchParams.get("feed") !== "iex") return false;
  const timeframe = url.searchParams.get("timeframe");
  return timeframe === "1Min" || timeframe === "5Min";
}

export function createAlpacaTraderEntryProvider(input: {
  env: NodeJS.ProcessEnv;
  transport: TraderEntryHttpTransport;
  sleep?: (ms: number) => Promise<void>;
}): TraderEntryChartProvider {
  const config = readStockMarketDataConfig(input.env);
  const sleep = input.sleep ?? defaultSleep;

  async function getJson(url: string): Promise<unknown> {
    if (!config.ok) throw new TraderEntryError(config.reason);
    if (!traderEntryAlpacaUrlAllowed(url)) throw new TraderEntryError("endpoint_rejected");
    let last = "provider_error";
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
        if (response.status === 401) throw new TraderEntryError("auth_rejected");
        if (response.status === 403) throw new TraderEntryError("auth_or_subscription_rejected");
        if (response.status === 429 || response.status >= 500) {
          last = response.status === 429 ? "rate_limited" : "provider_error";
          if (attempt < MAX_RETRIES) {
            await sleep(200);
            continue;
          }
          throw new TraderEntryError(last);
        }
        if (response.status < 200 || response.status >= 300) throw new TraderEntryError("provider_error");
        try {
          return JSON.parse(response.body) as unknown;
        } catch {
          throw new TraderEntryError("invalid_json");
        }
      } catch (error) {
        if (error instanceof TraderEntryError && (error.message === "auth_rejected" || error.message === "auth_or_subscription_rejected" || error.message === "endpoint_rejected" || error.message === "invalid_json" || error.message === "rate_limited" || error.message === "provider_error")) {
          throw error;
        }
        last = redactStockSecrets(error instanceof Error ? error.message : "transport_failed", config.ok ? [config.keyId, config.secretKey] : []);
        if (attempt < MAX_RETRIES) {
          await sleep(200);
          continue;
        }
        throw new TraderEntryError(last);
      }
    }
    throw new TraderEntryError(last);
  }

  return {
    describe(): TraderEntryProviderDescription {
      return {
        providerId: "alpaca_iex",
        feed: "iex",
        available: config.ok,
        reason: config.ok ? null : config.reason,
        unofficial: false,
        note: "Alpaca IEX is a single-venue feed. It is not mixed with Yahoo bars in one evaluation.",
      };
    },
    async getChart(symbol, interval, nowMs): Promise<TraderEntryChart> {
      if (!config.ok) throw new TraderEntryError(config.reason);
      const stamp = newYorkStamp(nowMs);
      if (stamp === null) throw new TraderEntryError("Could not convert the clock to America/New_York.");
      const start = new Date(newYorkLocalToUtcMs(stamp.dateKey, 9, 30, 0)).toISOString();
      const end = new Date(nowMs).toISOString();
      const bars: TraderEntryBar[] = [];
      let pageToken: string | null = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const url = new URL(`${ALPACA_DATA_ORIGIN}/v2/stocks/bars`);
        url.searchParams.set("symbols", symbol.toUpperCase());
        url.searchParams.set("timeframe", interval === "1m" ? "1Min" : "5Min");
        url.searchParams.set("start", start);
        url.searchParams.set("end", end);
        url.searchParams.set("feed", "iex");
        url.searchParams.set("adjustment", "raw");
        url.searchParams.set("limit", "10000");
        url.searchParams.set("sort", "asc");
        if (pageToken !== null) url.searchParams.set("page_token", pageToken);
        const body = await getJson(url.toString());
        const parsed = readBars(body, symbol.toUpperCase());
        bars.push(...parsed.bars);
        pageToken = parsed.nextPageToken;
        if (pageToken === null) break;
        if (page === MAX_PAGES - 1) throw new TraderEntryError("pagination_incomplete");
      }
      return {
        symbol: symbol.toUpperCase(),
        bars,
        prevClose: null,
        dataTime: Math.floor(nowMs / 1000),
        source: "alpaca_iex",
        feed: "iex",
        unofficial: false,
        granularity: interval,
      };
    },
  };
}

function readBars(value: unknown, symbol: string): { bars: TraderEntryBar[]; nextPageToken: string | null } {
  if (value === null || typeof value !== "object") throw new TraderEntryError("invalid_history");
  const root = value as { bars?: unknown; next_page_token?: unknown };
  const grouped = root.bars;
  if (grouped === null || typeof grouped !== "object" || Array.isArray(grouped)) throw new TraderEntryError("invalid_history");
  const rows = (grouped as Record<string, unknown>)[symbol];
  if (rows === undefined) return { bars: [], nextPageToken: typeof root.next_page_token === "string" ? root.next_page_token : null };
  if (!Array.isArray(rows)) throw new TraderEntryError("invalid_history");
  const bars: TraderEntryBar[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    const bar = normalizeAlpacaBar(row);
    if (bar === null) throw new TraderEntryError("invalid_history");
    if (seen.has(bar.t)) throw new TraderEntryError("duplicate_candles");
    seen.add(bar.t);
    bars.push(bar);
  }
  return {
    bars,
    nextPageToken: typeof root.next_page_token === "string" && root.next_page_token.trim() !== "" ? root.next_page_token : null,
  };
}

function normalizeAlpacaBar(value: unknown): TraderEntryBar | null {
  if (value === null || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.t !== "string") return null;
  const ms = Date.parse(row.t);
  if (!Number.isFinite(ms)) return null;
  const o = numberOf(row.o);
  const h = numberOf(row.h);
  const l = numberOf(row.l);
  const c = numberOf(row.c);
  if (o === null || h === null || l === null || c === null) return null;
  const v = row.v === undefined || row.v === null ? null : numberOf(row.v);
  if (row.v !== undefined && row.v !== null && v === null) return null;
  return { t: Math.floor(ms / 1000), o, h, l, c, v };
}

function numberOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
