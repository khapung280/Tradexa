import type { PaperBudgetConfig, PaperBudgetRequiredField } from "./paperConfig.js";
import type { PaperBudgetReconciliation } from "./paperReconcile.js";

export type PaperBudgetState = {
  readonly schema: 1;
  readonly created_by: "trader-paperbudget";
  readonly status: "MISSING" | "INVALID" | "VALID" | "BLOCK";
  readonly reason: string | null;
  readonly missing: readonly PaperBudgetRequiredField[];
  readonly blockers: readonly string[];
  readonly config: PaperBudgetConfig | null;
  readonly reconciliation: PaperBudgetReconciliation;
  readonly account_snapshot_utc: string | null;
  readonly written_config: false;
  readonly checksum: string;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
  readonly note: string;
};

export const DEFAULT_PAPER_BUDGET_STATE = "trader/paperbudget/state.json";
export const PAPER_BUDGET_NOTE =
  "Read-only paper budget configuration. A valid allocation is not order authorization. The full Alpaca Paper balance is never assumed or allocated automatically.";
