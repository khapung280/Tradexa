import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DEFAULT_CONNECT_TIMEOUT_MS } from "./demoProtocol.js";
import { HARD_PROCESS_DEADLINE_MS, SHUTDOWN_WAIT_MS } from "./fetchIsolation.js";

/** Matches HistoricalM1Fetch.OVERALL_BUDGET_MS. */
export const JAVA_OVERALL_BUDGET_MS = 170_000;

const JAVA_LONG_MAX = 9_223_372_036_854_775_807n;

export type ConnectTimeoutSource = "default" | "environment" | "environment_invalid";

export type ConnectTimeoutSelection = {
  timeoutMs: number;
  source: ConnectTimeoutSource;
};

export type DeadlineCoordination = {
  connectWaitMaxMs: number;
  javaOverallBudgetMs: number;
  nodeKillAfterMs: number;
  nodeHardDeadlineMs: number;
  javaMarginBeforeKillMs: number;
};

export type JavaExecutableIdentity = {
  path: string;
  sha256: string | null;
  sizeBytes: number | null;
};

export type JavaRunMetadata = {
  executable: JavaExecutableIdentity;
  spawnedAtMs: number | null;
  spawnedAt: string | null;
  exitedAtMs: number | null;
  exitedAt: string | null;
  runMs: number | null;
  exitCode: number | null;
  exitSignal: string | null;
  connectTimeoutMs: number;
  connectTimeoutSource: ConnectTimeoutSource;
  deadlines: DeadlineCoordination;
};

/**
 * The connect timeout HistoricalM1Fetch will use for this child environment, parsed with
 * DemoConfig's rules (trim, Long.parseLong, positive only). Only the number and a source code
 * are returned, never the raw environment text.
 */
export function connectTimeoutSelection(env: NodeJS.ProcessEnv): ConnectTimeoutSelection {
  const raw = env.TRADEXA_JFOREX_CONNECT_TIMEOUT_MS;
  const text = raw === undefined ? "" : javaTrim(raw);
  if (text.length === 0) {
    return { timeoutMs: DEFAULT_CONNECT_TIMEOUT_MS, source: "default" };
  }
  if (/^[+-]?\d+$/.test(text)) {
    const parsed = BigInt(text);
    if (parsed > 0n && parsed <= JAVA_LONG_MAX) {
      return { timeoutMs: Number(parsed), source: "environment" };
    }
  }
  return { timeoutMs: DEFAULT_CONNECT_TIMEOUT_MS, source: "environment_invalid" };
}

/** The longest connect wait Java can use, and where the Java budget ends relative to the Node deadlines. */
export function deadlineCoordination(timeoutMs: number): DeadlineCoordination {
  const nodeKillAfterMs = HARD_PROCESS_DEADLINE_MS - SHUTDOWN_WAIT_MS;
  return {
    connectWaitMaxMs: Math.min(timeoutMs, JAVA_OVERALL_BUDGET_MS),
    javaOverallBudgetMs: JAVA_OVERALL_BUDGET_MS,
    nodeKillAfterMs,
    nodeHardDeadlineMs: HARD_PROCESS_DEADLINE_MS,
    javaMarginBeforeKillMs: nodeKillAfterMs - JAVA_OVERALL_BUDGET_MS,
  };
}

export function javaExecutableIdentity(path: string): JavaExecutableIdentity {
  try {
    const bytes = readFileSync(path);
    return { path, sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length };
  } catch {
    return { path, sha256: null, sizeBytes: null };
  }
}

/**
 * Safe process facts for the runner result. Times are when Node observed the spawn and the exit.
 * Built from typed values only, so no environment value or credential can reach the result.
 */
export function javaRunMetadata(input: {
  executable: JavaExecutableIdentity;
  spawnedAtMs: number | null;
  exitedAtMs: number | null;
  exitCode: number | null;
  exitSignal: string | null;
  timeout: ConnectTimeoutSelection;
}): JavaRunMetadata {
  return {
    executable: { path: input.executable.path, sha256: input.executable.sha256, sizeBytes: input.executable.sizeBytes },
    spawnedAtMs: input.spawnedAtMs,
    spawnedAt: isoTime(input.spawnedAtMs),
    exitedAtMs: input.exitedAtMs,
    exitedAt: isoTime(input.exitedAtMs),
    runMs: input.spawnedAtMs !== null && input.exitedAtMs !== null ? input.exitedAtMs - input.spawnedAtMs : null,
    exitCode: input.exitCode,
    exitSignal: input.exitSignal,
    connectTimeoutMs: input.timeout.timeoutMs,
    connectTimeoutSource: input.timeout.source,
    deadlines: deadlineCoordination(input.timeout.timeoutMs),
  };
}

function isoTime(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

/** String.trim in Java removes code points up to U+0020 from both ends. */
function javaTrim(text: string): string {
  return text.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "");
}
