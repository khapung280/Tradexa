import type { PaperValidationState } from "../trader-papervalidation/types.js";
import type { TraderScannerScan } from "../trader-scanner/types.js";

export const PAPERREADINESS_STAGES = [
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

export type PaperReadinessStageName = (typeof PAPERREADINESS_STAGES)[number];

export type PaperReadinessVerdict = "BLOCK" | "NO_CANDIDATE" | "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION";

export type PaperReadinessStage = {
  readonly name: PaperReadinessStageName;
  readonly status: "passed" | "blocked" | "skipped" | "no_candidate";
  readonly reason: string | null;
};

export type PaperReadinessCheck = {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string | null;
};

export type PaperReadinessMarketData = {
  readonly provider: string;
  readonly feed: string | null;
  readonly intended_feed: "iex";
  readonly live_evaluation: boolean;
  readonly retrieval_ok: boolean;
  readonly error_code: string | null;
  readonly symbols_requested: number;
  readonly symbols_with_candles: number;
  readonly completed_candle_count: number;
  readonly latest_completed_candle_utc: string | null;
  readonly freshness: string;
  readonly checks: readonly PaperReadinessCheck[];
};

export type PaperReadinessState = {
  readonly schema: 1;
  readonly created_by: "trader-paperreadiness";
  readonly verdict: PaperReadinessVerdict;
  readonly reason: string | null;
  readonly blockers: readonly string[];
  readonly live_evaluation: boolean;
  readonly market_data: PaperReadinessMarketData;
  readonly scanner: TraderScannerScan | null;
  readonly stages: readonly PaperReadinessStage[];
  readonly paper_validation_verdict: PaperValidationState["verdict"] | null;
  readonly account_snapshot_utc: string | null;
  readonly buying_power: number | null;
  readonly cash: number | null;
  readonly equity: number | null;
  readonly positions_count: number;
  readonly open_orders_count: number;
  readonly existing_exposure: number | null;
  readonly paper_validation: PaperValidationState | null;
  readonly submitted: false;
  readonly checksum: string;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly note: string;
};

export const DEFAULT_PAPERREADINESS_DIR = "trader/paperreadiness";
export const DEFAULT_PAPERREADINESS_STATE = "trader/paperreadiness/state.json";
export const PAPERREADINESS_NOTE =
  "Read-only paper-trading readiness gate. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not authorization and does not submit an order. PaperBroker submission remains disabled.";
