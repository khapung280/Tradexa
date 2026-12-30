import { inspectPaperBudgetConfig } from "./paperConfig.js";
import { readPaperBudgetState } from "./paperPersist.js";
import { DEFAULT_PAPER_BUDGET_STATE, PAPER_BUDGET_NOTE, type PaperBudgetState } from "./paperTypes.js";

export type TraderPaperBudgetDashboard = {
  readonly state: PaperBudgetState | null;
  readonly inspection: ReturnType<typeof inspectPaperBudgetConfig>;
  readonly error: string | null;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly note: string;
};

const NOTE = "Read-only paper budget view. Missing values are not filled in. This page cannot approve, submit, execute, cancel, or modify an order.";

export function loadTraderPaperBudgetDashboard(input: {
  readonly statePath?: string;
  readonly configPath?: string;
} = {}): TraderPaperBudgetDashboard {
  const configPath = input.configPath ?? "trader/config.json";
  const inspection = inspectPaperBudgetConfig(configPath);
  try {
    const state = readPaperBudgetState(input.statePath ?? DEFAULT_PAPER_BUDGET_STATE);
    return {
      state,
      inspection,
      error: state === null ? `No paper budget state yet. Configuration status ${inspection.status}.` : null,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      orderAuthorized: false,
      submissionEnabled: false,
      note: NOTE,
    };
  } catch (error) {
    return {
      state: null,
      inspection,
      error: error instanceof Error ? error.message : "paper budget dashboard failed",
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      orderAuthorized: false,
      submissionEnabled: false,
      note: `${NOTE} ${PAPER_BUDGET_NOTE}`,
    };
  }
}
