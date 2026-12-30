import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { ALPACA_DATA_ORIGIN, readStockMarketDataConfig } from "../src/stocks/config/alpaca.js";

loadDotenv();

type Probe = {
  symbol: string;
  timeframe: string;
  start: string;
  end: string;
  status: number;
  bars: number;
  firstUtc: string | null;
  lastUtc: string | null;
  pages: number;
  error: string | null;
};

async function fetchRange(symbol: string, timeframe: "5Min" | "1Min", start: string, end: string): Promise<Probe> {
  const config = readStockMarketDataConfig(process.env);
  if (!config.ok) {
    return { symbol, timeframe, start, end, status: 0, bars: 0, firstUtc: null, lastUtc: null, pages: 0, error: config.reason };
  }
  let pageToken: string | null = null;
  let bars = 0;
  let firstUtc: string | null = null;
  let lastUtc: string | null = null;
  let pages = 0;
  let status = 0;
  try {
    for (let page = 0; page < 30; page += 1) {
      const url = new URL(`${ALPACA_DATA_ORIGIN}/v2/stocks/bars`);
      url.searchParams.set("symbols", symbol);
      url.searchParams.set("timeframe", timeframe);
      url.searchParams.set("start", start);
      url.searchParams.set("end", end);
      url.searchParams.set("feed", "iex");
      url.searchParams.set("adjustment", "raw");
      url.searchParams.set("limit", "10000");
      url.searchParams.set("sort", "asc");
      if (pageToken !== null) url.searchParams.set("page_token", pageToken);
      const response = await fetch(url, {
        headers: {
          "APCA-API-KEY-ID": config.keyId,
          "APCA-API-SECRET-KEY": config.secretKey,
        },
        signal: AbortSignal.timeout(20_000),
      });
      status = response.status;
      pages += 1;
      if (response.status !== 200) {
        return { symbol, timeframe, start, end, status, bars, firstUtc, lastUtc, pages, error: `http_${response.status}` };
      }
      const body = await response.json() as { bars?: Record<string, Array<{ t?: string }>>; next_page_token?: string | null };
      const rows = body.bars?.[symbol] ?? [];
      for (const row of rows) {
        if (typeof row.t !== "string") continue;
        bars += 1;
        if (firstUtc === null) firstUtc = row.t;
        lastUtc = row.t;
      }
      pageToken = typeof body.next_page_token === "string" && body.next_page_token.trim() !== "" ? body.next_page_token : null;
      if (pageToken === null) break;
    }
    return { symbol, timeframe, start, end, status, bars, firstUtc, lastUtc, pages, error: null };
  } catch (error) {
    return { symbol, timeframe, start, end, status, bars, firstUtc, lastUtc, pages, error: error instanceof Error ? error.message : "probe_failed" };
  }
}

async function main() {
  const end = "2026-12-20T21:00:00Z";
  const windows = [
    ["2026-11-20T14:30:00Z", end],
    ["2026-09-21T13:30:00Z", end],
    ["2026-06-22T13:30:00Z", end],
    ["2025-12-22T14:30:00Z", end],
    ["2024-12-23T14:30:00Z", end],
  ] as const;
  const probes: Probe[] = [];
  for (const [start, stop] of windows) {
    probes.push(await fetchRange("TSLA", "5Min", start, stop));
  }
  probes.push(await fetchRange("TSLA", "1Min", "2026-11-20T14:30:00Z", end));
  probes.push(await fetchRange("TSLA", "1Min", "2026-09-21T13:30:00Z", end));
  probes.push(await fetchRange("AAPL", "5Min", "2025-12-22T14:30:00Z", end));
  const out = { nowUtc: new Date().toISOString(), probes };
  writeFileSync("output/phase39-history-probe.json", `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify(out, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "probe failed");
  process.exitCode = 1;
});
