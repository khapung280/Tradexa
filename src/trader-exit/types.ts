export type TraderExitStopRule = "or_mid" | "or_low" | "price" | "pct" | "atr";
export type TraderExitTargetRule = "r" | "price";

export type TraderExitConfig = {
  readonly flatBy: string;
  readonly minRewardRisk: number;
};

export type TraderExitPlan = {
  readonly created_by: "trader-exit";
  readonly symbol: string;
  readonly side: "buy";
  readonly date: string;
  readonly setup: string;
  readonly entry: number;
  readonly entry_time: string | null;
  readonly entry_bar: number | null;
  readonly interval: "1m" | "5m";
  readonly opening_range: { readonly high: number; readonly low: number; readonly minutes: number } | null;
  readonly stop: number;
  readonly stop_rule: TraderExitStopRule;
  readonly stop_label: string;
  readonly target: number;
  readonly target_r: number;
  readonly target_label: string;
  readonly risk_per_share: number;
  readonly reward_risk: number;
  readonly flat_by: string;
  readonly stop_detail: string;
  readonly created_at: string;
  readonly note: string;
  readonly atr?: number;
  readonly atr_bars?: number;
  readonly atr_source?: string;
  readonly atr_feed?: string;
};

export const DEFAULT_EXIT_CONFIG: TraderExitConfig = {
  flatBy: "15:55",
  minRewardRisk: 1,
};

export const PLAN_NOTE = "A stop is a plan, not a guarantee: a gap or a fast market can fill past it.";
export const DEFAULT_PLAN_PATH = "trader/plan.json";
export const ATR_BARS = 14;
