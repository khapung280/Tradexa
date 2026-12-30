import { readStockMarketDataConfig } from "../config/alpaca.js";
import type { StockMarketStore } from "../storage/store.js";
import {
  ALPACA_NEWS_URL,
  SEC_TSLA_FEED_URL,
  TESLA_BUSINESSWIRE_FEED_URL,
  TESLA_IR_FEED_URL,
  dedupeNews,
  parseAlpacaNews,
  parseRssItems,
  parseSecAtom,
} from "./parse.js";
import type { NewsCollectResult, NewsHttpTransport, StockNewsItem } from "./types.js";

export function createNewsFetchTransport(): NewsHttpTransport {
  return async (request) => {
    const response = await fetch(request.url, { method: "GET", headers: request.headers });
    return { status: response.status, body: await response.text() };
  };
}

export async function collectTslaNews(input: {
  nowMs: number;
  transport: NewsHttpTransport;
  env?: NodeJS.ProcessEnv;
}): Promise<NewsCollectResult> {
  const retrievedAtUtc = new Date(input.nowMs).toISOString();
  const env = input.env ?? {};
  const notes: string[] = [];
  const items: StockNewsItem[] = [];

  const ir = await readFeed(input.transport, TESLA_IR_FEED_URL, {
    "User-Agent": "TradexaStockNews/1.0",
    Accept: "application/rss+xml, application/xml, text/xml",
  });
  if (!ir.ok) {
    notes.push(`Tesla investor-relations feed was not collected: ${ir.detail}`);
  } else {
    items.push(...parseRssItems(ir.body, {
      source: "Tesla Investor Relations",
      category: "investor_relations",
      retrievedAtUtc,
    }));
  }

  const wire = await readFeed(input.transport, TESLA_BUSINESSWIRE_FEED_URL, {
    "User-Agent": "TradexaStockNews/1.0",
    Accept: "application/rss+xml, application/xml, text/xml",
  });
  if (!wire.ok) {
    notes.push(`Tesla company-release feed was not collected: ${wire.detail}`);
  } else {
    items.push(...parseRssItems(wire.body, {
      source: "Business Wire/Tesla, Inc.",
      category: "investor_relations",
      retrievedAtUtc,
    }));
  }

  const secUserAgent = typeof env.SEC_USER_AGENT === "string" ? env.SEC_USER_AGENT.trim() : "";
  if (secUserAgent === "" || !secUserAgent.includes("@")) {
    notes.push("SEC EDGAR filings were skipped because SEC_USER_AGENT is not set to a declared contact.");
  } else {
    const sec = await readFeed(input.transport, SEC_TSLA_FEED_URL, {
      "User-Agent": secUserAgent,
      Accept: "application/atom+xml, application/xml, text/xml",
    });
    if (!sec.ok) {
      notes.push(`SEC EDGAR feed was not collected: ${sec.detail}`);
    } else {
      items.push(...parseSecAtom(sec.body, retrievedAtUtc));
    }
  }

  const alpaca = readStockMarketDataConfig(env);
  if (!alpaca.ok) {
    notes.push("Alpaca news was skipped because stock market-data credentials are not enabled.");
  } else {
    const news = await readFeed(input.transport, ALPACA_NEWS_URL, {
      "APCA-API-KEY-ID": alpaca.keyId,
      "APCA-API-SECRET-KEY": alpaca.secretKey,
      Accept: "application/json",
    });
    if (!news.ok) {
      notes.push(`Alpaca news was not collected: ${news.detail}`);
    } else {
      try {
        items.push(...parseAlpacaNews(JSON.parse(news.body) as unknown, retrievedAtUtc));
      } catch {
        notes.push("Alpaca news response was not JSON. No headline was invented.");
      }
    }
  }

  notes.push("Yahoo Finance scraping is not used. Headline classification is not a trading signal.");
  return { items: dedupeNews(items), notes };
}

export function persistNews(store: StockMarketStore, items: readonly StockNewsItem[]): { inserted: number; duplicates: number } {
  let inserted = 0;
  let duplicates = 0;
  for (const item of items) {
    const written = store.insertNewsItem(item);
    if (written === "inserted") {
      inserted += 1;
    } else {
      duplicates += 1;
    }
  }
  return { inserted, duplicates };
}

async function readFeed(
  transport: NewsHttpTransport,
  url: string,
  headers: Readonly<Record<string, string>>,
): Promise<{ ok: true; body: string } | { ok: false; detail: string }> {
  if (!newsUrlAllowed(url)) {
    return { ok: false, detail: "The news URL is not on the Phase 2 allowlist." };
  }
  try {
    const response = await transport({ method: "GET", url, headers });
    if (response.status === 429) {
      return { ok: false, detail: "The news source returned HTTP 429. The request was not retried." };
    }
    if (response.status < 200 || response.status >= 300) {
      return { ok: false, detail: `The news source returned HTTP ${response.status}.` };
    }
    return { ok: true, body: response.body };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "transport_failed" };
  }
}

export function newsUrlAllowed(urlText: string): boolean {
  return (
    urlText === TESLA_IR_FEED_URL ||
    urlText === TESLA_BUSINESSWIRE_FEED_URL ||
    urlText === SEC_TSLA_FEED_URL ||
    urlText === ALPACA_NEWS_URL
  );
}
