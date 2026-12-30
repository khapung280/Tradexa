export type BudgetConfig = {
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
  no_entries_before: string;
  no_entries_after: string;
  flat_by: string;
  fractional: boolean;
  broker: string;
  paper: boolean;
  blocked: string[];
  allow_options: boolean;
  allow_margin: boolean;
  allow_short: boolean;
  pdt_guard: boolean;
  sec_user_agent?: string;
};

export type BudgetLimit = {
  name: "max loss" | "position cap" | "max order" | "cash";
  usd: number;
  per: number;
  shares: number;
  how: string;
  binds: boolean;
};

export type TradeSizing = {
  symbol: string;
  side: "buy";
  setup: string;
  date: string | null;
  entry_time: string;
  entry_plan: number;
  entry: number;
  entry_from: "plan" | "price" | "limit";
  stop: number;
  target: number;
  risk_per_share: number;
  reward_risk: number;
  stop_label: string;
  target_label: string;
  budget: number;
  cash_buffer_pct: number;
  cash_buffer: number;
  cash_available: number;
  max_loss_per_trade_usd: number | null;
  limits: BudgetLimit[];
  qty: number;
  bound_by: string;
  cost: number;
  max_loss: number;
  flat_by: string | null;
  order_type: "market" | "limit";
  refusal: string | null;
};

export type BracketOrder = {
  symbol: string;
  side: "buy";
  qty: string;
  type: "market" | "limit";
  time_in_force: "day";
  limit_price?: string;
  order_class: "bracket";
  take_profit_limit_price: string;
  stop_loss_stop_price: string;
  why: string;
  plan: {
    entry: number;
    stop: number;
    target: number;
    risk_per_share: number;
    max_loss: number;
    setup: string;
    entry_time: string;
    flat_by: string | null;
  };
};

export type WeightRow = {
  ticker: string;
  name: string;
  weight: number;
  source_weight?: number;
};

export type WeightPosition = {
  ticker: string;
  name: string;
  weight: number;
  source_weight: number;
  dollars: number;
  capped: boolean;
  price?: number;
  shares?: number;
};

export type WeightsResult = {
  budget: number;
  cash_buffer_pct: number;
  cash_buffer: number;
  investable: number;
  max_position_pct: number;
  cap: number;
  min_order_usd: number;
  whole_shares: boolean;
  positions: WeightPosition[];
  invested: number;
  idle: number;
  dropped: Array<{ ticker: string; reason: string }>;
};

export type WeightOrder = {
  symbol: string;
  side: "buy";
  qty?: string;
  notional?: string;
  type: "market";
  time_in_force: "day";
  why: string;
};

export type OrdersDocument = {
  created_by: "trader-budget";
  created_at: string;
  status: "proposed";
  paper: boolean;
  note: string;
  source: string;
  orders: Array<BracketOrder | WeightOrder>;
  ordersEnabled: false;
  executionAvailable: false;
  liveTrading: false;
};

export const DEFAULT_PLAN_PATH = "trader/plan.json";
export const DEFAULT_CONFIG_PATH = "trader/config.json";
export const DEFAULT_ORDERS_PATH = "trader/orders.json";
export const DEFAULT_PRICES_PATH = "trader/prices.json";
export const DEFAULT_PORTFOLIO_PATH = "trader/portfolio.json";
export const FRESH_MINUTES = 15;
export const SETUP_WORDS: Record<string, string> = {
  orb: "opening-range breakout",
  flag: "flag",
  bounce: "oversold bounce",
};

export const ORDERS_NOTE = "Proposals only. Nothing is placed until trader-risk passes each order and you say yes to it in the chat.";
