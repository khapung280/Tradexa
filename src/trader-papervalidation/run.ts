import { mkdirSync } from "node:fs";
import { selectPaperIexEnv } from "../trader-alpaca-auth/run.js";
import { isoUtc, parseNow } from "../trader-entry/time.js";
import { runTraderIntegration, type IntegrationRequest } from "../trader-integration/run.js";
import type { RiskInputMode } from "../trader-risk/inputs.js";
import { runTraderPaperBroker } from "../trader-paperbroker/run.js";
import { TraderIntegrationError } from "../trader-integration/errors.js";
import { fingerprint } from "../trader-risk/fingerprint.js";
import { TraderPaperBrokerError } from "../trader-paperbroker/errors.js";
import { preparePaperOrder } from "../trader-paperbroker/prepare.js";
import { readPaperBrokerState } from "../trader-paperbroker/persist.js";
import { paperBrokerPaths } from "../trader-paperbroker/paths.js";
import type { PaperBrokerAccount, PaperBrokerHttpTransport, PreparedPaperOrder } from "../trader-paperbroker/types.js";
import { validatePaperBrokerInputs } from "../trader-paperbroker/validate.js";
import { fetchFreshPaperAccount } from "./account.js";
import { validateBuyingPower } from "./buyingPower.js";
import { validatePreparedBracket } from "./bracket.js";
import { TraderPaperValidationError } from "./errors.js";
import { paperValidationPaths, type PaperValidationPaths } from "./paths.js";
import { readPaperValidationState, writePaperValidationState } from "./persist.js";
import { reconcilePaperValidation } from "./reconcile.js";
import {
  PAPERVALIDATION_NOTE,
  type PaperValidationBuyingPower,
  type PaperValidationStage,
  type PaperValidationState,
  type PaperValidationVerdict,
} from "./types.js";

export type PaperValidationRequest = {
  readonly workDir?: string;
  readonly nowText?: string | null;
  readonly nowMs?: number;
  readonly write?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly transport?: PaperBrokerHttpTransport;
  readonly reusedSnapshot?: PaperBrokerAccount | null;
  readonly reusePipelineFiles?: boolean;
  readonly integration?: Omit<IntegrationRequest, "workDir" | "nowMs" | "nowText">;
  readonly inputMode?: RiskInputMode;
  readonly syncBroker?: boolean;
  readonly paths?: Partial<PaperValidationPaths>;
};

export async function runTraderPaperValidation(input: PaperValidationRequest = {}): Promise<PaperValidationState> {
  const request: PaperValidationRequest = {
    ...input,
    env: selectPaperIexEnv(input.env ?? process.env),
  };
  const paths = paperValidationPaths({
    ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
    ...request.paths,
  });
  mkdirSync(paths.dir, { recursive: true });
  const nowMs = request.nowMs ?? parseNow(request.nowText);
  readPaperValidationState(paths.state);
  const inputMode = request.inputMode ?? request.integration?.inputMode ?? "live";

  const stages: PaperValidationStage[] = [];
  if (inputMode === "historical") {
    return finish(paths, request.write !== false, blocked(
      nowMs,
      stages,
      "account",
      "historical PaperValidation requires historical account evidence. Today's paper account was not substituted.",
    ));
  }
  let fresh;
  try {
    fresh = await fetchFreshPaperAccount({
      nowMs,
      env: request.env ?? process.env,
      configPath: paths.paperbrokerConfig,
      ...(request.transport !== undefined ? { transport: request.transport } : {}),
      ...(request.reusedSnapshot !== undefined ? { reusedSnapshot: request.reusedSnapshot } : {}),
    });
    stages.push(stage("account", "passed", null));
  } catch (error) {
    return finish(paths, request.write !== false, blocked(nowMs, stages, "account", messageOf(error)));
  }

  let local = null;
  try {
    local = readPaperBrokerState(paths.paperbrokerState);
  } catch (error) {
    if (error instanceof TraderPaperBrokerError) {
      return finish(paths, request.write !== false, blocked(nowMs, stages, "reconciliation", error.message, fresh));
    }
    throw error;
  }
  const localSynced = local?.last_successful_sync === null || local?.last_successful_sync === undefined
    ? Number.NaN
    : Date.parse(local.last_successful_sync);
  const localStale = local === null || !Number.isFinite(localSynced) || nowMs - localSynced > 15 * 60_000;
  if (request.syncBroker !== false && localStale) {
    try {
      const synced = await runTraderPaperBroker({
        action: "sync",
        workDir: paths.workDir,
        nowMs,
        write: request.write !== false,
        env: request.env ?? process.env,
        ...(request.transport !== undefined ? { transport: request.transport } : {}),
        paths: {
          config: paths.paperbrokerConfig,
          state: paths.paperbrokerState,
        },
      });
      local = synced.state;
    } catch (error) {
      return finish(paths, request.write !== false, blocked(nowMs, stages, "reconciliation", messageOf(error), fresh));
    }
  }
  const reconciliation = reconcilePaperValidation({
    local,
    accountId: fresh.account.account_id,
    positions: fresh.positions,
    openOrders: fresh.openOrders,
    recentOrders: fresh.recentOrders,
    nowMs,
  });
  stages.push(stage(
    "reconciliation",
    reconciliation.status === "MATCHED" ? "passed" : "blocked",
    reconciliation.status === "MATCHED" ? null : reconciliation.discrepancies[0]?.detail ?? reconciliation.status,
  ));

  let integration = null;
  try {
    if (request.reusePipelineFiles === true) {
      integration = {
        created_by: "trader-integration",
        checked_at: isoUtc(nowMs),
        now_new_york: "",
        date: "",
        workDir: paths.workDir,
        status: "passed",
        reason: null,
        candidates: [{
          symbol: "",
          date: null,
          status: "passed",
          stoppedAt: null,
          reason: null,
          planFingerprint: null,
          orderFingerprint: null,
          stages: [],
        }],
        ordersEnabled: false,
        executionAvailable: false,
        liveTrading: false,
        orderAuthorized: false,
        note: "Reused existing pipeline files for dry-run validation.",
      } as const;
    } else {
      integration = await runTraderIntegration({
        workDir: paths.workDir,
        nowMs,
        write: request.write !== false,
        inputMode,
        ...(request.transport !== undefined ? { paperTransport: request.transport } : {}),
        ...request.integration,
      });
    }
  } catch (error) {
    const reason = error instanceof TraderIntegrationError ? error.message : messageOf(error);
    stages.push(stage("integration", "blocked", reason));
    return finish(paths, request.write !== false, assemble({
      nowMs, fresh, reconciliation, stages, integration: null, buying: null, bracket: null,
      verdict: "BLOCK", reason, fingerprint: null,
    }));
  }

  for (const name of ["scanner", "entry", "exit", "timemachine", "budget", "risk"] as const) {
    const candidate = integration.candidates[0];
    const found = candidate?.stages.find((item) => item.name === name);
    if (integration.candidates.length === 0 || candidate === undefined) {
      stages.push(stage(name, "blocked", integration.reason ?? "no candidate available"));
    } else if (found === undefined) {
      stages.push(stage(name, candidate.stoppedAt === name ? "blocked" : "skipped", candidate.reason));
    } else {
      stages.push(stage(name, found.status === "passed" ? "passed" : "blocked", found.reason));
    }
  }
  stages.push(stage(
    "integration",
    integration.status === "passed" ? "passed" : "blocked",
    integration.reason,
  ));

  let prepared: PreparedPaperOrder | null = null;
  let buying: PaperValidationBuyingPower | null = null;
  let bracket = validatePreparedBracket(null);
  let orderFingerprint: string | null = integration.candidates[0]?.orderFingerprint ?? null;
  let verdict: PaperValidationVerdict = "BLOCK";
  let reason: string | null = integration.reason ?? "pipeline did not produce a Risk PASS order";

  if (integration.status === "passed") {
    try {
      const validated = validatePaperBrokerInputs({
        paths: paperBrokerPaths({
          workDir: paths.workDir,
          config: paths.paperbrokerConfig,
          state: paths.paperbrokerState,
        }),
        nowMs,
        account: fresh.account,
        openOrders: fresh.openOrders,
        recentOrders: fresh.recentOrders,
        state: local,
      });
      const first = validated.orders[0];
      if (first === undefined) throw new TraderPaperValidationError("no validated paper order");
      orderFingerprint = first.fingerprint;
      if (request.reusePipelineFiles !== true && integration.candidates[0]?.orderFingerprint !== first.fingerprint) {
        throw new TraderPaperValidationError("order fingerprint changed after Risk evaluation");
      }
      prepared = preparePaperOrder(first);
      bracket = validatePreparedBracket(prepared);
      buying = validateBuyingPower({
        account: fresh.account,
        positions: fresh.positions,
        openOrders: fresh.openOrders,
        configPath: paths.config,
        qty: first.qty,
        entry: first.entry,
        symbol: first.symbol,
      });
      stages.push(stage("buying_power", buying.ok ? "passed" : "blocked", buying.reason));
      stages.push(stage("bracket", bracket.ok ? "passed" : "blocked", bracket.reason));
      stages.push(stage("paperbroker", "passed", "prepared only; submission remains disabled"));
      if (reconciliation.status !== "MATCHED") {
        reason = reconciliation.discrepancies[0]?.detail ?? "reconciliation discrepancy";
      } else if (!buying.ok) {
        reason = buying.reason;
      } else if (!bracket.ok) {
        reason = bracket.reason;
      } else {
        verdict = "DRY_RUN_PASS";
        reason = null;
      }
    } catch (error) {
      reason = messageOf(error);
      stages.push(stage("buying_power", "blocked", reason));
      stages.push(stage("bracket", "blocked", reason));
      stages.push(stage("paperbroker", "blocked", reason));
    }
  } else {
    buying = validateBuyingPower({
      account: fresh.account,
      positions: fresh.positions,
      openOrders: fresh.openOrders,
      configPath: paths.config,
      qty: null,
      entry: null,
      symbol: null,
    });
    stages.push(stage("buying_power", "skipped", buying.reason));
    stages.push(stage("bracket", "skipped", "no bracket was prepared"));
    stages.push(stage("paperbroker", "skipped", "no Risk PASS order to prepare"));
  }

  if (reconciliation.status !== "MATCHED" && verdict === "DRY_RUN_PASS") {
    verdict = "BLOCK";
    reason = reconciliation.discrepancies[0]?.detail ?? "reconciliation discrepancy";
  }

  return finish(paths, request.write !== false, assemble({
    nowMs, fresh, reconciliation, stages, integration, buying, bracket, verdict, reason, fingerprint: orderFingerprint,
  }));
}

function assemble(input: {
  readonly nowMs: number;
  readonly fresh: Awaited<ReturnType<typeof fetchFreshPaperAccount>>;
  readonly reconciliation: ReturnType<typeof reconcilePaperValidation>;
  readonly stages: readonly PaperValidationStage[];
  readonly integration: PaperValidationState["integration"];
  readonly buying: PaperValidationBuyingPower | null;
  readonly bracket: PaperValidationState["bracket"];
  readonly verdict: PaperValidationVerdict;
  readonly reason: string | null;
  readonly fingerprint: string | null;
}): Omit<PaperValidationState, "checksum"> {
  return {
    schema: 1,
    created_by: "trader-papervalidation",
    verdict: input.verdict,
    reason: input.reason,
    environment: "ALPACA PAPER",
    paper_verified: true,
    account: input.fresh.account,
    positions: input.fresh.positions,
    open_orders: input.fresh.openOrders,
    recent_orders: input.fresh.recentOrders,
    last_successful_sync: input.fresh.syncedAt,
    snapshot_fresh: true,
    reconciliation_status: input.reconciliation.status,
    discrepancies: input.reconciliation.discrepancies,
    stages: input.stages,
    buying_power: input.buying,
    bracket: input.bracket,
    integration: input.integration,
    order_fingerprint: input.fingerprint,
    submitted: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
    note: PAPERVALIDATION_NOTE,
  };
}

function blocked(
  nowMs: number,
  stages: PaperValidationStage[],
  name: PaperValidationStage["name"],
  reason: string,
  fresh?: Awaited<ReturnType<typeof fetchFreshPaperAccount>>,
): Omit<PaperValidationState, "checksum"> {
  stages.push(stage(name, "blocked", reason));
  return {
    schema: 1,
    created_by: "trader-papervalidation",
    verdict: "BLOCK",
    reason,
    environment: fresh?.account.environment ?? null,
    paper_verified: fresh?.account.paper_verified ?? false,
    account: fresh?.account ?? null,
    positions: fresh?.positions ?? [],
    open_orders: fresh?.openOrders ?? [],
    recent_orders: fresh?.recentOrders ?? [],
    last_successful_sync: fresh?.syncedAt ?? null,
    snapshot_fresh: fresh !== undefined,
    reconciliation_status: "UNAVAILABLE",
    discrepancies: [],
    stages,
    buying_power: null,
    bracket: null,
    integration: null,
    order_fingerprint: null,
    submitted: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
    note: PAPERVALIDATION_NOTE,
  };
}

function finish(paths: PaperValidationPaths, write: boolean, state: Omit<PaperValidationState, "checksum">): PaperValidationState {
  if (!write) return { ...state, checksum: "" };
  return writePaperValidationState(paths.state, state);
}

function stage(name: PaperValidationStage["name"], status: PaperValidationStage["status"], reason: string | null): PaperValidationStage {
  return { name, status, reason };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "trader-papervalidation failed";
}

export { isoUtc, fingerprint };
