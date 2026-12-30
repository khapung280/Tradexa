import { config as loadDotenv } from "dotenv";
import { checkTraderEntry } from "../src/trader-entry/check.js";
import { selectTraderEntryProvider } from "../src/trader-entry/provider/select.js";

loadDotenv();

const nowMs = Date.now();
const alpaca = selectTraderEntryProvider({ env: process.env, allowNetwork: true, prefer: "alpaca" });
const yahoo = selectTraderEntryProvider({ env: process.env, allowNetwork: true, prefer: "yahoo" });

async function summarize(label: string, symbol: string, interval: "1m" | "5m", provider: ReturnType<typeof selectTraderEntryProvider>) {
  const checked = await checkTraderEntry({
    symbol,
    provider,
    nowMs,
    interval,
    write: false,
  });
  const result = checked.result;
  return {
    label,
    symbol,
    interval,
    provider: result.source,
    feed: result.feed,
    unofficial: result.unofficial,
    displayStatus: result.displayStatus,
    status: result.status,
    phase: result.phase,
    barsClosed: result.barsClosed,
    dataTime: result.dataTime,
    forming: result.forming !== null,
    ordersEnabled: result.ordersEnabled,
    executionAvailable: result.executionAvailable,
    liveTrading: result.liveTrading,
  };
}

const rows = [];
rows.push(await summarize("alpaca", "TSLA", "5m", alpaca));
rows.push(await summarize("alpaca", "TSLA", "1m", alpaca));
rows.push(await summarize("alpaca", "AAPL", "5m", alpaca));
rows.push(await summarize("yahoo", "TSLA", "5m", yahoo));
console.log(JSON.stringify({ nowUtc: new Date(nowMs).toISOString(), rows }, null, 2));
