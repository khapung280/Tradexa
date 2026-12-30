import { readPaperValidationState } from "./persist.js";
import { DEFAULT_PAPERVALIDATION_STATE, PAPERVALIDATION_NOTE, type PaperValidationState } from "./types.js";

export type TraderPaperValidationDashboard = {
  readonly state: PaperValidationState | null;
  readonly error: string | null;
  readonly environment: "ALPACA PAPER";
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly note: string;
};

const NOTE = "Read-only ALPACA PAPER dry-run. A DRY_RUN_PASS is not authorization. This page cannot approve, submit, execute, cancel, or modify an order.";

export function loadTraderPaperValidationDashboard(input: {
  readonly statePath?: string;
} = {}): TraderPaperValidationDashboard {
  const path = input.statePath ?? DEFAULT_PAPERVALIDATION_STATE;
  try {
    const state = readPaperValidationState(path);
    if (state === null) return empty(`No PaperValidation state at ${path} yet.`);
    return {
      state: publicState(state),
      error: null,
      environment: "ALPACA PAPER",
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      orderAuthorized: false,
      submissionEnabled: false,
      note: NOTE,
    };
  } catch (error) {
    return empty(error instanceof Error ? error.message : "trader-papervalidation failed");
  }
}

function publicState(state: PaperValidationState): PaperValidationState {
  if (state.account === null) return state;
  return {
    ...state,
    account: {
      ...state.account,
      account_id: mask(state.account.account_id),
      account_number: mask(state.account.account_number),
    },
  };
}

function mask(value: string): string {
  if (value.length <= 4) return "****";
  return `${"*".repeat(Math.max(0, value.length - 4))}${value.slice(-4)}`;
}

function empty(error: string): TraderPaperValidationDashboard {
  return {
    state: null,
    error,
    environment: "ALPACA PAPER",
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
    note: `${NOTE} ${PAPERVALIDATION_NOTE}`,
  };
}
