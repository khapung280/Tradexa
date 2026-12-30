import { inspectPaperBudgetConfig } from "../trader-budget/paperConfig.js";
import { readPaperBudgetState } from "../trader-budget/paperPersist.js";
import { readPaperReadinessState } from "./persist.js";
import { DEFAULT_PAPERREADINESS_STATE, PAPERREADINESS_NOTE, type PaperReadinessState } from "./types.js";

export type TraderPaperReadinessDashboard = {
  readonly state: PaperReadinessState | null;
  readonly error: string | null;
  readonly environment: "ALPACA PAPER";
  readonly credentialSource: "paper";
  readonly budgetStatus: string;
  readonly configuredAllocation: number | null;
  readonly remainingAllocation: number | null;
  readonly cashBuffer: number | null;
  readonly maxLossPerTrade: number | null;
  readonly maxOrderUsd: number | null;
  readonly maxPositionPct: number | null;
  readonly maxDailyLossUsd: number | null;
  readonly maxTradesPerDay: number | null;
  readonly maxConcurrentPositions: number | null;
  readonly minRewardRisk: number | null;
  readonly allowedSymbolCount: number | null;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly note: string;
};

const NOTE = "Read-only ALPACA PAPER readiness. READY_FOR_EXPLICIT_PAPER_AUTHORIZATION is not authorization. This page cannot approve, submit, execute, cancel, or modify an order.";

export function loadTraderPaperReadinessDashboard(input: {
  readonly statePath?: string;
  readonly configPath?: string;
  readonly budgetStatePath?: string;
} = {}): TraderPaperReadinessDashboard {
  const path = input.statePath ?? DEFAULT_PAPERREADINESS_STATE;
  const budget = budgetView(input.configPath ?? "trader/config.json", input.budgetStatePath);
  try {
    const state = readPaperReadinessState(path);
    if (state === null) return empty(`No PaperReadiness state at ${path} yet.`, budget);
    return {
      state: publicState(state),
      error: null,
      environment: "ALPACA PAPER",
      credentialSource: "paper",
      ...budget,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      orderAuthorized: false,
      submissionEnabled: false,
      note: NOTE,
    };
  } catch (error) {
    return empty(error instanceof Error ? error.message : "trader-paperreadiness failed", budget);
  }
}

function budgetView(configPath: string, budgetStatePath?: string | undefined): {
  readonly budgetStatus: string;
  readonly configuredAllocation: number | null;
  readonly remainingAllocation: number | null;
  readonly cashBuffer: number | null;
  readonly maxLossPerTrade: number | null;
  readonly maxOrderUsd: number | null;
  readonly maxPositionPct: number | null;
  readonly maxDailyLossUsd: number | null;
  readonly maxTradesPerDay: number | null;
  readonly maxConcurrentPositions: number | null;
  readonly minRewardRisk: number | null;
  readonly allowedSymbolCount: number | null;
} {
  const inspection = inspectPaperBudgetConfig(configPath);
  const fromConfig = (config: typeof inspection.config) => ({
    configuredAllocation: config?.budget ?? null,
    maxLossPerTrade: config?.max_loss_per_trade_usd ?? null,
    maxOrderUsd: config?.max_order_usd ?? null,
    maxPositionPct: config?.max_position_pct ?? null,
    maxDailyLossUsd: config?.max_daily_loss_usd ?? null,
    maxTradesPerDay: config?.max_trades_per_day ?? null,
    maxConcurrentPositions: config?.max_concurrent_positions ?? null,
    minRewardRisk: config?.min_reward_risk ?? null,
    allowedSymbolCount: config?.allowed_symbols.length ?? null,
  });
  try {
    const saved = readPaperBudgetState(budgetStatePath ?? "trader/paperbudget/state.json");
    const config = saved?.config ?? inspection.config;
    return {
      budgetStatus: saved?.status ?? inspection.status,
      remainingAllocation: saved?.reconciliation.remaining_allocation ?? null,
      cashBuffer: saved?.reconciliation.cash_buffer ?? null,
      ...fromConfig(config),
    };
  } catch {
    return {
      budgetStatus: inspection.status,
      remainingAllocation: null,
      cashBuffer: null,
      ...fromConfig(inspection.config),
    };
  }
}

function publicState(state: PaperReadinessState): PaperReadinessState {
  if (state.paper_validation === null || state.paper_validation.account === null) return state;
  return {
    ...state,
    paper_validation: {
      ...state.paper_validation,
      account: {
        ...state.paper_validation.account,
        account_id: mask(state.paper_validation.account.account_id),
        account_number: mask(state.paper_validation.account.account_number),
      },
    },
  };
}

function mask(value: string): string {
  if (value.length <= 4) return "****";
  return `${"*".repeat(Math.max(0, value.length - 4))}${value.slice(-4)}`;
}

function empty(error: string, budget: ReturnType<typeof budgetView> = {
  budgetStatus: "MISSING",
  configuredAllocation: null,
  remainingAllocation: null,
  cashBuffer: null,
  maxLossPerTrade: null,
  maxOrderUsd: null,
  maxPositionPct: null,
  maxDailyLossUsd: null,
  maxTradesPerDay: null,
  maxConcurrentPositions: null,
  minRewardRisk: null,
  allowedSymbolCount: null,
}): TraderPaperReadinessDashboard {
  return {
    state: null,
    error,
    environment: "ALPACA PAPER",
    credentialSource: "paper",
    ...budget,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
    note: `${NOTE} ${PAPERREADINESS_NOTE}`,
  };
}
