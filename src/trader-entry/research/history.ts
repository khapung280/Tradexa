import { ALPACA_DATA_ORIGIN, readStockMarketDataConfig, redactStockSecrets } from "../../stocks/config/alpaca.js";
import { TraderEntryError } from "../errors.js";
import { createTraderEntryFetchTransport, traderEntryAlpacaUrlAllowed, type TraderEntryHttpTransport } from "../provider/alpaca.js";
import type { TraderEntryBar, TraderEntryInterval } from "../types.js";

const MAX_PAGES = 50;
const MAX_RETRIES = 2;

export type HistoricalBars = {
  readonly symbol: string;
  readonly interval: TraderEntryInterval;
  readonly source: "alpaca_iex";
  readonly feed: "iex";
  readonly bars: readonly TraderEntryBar[];
  readonly pages: number;
};

export async function fetchAlpacaIexHistory(input: {
  readonly env: NodeJS.ProcessEnv;
  readonly symbol: string;
  readonly interval: TraderEntryInterval;
  readonly startUtc: string;
  readonly endUtc: string;
  readonly transport?: TraderEntryHttpTransport;
  readonly sleep?: (ms: number) => Promise<void>;
}): Promise<HistoricalBars> {
  const config = readStockMarketDataConfig(input.env);
  if (!config.ok) throw new TraderEntryError(config.reason);
  const transport = input.transport ?? createTraderEntryFetchTransport(20_000);
  const sleep = input.sleep ?? defaultSleep;
  const bars: TraderEntryBar[] = [];
  let pageToken: string | null = null;
  let pages = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = new URL(`${ALPACA_DATA_ORIGIN}/v2/stocks/bars`);
    url.searchParams.set("symbols", input.symbol.toUpperCase());
    url.searchParams.set("timeframe", input.interval === "1m" ? "1Min" : "5Min");
    url.searchParams.set("start", input.startUtc);
    url.searchParams.set("end", input.endUtc);
    url.searchParams.set("feed", "iex");
    url.searchParams.set("adjustment", "raw");
    url.searchParams.set("limit", "10000");
    url.searchParams.set("sort", "asc");
    if (pageToken !== null) url.searchParams.set("page_token", pageToken);
    if (!traderEntryAlpacaUrlAllowed(url.toString())) throw new TraderEntryError("endpoint_rejected");
    const body = await getJson(url.toString(), config.keyId, config.secretKey, transport, sleep);
    const parsed = readBars(body, input.symbol.toUpperCase());
    bars.push(...parsed.bars);
    pages += 1;
    pageToken = parsed.nextPageToken;
    if (pageToken === null) {
      return {
        symbol: input.symbol.toUpperCase(),
        interval: input.interval,
        source: "alpaca_iex",
        feed: "iex",
        bars,
        pages,
      };
    }
  }
  throw new TraderEntryError("pagination_incomplete");
}

async function getJson(
  url: string,
  keyId: string,
  secretKey: string,
  transport: TraderEntryHttpTransport,
  sleep: (ms: number) => Promise<void>,
): Promise<unknown> {
  let last = "provider_error";
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const response = await transport({
        method: "GET",
        url,
        headers: {
          "APCA-API-KEY-ID": keyId,
          "APCA-API-SECRET-KEY": secretKey,
        },
      });
      if (response.status === 401) throw new TraderEntryError("auth_rejected");
      if (response.status === 403) throw new TraderEntryError("auth_or_subscription_rejected");
      if (response.status === 429 || response.status >= 500) {
        last = response.status === 429 ? "rate_limited" : "provider_error";
        if (attempt < MAX_RETRIES) {
          await sleep(250);
          continue;
        }
        throw new TraderEntryError(last);
      }
      if (response.status < 200 || response.status >= 300) throw new TraderEntryError("provider_error");
      return JSON.parse(response.body) as unknown;
    } catch (error) {
      if (error instanceof TraderEntryError) throw error;
      last = redactStockSecrets(error instanceof Error ? error.message : "transport_failed", [keyId, secretKey]);
      if (attempt < MAX_RETRIES) {
        await sleep(250);
        continue;
      }
      throw new TraderEntryError(last);
    }
  }
  throw new TraderEntryError(last);
}

function readBars(value: unknown, symbol: string): { bars: TraderEntryBar[]; nextPageToken: string | null } {
  if (value === null || typeof value !== "object") throw new TraderEntryError("invalid_history");
  const root = value as { bars?: unknown; next_page_token?: unknown };
  if (root.bars === null || typeof root.bars !== "object" || Array.isArray(root.bars)) throw new TraderEntryError("invalid_history");
  const rows = (root.bars as Record<string, unknown>)[symbol];
  if (rows === undefined) return { bars: [], nextPageToken: typeof root.next_page_token === "string" ? root.next_page_token : null };
  if (!Array.isArray(rows)) throw new TraderEntryError("invalid_history");
  const bars: TraderEntryBar[] = [];
  for (const row of rows) {
    const bar = normalizeBar(row);
    if (bar === null) throw new TraderEntryError("invalid_history");
    bars.push(bar);
  }
  return {
    bars,
    nextPageToken: typeof root.next_page_token === "string" && root.next_page_token.trim() !== "" ? root.next_page_token : null,
  };
}

function normalizeBar(value: unknown): TraderEntryBar | null {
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
