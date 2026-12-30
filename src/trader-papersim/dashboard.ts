import { readPaperSimState } from "./persist.js";
import { paperSimPerformance } from "./performance.js";
import { DEFAULT_PAPERSIM_STATE, PAPERSIM_NOTE, type PaperSimPerformance, type PaperSimState } from "./types.js";

export type TraderPaperSimDashboard = {
  readonly state: PaperSimState | null;
  readonly performance: PaperSimPerformance | null;
  readonly error: string | null;
  readonly simulated: true;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly note: string;
};

const NOTE = "Read-only simulated portfolio. These figures are not brokerage cash, positions, or fills. This page cannot approve, submit, or execute an order.";

export function loadTraderPaperSimDashboard(input: {
  readonly statePath?: string;
} = {}): TraderPaperSimDashboard {
  const path = input.statePath ?? DEFAULT_PAPERSIM_STATE;
  try {
    const state = readPaperSimState(path);
    if (state === null) {
      return empty(`No PaperSim state at ${path} yet.`);
    }
    return {
      state,
      performance: paperSimPerformance(state),
      error: null,
      simulated: true,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      orderAuthorized: false,
      note: NOTE,
    };
  } catch (error) {
    return empty(error instanceof Error ? error.message : "trader-papersim failed");
  }
}

function empty(error: string): TraderPaperSimDashboard {
  return {
    state: null,
    performance: null,
    error,
    simulated: true,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    note: `${NOTE} ${PAPERSIM_NOTE}`,
  };
}
