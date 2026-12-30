export type RiskConfig = {
  budget: number | null;
  cash_buffer_pct: number;
  max_position_pct: number;
  max_order_usd: number;
  min_order_usd: number;
  max_loss_per_trade_usd: number | null;
  max_daily_loss_usd: number;
  max_trades_per_day: number;
  max_orders_per_day: number;
  min_reward_risk: number;
  require_stop: boolean;
  no_entries_before: string | null;
  no_entries_after: string | null;
  flat_by: string;
  paper: boolean;
  blocked: string[];
  allow_options: boolean;
  allow_margin: boolean;
  allow_short: boolean;
  pdt_guard: boolean;
};

export type RiskOrder = Record<string, unknown>;

export type RiskResult = {
  index: number;
  symbol: string;
  side: string;
  kind: "entry" | "exit";
  amount: string;
  value_usd: number | null;
  entry_ref: number | null;
  entry_ref_from: string | null;
  stop: number | null;
  target: number | null;
  risk_per_share: number | null;
  max_loss: number | null;
  reward_risk: number | null;
  fingerprint: string;
  verdict: "PASS" | "BLOCK";
  reasons: string[];
  warnings: string[];
  info: string[];
};

export type RiskAssessment = {
  date: string;
  now_new_york: string;
  paper: boolean;
  results: RiskResult[];
  pass: number;
  block: number;
  warnings: string[];
  cash_after: number;
  today: {
    orders_placed: number;
    entries_placed: number;
    loss_at_risk: number;
    day_trades_5d: number | null;
  };
  prices_as_of?: string;
  checked_at?: string;
  orders_file?: string;
  ordersEnabled: false;
  executionAvailable: false;
  liveTrading: false;
};

export const DEFAULT_ORDERS_PATH = "trader/orders.json";
export const DEFAULT_CONFIG_PATH = "trader/config.json";
export const DEFAULT_PORTFOLIO_PATH = "trader/portfolio.json";
export const DEFAULT_PRICES_PATH = "trader/prices.json";
export const DEFAULT_BROKER_PATH = "trader/state/broker.json";
export const DEFAULT_RISK_PATH = "trader/state/risk.json";
export const FRESH_MINUTES = 15;
export const CENT = 0.005;

export const ALPACA_FIELDS = [
  "symbol", "side", "qty", "notional", "type", "time_in_force", "limit_price",
  "stop_price", "trail_price", "trail_percent", "extended_hours", "client_order_id",
  "order_class", "take_profit_limit_price", "stop_loss_stop_price",
  "stop_loss_limit_price", "advanced_instructions",
] as const;

export const PRICE_FIELDS = [
  "qty", "notional", "limit_price", "stop_price", "take_profit_limit_price",
  "stop_loss_stop_price", "stop_loss_limit_price",
] as const;
