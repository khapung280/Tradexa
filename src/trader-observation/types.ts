import type { MarketMonitorStatus, MarketSessionSnapshot } from "../trader-market-monitor/types.js";
import type { TraderScannerSetupType } from "../trader-scanner/types.js";
import type { PaperTradeProposal } from "./proposal.js";

export const OBSERVATION_STAGE_NAMES = [
  "market_data",
  "account",
  "reconciliation",
  "scanner",
  "entry",
  "exit",
  "timemachine",
  "budget",
  "risk",
  "integration",
  "buying_power",
  "bracket",
  "paperbroker",
  "papervalidation",
] as const;

export type ObservationStageName = (typeof OBSERVATION_STAGE_NAMES)[number];
export type ObservationStageStatus = "PASS" | "BLOCK" | "WAITING" | "NOT_RUN" | "ERROR";

export type ObservationStage = {
  readonly name: ObservationStageName;
  readonly status: ObservationStageStatus;
  readonly executed_at_utc: string;
  readonly executed_at_ny: string;
  readonly input_ref: string | null;
  readonly output_ref: string | null;
  readonly fingerprint: string | null;
  readonly reason: string | null;
  readonly freshness: string | null;
  readonly candle_timestamp_utc: string | null;
};

export type ObservationCandidateStatus =
  | "CANDIDATE_DETECTED"
  | "CANDIDATE_WAITING"
  | "CANDIDATE_BLOCKED"
  | "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION";

export type ObservationCandidate = {
  readonly observation_id: string;
  readonly fingerprint: string;
  readonly symbol: string;
  readonly setup_type: TraderScannerSetupType;
  readonly detected_at_utc: string;
  readonly detected_at_ny: string;
  readonly candle_timestamp_utc: string;
  readonly trigger: string;
  readonly trigger_price: number | null;
  readonly source: string;
  readonly feed: string | null;
  readonly setup_score: number | null;
  readonly live_evaluation: boolean;
  readonly status: ObservationCandidateStatus;
  readonly reason: string | null;
  readonly stages: readonly ObservationStage[];
  readonly proposal?: PaperTradeProposal | null;
  readonly orderAuthorized: false;
  readonly submitted: false;
};

export type ObservationEvent = {
  readonly event_id: string;
  readonly kind: "worker_restart" | "worker_stop" | "interruption" | "data_failure" | "stale_data" | "api_error" | "rate_limit" | "corrupt_record" | "duplicate_suppressed" | "poll";
  readonly at_utc: string;
  readonly at_ny: string;
  readonly detail: string;
};

export type ObservationState = {
  readonly schema: 1;
  readonly created_by: "trader-observation";
  readonly live_evaluation: boolean;
  readonly status: MarketMonitorStatus;
  readonly reason: string | null;
  readonly session: MarketSessionSnapshot;
  readonly last_poll_utc: string | null;
  readonly last_poll_ny: string | null;
  readonly last_success_utc: string | null;
  readonly watchlist_size: number;
  readonly symbols_scanned: number;
  readonly data_freshness: string;
  readonly provider: string;
  readonly feed: string | null;
  readonly credential_source: string;
  readonly scanner_status: string | null;
  readonly candidate_count: number;
  readonly candidates: readonly ObservationCandidate[];
  readonly history_count: number;
  readonly events: readonly ObservationEvent[];
  readonly account_cash: number | null;
  readonly account_equity: number | null;
  readonly buying_power: number | null;
  readonly exposure: number | null;
  readonly positions_count: number;
  readonly open_orders_count: number;
  readonly reconciliation_status: string | null;
  readonly errors: readonly string[];
  readonly checksum: string;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly liveTradingEnabled: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly signalEligible: false;
  readonly practiceOrderNetworkEnabled: false;
  readonly note: string;
};

export const DEFAULT_OBSERVATION_DIR = "trader/observation";
export const OBSERVATION_NOTE =
  "Read-only live candidate observation. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is informational and is not authorization. No order was submitted. PaperBroker submission remains disabled.";
export const OBSERVATION_HISTORY_LIMIT = 200;
export const OBSERVATION_EVENT_LIMIT = 100;
