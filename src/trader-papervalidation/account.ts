import { isoUtc } from "../trader-entry/time.js";
import { createPaperBrokerClient, credentialMessage } from "../trader-paperbroker/client.js";
import { loadPaperBrokerConfig, readPaperBrokerCredentials } from "../trader-paperbroker/config.js";
import { TraderPaperBrokerError } from "../trader-paperbroker/errors.js";
import { createPaperBrokerFetchTransport } from "../trader-paperbroker/transport.js";
import type {
  PaperBrokerAccount,
  PaperBrokerHttpTransport,
  PaperBrokerOrder,
  PaperBrokerPosition,
} from "../trader-paperbroker/types.js";
import { TraderPaperValidationError } from "./errors.js";
import { ACCOUNT_MAX_AGE_MS } from "./types.js";

export type FreshPaperAccount = {
  readonly account: PaperBrokerAccount;
  readonly positions: readonly PaperBrokerPosition[];
  readonly openOrders: readonly PaperBrokerOrder[];
  readonly recentOrders: readonly PaperBrokerOrder[];
  readonly syncedAt: string;
  readonly networkSubmitCalled: false;
};

export async function fetchFreshPaperAccount(input: {
  readonly nowMs: number;
  readonly env: NodeJS.ProcessEnv;
  readonly configPath: string;
  readonly transport?: PaperBrokerHttpTransport;
  readonly reusedSnapshot?: PaperBrokerAccount | null;
}): Promise<FreshPaperAccount> {
  if (input.reusedSnapshot !== undefined && input.reusedSnapshot !== null) {
    throw new TraderPaperValidationError("an old account snapshot cannot be reused as a fresh one. Retrieve the paper account again.");
  }
  let config;
  try {
    config = loadPaperBrokerConfig(input.configPath);
  } catch (error) {
    throw new TraderPaperValidationError(error instanceof Error ? error.message : "PaperBroker config rejected");
  }
  const credentials = readPaperBrokerCredentials(input.env);
  if (!credentials.ok) throw new TraderPaperValidationError(credentialMessage(credentials.reason));
  const transport = input.transport ?? createPaperBrokerFetchTransport({
    timeoutMs: config.request_timeout_ms,
    allowSubmit: false,
  });
  const client = createPaperBrokerClient({
    credentials,
    transport,
    getRetryLimit: config.get_retry_limit,
    allowSubmit: false,
  });
  try {
    const account = await client.getAccount(input.nowMs);
    assertFreshAccount(account, input.nowMs);
    if (account.account_blocked || account.trading_blocked) {
      throw new TraderPaperValidationError("Alpaca paper account is blocked. PaperValidation failed closed.");
    }
    const positions = await client.getPositions();
    const openOrders = await client.getOpenOrders();
    const recentOrders = await client.getRecentOrders();
    return {
      account,
      positions,
      openOrders,
      recentOrders,
      syncedAt: isoUtc(input.nowMs),
      networkSubmitCalled: false,
    };
  } catch (error) {
    if (error instanceof TraderPaperValidationError) throw error;
    if (error instanceof TraderPaperBrokerError) throw new TraderPaperValidationError(error.message);
    throw new TraderPaperValidationError(error instanceof Error ? error.message : "broker API unavailable");
  }
}

export function assertFreshAccount(account: PaperBrokerAccount, nowMs: number): void {
  if (account.paper_verified !== true || account.environment !== "ALPACA PAPER") {
    throw new TraderPaperValidationError("account environment could not be verified as ALPACA PAPER.");
  }
  if (!account.account_number.toUpperCase().startsWith("PA")) {
    throw new TraderPaperValidationError("account identity mismatch: the connected account is not an Alpaca Paper account.");
  }
  if (account.status.toUpperCase() !== "ACTIVE") {
    throw new TraderPaperValidationError(`Alpaca paper account status is ${account.status}, not ACTIVE.`);
  }
  const retrieved = Date.parse(account.retrieved_at);
  if (!Number.isFinite(retrieved) || Math.abs(nowMs - retrieved) > ACCOUNT_MAX_AGE_MS) {
    throw new TraderPaperValidationError("stale account snapshot: the paper account retrieval time is not fresh.");
  }
}
