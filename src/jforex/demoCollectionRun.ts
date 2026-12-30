import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { assessDemoConfiguration, childEnvironment, DEFAULT_CONNECT_TIMEOUT_MS } from "./demoProtocol.js";
import { demoStorePathAllowed, readDemoCandleStore } from "./demoCandleStore.js";
import { isAccountFingerprint } from "./manualPreviewCapture.js";
import { maskAccountFingerprint, readDemoSignalPanel, DEFAULT_DEMO_CANDLE_STORE_PATH } from "./demoSignalPanel.js";
import { createJforexDemoClient } from "./demoClient.js";
import { writeAtomicJson } from "./observationWindow.js";
import { assessSessionProbe, sessionFailureThreshold } from "./sessionHealth.js";
import { collectionExitRecord, type StartupReport } from "./startupEvidence.js";
import { collectorBlockedByRecovery } from "./recoveryGate.js";

/** Installed adapter endpoint. Kept equal to DemoConfig.DEMO_JNLP. */
export const DEMO_COLLECTION_JNLP = "http://platform.dukascopy.com/demo_3/jforex_3.jnlp";
export const DEMO_COLLECTION_COMMAND = "npx tsx scripts/demo-collection-20261130.ts";
export const DEMO_COLLECTION_OUTPUT_ROOT = "output/demo-collection";

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const BLOCKED_PATH = [
  "/historical-production/",
  "/historical-segments/",
  "/historical-segment-",
  "/eurusd_m1",
  "dukascopy-downloader/output",
  "/phase10-final-observation",
  "/phase10-h1-observation",
  "/.env",
];

export type CollectionClient = {
  start: () => Promise<unknown>;
  stop: () => Promise<unknown>;
  getStatus: () => Promise<{ connection: string; code?: string | null } | null>;
  getAccountSnapshot: () => Promise<{
    accountType: string | null;
    global: boolean | null;
    accountIdFingerprint: string | null;
    currency: string | null;
  } | null>;
  observedBars: () => { hourly: number; fourHour: number };
  sessionDiagnostics: () => {
    h1Callbacks: number;
    h4Callbacks: number;
    h1Accepted: number;
    h4Accepted: number;
    lastRejection: string | null;
    h1OpenTimestamp?: number | null;
    h1CloseTimestamp?: number | null;
    h4OpenTimestamp?: number | null;
    h4CloseTimestamp?: number | null;
  };
  evaluateObservedSignal: () => { verdict: string; reason: string };
  startupReport?: () => StartupReport;
};

export type DemoCollectionRunOptions = {
  env?: NodeJS.ProcessEnv;
  outputRoot?: string;
  storePath?: string;
  maxPolls?: number;
  sleep?: () => Promise<void>;
  handleSignals?: boolean;
  pollIntervalMs?: number;
  startClient?: (env: NodeJS.ProcessEnv, paths: { storePath: string; journalPath: string; runDirectory: string }) => Promise<CollectionClient>;
  log?: (line: string) => void;
};

/**
 * Child environment for the DEMO adapter. The historical 90-second connect override is not forwarded.
 * Credential values are copied for the adapter and are not returned to logs.
 */
export function collectionProcessEnvironment(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const child = childEnvironment(parent);
  delete child.TRADEXA_JFOREX_CONNECT_TIMEOUT_MS;
  return child;
}

export function demoSignalStatusReport(storePath: string, nowMs: number): {
  panelState: string;
  detail: string;
  h1AcceptedCount: number;
  h4AcceptedCount: number;
  warmupEligible: boolean;
  continuityStatus: string;
  accountFingerprintMasked: string | null;
  candidate: { direction: "BUY" | "SELL"; evidenceReference: string } | null;
  ordersEnabled: false;
  historicalCandlesUsed: false;
} {
  const panel = readDemoSignalPanel(storePath, nowMs);
  return {
    panelState: panel.panelState,
    detail: panel.detail,
    h1AcceptedCount: panel.h1AcceptedCount,
    h4AcceptedCount: panel.h4AcceptedCount,
    warmupEligible: panel.warmupEligible,
    continuityStatus: panel.continuityStatus,
    accountFingerprintMasked: panel.accountFingerprintMasked,
    candidate: panel.candidate === null ? null : { direction: panel.candidate.direction, evidenceReference: panel.candidate.evidenceReference },
    ordersEnabled: false,
    historicalCandlesUsed: false,
  };
}

/** Plans a run and, only after the authorization flag and preflight, starts the injected or real client. */
export async function runAuthorizedDemoCollection(options: DemoCollectionRunOptions = {}): Promise<number> {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.log(line));
  if (env.TRADEXA_DEMO_COLLECTION_AUTHORIZED !== "true") {
    log("demo_collection_not_authorized");
    return 2;
  }
  if (collectorBlockedByRecovery(options.outputRoot ?? DEMO_COLLECTION_OUTPUT_ROOT)) {
    log("recovery_lock_held");
    return 2;
  }
  const outputRoot = options.outputRoot ?? DEMO_COLLECTION_OUTPUT_ROOT;
  const storePath = options.storePath ?? (typeof env.TRADEXA_DEMO_CANDLE_STORE === "string" && env.TRADEXA_DEMO_CANDLE_STORE.trim().length > 0
    ? env.TRADEXA_DEMO_CANDLE_STORE.trim()
    : DEFAULT_DEMO_CANDLE_STORE_PATH);
  const runId = typeof env.TRADEXA_DEMO_COLLECTION_RUN_ID === "string" ? env.TRADEXA_DEMO_COLLECTION_RUN_ID.trim() : "";
  const planned = assessRunPaths(runId, outputRoot, storePath);
  if (!planned.ok) {
    log(planned.reason);
    return 2;
  }
  if (existsSync(planned.runDirectory)) {
    log("run_directory_exists");
    return 2;
  }
  const store = readDemoCandleStore(storePath);
  if (store.status === "corrupt") {
    log(`store_corrupt:${store.reason}`);
    return 2;
  }
  const fingerprints = store.status === "ok" ? uniqueFingerprints(store.records) : [];
  if (fingerprints.length > 1) {
    log("multiple_account_fingerprints");
    return 2;
  }
  const configuration = assessDemoConfiguration(env);
  if (!configuration.configurationReady) {
    log(`configuration_not_ready:${configuration.missing.join(",")}`);
    return 2;
  }
  const childEnv = collectionProcessEnvironment(env);
  mkdirSync(planned.runDirectory, { recursive: true });
  const journalPath = join(planned.runDirectory, "accepted-opens.jsonl");
  const progressPath = join(planned.runDirectory, "progress.jsonl");
  const exitPath = join(planned.runDirectory, "exit.json");
  let client: CollectionClient | null = null;
  let reason = "not_started";
  let code = 3;
  let masked: string | null = null;
  let startupReport: StartupReport | null = null;
  let stopRequested = false;
  const secrets = [childEnv.JFOREX_DEMO_USERNAME, childEnv.JFOREX_DEMO_PASSWORD].filter((value): value is string => typeof value === "string" && value.length > 0);
  const evidencePath = join(planned.runDirectory, "startup-evidence.json");
  const writeEvidence = (): void => {
    try {
      const record = collectionExitRecord({
        reason,
        code,
        at: new Date(),
        runId,
        jnlp: DEMO_COLLECTION_JNLP,
        connectTimeoutMs: DEFAULT_CONNECT_TIMEOUT_MS,
        connectTimeoutSource: "default",
        accountFingerprintMasked: masked,
        secrets,
        report: startupReport,
      });
      writeAtomicJson(evidencePath, record);
    } catch {
      // A diagnostic write must not change the collector result.
    }
  };
  const onStop = (): void => {
    stopRequested = true;
  };
  if (options.handleSignals === true) {
    process.once("SIGINT", onStop);
    process.once("SIGTERM", onStop);
  }
  try {
    const starter = options.startClient ?? startRealCollectionClient;
    client = await starter(childEnv, { storePath, journalPath, runDirectory: planned.runDirectory });
    const started = await client.start();
    startupReport = client.startupReport?.() ?? null;
    const startRecord = started !== null && typeof started === "object" ? started as { ok?: unknown; connection?: unknown; code?: unknown } : {};
    if (startupReport === null && (typeof startRecord.code === "string" || typeof startRecord.connection === "string")) {
      startupReport = reportFromStart(startRecord, null);
    }
    if (startRecord.ok === false || startRecord.connection === "disabled" || startRecord.connection === "failed") {
      reason = "start_failed";
      writeEvidence();
      return code;
    }
    log(`started jnlp=${DEMO_COLLECTION_JNLP} connectTimeoutMs=${DEFAULT_CONNECT_TIMEOUT_MS} source=default`);
    const limit = options.maxPolls ?? null;
    const wait = options.sleep ?? (() => new Promise<void>((resolve) => setTimeout(resolve, options.pollIntervalMs ?? 30_000)));
    const failureThreshold = sessionFailureThreshold(env.TRADEXA_SESSION_FAILURE_THRESHOLD);
    let polls = 0;
    let consecutiveSessionFailures = 0;
    let sessionState = "CONNECTED";
    let h1Epoch: string | null = null;
    let h4Epoch: string | null = null;
    while (true) {
      if (stopRequested) {
        reason = "operator_stop";
        code = 0;
        break;
      }
      const snapshot = await client.getAccountSnapshot();
      if (snapshot !== null) {
        if (snapshot.accountType !== "DEMO" || snapshot.global !== false || !isAccountFingerprint(snapshot.accountIdFingerprint)) {
          reason = "identity_rejected";
          break;
        }
        masked = maskAccountFingerprint(snapshot.accountIdFingerprint);
        const storedFingerprint = fingerprints[0];
        if (storedFingerprint !== undefined && storedFingerprint !== snapshot.accountIdFingerprint) {
          reason = "account_fingerprint_mismatch";
          break;
        }
      }
      const current = readDemoCandleStore(storePath);
      if (current.status === "corrupt") {
        reason = `store_corrupt:${current.reason}`;
        break;
      }
      if (current.status === "ok" && uniqueFingerprints(current.records).length > 1) {
        reason = "multiple_account_fingerprints";
        break;
      }
      const epochs = current.status === "ok" ? latestEpochs(current.records) : { h1: null, h4: null };
      if (h1Epoch !== null && epochs.h1 !== null && epochs.h1 !== h1Epoch) {
        reason = "h1_continuity_failure";
        break;
      }
      if (h4Epoch !== null && epochs.h4 !== null && epochs.h4 !== h4Epoch) {
        reason = "h4_continuity_failure";
        break;
      }
      if (epochs.h1 !== null) {
        h1Epoch = epochs.h1;
      }
      if (epochs.h4 !== null) {
        h4Epoch = epochs.h4;
      }
      const status = await client.getStatus();
      const session = assessSessionProbe(status, consecutiveSessionFailures, failureThreshold);
      consecutiveSessionFailures = session.consecutive;
      if (session.state !== sessionState) {
        sessionState = session.state;
        appendFileSync(`${join(planned.runDirectory, "session-incidents.jsonl")}`, `${JSON.stringify({
          at: new Date().toISOString(),
          runId,
          state: session.state,
          consecutive: session.consecutive,
          ordersEnabled: false,
        })}\n`);
      } else {
        sessionState = session.state;
      }
      if (session.exit) {
        reason = session.reason;
        break;
      }
      if (session.state !== "CONNECTED") {
        appendFileSync(progressPath, `${JSON.stringify({
          at: new Date().toISOString(),
          connection: status?.connection ?? "unavailable",
          sessionState,
          consecutiveSessionFailures,
          ordersEnabled: false,
        })}\n`);
        await wait();
        continue;
      }
      const bars = client.observedBars();
      const diagnostics = client.sessionDiagnostics();
      const signal = client.evaluateObservedSignal();
      const view = readDemoSignalPanel(storePath, Date.now());
      appendFileSync(progressPath, `${JSON.stringify({
        at: new Date().toISOString(),
        connection: status?.connection ?? "connected",
        sessionState,
        consecutiveSessionFailures,
        accountType: snapshot?.accountType ?? null,
        accountFingerprintMasked: masked,
        h1Observed: bars.hourly,
        h4Observed: bars.fourHour,
        h1Callbacks: diagnostics.h1Callbacks,
        h4Callbacks: diagnostics.h4Callbacks,
        h1Accepted: diagnostics.h1Accepted,
        h4Accepted: diagnostics.h4Accepted,
        h1OpenTimestamp: diagnostics.h1OpenTimestamp ?? null,
        h1CloseTimestamp: diagnostics.h1CloseTimestamp ?? null,
        h4OpenTimestamp: diagnostics.h4OpenTimestamp ?? null,
        h4CloseTimestamp: diagnostics.h4CloseTimestamp ?? null,
        h1Epoch,
        h4Epoch,
        lastRejection: diagnostics.lastRejection,
        sessionVerdict: signal.verdict,
        sessionReason: signal.reason,
        panelState: view.panelState,
        warmupEligible: view.warmupEligible,
        candidate: view.candidate === null ? null : view.candidate.direction,
      })}\n`);
      polls += 1;
      if (stopRequested) {
        reason = "operator_stop";
        code = 0;
        break;
      }
      if (limit !== null && polls >= limit) {
        reason = "poll_limit";
        code = 0;
        break;
      }
      await wait();
    }
  } catch {
    reason = "runner_failed";
    code = 3;
  } finally {
    if (options.handleSignals === true) {
      process.removeListener("SIGINT", onStop);
      process.removeListener("SIGTERM", onStop);
    }
    if (client !== null) {
      try {
        await client.stop();
      } catch {
        reason = `${reason}_stop_failed`;
        code = 3;
      }
      startupReport = client.startupReport?.() ?? startupReport;
    }
    const exitRecord = collectionExitRecord({
      reason,
      code,
      at: new Date(),
      runId,
      jnlp: DEMO_COLLECTION_JNLP,
      connectTimeoutMs: DEFAULT_CONNECT_TIMEOUT_MS,
      connectTimeoutSource: "default",
      accountFingerprintMasked: masked,
      secrets,
      report: startupReport,
    });
    try {
      writeAtomicJson(evidencePath, exitRecord);
    } catch {
      // A diagnostic write must not replace the exit record.
    }
    writeAtomicJson(exitPath, exitRecord);
  }
  log(reason);
  return code;
}

function startRealCollectionClient(
  env: NodeJS.ProcessEnv,
  paths: { storePath: string; journalPath: string; runDirectory: string },
): Promise<CollectionClient> {
  const runId = typeof env.TRADEXA_DEMO_COLLECTION_RUN_ID === "string" ? env.TRADEXA_DEMO_COLLECTION_RUN_ID : "";
  return Promise.resolve(createJforexDemoClient({
    env,
    demoCandleStorePath: paths.storePath,
    journalPath: paths.journalPath,
    diagnosticDirectory: paths.runDirectory,
    runId,
  }));
}

/** A test double that only returns the old start object still contributes its code and connection. */
function reportFromStart(started: { ok?: unknown; connection?: unknown; code?: unknown }, durationMs: number | null): StartupReport {
  return {
    processLaunched: false,
    responseReceived: started.ok === true && started.connection === "connected",
    observedCode: typeof started.code === "string" ? started.code : null,
    observedConnection: typeof started.connection === "string" ? started.connection : null,
    adapterCode: null,
    adapterConnection: null,
    exceptionClass: null,
    exceptionMessage: null,
    javaProcessExitCode: null,
    exitedDuringStart: false,
    javaPid: null,
    startupPhase: null,
    lastCompletedPhase: null,
    phases: [],
    timeoutSource: null,
    startTimeoutMs: null,
    startupDurationMs: durationMs,
    stdoutName: null,
    stderrName: null,
    logStatus: "not_requested",
    logTruncated: false,
  };
}

function assessRunPaths(runId: string, outputRoot: string, storePath: string): { ok: true; runDirectory: string } | { ok: false; reason: string } {
  if (!RUN_ID.test(runId)) {
    return { ok: false, reason: "run_id_rejected" };
  }
  if (!pathAllowed(outputRoot) || !pathAllowed(storePath) || !demoStorePathAllowed(storePath)) {
    return { ok: false, reason: "store_path_rejected" };
  }
  const runDirectory = join(outputRoot, runId);
  if (!pathAllowed(runDirectory) || runDirectory === storePath) {
    return { ok: false, reason: "run_directory_rejected" };
  }
  return { ok: true, runDirectory };
}

function pathAllowed(path: string): boolean {
  const normalized = `/${path.replace(/\\/g, "/").toLowerCase()}`;
  return !normalized.includes("..") && BLOCKED_PATH.every((part) => !normalized.includes(part));
}

function uniqueFingerprints(records: readonly { accountFingerprint: string }[]): string[] {
  const seen: string[] = [];
  for (const record of records) {
    if (!seen.includes(record.accountFingerprint)) {
      seen.push(record.accountFingerprint);
    }
  }
  return seen;
}

function latestEpochs(records: readonly { period: "H1" | "H4"; epochId: string }[]): { h1: string | null; h4: string | null } {
  let h1: string | null = null;
  let h4: string | null = null;
  for (const record of records) {
    if (record.period === "H1") {
      h1 = record.epochId;
    } else {
      h4 = record.epochId;
    }
  }
  return { h1, h4 };
}
