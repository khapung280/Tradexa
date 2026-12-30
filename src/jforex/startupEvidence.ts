import { appendFileSync, closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { redactSecrets } from "./demoProtocol.js";

/** One stream cap. A startup failure is small; the cap stops a noisy JVM from filling the disk. */
export const STARTUP_LOG_LIMIT_BYTES = 65_536;
export const STDOUT_LOG_NAME = "java-stdout.jsonl";
export const STDERR_LOG_NAME = "java-stderr.jsonl";
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000;
const PHASE_LIMIT = 32;
const MESSAGE_LIMIT = 180;

export const STARTUP_CATEGORIES = [
  "JAVA_LAUNCH_FAILED",
  "ADAPTER_START_FAILED",
  "BROKER_CONNECTION_REJECTED",
  "BROKER_CONNECTION_TIMEOUT",
  "BROKER_AUTHENTICATION_FAILURE",
  "BROKER_ACCOUNT_STATUS_REJECTED",
  "DEMO_ACCOUNT_IDENTIFICATION_FAILED",
  "ADAPTER_EXITED_EARLY",
  "BROKER_START_FAILURE_UNKNOWN",
] as const;

export type StartupCategory = (typeof STARTUP_CATEGORIES)[number];

export type StartupLogStatus = "not_requested" | "open" | "log_exists" | "log_unwritable";

export type StartupReport = {
  processLaunched: boolean;
  responseReceived: boolean;
  /** Code returned by client.start(). A Node timer uses "timeout" without an adapter response. */
  observedCode: string | null;
  observedConnection: string | null;
  /** Code on the adapter response. Null when the adapter sent no response. */
  adapterCode: string | null;
  adapterConnection: string | null;
  exceptionClass: string | null;
  exceptionMessage: string | null;
  javaProcessExitCode: number | null;
  /** True only when the adapter process exited before start() returned. */
  exitedDuringStart: boolean;
  javaPid: number | null;
  /** Last adapter status event, "connection:code". Null when no status event arrived. */
  startupPhase: string | null;
  /** Last adapter status whose connection was connecting or connected. */
  lastCompletedPhase: string | null;
  phases: readonly string[];
  timeoutSource: "adapter" | "node" | null;
  startTimeoutMs: number | null;
  startupDurationMs: number | null;
  stdoutName: string | null;
  stderrName: string | null;
  logStatus: StartupLogStatus;
  logTruncated: boolean;
};

export type StartupLog = {
  readonly name: string;
  readonly truncated: boolean;
  append(text: string): void;
  noteExit(exitCode: number | null): void;
};

/** Nepal Time is UTC+05:45. The label is for people; the UTC field stays beside it. */
export function formatNepalTime(instant: Date): string {
  const shifted = new Date(instant.getTime() + NEPAL_OFFSET_MS);
  return `${shifted.toISOString().slice(0, 23).replace("T", " ")} NPT`;
}

export function sanitizeDiagnosticText(text: string, secrets: readonly string[]): string {
  let clean = redactSecrets(text, secrets).replace(/\b[0-9a-f]{64}\b/gi, "[redacted]");
  const trimmed = clean.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        stripHidden(parsed as Record<string, unknown>, secrets);
        clean = JSON.stringify(parsed);
      }
    } catch {
      // Not a JSON object. The redacted text is the record.
    }
  }
  return clean.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ").slice(0, 4_000);
}

export function isBrokerAccountStatusRejection(text: string | null | undefined): boolean {
  if (typeof text !== "string" || text.length === 0) {
    return false;
  }
  return /\berror:\s*823\b/i.test(text) || /\bresponsecode=823\b/i.test(text) || /\bstatuscode=\[823\]/i.test(text);
}

export function acceptableExceptionClass(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(value) ? value : null;
}

/**
 * Maps a start result onto a category only when that result says so.
 * A missing "connected" is not a broker rejection. A Node timer is not a broker timeout.
 * Null means this result is not a startup failure category (a connected start, or a
 * configuration code that already names itself).
 */
export function classifyStartupFailure(input: {
  ok: boolean;
  code: string;
  connection: string;
  responseReceived: boolean;
  processLaunched: boolean;
  javaProcessExitCode: number | null;
  exitedDuringStart: boolean;
  exceptionMessage?: string | null;
}): StartupCategory | null {
  if (input.ok === true && input.connection === "connected") {
    return null;
  }
  if (input.code === "adapter_not_built" || input.code === "java_executable_unverified" || input.code === "process_failed") {
    return "JAVA_LAUNCH_FAILED";
  }
  if (input.code === "process_identity_unverified") {
    return "ADAPTER_START_FAILED";
  }
  if (input.code === "authorization_disabled" || input.code === "credentials_missing") {
    return null;
  }
  if (input.code === "crashed" || input.code === "exited") {
    return "ADAPTER_EXITED_EARLY";
  }
  if (input.processLaunched && input.exitedDuringStart && input.responseReceived !== true) {
    return "ADAPTER_EXITED_EARLY";
  }
  if (input.responseReceived !== true) {
    return "BROKER_START_FAILURE_UNKNOWN";
  }
  if (isBrokerAccountStatusRejection(input.exceptionMessage)) {
    return "BROKER_ACCOUNT_STATUS_REJECTED";
  }
  if (input.code === "timeout") {
    return "BROKER_CONNECTION_TIMEOUT";
  }
  if (input.code === "authentication_failed") {
    return "BROKER_AUTHENTICATION_FAILURE";
  }
  if (
    input.connection === "rejected"
    || input.code.endsWith("_rejected")
    || input.code === "account_type_unverified"
    || input.code === "bar_feed_unavailable"
  ) {
    return "BROKER_CONNECTION_REJECTED";
  }
  if (input.code === "account_unavailable") {
    return "DEMO_ACCOUNT_IDENTIFICATION_FAILED";
  }
  return "BROKER_START_FAILURE_UNKNOWN";
}

export function openStartupLogs(
  directory: string,
  runId: string,
  secrets: readonly string[],
): { stdout: StartupLog | null; stderr: StartupLog | null; status: StartupLogStatus } {
  if (!directoryAllowed(directory)) {
    return { stdout: null, stderr: null, status: "log_unwritable" };
  }
  const stdout = openStartupLog(directory, STDOUT_LOG_NAME, runId, "stdout", secrets);
  const stderr = openStartupLog(directory, STDERR_LOG_NAME, runId, "stderr", secrets);
  const status = stdout.status === "open" && stderr.status === "open"
    ? "open"
    : stdout.status === "log_exists" || stderr.status === "log_exists"
      ? "log_exists"
      : "log_unwritable";
  return { stdout: stdout.log, stderr: stderr.log, status };
}

export function collectionExitRecord(input: {
  reason: string;
  code: number;
  at: Date;
  runId: string;
  jnlp: string;
  connectTimeoutMs: number;
  connectTimeoutSource: string;
  accountFingerprintMasked: string | null;
  secrets: readonly string[];
  report: StartupReport | null;
}): Record<string, unknown> {
  const report = input.report;
  const observedCode = report?.observedCode ?? null;
  const observedConnection = report?.observedConnection ?? null;
  const accountIdentified = input.accountFingerprintMasked !== null;
  const exceptionMessage = report?.exceptionMessage
    ? sanitizeDiagnosticText(report.exceptionMessage, input.secrets).slice(0, MESSAGE_LIMIT)
    : null;
  let startupCategory: StartupCategory | null = null;
  if (input.reason === "identity_rejected" || input.reason === "account_fingerprint_mismatch") {
    startupCategory = "DEMO_ACCOUNT_IDENTIFICATION_FAILED";
  } else if (input.reason === "start_failed" && observedCode !== null && observedConnection !== null) {
    startupCategory = classifyStartupFailure({
      ok: false,
      code: observedCode,
      connection: observedConnection,
      responseReceived: report?.responseReceived === true,
      processLaunched: report?.processLaunched === true,
      javaProcessExitCode: report?.javaProcessExitCode ?? null,
      exitedDuringStart: report?.exitedDuringStart === true,
      exceptionMessage,
    });
  }
  const reason = startupCategory === "BROKER_ACCOUNT_STATUS_REJECTED" ? startupCategory : input.reason;
  return {
    reason,
    code: input.code,
    at: input.at.toISOString(),
    atNpt: formatNepalTime(input.at),
    runId: input.runId,
    jnlp: input.jnlp,
    connectTimeoutMs: input.connectTimeoutMs,
    connectTimeoutSource: input.connectTimeoutSource,
    accountFingerprintMasked: input.accountFingerprintMasked,
    ordersEnabled: false,
    startupCategory,
    startupPhase: report?.startupPhase ?? null,
    lastCompletedPhase: report?.lastCompletedPhase ?? null,
    observedCode,
    adapterCode: report?.responseReceived === true ? report.adapterCode : null,
    adapterConnection: report?.responseReceived === true ? report.adapterConnection : null,
    responseReceived: report?.responseReceived ?? null,
    exceptionClass: acceptableExceptionClass(report?.exceptionClass) ,
    exceptionMessage: exceptionMessage && exceptionMessage.length > 0 ? exceptionMessage : null,
    javaProcessExitCode: report?.javaProcessExitCode ?? null,
    javaPid: report?.javaPid ?? null,
    startupDurationMs: report?.startupDurationMs ?? null,
    startTimeoutMs: report?.startTimeoutMs ?? null,
    timeoutSource: report?.timeoutSource ?? null,
    accountIdentified,
    phases: report?.phases.slice(0, PHASE_LIMIT) ?? [],
    diagnosticLogs: report === null || report.logStatus === "not_requested"
      ? null
      : { stdout: report.stdoutName, stderr: report.stderrName, status: report.logStatus },
    logTruncated: report?.logTruncated === true,
  };
}

function openStartupLog(
  directory: string,
  name: string,
  runId: string,
  stream: "stdout" | "stderr",
  secrets: readonly string[],
): { log: StartupLog | null; status: StartupLogStatus } {
  const path = join(directory, name);
  try {
    closeSync(openSync(path, "wx"));
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String((error as NodeJS.ErrnoException).code) : "";
    return { log: null, status: code === "EEXIST" ? "log_exists" : "log_unwritable" };
  }
  let bytes = 0;
  let truncated = false;
  const writeLine = (fields: Record<string, unknown>): void => {
    if (truncated) {
      return;
    }
    const now = new Date();
    const line = `${JSON.stringify({
      utc: now.toISOString(),
      npt: formatNepalTime(now),
      runId,
      stream,
      ...fields,
    })}\n`;
    const size = Buffer.byteLength(line);
    if (bytes + size > STARTUP_LOG_LIMIT_BYTES) {
      truncated = true;
      const marker = `${JSON.stringify({
        utc: now.toISOString(),
        npt: formatNepalTime(now),
        runId,
        stream,
        event: "truncated",
        text: "[truncated]",
      })}\n`;
      const markerSize = Buffer.byteLength(marker);
      if (bytes + markerSize <= STARTUP_LOG_LIMIT_BYTES) {
        appendFileSync(path, marker);
        bytes += markerSize;
      }
      return;
    }
    appendFileSync(path, line);
    bytes += size;
  };
  writeLine({ event: "log_opened", text: "" });
  return {
    status: "open",
    log: {
      name,
      get truncated() {
        return truncated;
      },
      append(text: string) {
        writeLine({ text: sanitizeDiagnosticText(text, secrets) });
      },
      noteExit(exitCode: number | null) {
        writeLine({ event: "process_exit", exitCode, text: "process_exit" });
      },
    },
  };
}

function stripHidden(record: Record<string, unknown>, secrets: readonly string[]): void {
  for (const key of Object.keys(record)) {
    if (/(password|secret|token|authorization|fingerprint|accountid)/i.test(key)) {
      record[key] = "[redacted]";
      continue;
    }
    const value = record[key];
    if (typeof value === "string") {
      record[key] = redactSecrets(value, secrets).replace(/\b[0-9a-f]{64}\b/gi, "[redacted]");
    }
  }
}

function directoryAllowed(directory: string): boolean {
  const normalized = directory.replace(/\\/g, "/").toLowerCase();
  return directory.length > 0 && !normalized.includes("..") && !normalized.endsWith("/supervisor.hold.json") && !normalized.endsWith("supervisor.hold.json");
}
