import type { PaperReadinessStage, PaperReadinessVerdict } from "../trader-paperreadiness/types.js";
import type { TraderScannerScanStatus, TraderScannerSetupType } from "../trader-scanner/types.js";

export const MARKET_MONITOR_STATUSES = [
  "MONITORING",
  "NO_SETUP_FOUND",
  "CANDIDATE_DETECTED",
  "CANDIDATE_BLOCKED",
  "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION",
  "DATA_UNAVAILABLE",
  "MARKET_CLOSED",
] as const;

export type MarketMonitorStatus = (typeof MARKET_MONITOR_STATUSES)[number];

export type MarketSessionPhase = "closed" | "pre_market" | "regular" | "post_market";

export type MarketSessionSnapshot = {
  readonly phase: MarketSessionPhase;
  readonly cash_session_open: boolean;
  readonly date_ny: string;
  readonly time_ny: string;
  readonly weekday: string;
  readonly timezone: "America/New_York";
  readonly holiday: string | null;
  readonly early_close: string | null;
  readonly regular_open: "09:30";
  readonly regular_close: "13:00" | "16:00" | null;
  readonly reason: string;
};

export type MarketQuoteStatus = "LIVE" | "DELAYED" | "STALE" | "MARKET CLOSED" | "DATA UNAVAILABLE";

export type MarketMonitorWatchlistRow = {
  readonly symbol: string;
  readonly name: string;
  readonly exchange: string;
  readonly last_price: number | null;
  readonly change: number | null;
  readonly change_pct: number | null;
  readonly previous_close: number | null;
  readonly quote_timestamp_utc: string | null;
  readonly quote_status: MarketQuoteStatus;
  readonly scanner_status: "Setup detected" | "No setup" | "Rejected" | "Waiting for completed candle" | "Data unavailable";
  readonly setup_type: TraderScannerSetupType | null;
  readonly entry_status: string | null;
  readonly rejection_reason: string | null;
};

export type MarketMonitorScannerRow = {
  readonly symbol: string;
  readonly setup_type: TraderScannerSetupType;
  readonly matched: boolean;
  readonly timestamp_utc: string;
  readonly rejection_reason: string | null;
};

export type MarketMonitorCandidate = {
  readonly fingerprint: string;
  readonly symbol: string;
  readonly setup_type: TraderScannerSetupType;
  readonly detected_at_utc: string;
  readonly candle_timestamp_utc: string;
  readonly duplicate: boolean;
  readonly status: MarketMonitorStatus;
  readonly reason: string | null;
  readonly stages: readonly PaperReadinessStage[];
  readonly paper_readiness_verdict: PaperReadinessVerdict | null;
};

export type MarketMonitorAccountSnapshot = {
  readonly retrieved_at: string | null;
  readonly cash: number | null;
  readonly equity: number | null;
  readonly buying_power: number | null;
  readonly positions_count: number;
  readonly open_orders_count: number;
  readonly existing_exposure: number | null;
  readonly stale: boolean;
};

export type MarketMonitorState = {
  readonly schema: 1;
  readonly created_by: "trader-market-monitor";
  readonly status: MarketMonitorStatus;
  readonly reason: string | null;
  readonly live_evaluation: boolean;
  readonly worker_running: boolean;
  readonly worker_owner: string | null;
  readonly session: MarketSessionSnapshot;
  readonly last_poll_utc: string | null;
  readonly last_success_utc: string | null;
  readonly next_poll_utc: string | null;
  readonly poll_interval_ms: number;
  readonly watchlist_size: number;
  readonly symbols_scanned: number;
  readonly symbols_with_candles: number;
  readonly data_freshness: string;
  readonly latest_completed_candle_utc: string | null;
  readonly scanner_status: TraderScannerScanStatus | null;
  readonly scanner_rows: readonly MarketMonitorScannerRow[];
  readonly watchlist: readonly MarketMonitorWatchlistRow[];
  readonly candidates: readonly MarketMonitorCandidate[];
  readonly candidate_history: readonly MarketMonitorCandidate[];
  readonly account: MarketMonitorAccountSnapshot;
  readonly errors: readonly string[];
  readonly health: "ok" | "stale" | "stopped" | "error";
  readonly credential_source: "paper" | "fixture" | "unavailable";
  readonly provider: string;
  readonly feed: string | null;
  readonly submitted: false;
  readonly checksum: string;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly note: string;
};

export type MarketMonitorLock = {
  readonly pid: number;
  readonly owner: string;
  readonly started_at_utc: string;
  readonly heartbeat_utc: string;
};

export const DEFAULT_MARKET_MONITOR_DIR = "trader/marketmonitor";
export const DEFAULT_MARKET_MONITOR_STATE = "trader/marketmonitor/state.json";
export const DEFAULT_SESSION_POLL_MS = 60_000;
export const DEFAULT_CLOSED_POLL_MS = 300_000;
export const MIN_POLL_MS = 30_000;
export const RATE_LIMIT_BACKOFF_MS = 120_000;
export const HEARTBEAT_STALE_MS = 180_000;
export const DASHBOARD_REFRESH_MS = 8_000;
export const HEARTBEAT_WRITE_MS = 30_000;
export const CANDIDATE_HISTORY_LIMIT = 50;
export const MARKET_MONITOR_NOTE =
  "Read-only US cash-session monitor. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not authorization and does not submit an order. Monitoring stops when the local Tradexa backend or computer is stopped. PaperBroker submission remains disabled.";
