export const PAPERSIM_STATES = [
  "PENDING",
  "OPEN",
  "PARTIALLY_FILLED",
  "CLOSED",
  "REJECTED",
  "EXPIRED",
] as const;

export type PaperSimTradeState = (typeof PAPERSIM_STATES)[number];

export type PaperSimFillModel = "next_bar_open" | "touch_through" | "volume_partial";
export type PaperSimMode = "replay" | "session";

export type PaperSimConfig = {
  readonly initial_cash: number;
  readonly commission_per_share: number;
  readonly fee_bps: number;
  readonly slippage_bps: number;
  readonly fill_model: PaperSimFillModel;
  readonly max_position_shares: number;
  readonly max_position_usd: number;
  readonly freshness_minutes: number;
  readonly simulation_mode: PaperSimMode;
  readonly seed: number;
  readonly volume_participation: number;
  readonly interval: "5m";
};

export type PaperSimBar = {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: number | null;
  readonly complete: boolean;
};

export type PaperSimFill = {
  readonly kind: "entry" | "stop" | "target" | "flat";
  readonly price: number;
  readonly market_price: number;
  readonly qty: number;
  readonly at: string;
  readonly bar_start: number;
  readonly slippage: number;
  readonly fees: number;
  readonly simulated: true;
};

export type PaperSimTrade = {
  readonly id: string;
  readonly symbol: string;
  readonly side: "buy";
  readonly order_fingerprint: string;
  readonly risk_fingerprint: string;
  readonly planned_entry: number;
  readonly planned_stop: number;
  readonly planned_target: number;
  readonly qty_ordered: number;
  readonly qty_filled: number;
  readonly status: PaperSimTradeState;
  readonly fills: readonly PaperSimFill[];
  readonly entry_fill_price: number | null;
  readonly exit_fill_price: number | null;
  readonly entry_at: string | null;
  readonly exit_at: string | null;
  readonly slippage: number;
  readonly fees: number;
  readonly gross_pnl: number | null;
  readonly net_pnl: number | null;
  readonly exit_reason: string | null;
  readonly reject_reason: string | null;
  readonly provider: string;
  readonly feed: string;
  readonly simulated: true;
  readonly broker_order_id: null;
};

export type PaperSimPosition = {
  readonly trade_id: string;
  readonly symbol: string;
  readonly qty: number;
  readonly avg_price: number;
  readonly stop: number;
  readonly target: number;
  readonly opened_at: string;
  readonly mark: number | null;
  readonly unrealized_pnl: number | null;
};

export type PaperSimEquityPoint = {
  readonly at: string;
  readonly equity: number;
};

export type PaperSimState = {
  readonly schema: 1;
  readonly created_by: "trader-papersim";
  readonly simulated: true;
  readonly initial_cash: number;
  readonly cash: number;
  readonly buying_power: number;
  readonly positions: readonly PaperSimPosition[];
  readonly closed: readonly PaperSimTrade[];
  readonly pending: readonly PaperSimTrade[];
  readonly ledger: readonly PaperSimTrade[];
  readonly realized_pnl: number;
  readonly unrealized_pnl: number;
  readonly equity: number;
  readonly last_processed_bar: Readonly<Record<string, number>>;
  readonly processed_orders: readonly string[];
  readonly processed_candles: readonly string[];
  readonly equity_curve: readonly PaperSimEquityPoint[];
  readonly provider: string | null;
  readonly feed: string | null;
  readonly updated_at: string;
  readonly checksum: string;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
};

export type PaperSimPerformance = {
  readonly simulated: true;
  readonly total_trades: number;
  readonly winning_trades: number;
  readonly losing_trades: number;
  readonly win_rate: number | null;
  readonly gross_profit: number;
  readonly gross_loss: number;
  readonly net_pnl: number;
  readonly profit_factor: number | null;
  readonly average_win: number | null;
  readonly average_loss: number | null;
  readonly expectancy: number | null;
  readonly max_drawdown: number;
  readonly total_fees: number;
  readonly total_slippage: number;
  readonly open_positions: number;
  readonly equity_curve: readonly PaperSimEquityPoint[];
  readonly note: string;
};

export type PaperSimRunResult = {
  readonly state: PaperSimState;
  readonly performance: PaperSimPerformance;
  readonly accepted: number;
  readonly rejected: number;
  readonly reasons: readonly string[];
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly note: string;
};

export const DEFAULT_PAPERSIM_DIR = "trader/papersim";
export const DEFAULT_PAPERSIM_CONFIG = "trader/papersim/config.json";
export const DEFAULT_PAPERSIM_STATE = "trader/papersim/state.json";
export const PAPERSIM_NOTE =
  "Internal simulation only. Simulated prices are not actual market fills. A Risk PASS is not execution authorization. No broker order was sent.";
export const PERFORMANCE_NOTE =
  "Simulated results only. Historical or simulated profitability does not guarantee future performance.";
