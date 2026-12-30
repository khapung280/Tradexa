import { readPaperBrokerState } from "./persist.js";
import { DEFAULT_PAPERBROKER_STATE, PAPERBROKER_NOTE, type PaperBrokerState } from "./types.js";

export type TraderPaperBrokerDashboard = {
  readonly state: PaperBrokerState | null;
  readonly error: string | null;
  readonly environment: "ALPACA PAPER";
  readonly paper: true;
  readonly submissionEnabled: false;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly note: string;
};

const NOTE = "Read-only ALPACA PAPER view. This page cannot approve, submit, execute, cancel, or modify an order. Figures are paper-account data, not live brokerage balances.";

export function loadTraderPaperBrokerDashboard(input: {
  readonly statePath?: string;
} = {}): TraderPaperBrokerDashboard {
  const path = input.statePath ?? DEFAULT_PAPERBROKER_STATE;
  try {
    const state = readPaperBrokerState(path);
    if (state === null) return empty(`No PaperBroker state at ${path} yet.`);
    return {
      state: publicState(state),
      error: null,
      environment: "ALPACA PAPER",
      paper: true,
      submissionEnabled: false,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      orderAuthorized: false,
      note: NOTE,
    };
  } catch (error) {
    return empty(error instanceof Error ? error.message : "trader-paperbroker failed");
  }
}

function publicState(state: PaperBrokerState): PaperBrokerState {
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

function empty(error: string): TraderPaperBrokerDashboard {
  return {
    state: null,
    error,
    environment: "ALPACA PAPER",
    paper: true,
    submissionEnabled: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    note: `${NOTE} ${PAPERBROKER_NOTE}`,
  };
}
