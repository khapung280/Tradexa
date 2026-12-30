import { mkdirSync } from "node:fs";
import { isoUtc, parseNow } from "../trader-entry/time.js";
import { createPaperBrokerClient } from "./client.js";
import { loadPaperBrokerConfig, readPaperBrokerCredentials } from "./config.js";
import { credentialMessage } from "./client.js";
import { TraderPaperBrokerError } from "./errors.js";
import { paperBrokerPaths, type PaperBrokerPaths } from "./paths.js";
import { emptyPaperBrokerState, readPaperBrokerState, writePaperBrokerState } from "./persist.js";
import { preparePaperOrder } from "./prepare.js";
import { reconcilePaperBroker } from "./reconcile.js";
import { submitPreparedPaperOrder } from "./submit.js";
import { createPaperBrokerFetchTransport } from "./transport.js";
import {
  PAPERBROKER_NOTE,
  TRADER_PAPER_ORDER_SUBMISSION_ENABLED,
  type PaperBrokerHttpTransport,
  type PaperBrokerRunResult,
  type PaperBrokerState,
} from "./types.js";
import { validatePaperBrokerInputs } from "./validate.js";

export type PaperBrokerRequest = {
  readonly action?: "sync" | "prepare" | "reconcile" | "submit";
  readonly workDir?: string;
  readonly dir?: string;
  readonly nowText?: string | null;
  readonly nowMs?: number;
  readonly write?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly transport?: PaperBrokerHttpTransport;
  readonly paths?: Partial<PaperBrokerPaths>;
};

export async function runTraderPaperBroker(request: PaperBrokerRequest = {}): Promise<PaperBrokerRunResult> {
  const action = request.action ?? "sync";
  const paths = paperBrokerPaths({
    ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
    ...(request.dir !== undefined ? { dir: request.dir } : {}),
    ...request.paths,
  });
  mkdirSync(paths.dir, { recursive: true });
  const nowMs = request.nowMs ?? parseNow(request.nowText);
  const config = loadPaperBrokerConfig(paths.config);
  const credentials = readPaperBrokerCredentials(request.env ?? process.env);
  if (!credentials.ok) throw new TraderPaperBrokerError(credentialMessage(credentials.reason));
  const prior = readPaperBrokerState(paths.state);
  const transport = request.transport ?? createPaperBrokerFetchTransport({
    timeoutMs: config.request_timeout_ms,
    allowSubmit: false,
  });
  const client = createPaperBrokerClient({
    credentials,
    transport,
    getRetryLimit: config.get_retry_limit,
    allowSubmit: false,
  });

  const account = await client.getAccount(nowMs);
  if (account.account_blocked || account.trading_blocked) {
    throw new TraderPaperBrokerError("Alpaca paper account is blocked. PaperBroker failed closed.");
  }
  const positions = await client.getPositions();
  const openOrders = await client.getOpenOrders();
  const recentOrders = await client.getRecentOrders();
  const base = prior ?? { ...emptyPaperBrokerState(), checksum: "" };
  let next: Omit<PaperBrokerState, "checksum"> = {
    ...strip(base),
    paper_verified: true,
    account,
    positions,
    open_orders: openOrders,
    recent_orders: recentOrders,
    last_successful_sync: isoUtc(nowMs),
  };

  const reasons: string[] = [];
  let prepared = next.prepared;
  if (action === "prepare" || action === "submit") {
    const validated = validatePaperBrokerInputs({
      paths,
      nowMs,
      account,
      openOrders,
      recentOrders,
      state: prior,
    });
    prepared = validated.orders.map((order) => preparePaperOrder(order));
    next = { ...next, prepared };
  }

  if (action === "reconcile" || (prior !== null && prior.intents.length > 0)) {
    const reconciled = await reconcilePaperBroker({
      client,
      state: { ...next, checksum: prior?.checksum ?? "" },
      openOrders,
      recentOrders,
      positions,
    });
    next = {
      ...next,
      ledger: reconciled.ledger,
      intents: reconciled.intents,
      unknown_outcomes: reconciled.unknown,
      discrepancies: reconciled.discrepancies,
    };
  }

  let networkSubmitCalled = false;
  if (action === "submit") {
    if (submissionAllowed(config.submission_enabled) !== true) {
      reasons.push("Paper submission is disabled. The Alpaca order endpoint was not called.");
    } else {
      for (const order of prepared) {
        const existing = await client.getOrderByClientId(order.client_order_id);
        const approval = next.approvals.find((item) => item.order_fingerprint === order.order_fingerprint);
        const result = await submitPreparedPaperOrder({
          order,
          approval,
          account,
          config,
          client,
          existing,
          nowMs,
        });
        networkSubmitCalled = networkSubmitCalled || result.networkCalled;
        reasons.push(result.reason);
        if (result.intent !== null) next = { ...next, intents: [...next.intents, result.intent] };
        if (result.ledger !== null) next = { ...next, ledger: [...next.ledger, result.ledger] };
      }
    }
  }

  const saved = request.write === false
    ? { ...next, checksum: "" }
    : writePaperBrokerState(paths.state, next);
  return {
    action,
    state: saved,
    prepared,
    submitted: false,
    networkSubmitCalled,
    submissionStatus: action === "submit" ? "SUBMISSION_DISABLED" : "NOT_REQUESTED",
    reasons,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    note: PAPERBROKER_NOTE,
  };
}

function submissionAllowed(configEnabled: boolean): boolean {
  return TRADER_PAPER_ORDER_SUBMISSION_ENABLED && configEnabled;
}

function strip(state: PaperBrokerState | Omit<PaperBrokerState, "checksum">): Omit<PaperBrokerState, "checksum"> {
  const { checksum: _ignored, ...rest } = state as PaperBrokerState;
  return {
    ...emptyPaperBrokerState(),
    ...rest,
    submission_enabled: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
  };
}
