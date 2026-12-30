import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { formatNy, isoUtc } from "../trader-entry/time.js";
import { readEntryDocument } from "../trader-entry/persist.js";
import type { PaperValidationState } from "../trader-papervalidation/types.js";
import type { RiskAssessment } from "../trader-risk/types.js";
import type { TmDocument } from "../trader-timemachine/types.js";
import type { TraderExitPlan } from "../trader-exit/types.js";
import type { ObservationCandidateStatus } from "./types.js";

export const PROPOSAL_TTL_MS = 60_000;
export const PROPOSAL_NOTE =
  "Read-only paper trade proposal. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not authorization and does not submit an order.";

export type PaperTradeProposalStatus =
  | "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION"
  | "BLOCKED"
  | "EXPIRED";

export type PaperTradeProposal = {
  readonly status: PaperTradeProposalStatus;
  readonly symbol: string;
  readonly setup: string;
  readonly entry_trigger: number | null;
  readonly entry_timestamp_utc: string | null;
  readonly entry_timestamp_ny: string | null;
  readonly quantity: number | null;
  readonly estimated_order_value: number | null;
  readonly stop_loss: number | null;
  readonly take_profit: number | null;
  readonly planned_dollar_risk: number | null;
  readonly reward_risk: number | null;
  readonly account: {
    readonly retrieved_at: string | null;
    readonly cash: number | null;
    readonly equity: number | null;
    readonly buying_power: number | null;
    readonly positions_count: number;
    readonly open_orders_count: number;
    readonly reconciliation_status: string | null;
    readonly snapshot_fresh: boolean;
  };
  readonly timemachine: {
    readonly verdict: string | null;
    readonly notes: readonly string[];
    readonly limitations: readonly string[];
  };
  readonly risk_outcome: string | null;
  readonly paper_validation_outcome: string | null;
  readonly expires_at_utc: string;
  readonly expires_at_ny: string;
  readonly data_freshness: string;
  readonly quote_status: string | null;
  readonly orderAuthorized: false;
  readonly submitted: false;
  readonly note: string;
};

export function buildPaperTradeProposal(input: {
  readonly nowMs: number;
  readonly workDir: string;
  readonly symbol: string;
  readonly setup: string;
  readonly candidateStatus: ObservationCandidateStatus;
  readonly validation: PaperValidationState | null;
  readonly dataFreshness: string;
  readonly quoteStatus?: string | null;
  readonly liveEvaluation: boolean;
}): PaperTradeProposal | null {
  const prepared = input.validation?.bracket?.prepared ?? null;
  if (input.candidateStatus !== "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION" || prepared === null || input.validation?.verdict !== "DRY_RUN_PASS") {
    return null;
  }
  const entry = readEntryDocument(join(input.workDir, "entry.json"));
  const plan = readJson<TraderExitPlan>(join(input.workDir, "plan.json"));
  const risk = readJson<RiskAssessment>(join(input.workDir, "state", "risk.json"));
  const tm = readJson<TmDocument>(join(input.workDir, "timemachine.json"));
  const riskRow = risk?.results.find((item) => item.symbol === input.symbol) ?? risk?.results[0] ?? null;
  const quantity = wholeShares(prepared.qty);
  const entryPrice = prepared.entry;
  const stop = prepared.stop;
  const target = prepared.target;
  const orderValue = quantity === null ? null : round(quantity * entryPrice);
  const dollarRisk = quantity === null ? (riskRow?.max_loss ?? null) : round(quantity * Math.max(0, entryPrice - stop));
  const rewardRisk = entryPrice > stop ? round((target - entryPrice) / (entryPrice - stop)) : (plan?.reward_risk ?? riskRow?.reward_risk ?? null);
  const expiresMs = proposalExpiryMs(input.nowMs);
  const limitations = [
    input.liveEvaluation ? "Live TimeMachine uses Alpaca IEX 5-minute history, which is unofficial single-venue data." : "Fixture TimeMachine is test data and is not live market evidence.",
    "TimeMachine is a historical observation and simulation. It is not a forecast or order authorization.",
    ...(tm?.unofficial === true ? ["The TimeMachine source is marked unofficial."] : []),
    ...(tm?.warnings ?? []),
  ];
  return {
    status: "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION",
    symbol: input.symbol,
    setup: input.setup,
    entry_trigger: entry?.price ?? input.validation.bracket?.prepared?.entry ?? null,
    entry_timestamp_utc: entry?.time ?? entry?.bar_start ?? null,
    entry_timestamp_ny: timestampNy(entry?.time ?? entry?.bar_start ?? null),
    quantity,
    estimated_order_value: orderValue,
    stop_loss: stop,
    take_profit: target,
    planned_dollar_risk: dollarRisk,
    reward_risk: rewardRisk,
    account: {
      retrieved_at: input.validation.account?.retrieved_at ?? input.validation.last_successful_sync,
      cash: input.validation.account?.cash ?? null,
      equity: input.validation.account?.equity ?? null,
      buying_power: input.validation.account?.buying_power ?? null,
      positions_count: input.validation.positions.length,
      open_orders_count: input.validation.open_orders.length,
      reconciliation_status: input.validation.reconciliation_status,
      snapshot_fresh: input.validation.snapshot_fresh,
    },
    timemachine: {
      verdict: tm?.verdict ?? input.validation.stages.find((item) => item.name === "timemachine")?.reason ?? "passed",
      notes: tm?.verdict_notes ?? [],
      limitations,
    },
    risk_outcome: riskRow?.verdict ?? input.validation.stages.find((item) => item.name === "risk")?.status ?? null,
    paper_validation_outcome: input.validation.verdict,
    expires_at_utc: isoUtc(expiresMs),
    expires_at_ny: formatNy(expiresMs),
    data_freshness: input.dataFreshness,
    quote_status: input.quoteStatus ?? null,
    orderAuthorized: false,
    submitted: false,
    note: PROPOSAL_NOTE,
  };
}

export function expirePaperTradeProposal(proposal: PaperTradeProposal | null | undefined, nowMs: number): PaperTradeProposal | null {
  if (proposal === null || proposal === undefined) return null;
  const expires = Date.parse(proposal.expires_at_utc);
  if (!Number.isFinite(expires) || nowMs <= expires) return proposal;
  return {
    ...proposal,
    status: "EXPIRED",
    orderAuthorized: false,
    submitted: false,
    note: "This paper trade proposal expired. It is not authorization and no order was submitted.",
  };
}

export function proposalExpiryMs(nowMs: number): number {
  return nowMs + PROPOSAL_TTL_MS;
}

function wholeShares(qty: string): number | null {
  const value = Number(qty);
  if (!Number.isFinite(value) || value <= 0 || Math.abs(value - Math.round(value)) > 1e-9) return null;
  return Math.round(value);
}

function timestampNy(value: string | null): string | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? formatNy(ms) : value;
}

function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
