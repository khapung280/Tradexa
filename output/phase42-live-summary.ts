import { readFileSync } from "node:fs";

const raw = readFileSync("output/phase42-live-iex.json", "utf8").replace(/^\uFEFF/, "");
const start = raw.indexOf("{");
const doc = JSON.parse(raw.slice(start)) as {
  source: string;
  feed: string;
  data: {
    last_bar: string;
    dropped: unknown;
    short_sessions_left_out: unknown;
    full_sessions: number;
  };
  plan: { symbol: string; date: string; entry: number; stop: number; target: number; entry_time: string; entry_bar: number; flat_by: string | null };
  mc: {
    replays: number;
    seed: number;
    until: string;
    pool_sessions: number;
    pool_from: string;
    pool_to: string;
    bars_left: number;
    p_target: number;
    p_stop: number;
    p_neither: number;
    p_green: number;
    median_close: number;
    p5_close: number;
    p95_close: number;
    avg_R: number;
    r_at_target: number;
  };
  history: { sessions: number; triggered: number; target?: number; stop?: number; close?: number; green?: number; avg_R: number | null; rule: unknown };
  verdict: string;
  verdict_notes: string[];
  warnings: string[];
  simulated: boolean;
  historical_observation: boolean;
  ordersEnabled: boolean;
};
console.log(JSON.stringify({
  source: doc.source,
  feed: doc.feed,
  data: doc.data,
  plan: doc.plan,
  mc: doc.mc,
  history: {
    sessions: doc.history.sessions,
    triggered: doc.history.triggered,
    target: doc.history.target,
    stop: doc.history.stop,
    close: doc.history.close,
    green: doc.history.green,
    avg_R: doc.history.avg_R,
    rule: doc.history.rule,
  },
  verdict: doc.verdict,
  verdict_notes: doc.verdict_notes,
  warnings: doc.warnings,
  simulated: doc.simulated,
  historical_observation: doc.historical_observation,
  ordersEnabled: doc.ordersEnabled,
}, null, 2));
