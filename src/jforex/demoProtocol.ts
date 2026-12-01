export const JFOREX_DEMO_SOURCE = "dukascopy_jforex_demo" as const;
export const DEFAULT_QUOTE_MAX_AGE_MS = 15_000;
export const DEFAULT_EQUITY_MAX_AGE_MS = 10_000;
/** Matches DemoConfig.DEFAULT_CONNECT_TIMEOUT_MS. */
export const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
/** Matches DemoConfig.DEFAULT_MAX_ATTEMPTS. */
export const DEFAULT_CONNECT_ATTEMPTS = 3;
/** Matches the extra wait in ProtocolServer.start after the connect attempts. */
export const START_RESPONSE_MARGIN_MS = 5_000;
/** Node waits this much longer than Java so a response at the 95-second budget is still accepted. */
export const START_RESPONSE_SLACK_MS = 15_000;

const REQUEST_OPS = ["start", "status", "account", "instrument", "subscribe", "bars", "heartbeat", "stop"] as const;
const EXECUTION_OPS = ["submitOrder", "buy", "sell", "close", "cancel", "modify", "openPosition", "closePosition"] as const;

export type RequestOp = (typeof REQUEST_OPS)[number];

export type DemoConnection =
  | "disabled"
  | "connecting"
  | "connected"
  | "rejected"
  | "disconnected"
  | "failed"
  | "stopped"
  | "crashed";

const CHILD_ENV_KEYS = [
  "PATH",
  "Path",
  "PATHEXT",
  "SystemRoot",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "JAVA_HOME",
  "HOMEDRIVE",
  "HOMEPATH",
  "USERPROFILE",
  "NUMBER_OF_PROCESSORS",
] as const;

export function readDemoFlags(env: NodeJS.ProcessEnv): { enabled: boolean; confirmed: boolean; username: boolean; password: boolean } {
  return {
    enabled: env.TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED === "true",
    confirmed: env.TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED === "true",
    username: typeof env.JFOREX_DEMO_USERNAME === "string" && env.JFOREX_DEMO_USERNAME.trim().length > 0,
    password: typeof env.JFOREX_DEMO_PASSWORD === "string" && env.JFOREX_DEMO_PASSWORD.trim().length > 0,
  };
}

export type DemoConfigurationStatus = {
  demoCredentialsConfigured: boolean;
  readOnlyModeEnabled: boolean;
  operatorConfirmationPresent: boolean;
  legacyCredentialFallbackDisabled: true;
  configurationReady: boolean;
  brokerVerified: false;
  executionEnabled: false;
  missing: readonly string[];
};

/** Reports dedicated DEMO configuration. It does not return secret values or open a session. */
export function assessDemoConfiguration(env: NodeJS.ProcessEnv): DemoConfigurationStatus {
  const flags = readDemoFlags(env);
  const missing: string[] = [];
  if (!flags.username) {
    missing.push("JFOREX_DEMO_USERNAME");
  }
  if (!flags.password) {
    missing.push("JFOREX_DEMO_PASSWORD");
  }
  if (!flags.enabled) {
    missing.push("TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED");
  }
  if (!flags.confirmed) {
    missing.push("TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED");
  }
  const demoCredentialsConfigured = flags.username && flags.password;
  const configurationReady = demoCredentialsConfigured && flags.enabled && flags.confirmed;
  return {
    demoCredentialsConfigured,
    readOnlyModeEnabled: flags.enabled,
    operatorConfirmationPresent: flags.confirmed,
    legacyCredentialFallbackDisabled: true,
    configurationReady,
    brokerVerified: false,
    executionEnabled: false,
    missing,
  };
}

export function canAttemptLogin(env: NodeJS.ProcessEnv): boolean {
  return assessDemoConfiguration(env).configurationReady;
}

export function configurationCode(env: NodeJS.ProcessEnv): "ready" | "authorization_disabled" | "credentials_missing" {
  const status = assessDemoConfiguration(env);
  if (!status.readOnlyModeEnabled || !status.operatorConfirmationPresent) {
    return "authorization_disabled";
  }
  if (!status.demoCredentialsConfigured) {
    return "credentials_missing";
  }
  return "ready";
}

/**
 * Removes unclassified and LIVE credential names from a copy.
 * It does not copy them into the dedicated DEMO names, set the read-only flags, or mutate the parent.
 */
export function readOnlyLoginEnvironment(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy: NodeJS.ProcessEnv = { ...parent };
  delete copy.JFOREX_USERNAME;
  delete copy.JFOREX_PASSWORD;
  delete copy.JFOREX_LIVE_USERNAME;
  delete copy.JFOREX_LIVE_PASSWORD;
  return copy;
}

export function childEnvironment(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const child: NodeJS.ProcessEnv = {};
  for (const key of CHILD_ENV_KEYS) {
    const value = parent[key];
    if (typeof value === "string") {
      child[key] = value;
    }
  }
  copyIfPresent(child, parent, "JFOREX_DEMO_USERNAME");
  copyIfPresent(child, parent, "JFOREX_DEMO_PASSWORD");
  copyIfPresent(child, parent, "TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED");
  copyIfPresent(child, parent, "TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED");
  copyIfPresent(child, parent, "TRADEXA_JFOREX_QUOTE_MAX_AGE_MS");
  copyIfPresent(child, parent, "TRADEXA_JFOREX_EQUITY_MAX_AGE_MS");
  copyIfPresent(child, parent, "TRADEXA_JFOREX_CONNECT_TIMEOUT_MS");
  return child;
}

/** Java holds the start response until the connect attempts finish or this budget ends. */
export function javaConnectBudgetMs(env: NodeJS.ProcessEnv): number {
  return positiveTimeout(env.TRADEXA_JFOREX_CONNECT_TIMEOUT_MS, DEFAULT_CONNECT_TIMEOUT_MS) * DEFAULT_CONNECT_ATTEMPTS + START_RESPONSE_MARGIN_MS;
}

/**
 * How long the start request waits for the adapter's final response.
 * An explicit request timeout, used by tests, stays short.
 * The production default is the Java budget plus slack, so a response at 95 seconds is not a Node timeout.
 */
export function demoStartTimeoutMs(env: NodeJS.ProcessEnv, requestTimeoutMs?: number, startTimeoutMs?: number): number {
  if (startTimeoutMs !== undefined) {
    return startTimeoutMs;
  }
  if (requestTimeoutMs !== undefined) {
    return requestTimeoutMs;
  }
  return javaConnectBudgetMs(env) + START_RESPONSE_SLACK_MS;
}

function positiveTimeout(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function copyIfPresent(target: NodeJS.ProcessEnv, source: NodeJS.ProcessEnv, key: string): void {
  const value = source[key];
  if (typeof value === "string" && value.length > 0) {
    target[key] = value;
  }
}

export function redactSecrets(text: string, secrets: readonly string[]): string {
  let redacted = text;
  for (const secret of secrets) {
    if (secret.length > 0) {
      redacted = redacted.split(secret).join("[redacted]");
    }
  }
  return redacted;
}

export function isExecutionOp(op: string): boolean {
  return (EXECUTION_OPS as readonly string[]).includes(op);
}

export function isReadOnlyOp(op: string): op is RequestOp {
  return (REQUEST_OPS as readonly string[]).includes(op);
}

export type QuoteInput = {
  symbol: unknown;
  bid: unknown;
  ask: unknown;
  timestamp: unknown;
  nowMs: number;
  maxAgeMs: number;
};

export type QuoteDecision =
  | {
      fresh: true;
      symbol: "EURUSD";
      bid: number;
      ask: number;
      timestamp: number;
      ageMs: number;
      source: typeof JFOREX_DEMO_SOURCE;
      reason: "ok";
    }
  | { fresh: false; reason: string };

export function evaluateQuote(input: QuoteInput): QuoteDecision {
  if (input.symbol !== "EURUSD") {
    return { fresh: false, reason: "subscription_failed" };
  }
  if (typeof input.bid !== "number") {
    return { fresh: false, reason: "missing_bid" };
  }
  if (typeof input.ask !== "number") {
    return { fresh: false, reason: "missing_ask" };
  }
  if (!Number.isFinite(input.bid) || !Number.isFinite(input.ask)) {
    return { fresh: false, reason: "invalid_price" };
  }
  if (input.bid <= 0 || input.ask <= 0) {
    return { fresh: false, reason: "non_positive_price" };
  }
  if (input.ask <= input.bid) {
    return { fresh: false, reason: "crossed" };
  }
  if (typeof input.timestamp !== "number" || !Number.isFinite(input.timestamp) || input.timestamp <= 0) {
    return { fresh: false, reason: "invalid_timestamp" };
  }
  const age = input.nowMs - input.timestamp;
  if (age < -2_000) {
    return { fresh: false, reason: "future_timestamp" };
  }
  if (age > input.maxAgeMs) {
    return { fresh: false, reason: "stale" };
  }
  return {
    fresh: true,
    symbol: "EURUSD",
    bid: input.bid,
    ask: input.ask,
    timestamp: input.timestamp,
    ageMs: Math.max(0, age),
    source: JFOREX_DEMO_SOURCE,
    reason: "ok",
  };
}

export function equityStatus(equity: unknown): "missing" | "zero" | "negative" | "valid" {
  if (typeof equity !== "number" || !Number.isFinite(equity)) {
    return "missing";
  }
  if (equity === 0) {
    return "zero";
  }
  if (equity < 0) {
    return "negative";
  }
  return "valid";
}

export function accountIsFresh(observedAt: unknown, nowMs: number, maxAgeMs: number, equity: unknown): boolean {
  return equityStatus(equity) === "valid"
    && typeof observedAt === "number"
    && Number.isFinite(observedAt)
    && nowMs >= observedAt
    && nowMs - observedAt <= maxAgeMs;
}

/** `IContext.getAccount()` is documented as refreshing about every five seconds. */
export const SDK_ACCOUNT_CACHE_LAG_MS = 5_000;

export function accountObservationIsFresh(
  source: unknown,
  observedAt: unknown,
  nowMs: number,
  maxAgeMs: number,
  equity: unknown,
): boolean {
  if (source !== "account_callback" && source !== "sdk_cache_poll") {
    return false;
  }
  if (!accountIsFresh(observedAt, nowMs, maxAgeMs, equity)) {
    return false;
  }
  if (source === "sdk_cache_poll" && typeof observedAt === "number" && nowMs - observedAt + SDK_ACCOUNT_CACHE_LAG_MS > maxAgeMs) {
    return false;
  }
  return true;
}

export function acceptAccountType(accountType: unknown): boolean {
  return accountType === "DEMO";
}
