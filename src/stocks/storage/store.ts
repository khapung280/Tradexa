import { mkdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { StockCandle, StockInstrument, StockQuote } from "../types/market.js";
import type { StockNewsItem } from "../news/types.js";
import type { StockSetupObservation } from "../scanner/types.js";
import type { StockMarketAnalysis } from "../analyst/types.js";
import type { StockEntryTrigger, StockSignalRecord } from "../entry/types.js";
import type { StockTradePlanConfig } from "../config/tradePlan.js";
import type { StockTradePlan } from "../exit/types.js";
import type { StockPositionSizeProposal } from "../budget/types.js";
import type { StockTimeMachineRun } from "../timemachine/types.js";
import type { StockRiskDecision } from "../risk/types.js";
import type {
  AlpacaPaperAccount,
  AlpacaPaperOrder,
  AlpacaPaperPosition,
  StockHumanApprovalRecord,
  StockOrderProposal,
} from "../broker/alpaca/types.js";

export const DEFAULT_STOCK_DATABASE_PATH = resolve("data/tradexa-stocks.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS stock_instruments (
  symbol TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  asset_class TEXT NOT NULL,
  exchange TEXT NOT NULL,
  currency TEXT NOT NULL,
  session_calendar TEXT NOT NULL,
  provider TEXT NOT NULL,
  source_timestamp_utc TEXT,
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,
  bid REAL,
  ask REAL,
  last_trade_price REAL,
  provider_timestamp_utc TEXT,
  received_at_utc TEXT NOT NULL,
  provider TEXT NOT NULL,
  feed TEXT NOT NULL,
  freshness TEXT NOT NULL,
  timeliness TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS stock_quotes_symbol_received_idx
  ON stock_quotes (symbol, received_at_utc);

CREATE TABLE IF NOT EXISTS stock_market_candles (
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  timestamp_utc TEXT NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume REAL NOT NULL,
  provider TEXT NOT NULL,
  feed TEXT NOT NULL,
  completion TEXT NOT NULL,
  retrieved_at_utc TEXT NOT NULL,
  timeliness TEXT NOT NULL,
  volume_scope TEXT NOT NULL,
  PRIMARY KEY (symbol, timeframe, timestamp_utc, provider, feed)
);

CREATE TABLE IF NOT EXISTS stock_data_sync_state (
  symbol TEXT NOT NULL,
  provider TEXT NOT NULL,
  feed TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  last_bar_timestamp_utc TEXT,
  last_sync_utc TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT NOT NULL,
  PRIMARY KEY (symbol, provider, feed, timeframe)
);

CREATE TABLE IF NOT EXISTS stock_scan_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,
  started_at_utc TEXT NOT NULL,
  finished_at_utc TEXT NOT NULL,
  provider TEXT NOT NULL,
  feed TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_setup_observations (
  symbol TEXT NOT NULL,
  setup_type TEXT NOT NULL,
  candle_timestamp_utc TEXT NOT NULL,
  provider TEXT NOT NULL,
  feed TEXT NOT NULL,
  lifecycle TEXT NOT NULL,
  detected_at_utc TEXT NOT NULL,
  freshness TEXT NOT NULL,
  timeliness TEXT NOT NULL,
  volume_scope TEXT NOT NULL,
  price_levels_json TEXT NOT NULL,
  conditions_met_json TEXT NOT NULL,
  conditions_failed_json TEXT NOT NULL,
  note TEXT NOT NULL,
  PRIMARY KEY (symbol, setup_type, candle_timestamp_utc, provider, feed)
);

CREATE TABLE IF NOT EXISTS stock_news_items (
  source TEXT NOT NULL,
  source_item_id TEXT NOT NULL,
  headline TEXT NOT NULL,
  published_at_utc TEXT,
  retrieved_at_utc TEXT NOT NULL,
  url TEXT NOT NULL,
  symbol TEXT NOT NULL,
  category TEXT NOT NULL,
  classification TEXT NOT NULL,
  classification_reason TEXT NOT NULL,
  summary TEXT,
  PRIMARY KEY (source, source_item_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS stock_news_url_idx
  ON stock_news_items (url);

CREATE TABLE IF NOT EXISTS stock_market_analyses (
  analysis_id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  analyzed_at_utc TEXT NOT NULL,
  provider TEXT NOT NULL,
  feed TEXT NOT NULL,
  freshness TEXT NOT NULL,
  session TEXT NOT NULL,
  market_bias TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_entry_triggers (
  trigger_id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  setup_type TEXT NOT NULL,
  trigger_price REAL NOT NULL,
  trigger_candle_timestamp_utc TEXT NOT NULL,
  provider TEXT NOT NULL,
  feed TEXT NOT NULL,
  provider_timestamp_utc TEXT NOT NULL,
  retrieved_at_utc TEXT NOT NULL,
  conditions_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_signals (
  signal_id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  direction TEXT NOT NULL,
  setup_type TEXT NOT NULL,
  status TEXT NOT NULL,
  trigger_price REAL,
  trigger_candle_timestamp_utc TEXT,
  provider TEXT NOT NULL,
  feed TEXT NOT NULL,
  provider_timestamp_utc TEXT,
  retrieved_at_utc TEXT,
  session TEXT NOT NULL,
  analysis_id TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_risk_configuration (
  config_id TEXT PRIMARY KEY,
  stored_at_utc TEXT NOT NULL,
  methodology_version TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_trade_plans (
  plan_id TEXT PRIMARY KEY,
  signal_id TEXT NOT NULL UNIQUE,
  symbol TEXT NOT NULL,
  setup_type TEXT NOT NULL,
  status TEXT NOT NULL,
  planned_at_utc TEXT NOT NULL,
  methodology_version TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_position_size_proposals (
  proposal_id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL UNIQUE,
  signal_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  status TEXT NOT NULL,
  sized_at_utc TEXT NOT NULL,
  methodology_version TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_timemachine_runs (
  run_id TEXT PRIMARY KEY,
  started_at_utc TEXT NOT NULL,
  provider TEXT NOT NULL,
  feed TEXT NOT NULL,
  seed INTEGER NOT NULL,
  methodology_version TEXT NOT NULL,
  source_start_utc TEXT,
  source_end_utc TEXT,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_historical_trades (
  trade_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  signal_id TEXT NOT NULL,
  setup_type TEXT NOT NULL,
  fill_status TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_simulation_results (
  result_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  setup_type TEXT NOT NULL,
  evidence TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_risk_decisions (
  decision_id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  status TEXT NOT NULL,
  evaluated_at_utc TEXT NOT NULL,
  methodology_version TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_broker_account_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  retrieved_at_utc TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_broker_position_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  retrieved_at_utc TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_broker_open_order_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  retrieved_at_utc TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_broker_connectivity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL,
  retrieved_at_utc TEXT NOT NULL,
  detail TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_order_proposals (
  proposal_id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  created_at_utc TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_human_approvals (
  approval_id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  state TEXT NOT NULL,
  expires_at_utc TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_broker_request_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL,
  retrieved_at_utc TEXT NOT NULL,
  detail TEXT NOT NULL
);
`;

const FOREX_DATABASE_PATH = resolve("data/tradexa.db");
const DEMO_DATABASE_PATH = resolve("data/tradexa-demo.db");
const STOCK_DATABASE_BASENAME = "tradexa-stocks.db";

function normalizedDatabasePath(dbPath: string): string {
  return resolve(dbPath).replace(/\\/g, "/").toLowerCase();
}

export function assertStockDatabasePath(dbPath: string): void {
  if (dbPath === ":memory:") {
    return;
  }
  if (typeof dbPath !== "string" || dbPath.trim().length === 0) {
    throw new Error("stock_database_path_rejected");
  }
  const normalized = normalizedDatabasePath(dbPath);
  const forex = normalizedDatabasePath(FOREX_DATABASE_PATH);
  const demo = normalizedDatabasePath(DEMO_DATABASE_PATH);
  const name = basename(normalized);
  if (
    normalized === forex
    || normalized === demo
    || name === "tradexa.db"
    || name === "tradexa-demo.db"
    || name !== STOCK_DATABASE_BASENAME
  ) {
    throw new Error("stock_database_path_rejected");
  }
}

export type CandleWriteResult =
  | { status: "inserted" }
  | { status: "duplicate" }
  | { status: "conflict"; detail: string };

export class StockMarketStore {
  readonly path: string;
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    assertStockDatabasePath(dbPath);
    this.path = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath, { timeout: 5_000 });
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec("PRAGMA foreign_keys = ON");
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL");
    }
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  upsertInstrument(instrument: StockInstrument, updatedAtUtc: string): void {
    this.db.prepare(`
      INSERT INTO stock_instruments (
        symbol, name, asset_class, exchange, currency, session_calendar, provider, source_timestamp_utc, updated_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(symbol) DO UPDATE SET
        name = excluded.name,
        asset_class = excluded.asset_class,
        exchange = excluded.exchange,
        currency = excluded.currency,
        session_calendar = excluded.session_calendar,
        provider = excluded.provider,
        source_timestamp_utc = excluded.source_timestamp_utc,
        updated_at_utc = excluded.updated_at_utc
    `).run(
      instrument.symbol,
      instrument.name,
      instrument.assetClass,
      instrument.exchange,
      instrument.currency,
      instrument.sessionCalendar,
      instrument.provider,
      instrument.sourceTimestampUtc,
      updatedAtUtc,
    );
  }

  readInstrument(symbol: string): StockInstrument | null {
    const row = this.db.prepare("SELECT * FROM stock_instruments WHERE symbol = ?").get(symbol) as Record<string, unknown> | undefined;
    if (row === undefined) {
      return null;
    }
    return {
      symbol: String(row.symbol),
      name: String(row.name),
      assetClass: "us_equity",
      exchange: String(row.exchange),
      currency: "USD",
      sessionCalendar: "us_equity_regular",
      provider: row.provider === "alpaca" || row.provider === "fixture" ? row.provider : "tradexa_catalog",
      sourceTimestampUtc: typeof row.source_timestamp_utc === "string" ? row.source_timestamp_utc : null,
    };
  }

  insertQuote(quote: StockQuote): void {
    this.db.prepare(`
      INSERT INTO stock_quotes (
        symbol, bid, ask, last_trade_price, provider_timestamp_utc, received_at_utc, provider, feed, freshness, timeliness
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      quote.symbol,
      quote.bid,
      quote.ask,
      quote.lastTradePrice,
      quote.providerTimestampUtc,
      quote.receivedAtUtc,
      quote.provider,
      quote.feed,
      quote.freshness,
      quote.timeliness,
    );
  }

  insertCandle(candle: StockCandle): CandleWriteResult {
    const existing = this.db.prepare(`
      SELECT open, high, low, close, volume, completion
      FROM stock_market_candles
      WHERE symbol = ? AND timeframe = ? AND timestamp_utc = ? AND provider = ? AND feed = ?
    `).get(candle.symbol, candle.timeframe, candle.timestampUtc, candle.provider, candle.feed) as
      | { open: number; high: number; low: number; close: number; volume: number; completion: string }
      | undefined;
    if (existing !== undefined) {
      const same =
        existing.open === candle.open &&
        existing.high === candle.high &&
        existing.low === candle.low &&
        existing.close === candle.close &&
        existing.volume === candle.volume &&
        existing.completion === candle.completion;
      if (same) {
        return { status: "duplicate" };
      }
      return { status: "conflict", detail: "A stored candle already exists with different values. It was not overwritten." };
    }
    this.db.prepare(`
      INSERT INTO stock_market_candles (
        symbol, timeframe, timestamp_utc, open, high, low, close, volume, provider, feed, completion, retrieved_at_utc, timeliness, volume_scope
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      candle.symbol,
      candle.timeframe,
      candle.timestampUtc,
      candle.open,
      candle.high,
      candle.low,
      candle.close,
      candle.volume,
      candle.provider,
      candle.feed,
      candle.completion,
      candle.retrievedAtUtc,
      candle.timeliness,
      candle.volumeScope,
    );
    return { status: "inserted" };
  }

  readCandles(symbol: string, timeframe: string, provider: string, feed: string): StockCandle[] {
    const rows = this.db.prepare(`
      SELECT * FROM stock_market_candles
      WHERE symbol = ? AND timeframe = ? AND provider = ? AND feed = ?
      ORDER BY timestamp_utc ASC
    `).all(symbol, timeframe, provider, feed) as Record<string, unknown>[];
    return rows.map((row) => ({
      symbol: String(row.symbol),
      timestampUtc: String(row.timestamp_utc),
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close),
      volume: Number(row.volume),
      timeframe: row.timeframe === "5m" || row.timeframe === "1d" ? row.timeframe : "1m",
      provider: row.provider === "alpaca" ? "alpaca" : "fixture",
      feed: row.feed === "sip" ? "sip" : "iex",
      completion: row.completion === "incomplete" ? "incomplete" : "complete",
      retrievedAtUtc: String(row.retrieved_at_utc),
      timeliness: row.timeliness === "delayed" || row.timeliness === "real_time" ? row.timeliness : "historical",
      volumeScope: row.volume_scope === "sip_consolidated" || row.volume_scope === "fixture" ? row.volume_scope : "iex_only",
    }));
  }

  writeSyncState(input: {
    symbol: string;
    provider: string;
    feed: string;
    timeframe: string;
    lastBarTimestampUtc: string | null;
    lastSyncUtc: string;
    status: string;
    detail: string;
  }): void {
    this.db.prepare(`
      INSERT INTO stock_data_sync_state (
        symbol, provider, feed, timeframe, last_bar_timestamp_utc, last_sync_utc, status, detail
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(symbol, provider, feed, timeframe) DO UPDATE SET
        last_bar_timestamp_utc = excluded.last_bar_timestamp_utc,
        last_sync_utc = excluded.last_sync_utc,
        status = excluded.status,
        detail = excluded.detail
    `).run(
      input.symbol,
      input.provider,
      input.feed,
      input.timeframe,
      input.lastBarTimestampUtc,
      input.lastSyncUtc,
      input.status,
      input.detail,
    );
  }

  insertScanRun(input: {
    symbol: string;
    startedAtUtc: string;
    finishedAtUtc: string;
    provider: string;
    feed: string;
    status: string;
    detail: string;
  }): void {
    this.db.prepare(`
      INSERT INTO stock_scan_runs (
        symbol, started_at_utc, finished_at_utc, provider, feed, status, detail
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.symbol,
      input.startedAtUtc,
      input.finishedAtUtc,
      input.provider,
      input.feed,
      input.status,
      input.detail,
    );
  }

  insertSetupObservation(observation: StockSetupObservation): "inserted" | "duplicate" | "updated" {
    const existing = this.db.prepare(`
      SELECT lifecycle FROM stock_setup_observations
      WHERE symbol = ? AND setup_type = ? AND candle_timestamp_utc = ? AND provider = ? AND feed = ?
    `).get(
      observation.symbol,
      observation.setupType,
      observation.candleTimestampUtc,
      observation.provider,
      observation.feed,
    ) as { lifecycle: string } | undefined;
    if (existing !== undefined) {
      if (existing.lifecycle === observation.lifecycle) {
        return "duplicate";
      }
      this.db.prepare(`
        UPDATE stock_setup_observations
        SET lifecycle = ?, detected_at_utc = ?, freshness = ?, conditions_failed_json = ?, note = ?
        WHERE symbol = ? AND setup_type = ? AND candle_timestamp_utc = ? AND provider = ? AND feed = ?
      `).run(
        observation.lifecycle,
        observation.detectedAtUtc,
        observation.freshness,
        JSON.stringify(observation.conditionsFailed),
        observation.note,
        observation.symbol,
        observation.setupType,
        observation.candleTimestampUtc,
        observation.provider,
        observation.feed,
      );
      return "updated";
    }
    this.db.prepare(`
      INSERT INTO stock_setup_observations (
        symbol, setup_type, candle_timestamp_utc, provider, feed, lifecycle, detected_at_utc,
        freshness, timeliness, volume_scope, price_levels_json, conditions_met_json, conditions_failed_json, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      observation.symbol,
      observation.setupType,
      observation.candleTimestampUtc,
      observation.provider,
      observation.feed,
      observation.lifecycle,
      observation.detectedAtUtc,
      observation.freshness,
      observation.timeliness,
      observation.volumeScope,
      JSON.stringify(observation.priceLevels),
      JSON.stringify(observation.conditionsMet),
      JSON.stringify(observation.conditionsFailed),
      observation.note,
    );
    return "inserted";
  }

  readSetupObservations(symbol: string, provider: string, feed: string): StockSetupObservation[] {
    const rows = this.db.prepare(`
      SELECT * FROM stock_setup_observations
      WHERE symbol = ? AND provider = ? AND feed = ?
      ORDER BY detected_at_utc ASC, setup_type ASC
    `).all(symbol, provider, feed) as Record<string, unknown>[];
    return rows.map((row) => ({
      symbol: "TSLA",
      setupType: readSetupType(String(row.setup_type)),
      lifecycle: readLifecycle(String(row.lifecycle)),
      detectedAtUtc: String(row.detected_at_utc),
      candleTimestampUtc: String(row.candle_timestamp_utc),
      provider: row.provider === "alpaca" ? "alpaca" : "fixture",
      feed: row.feed === "sip" ? "sip" : "iex",
      freshness: row.freshness === "fresh" || row.freshness === "stale" || row.freshness === "unknown" ? row.freshness : "historical",
      timeliness: row.timeliness === "delayed" || row.timeliness === "real_time" ? row.timeliness : "historical",
      volumeScope: row.volume_scope === "sip_consolidated" || row.volume_scope === "fixture" ? row.volume_scope : "iex_only",
      priceLevels: JSON.parse(String(row.price_levels_json)) as Record<string, number>,
      conditionsMet: JSON.parse(String(row.conditions_met_json)) as string[],
      conditionsFailed: JSON.parse(String(row.conditions_failed_json)) as string[],
      note: String(row.note),
    }));
  }

  insertNewsItem(item: StockNewsItem): "inserted" | "duplicate" {
    const existing = this.db.prepare(`
      SELECT source_item_id FROM stock_news_items
      WHERE (source = ? AND source_item_id = ?) OR url = ?
    `).get(item.source, item.sourceItemId, item.url) as { source_item_id: string } | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    this.db.prepare(`
      INSERT INTO stock_news_items (
        source, source_item_id, headline, published_at_utc, retrieved_at_utc, url, symbol, category,
        classification, classification_reason, summary
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      item.source,
      item.sourceItemId,
      item.headline,
      item.publishedAtUtc,
      item.retrievedAtUtc,
      item.url,
      item.symbol,
      item.category,
      item.classification,
      item.classificationReason,
      item.summary,
    );
    return "inserted";
  }

  readNewsItems(symbol: string): StockNewsItem[] {
    const rows = this.db.prepare(`
      SELECT * FROM stock_news_items WHERE symbol = ? ORDER BY retrieved_at_utc ASC
    `).all(symbol) as Record<string, unknown>[];
    return rows.map((row) => ({
      source: String(row.source),
      sourceItemId: String(row.source_item_id),
      headline: String(row.headline),
      publishedAtUtc: typeof row.published_at_utc === "string" ? row.published_at_utc : null,
      retrievedAtUtc: String(row.retrieved_at_utc),
      url: String(row.url),
      symbol: "TSLA",
      category: readCategory(String(row.category)),
      classification: readClassification(String(row.classification)),
      classificationReason: String(row.classification_reason),
      summary: typeof row.summary === "string" ? row.summary : null,
    }));
  }

  insertMarketAnalysis(analysis: StockMarketAnalysis): "inserted" | "duplicate" {
    const existing = this.db.prepare("SELECT analysis_id FROM stock_market_analyses WHERE analysis_id = ?").get(analysis.analysisId) as
      | { analysis_id: string }
      | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    this.db.prepare(`
      INSERT INTO stock_market_analyses (
        analysis_id, symbol, analyzed_at_utc, provider, feed, freshness, session, market_bias, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      analysis.analysisId,
      analysis.symbol,
      analysis.analyzedAtUtc,
      analysis.provider,
      analysis.feed,
      analysis.freshness,
      analysis.session,
      analysis.marketBias,
      JSON.stringify(analysis),
    );
    return "inserted";
  }

  insertEntryTrigger(trigger: StockEntryTrigger): "inserted" | "duplicate" {
    const existing = this.db.prepare("SELECT trigger_id FROM stock_entry_triggers WHERE trigger_id = ?").get(trigger.triggerId) as
      | { trigger_id: string }
      | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    this.db.prepare(`
      INSERT INTO stock_entry_triggers (
        trigger_id, symbol, setup_type, trigger_price, trigger_candle_timestamp_utc, provider, feed,
        provider_timestamp_utc, retrieved_at_utc, conditions_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      trigger.triggerId,
      trigger.symbol,
      trigger.setupType,
      trigger.triggerPrice,
      trigger.triggerCandleTimestampUtc,
      trigger.provider,
      trigger.feed,
      trigger.providerTimestampUtc,
      trigger.retrievedAtUtc,
      JSON.stringify(trigger.conditions),
    );
    return "inserted";
  }

  insertSignal(signal: StockSignalRecord): "inserted" | "duplicate" | "updated" {
    const existing = this.db.prepare("SELECT status FROM stock_signals WHERE signal_id = ?").get(signal.signalId) as
      | { status: string }
      | undefined;
    if (existing !== undefined) {
      if (existing.status === signal.status) {
        return "duplicate";
      }
      this.db.prepare(`
        UPDATE stock_signals
        SET direction = ?, status = ?, payload_json = ?
        WHERE signal_id = ?
      `).run(signal.direction, signal.status, JSON.stringify(signal), signal.signalId);
      return "updated";
    }
    this.db.prepare(`
      INSERT INTO stock_signals (
        signal_id, symbol, direction, setup_type, status, trigger_price, trigger_candle_timestamp_utc,
        provider, feed, provider_timestamp_utc, retrieved_at_utc, session, analysis_id, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      signal.signalId,
      signal.symbol,
      signal.direction,
      signal.setupType,
      signal.status,
      signal.triggerPrice,
      signal.triggerCandleTimestampUtc,
      signal.provider,
      signal.feed,
      signal.providerTimestampUtc,
      signal.retrievedAtUtc,
      signal.session,
      signal.analysisId,
      JSON.stringify(signal),
    );
    return "inserted";
  }

  readSignals(symbol: string): StockSignalRecord[] {
    const rows = this.db.prepare("SELECT payload_json FROM stock_signals WHERE symbol = ? ORDER BY signal_id ASC").all(symbol) as
      | { payload_json: string }[];
    return rows.map((row) => JSON.parse(row.payload_json) as StockSignalRecord);
  }

  insertRiskConfiguration(input: {
    configId: string;
    storedAtUtc: string;
    methodologyVersion: string;
    config: StockTradePlanConfig;
  }): "inserted" | "duplicate" {
    const existing = this.db.prepare("SELECT config_id FROM stock_risk_configuration WHERE config_id = ?").get(input.configId) as
      | { config_id: string }
      | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    this.db.prepare(`
      INSERT INTO stock_risk_configuration (config_id, stored_at_utc, methodology_version, payload_json)
      VALUES (?, ?, ?, ?)
    `).run(input.configId, input.storedAtUtc, input.methodologyVersion, JSON.stringify(input.config));
    return "inserted";
  }

  insertTradePlan(plan: StockTradePlan): "inserted" | "duplicate" {
    const existing = this.db.prepare("SELECT plan_id FROM stock_trade_plans WHERE plan_id = ? OR signal_id = ?").get(plan.planId, plan.signalId) as
      | { plan_id: string }
      | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    this.db.prepare(`
      INSERT INTO stock_trade_plans (
        plan_id, signal_id, symbol, setup_type, status, planned_at_utc, methodology_version, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      plan.planId,
      plan.signalId,
      plan.symbol,
      plan.setupType,
      plan.status,
      plan.plannedAtUtc,
      plan.methodologyVersion,
      JSON.stringify(plan),
    );
    return "inserted";
  }

  insertSizeProposal(proposal: StockPositionSizeProposal): "inserted" | "duplicate" {
    const existing = this.db.prepare("SELECT proposal_id FROM stock_position_size_proposals WHERE proposal_id = ? OR plan_id = ?").get(
      proposal.proposalId,
      proposal.planId,
    ) as { proposal_id: string } | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    this.db.prepare(`
      INSERT INTO stock_position_size_proposals (
        proposal_id, plan_id, signal_id, symbol, status, sized_at_utc, methodology_version, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      proposal.proposalId,
      proposal.planId,
      proposal.signalId,
      proposal.symbol,
      proposal.status,
      proposal.sizedAtUtc,
      proposal.methodologyVersion,
      JSON.stringify(proposal),
    );
    return "inserted";
  }

  readTradePlans(symbol: string): StockTradePlan[] {
    const rows = this.db.prepare("SELECT payload_json FROM stock_trade_plans WHERE symbol = ? ORDER BY plan_id ASC").all(symbol) as
      | { payload_json: string }[];
    return rows.map((row) => JSON.parse(row.payload_json) as StockTradePlan);
  }

  readSizeProposals(symbol: string): StockPositionSizeProposal[] {
    const rows = this.db.prepare("SELECT payload_json FROM stock_position_size_proposals WHERE symbol = ? ORDER BY proposal_id ASC").all(symbol) as
      | { payload_json: string }[];
    return rows.map((row) => JSON.parse(row.payload_json) as StockPositionSizeProposal);
  }

  readRiskDecisions(): StockRiskDecision[] {
    const rows = this.db.prepare("SELECT payload_json FROM stock_risk_decisions ORDER BY evaluated_at_utc ASC").all() as
      | { payload_json: string }[];
    return rows.map((row) => JSON.parse(row.payload_json) as StockRiskDecision);
  }

  readHumanApprovals(): StockHumanApprovalRecord[] {
    const rows = this.db.prepare("SELECT payload_json FROM stock_human_approvals ORDER BY approval_id ASC").all() as
      | { payload_json: string }[];
    return rows.map((row) => JSON.parse(row.payload_json) as StockHumanApprovalRecord);
  }

  readLatestQuote(symbol: string): StockQuote | null {
    const row = this.db.prepare(`
      SELECT * FROM stock_quotes WHERE symbol = ? ORDER BY received_at_utc DESC, id DESC LIMIT 1
    `).get(symbol) as Record<string, unknown> | undefined;
    if (row === undefined) {
      return null;
    }
    return {
      symbol: String(row.symbol),
      bid: row.bid === null ? null : Number(row.bid),
      ask: row.ask === null ? null : Number(row.ask),
      lastTradePrice: row.last_trade_price === null ? null : Number(row.last_trade_price),
      providerTimestampUtc: row.provider_timestamp_utc === null ? null : String(row.provider_timestamp_utc),
      receivedAtUtc: String(row.received_at_utc),
      feed: row.feed === "sip" ? "sip" : "iex",
      provider: row.provider === "alpaca" ? "alpaca" : "fixture",
      freshness: row.freshness === "fresh" || row.freshness === "stale" || row.freshness === "unknown" ? row.freshness : "unknown",
      timeliness: row.timeliness === "delayed" || row.timeliness === "real_time" ? row.timeliness : "historical",
    };
  }

  insertTimeMachineRun(run: StockTimeMachineRun): "inserted" | "duplicate" {
    const existing = this.db.prepare("SELECT run_id FROM stock_timemachine_runs WHERE run_id = ?").get(run.runId) as
      | { run_id: string }
      | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    const first = run.reports[0];
    this.db.prepare(`
      INSERT INTO stock_timemachine_runs (
        run_id, started_at_utc, provider, feed, seed, methodology_version, source_start_utc, source_end_utc, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      run.runId,
      run.startedAtUtc,
      first?.provider ?? "fixture",
      first?.feed ?? "iex",
      run.reports[0]?.monteCarlo.seed ?? 19,
      first?.methodologyVersion ?? "tradexa-stock-timemachine-v1",
      first?.sourceStartUtc ?? null,
      first?.sourceEndUtc ?? null,
      JSON.stringify(run),
    );
    for (const report of run.reports) {
      this.db.prepare(`
        INSERT INTO stock_simulation_results (result_id, run_id, setup_type, evidence, payload_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(report.runId, run.runId, report.setupType, report.evidence, JSON.stringify(report));
      for (const trade of report.trades) {
        const existingTrade = this.db.prepare("SELECT trade_id FROM stock_historical_trades WHERE trade_id = ?").get(trade.tradeId) as
          | { trade_id: string }
          | undefined;
        if (existingTrade !== undefined) {
          continue;
        }
        this.db.prepare(`
          INSERT INTO stock_historical_trades (trade_id, run_id, signal_id, setup_type, fill_status, payload_json)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(trade.tradeId, run.runId, trade.signalId, trade.setupType, trade.fillStatus, JSON.stringify(trade));
      }
    }
    return "inserted";
  }

  insertRiskDecision(decision: StockRiskDecision): "inserted" | "duplicate" {
    const existing = this.db.prepare("SELECT decision_id FROM stock_risk_decisions WHERE decision_id = ?").get(decision.decisionId) as
      | { decision_id: string }
      | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    this.db.prepare(`
      INSERT INTO stock_risk_decisions (
        decision_id, proposal_id, plan_id, symbol, status, evaluated_at_utc, methodology_version, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      decision.decisionId,
      decision.audit.proposalId,
      decision.audit.planId,
      "TSLA",
      decision.status,
      decision.evaluatedAtUtc,
      decision.audit.methodologyVersion,
      JSON.stringify(decision),
    );
    return "inserted";
  }

  insertBrokerAccountSnapshot(account: AlpacaPaperAccount, retrievedAtUtc: string): void {
    this.db.prepare(`
      INSERT INTO stock_broker_account_snapshots (snapshot_id, retrieved_at_utc, payload_json)
      VALUES (?, ?, ?)
    `).run(`account|${retrievedAtUtc}`, retrievedAtUtc, JSON.stringify(account));
  }

  insertBrokerPositionSnapshot(positions: readonly AlpacaPaperPosition[], retrievedAtUtc: string): void {
    this.db.prepare(`
      INSERT INTO stock_broker_position_snapshots (snapshot_id, retrieved_at_utc, payload_json)
      VALUES (?, ?, ?)
    `).run(`positions|${retrievedAtUtc}`, retrievedAtUtc, JSON.stringify(positions));
  }

  insertBrokerOpenOrderSnapshot(orders: readonly AlpacaPaperOrder[], retrievedAtUtc: string): void {
    this.db.prepare(`
      INSERT INTO stock_broker_open_order_snapshots (snapshot_id, retrieved_at_utc, payload_json)
      VALUES (?, ?, ?)
    `).run(`orders|${retrievedAtUtc}`, retrievedAtUtc, JSON.stringify(orders));
  }

  insertBrokerConnectivity(input: { status: string; retrievedAtUtc: string; detail: string }): void {
    this.db.prepare(`
      INSERT INTO stock_broker_connectivity (status, retrieved_at_utc, detail)
      VALUES (?, ?, ?)
    `).run(input.status, input.retrievedAtUtc, input.detail);
  }

  insertOrderProposal(proposal: StockOrderProposal): "inserted" | "duplicate" {
    const existing = this.db.prepare("SELECT proposal_id FROM stock_order_proposals WHERE proposal_id = ?").get(proposal.proposalId) as
      | { proposal_id: string }
      | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    this.db.prepare(`
      INSERT INTO stock_order_proposals (proposal_id, fingerprint, created_at_utc, payload_json)
      VALUES (?, ?, ?, ?)
    `).run(proposal.proposalId, proposal.fingerprint, proposal.createdAtUtc, JSON.stringify(proposal));
    return "inserted";
  }

  insertHumanApproval(approval: StockHumanApprovalRecord): "inserted" | "duplicate" {
    const existing = this.db.prepare("SELECT approval_id FROM stock_human_approvals WHERE approval_id = ?").get(approval.approvalId) as
      | { approval_id: string }
      | undefined;
    if (existing !== undefined) {
      return "duplicate";
    }
    this.db.prepare(`
      INSERT INTO stock_human_approvals (approval_id, proposal_id, state, expires_at_utc, payload_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(approval.approvalId, approval.proposalId, approval.state, approval.expiresAtUtc, JSON.stringify(approval));
    return "inserted";
  }

  insertBrokerRequestLog(input: { method: string; path: string; status: number; retrievedAtUtc: string; detail: string }): void {
    this.db.prepare(`
      INSERT INTO stock_broker_request_log (method, path, status, retrieved_at_utc, detail)
      VALUES (?, ?, ?, ?, ?)
    `).run(input.method, input.path, input.status, input.retrievedAtUtc, input.detail);
  }
}

function readSetupType(value: string): StockSetupObservation["setupType"] {
  if (
    value === "opening_range_breakout" ||
    value === "breakout_20d" ||
    value === "bull_flag" ||
    value === "ma20_reclaim" ||
    value === "rsi_oversold_bounce"
  ) {
    return value;
  }
  return "opening_range_breakout";
}

function readLifecycle(value: string): StockSetupObservation["lifecycle"] {
  if (value === "WATCHING" || value === "EXPIRED" || value === "INVALIDATED") {
    return value;
  }
  return "DETECTED";
}

function readCategory(value: string): StockNewsItem["category"] {
  if (
    value === "investor_relations" ||
    value === "sec_filing" ||
    value === "earnings" ||
    value === "earnings_calendar" ||
    value === "headline"
  ) {
    return value;
  }
  return "headline";
}

function readClassification(value: string): StockNewsItem["classification"] {
  if (value === "BULLISH" || value === "BEARISH" || value === "NEUTRAL" || value === "UNCLEAR") {
    return value;
  }
  return "UNCLEAR";
}
