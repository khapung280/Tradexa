import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fetchFreshPaperAccount } from "../trader-papervalidation/account.js";
import type { PaperBrokerHttpTransport } from "../trader-paperbroker/types.js";
import { inspectPaperBudgetConfig } from "./paperConfig.js";
import { readPaperBudgetState, writePaperBudgetState } from "./paperPersist.js";
import { reconcilePaperBudget, snapshotFromAccount } from "./paperReconcile.js";
import { DEFAULT_PAPER_BUDGET_STATE, PAPER_BUDGET_NOTE, type PaperBudgetState } from "./paperTypes.js";

export async function runPaperBudgetConfiguration(input: {
  readonly configPath?: string;
  readonly statePath?: string;
  readonly paperbrokerConfigPath?: string;
  readonly nowMs?: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly transport?: PaperBrokerHttpTransport;
  readonly allowNetwork?: boolean;
  readonly write?: boolean;
} = {}): Promise<PaperBudgetState> {
  const configPath = input.configPath ?? "trader/config.json";
  const statePath = input.statePath ?? DEFAULT_PAPER_BUDGET_STATE;
  mkdirSync(dirname(statePath), { recursive: true });
  readPaperBudgetState(statePath);
  const inspected = inspectPaperBudgetConfig(configPath);
  let account = null;
  const blockers = [...inspected.blockers];
  if (input.allowNetwork === true) {
    try {
      const fresh = await fetchFreshPaperAccount({
        nowMs: input.nowMs ?? Date.now(),
        env: input.env ?? process.env,
        configPath: input.paperbrokerConfigPath ?? "trader/paperbroker/config.json",
        ...(input.transport !== undefined ? { transport: input.transport } : {}),
      });
      account = snapshotFromAccount({
        account: fresh.account,
        positions: fresh.positions,
        openOrders: fresh.openOrders,
        retrievedAt: fresh.syncedAt,
      });
    } catch (error) {
      blockers.push(error instanceof Error ? error.message : "paper account reconciliation failed");
    }
  }
  const reconciliation = reconcilePaperBudget({ config: inspected.config, account });
  if (input.allowNetwork === true) blockers.push(...reconciliation.blockers.filter((item) => !blockers.includes(item)));
  const status = inspected.status === "VALID" && (input.allowNetwork !== true || reconciliation.ok) && blockers.length === 0
    ? "VALID"
    : inspected.status === "MISSING"
      ? "MISSING"
      : "BLOCK";
  const state: Omit<PaperBudgetState, "checksum"> = {
    schema: 1,
    created_by: "trader-paperbudget",
    status,
    reason: blockers[0] ?? null,
    missing: inspected.missing,
    blockers,
    config: inspected.config,
    reconciliation,
    account_snapshot_utc: account?.retrieved_at ?? null,
    written_config: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
    note: PAPER_BUDGET_NOTE,
  };
  if (input.write === false) return { ...state, checksum: "" };
  return writePaperBudgetState(statePath, state);
}
