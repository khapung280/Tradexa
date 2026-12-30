import { config as loadDotenv } from "dotenv";
import {
  assessTslaReadiness,
  collectTslaIexHistory,
  evaluateTslaReadinessTimeMachine,
  initializeStockDatabase,
  reopenStockDatabase,
} from "../src/stocks/data/readiness.ts";
import { DEFAULT_STOCK_DATABASE_PATH } from "../src/stocks/storage/store.ts";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";

loadDotenv({ quiet: true });

const nowMs = Date.now();
const startedAtUtc = new Date(nowMs).toISOString();
const initialized = initializeStockDatabase(DEFAULT_STOCK_DATABASE_PATH, nowMs);
const reopened = reopenStockDatabase(DEFAULT_STOCK_DATABASE_PATH);
const config = readStockMarketDataConfig(process.env);
const collection = await collectTslaIexHistory({
  env: process.env,
  dbPath: DEFAULT_STOCK_DATABASE_PATH,
  nowMs,
});
const assessment = assessTslaReadiness({
  dbPath: DEFAULT_STOCK_DATABASE_PATH,
  nowMs,
  quote: collection.quote,
});
const timeMachine = evaluateTslaReadinessTimeMachine({
  dbPath: DEFAULT_STOCK_DATABASE_PATH,
  startedAtUtc,
  tradeConfig: null,
});

console.log(JSON.stringify({
  initialized,
  reopened,
  marketDataConfigured: config.ok,
  marketDataReason: config.ok ? "configured" : config.reason,
  collection: {
    attempted: collection.attempted,
    reason: collection.reason,
    quoteDetail: collection.quoteDetail,
    quoteTimestampUtc: collection.quote?.providerTimestampUtc ?? null,
    quoteFreshness: collection.quote?.freshness ?? "unknown",
    results: collection.results.map((item) => ({
      timeframe: item.timeframe,
      inserted: item.result.inserted,
      duplicates: item.result.duplicates,
      rejected: item.result.rejected,
      conflicts: item.result.conflicts,
      missing: item.result.missing.length,
      issues: item.result.issues,
    })),
  },
  assessment,
  timeMachine: {
    evidence: timeMachine.reports[0]?.evidence ?? "INSUFFICIENT_DATA",
    inventoryStatus: timeMachine.inventory.status,
    fixtureLabeled: timeMachine.fixtureLabeled,
    orderAuthorized: timeMachine.orderAuthorized,
    trades: timeMachine.reports[0]?.trades.length ?? 0,
    limitation: timeMachine.reports[0]?.limitations[0] ?? null,
  },
}, null, 2));
