export const ALPACA_PAPER_ORIGIN = "https://paper-api.alpaca.markets";
export const ALPACA_LIVE_ORIGIN = "https://api.alpaca.markets";
export const ALPACA_PAPER_HOST = "paper-api.alpaca.markets";
export const ALPACA_LIVE_HOST = "api.alpaca.markets";

/** Production submission stays off until a later, separate user authorization. */
export const TRADER_PAPER_ORDER_SUBMISSION_ENABLED = false;

export const PAPERBROKER_REQUEST_TIMEOUT_MS = 10_000;
export const PAPERBROKER_GET_RETRY_LIMIT = 1;

export const PAPERBROKER_STATUSES = [
  "NEW",
  "ACCEPTED",
  "PENDING_NEW",
  "PARTIALLY_FILLED",
  "FILLED",
  "PENDING_CANCEL",
  "CANCELED",
  "REJECTED",
  "EXPIRED",
  "UNKNOWN",
] as const;

export type PaperBrokerOrderStatus = (typeof PAPERBROKER_STATUSES)[number];

export type PaperBrokerHttpMethod = "GET" | "POST";

export type PaperBrokerHttpRequest = {
  readonly method: PaperBrokerHttpMethod;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
};

export type PaperBrokerHttpResponse = {
  readonly status: number;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type PaperBrokerHttpTransport = (request: PaperBrokerHttpRequest) => Promise<PaperBrokerHttpResponse>;

export type PaperBrokerCredentials =
  | {
      readonly ok: true;
      readonly paperOrigin: typeof ALPACA_PAPER_ORIGIN;
      readonly keyId: string;
      readonly secretKey: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "missing_credentials"
        | "invalid_credentials"
        | "live_endpoint_rejected"
        | "unexpected_host_rejected"
        | "live_trading_rejected";
    };

export type PaperBrokerConfig = {
  readonly paper_only: true;
  readonly submission_enabled: boolean;
  readonly endpoint: typeof ALPACA_PAPER_ORIGIN;
  readonly request_timeout_ms: number;
  readonly get_retry_limit: number;
};

export type PaperBrokerAccount = {
  readonly account_id: string;
  readonly account_number: string;
  readonly status: string;
  readonly currency: string;
  readonly cash: number;
  readonly buying_power: number;
  readonly equity: number;
  readonly last_equity: number;
  readonly trading_blocked: boolean;
  readonly account_blocked: boolean;
  readonly pattern_day_trader: boolean | null;
  readonly environment: "ALPACA PAPER";
  readonly paper_verified: true;
  readonly retrieved_at: string;
};

export type PaperBrokerPosition = {
  readonly symbol: string;
  readonly qty: number;
  readonly market_value: number;
  readonly avg_entry_price: number | null;
  readonly current_price: number | null;
  readonly unrealized_pnl: number | null;
  readonly side: string | null;
};

export type PaperBrokerChildOrder = {
  readonly broker_order_id: string;
  readonly client_order_id: string | null;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly type: string;
  readonly status: PaperBrokerOrderStatus;
  readonly qty: number | null;
  readonly filled_qty: number | null;
  readonly stop_price: number | null;
  readonly limit_price: number | null;
};

export type PaperBrokerOrder = {
  readonly broker_order_id: string;
  readonly client_order_id: string | null;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly type: string;
  readonly order_class: string | null;
  readonly status: PaperBrokerOrderStatus;
  readonly broker_status: string;
  readonly qty: number | null;
  readonly filled_qty: number | null;
  readonly remaining_qty: number | null;
  readonly filled_avg_price: number | null;
  readonly limit_price: number | null;
  readonly stop_price: number | null;
  readonly submitted_at: string | null;
  readonly updated_at: string | null;
  readonly filled_at: string | null;
  readonly legs: readonly PaperBrokerChildOrder[];
  readonly protection_confirmed: boolean;
};

export type PreparedPaperOrder = {
  readonly symbol: string;
  readonly side: "buy";
  readonly qty: string;
  readonly type: "market" | "limit";
  readonly time_in_force: "day";
  readonly order_class: "bracket";
  readonly limit_price: string | null;
  readonly take_profit_limit_price: string;
  readonly stop_loss_stop_price: string;
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly order_fingerprint: string;
  readonly risk_fingerprint: string;
  readonly plan_fingerprint: string;
  readonly client_order_id: string;
  readonly date: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

export type PaperBrokerApproval = {
  readonly approval_id: string;
  readonly symbol: string;
  readonly side: "buy";
  readonly quantity: string;
  readonly order_type: "market" | "limit";
  readonly entry: number;
  readonly limit_price: number | null;
  readonly stop: number;
  readonly target: number;
  readonly risk_fingerprint: string;
  readonly order_fingerprint: string;
  readonly date: string;
  readonly fingerprint: string;
  readonly state: "pending" | "approved" | "invalidated" | "consumed";
  readonly human_approved: boolean;
  readonly approved_at: string | null;
  readonly orderAuthorized: false;
};

export type PaperBrokerIntent = {
  readonly client_order_id: string;
  readonly order_fingerprint: string;
  readonly risk_fingerprint: string;
  readonly symbol: string;
  readonly qty: string;
  readonly created_at: string;
  readonly status: "INTENT" | "SUBMITTED" | "UNKNOWN" | "RECONCILED" | "REJECTED";
  readonly request_id: string | null;
  readonly broker_order_id: string | null;
  readonly detail: string | null;
};

export type PaperBrokerLedgerEntry = {
  readonly client_order_id: string;
  readonly broker_order_id: string | null;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly status: PaperBrokerOrderStatus;
  readonly qty: number | null;
  readonly filled_qty: number | null;
  readonly remaining_qty: number | null;
  readonly filled_avg_price: number | null;
  readonly submitted_at: string | null;
  readonly updated_at: string | null;
  readonly request_id: string | null;
  readonly protection_confirmed: boolean;
  readonly legs: readonly PaperBrokerChildOrder[];
};

export type PaperBrokerDiscrepancy = {
  readonly kind: string;
  readonly detail: string;
  readonly client_order_id: string | null;
  readonly broker_order_id: string | null;
};

export type PaperBrokerState = {
  readonly schema: 1;
  readonly created_by: "trader-paperbroker";
  readonly environment: "ALPACA PAPER";
  readonly paper_verified: boolean;
  readonly account: PaperBrokerAccount | null;
  readonly positions: readonly PaperBrokerPosition[];
  readonly open_orders: readonly PaperBrokerOrder[];
  readonly recent_orders: readonly PaperBrokerOrder[];
  readonly prepared: readonly PreparedPaperOrder[];
  readonly approvals: readonly PaperBrokerApproval[];
  readonly intents: readonly PaperBrokerIntent[];
  readonly ledger: readonly PaperBrokerLedgerEntry[];
  readonly unknown_outcomes: readonly PaperBrokerIntent[];
  readonly discrepancies: readonly PaperBrokerDiscrepancy[];
  readonly last_successful_sync: string | null;
  readonly submission_enabled: false;
  readonly checksum: string;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
};

export type PaperBrokerRunResult = {
  readonly action: "sync" | "prepare" | "reconcile" | "submit";
  readonly state: PaperBrokerState;
  readonly prepared: readonly PreparedPaperOrder[];
  readonly submitted: false;
  readonly networkSubmitCalled: boolean;
  readonly submissionStatus: "SUBMISSION_DISABLED" | "NOT_REQUESTED";
  readonly reasons: readonly string[];
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly note: string;
};

export const DEFAULT_PAPERBROKER_DIR = "trader/paperbroker";
export const DEFAULT_PAPERBROKER_CONFIG = "trader/paperbroker/config.json";
export const DEFAULT_PAPERBROKER_STATE = "trader/paperbroker/state.json";
export const PAPERBROKER_NOTE =
  "ALPACA PAPER only. This is not a live brokerage account. A Risk PASS is not execution authorization. Paper submission remains disabled. No live order was sent.";
