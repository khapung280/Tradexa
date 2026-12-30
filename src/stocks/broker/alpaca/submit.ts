import {
  STOCK_BROKER_EXECUTION_ENABLED,
  STOCK_PAPER_ORDER_SUBMISSION_ENABLED,
  type StockHumanApprovalRecord,
  type StockOrderProposal,
  type StockSubmissionResult,
} from "./types.js";

export function submitPaperOrder(_input: {
  proposal: StockOrderProposal;
  approval: StockHumanApprovalRecord | null;
}): StockSubmissionResult {
  void _input;
  void STOCK_PAPER_ORDER_SUBMISSION_ENABLED;
  void STOCK_BROKER_EXECUTION_ENABLED;
  return {
    status: "SUBMISSION_DISABLED",
    submitted: false,
    networkCalled: false,
    explanation: "Phase 7 keeps paper order submission disabled. The Alpaca order endpoint was not called.",
    orderAuthorized: false,
    executableOrder: false,
  };
}
