export type TmSide = "buy" | "sell";
export type TmOutcome = "target" | "stop" | "close";

export type TmBar = {
  readonly date: string;
  readonly slot: number;
  readonly start: string;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: number;
};

export type TmDropped = {
  readonly no_price: number;
  readonly off_grid: number;
  readonly not_complete: number;
  readonly outside_hours: number;
};

export type TmPlan = {
  readonly symbol: string;
  readonly side: TmSide;
  readonly date: string;
  readonly setup: string;
  readonly entry: number;
  readonly entry_time: string;
  readonly entry_bar: number;
  readonly stop: number;
  readonly target: number;
  readonly risk_per_share: number;
  readonly target_r: number;
  readonly opening_range: { readonly minutes: number; readonly high?: number; readonly low?: number };
  readonly stop_rule: string;
  readonly interval: "5m";
  readonly flat_by: string | null;
  readonly from: string;
  readonly atr_source?: string;
};

export type TmRule = {
  readonly setup: "orb";
  readonly or_minutes: number;
  readonly stop_rule: string;
  readonly target_r: number;
  readonly stop_pct?: number;
};

export type TmTrade = {
  readonly date: string;
  readonly time: string;
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly outcome: TmOutcome;
  readonly R: number;
};

export type TmHistory = {
  readonly sessions: number;
  readonly triggered: number;
  readonly target?: number;
  readonly stop?: number;
  readonly close?: number;
  readonly green?: number;
  readonly avg_R: number | null;
  readonly rule: TmRule | null;
  readonly trades: readonly TmTrade[];
  readonly note?: string;
};

export type TmMc = {
  readonly replays: number;
  readonly seed: number;
  readonly window: number;
  readonly bars_left: number;
  readonly p_target: number;
  readonly p_stop: number;
  readonly p_neither: number;
  readonly p_green: number;
  readonly median_close: number;
  readonly p5_close: number;
  readonly p95_close: number;
  readonly avg_R: number;
  readonly r_at_target: number;
  readonly band_paths: number;
  readonly bands: readonly (readonly number[])[];
  readonly sample_paths: readonly (readonly number[])[];
  readonly hist: { readonly lo: number; readonly hi: number; readonly bins: readonly number[] };
  readonly until: string;
  readonly pool_sessions: number;
  readonly pool_from: string;
  readonly pool_to: string;
  readonly band_times: readonly string[];
};

export type TmDocument = {
  readonly created_by: "trader-timemachine";
  readonly created_at: string;
  readonly source: string;
  readonly feed: string;
  readonly unofficial: boolean;
  readonly data: {
    readonly symbol: string;
    readonly interval: "5m";
    readonly range: string;
    readonly last_bar: string;
    readonly dropped: TmDropped;
    readonly short_sessions_left_out: readonly { readonly date: string; readonly bars: number }[];
    readonly full_sessions: number;
  };
  readonly plan: TmPlan;
  readonly mc: TmMc;
  readonly history: TmHistory;
  readonly verdict: string;
  readonly verdict_notes: readonly string[];
  readonly warnings: readonly string[];
  readonly note: string;
  readonly simulated: true;
  readonly historical_observation: true;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
};

export const DEFAULT_TM_PATH = "trader/timemachine.json";
export const DEFAULT_PLAN_PATH = "trader/plan.json";
