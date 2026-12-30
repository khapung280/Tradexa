import type { IntegrationDocument } from "../trader-integration/types.js";
import type {
  PaperBrokerAccount,
  PaperBrokerOrder,
  PaperBrokerPosition,
  PreparedPaperOrder,
} from "../trader-paperbroker/types.js";

export const PAPERVALIDATION_STAGES = [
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
] as const;

export type PaperValidationStageName = (typeof PAPERVALIDATION_STAGES)[number];

export type PaperValidationVerdict = "DRY_RUN_PASS" | "BLOCK";

export type PaperValidationStage = {
  readonly name: PaperValidationStageName;
  readonly status: "passed" | "blocked" | "skipped";
  readonly reason: string | null;
};

export type PaperValidationDiscrepancy = {
  readonly kind:
    | "missing_local_state"
    | "unknown_broker_order"
    | "missing_broker_order"
    | "quantity_mismatch"
    | "fill_quantity_mismatch"
    | "fill_price_mismatch"
    | "position_mismatch"
    | "duplicate_client_order_id"
    | "stale_local_records"
    | "unknown_submission_outcome"
    | "account_identity_mismatch"
    | "protection_unconfirmed";
  readonly detail: string;
  readonly client_order_id: string | null;
  readonly broker_order_id: string | null;
  readonly symbol: string | null;
};

export type PaperValidationBuyingPower = {
  readonly buying_power: number;
  readonly cash: number;
  readonly equity: number;
  readonly proposed_notional: number | null;
  readonly existing_position_value: number;
  readonly open_order_notional: number;
  readonly max_order_usd: number | null;
  readonly max_position_pct: number | null;
  readonly configured_budget: number | null;
  readonly ok: boolean;
  readonly reason: string | null;
};

export type PaperValidationBracket = {
  readonly ok: boolean;
  readonly reason: string | null;
  readonly prepared: PreparedPaperOrder | null;
  readonly protection_confirmed: boolean;
};

export type PaperValidationState = {
  readonly schema: 1;
  readonly created_by: "trader-papervalidation";
  readonly verdict: PaperValidationVerdict;
  readonly reason: string | null;
  readonly environment: "ALPACA PAPER" | null;
  readonly paper_verified: boolean;
  readonly account: PaperBrokerAccount | null;
  readonly positions: readonly PaperBrokerPosition[];
  readonly open_orders: readonly PaperBrokerOrder[];
  readonly recent_orders: readonly PaperBrokerOrder[];
  readonly last_successful_sync: string | null;
  readonly snapshot_fresh: boolean;
  readonly reconciliation_status: "MATCHED" | "DISCREPANCY" | "MISSING_LOCAL" | "UNAVAILABLE";
  readonly discrepancies: readonly PaperValidationDiscrepancy[];
  readonly stages: readonly PaperValidationStage[];
  readonly buying_power: PaperValidationBuyingPower | null;
  readonly bracket: PaperValidationBracket | null;
  readonly integration: IntegrationDocument | null;
  readonly order_fingerprint: string | null;
  readonly submitted: false;
  readonly checksum: string;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly note: string;
};

export const DEFAULT_PAPERVALIDATION_DIR = "trader/papervalidation";
export const DEFAULT_PAPERVALIDATION_STATE = "trader/papervalidation/state.json";
export const PAPERVALIDATION_NOTE =
  "Read-only dry-run validation against ALPACA PAPER. A DRY_RUN_PASS is not an order approval or authorization. No paper or live order was submitted.";
export const ACCOUNT_MAX_AGE_MS = 60_000;
