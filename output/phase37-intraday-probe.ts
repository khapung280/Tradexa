import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";

loadDotenv({ path: "E:/Tradexa-main/.env", quiet: true });

type Probe = {
  readonly symbol: string;
  readonly timeframe: "1Min" | "5Min";
  readonly status: number | null;
  readonly bars: number;
  readonly firstUtc: string | null;
  readonly lastUtc: string | null;
  readonly error: string | null;
};

async function probe(symbol: string, timeframe: "1Min" | "5Min"): Promise<Probe> {
  const config = readStockMarketDataConfig(process.env);
  if (!config.ok) {
    return { symbol, timeframe, status: null, bars: 0, firstUtc: null, lastUtc: null, error: config.reason };
  }
  const start = "2026-12-21T14:30:00Z";
  const end = new Date().toISOString();
  const url = new URL("https://data.alpaca.markets/v2/stocks/bars");
  url.searchParams.set("symbols", symbol);
  url.searchParams.set("timeframe", timeframe);
  url.searchParams.set("start", start);
  url.searchParams.set("end", end);
  url.searchParams.set("feed", "iex");
  url.searchParams.set("adjustment", "raw");
  url.searchParams.set("limit", "10000");
  url.searchParams.set("sort", "asc");
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "APCA-API-KEY-ID": config.keyId,
        "APCA-API-SECRET-KEY": config.secretKey,
      },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    if (response.status !== 200) {
      return { symbol, timeframe, status: response.status, bars: 0, firstUtc: null, lastUtc: null, error: `http_${response.status}` };
    }
    const parsed = JSON.parse(text) as { bars?: Record<string, Array<{ t?: string }>> };
    const rows = parsed.bars?.[symbol] ?? [];
    return {
      symbol,
      timeframe,
      status: response.status,
      bars: rows.length,
      firstUtc: rows[0]?.t ?? null,
      lastUtc: rows[rows.length - 1]?.t ?? null,
      error: null,
    };
  } catch (error) {
    return {
      symbol,
      timeframe,
      status: null,
      bars: 0,
      firstUtc: null,
      lastUtc: null,
      error: error instanceof Error ? error.name : "transport_failed",
    };
  }
}

async function yahooProbe(symbol: string, interval: "1m" | "5m") {
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${symbol}?range=1d&interval=${interval}`;
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; Tradexa-trader-entry/1.0)", Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    if (response.status !== 200) {
      return { symbol, interval, status: response.status, bars: 0, granularity: null, error: `http_${response.status}` };
    }
    const parsed = JSON.parse(text) as {
      chart?: { result?: Array<{ meta?: { dataGranularity?: string }; timestamp?: unknown[] }> };
    };
    const result = parsed.chart?.result?.[0];
    return {
      symbol,
      interval,
      status: response.status,
      bars: result?.timestamp?.length ?? 0,
      granularity: result?.meta?.dataGranularity ?? null,
      error: null,
    };
  } catch (error) {
    return {
      symbol,
      interval,
      status: null,
      bars: 0,
      granularity: null,
      error: error instanceof Error ? error.name : "transport_failed",
    };
  }
}

const config = readStockMarketDataConfig(process.env);
const report = {
  nowUtc: new Date().toISOString(),
  alpacaConfigOk: config.ok,
  alpacaReason: config.ok ? null : config.reason,
  alpaca: [
    await probe("TSLA", "5Min"),
    await probe("TSLA", "1Min"),
    await probe("AAPL", "5Min"),
    await probe("JPM", "5Min"),
  ],
  yahoo: [
    await yahooProbe("TSLA", "5m"),
    await yahooProbe("TSLA", "1m"),
  ],
};
writeFileSync("E:/Tradexa-main/output/phase37-intraday-probe.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
