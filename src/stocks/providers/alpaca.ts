import {
  ALPACA_DATA_ORIGIN,
  ALPACA_IEX_STREAM_URL,
  readStockMarketDataConfig,
  redactStockSecrets,
} from "../config/alpaca.js";
import { alpacaTimeframe, parseUtcTimestamp } from "../data/time.js";
import { stockInstrument } from "../instruments/catalog.js";
import { stockSession } from "../data/session.js";
import { findMissingIntervals, validateCandle } from "../validation/records.js";
import type { StockDataResult } from "../types/market.js";
import { parseAlpacaBarsPage, parseAlpacaBar, parseAlpacaQuote, parseAlpacaTradePrice } from "./alpacaParse.js";
import type { HistoricalCandleRequest, StockMarketDataProvider, StockStreamReadiness } from "./contract.js";

export type StockHttpRequest = {
  readonly method: "GET";
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type StockHttpResponse = {
  readonly status: number;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type StockHttpTransport = (request: StockHttpRequest) => Promise<StockHttpResponse>;

const MAX_PAGES = 20;

export function alpacaDataUrlAllowed(urlText: string): boolean {
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    return false;
  }
  if (url.origin !== ALPACA_DATA_ORIGIN || url.protocol !== "https:") {
    return false;
  }
  if (url.searchParams.get("feed") !== "iex") {
    return false;
  }
  return (
    /^\/v2\/stocks\/TSLA\/bars$/.test(url.pathname) ||
    /^\/v2\/stocks\/TSLA\/quotes\/latest$/.test(url.pathname) ||
    /^\/v2\/stocks\/TSLA\/trades\/latest$/.test(url.pathname)
  );
}

export function createAlpacaFetchTransport(): StockHttpTransport {
  return async (request) => {
    const response = await fetch(request.url, {
      method: "GET",
      headers: request.headers,
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: response.status, body: await response.text(), headers };
  };
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

export function createAlpacaStockProvider(input: {
  env: NodeJS.ProcessEnv;
  transport: StockHttpTransport;
}): StockMarketDataProvider {
  const config = readStockMarketDataConfig(input.env);

  async function getJson(url: string): Promise<StockDataResult<unknown>> {
    if (!config.ok) {
      return { ok: false, reason: config.reason, detail: "Alpaca market data is not configured." };
    }
    if (!alpacaDataUrlAllowed(url)) {
      return { ok: false, reason: "endpoint_rejected", detail: "Only Alpaca IEX market-data URLs are allowed." };
    }
    let response: StockHttpResponse;
    try {
      response = await input.transport({
        method: "GET",
        url,
        headers: {
          "APCA-API-KEY-ID": config.keyId,
          "APCA-API-SECRET-KEY": config.secretKey,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "transport_failed";
      return { ok: false, reason: "transport_failed", detail: redactStockSecrets(message, [config.keyId, config.secretKey]) };
    }
    if (response.status === 429) {
      return { ok: false, reason: "rate_limited", detail: "Alpaca returned HTTP 429. The request was not retried." };
    }
    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: "auth_rejected", detail: `Alpaca returned HTTP ${response.status}.` };
    }
    if (response.status < 200 || response.status >= 300) {
      return { ok: false, reason: "provider_error", detail: `Alpaca returned HTTP ${response.status}.` };
    }
    const parsed = parseJson(response.body);
    if (parsed === null) {
      return { ok: false, reason: "invalid_json", detail: "Alpaca response was not JSON." };
    }
    return { ok: true, value: parsed };
  }

  return {
    providerId: "alpaca",
    getFeedId() {
      return "iex";
    },
    async getInstrument(symbol) {
      const instrument = stockInstrument(symbol);
      if (instrument === null) {
        return { ok: false, reason: "unknown_instrument", detail: "Phase 1 catalog contains TSLA only." };
      }
      return {
        ok: true,
        value: {
          ...instrument,
          provider: "alpaca",
        },
      };
    },
    async getLatestQuote(symbol, nowMs) {
      const normalized = symbol.trim().toUpperCase();
      if (normalized !== "TSLA") {
        return { ok: false, reason: "unknown_instrument", detail: "Phase 1 requests TSLA only." };
      }
      const receivedAtUtc = new Date(nowMs).toISOString();
      const quoteUrl = `${ALPACA_DATA_ORIGIN}/v2/stocks/TSLA/quotes/latest?feed=iex`;
      const tradeUrl = `${ALPACA_DATA_ORIGIN}/v2/stocks/TSLA/trades/latest?feed=iex`;
      const quoteBody = await getJson(quoteUrl);
      if (!quoteBody.ok) {
        return quoteBody;
      }
      const tradeBody = await getJson(tradeUrl);
      const lastTradePrice = tradeBody.ok ? parseAlpacaTradePrice(tradeBody.value, "TSLA") : null;
      const quote = parseAlpacaQuote(quoteBody.value, {
        symbol: "TSLA",
        receivedAtUtc,
        nowMs,
        lastTradePrice,
      });
      if (quote === null) {
        return { ok: false, reason: "invalid_quote", detail: "Alpaca quote payload could not be parsed. No price was invented." };
      }
      return { ok: true, value: quote };
    },
    async getHistoricalCandles(request: HistoricalCandleRequest) {
      const symbol = request.symbol.trim().toUpperCase();
      if (symbol !== "TSLA") {
        return { ok: false, reason: "unknown_instrument", detail: "Phase 1 requests TSLA only." };
      }
      const startUtc = parseUtcTimestamp(request.startUtc);
      const endUtc = parseUtcTimestamp(request.endUtc);
      if (startUtc === null || endUtc === null || Date.parse(endUtc) < Date.parse(startUtc)) {
        return { ok: false, reason: "invalid_range", detail: "Historical range is invalid." };
      }
      const retrievedAtUtc = new Date(request.nowMs).toISOString();
      const candles = [];
      let pageToken: string | null = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const url = new URL(`${ALPACA_DATA_ORIGIN}/v2/stocks/TSLA/bars`);
        url.searchParams.set("timeframe", alpacaTimeframe(request.timeframe));
        url.searchParams.set("start", startUtc);
        url.searchParams.set("end", endUtc);
        url.searchParams.set("feed", "iex");
        url.searchParams.set("adjustment", "raw");
        url.searchParams.set("limit", "10000");
        if (pageToken !== null) {
          url.searchParams.set("page_token", pageToken);
        }
        const body = await getJson(url.toString());
        if (!body.ok) {
          return body;
        }
        const parsed = parseAlpacaBarsPage(body.value);
        if (parsed === null) {
          return { ok: false, reason: "invalid_bars", detail: "Alpaca bars payload could not be parsed." };
        }
        for (const raw of parsed.bars) {
          const candle = parseAlpacaBar(raw, {
            symbol: "TSLA",
            timeframe: request.timeframe,
            retrievedAtUtc,
            nowMs: request.nowMs,
          });
          if (candle === null) {
            return { ok: false, reason: "invalid_bar", detail: "An Alpaca bar was missing required fields. No candle was invented." };
          }
          const issues = validateCandle(candle, { provider: "alpaca", feed: "iex" });
          if (issues.length > 0) {
            return { ok: false, reason: issues[0]?.code ?? "invalid_bar", detail: issues[0]?.detail ?? "Invalid candle." };
          }
          candles.push(candle);
        }
        pageToken = parsed.nextPageToken;
        if (pageToken === null) {
          break;
        }
      }
      if (pageToken !== null) {
        return { ok: false, reason: "page_limit", detail: "Alpaca pagination exceeded the Phase 1 page limit." };
      }
      const missing = findMissingIntervals(candles, request.timeframe).map((issue) => issue.detail);
      if (candles.length === 0) {
        missing.push("Alpaca returned no bars for the requested range. No candle was invented.");
      }
      return {
        ok: true,
        value: {
          candles,
          missing,
          incomplete: candles.filter((candle) => candle.completion === "incomplete").map((candle) => candle.timestampUtc),
          feed: "iex",
          provider: "alpaca",
          timeliness: "historical",
        },
      };
    },
    async getMarketSession(symbol, nowMs) {
      const instrument = stockInstrument(symbol);
      if (instrument === null) {
        return { ok: false, reason: "unknown_instrument", detail: "Phase 1 catalog contains TSLA only." };
      }
      return { ok: true, value: stockSession(instrument, nowMs) };
    },
    describeStream(): StockStreamReadiness {
      return {
        enabled: false,
        reason: "stream_not_enabled_in_phase_1",
        url: ALPACA_IEX_STREAM_URL,
        feed: "iex",
      };
    },
  };
}
