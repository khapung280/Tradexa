import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  acceptAccountType,
  accountObservationIsFresh,
  canAttemptLogin,
  childEnvironment,
  configurationCode,
  DEFAULT_EQUITY_MAX_AGE_MS,
  DEFAULT_QUOTE_MAX_AGE_MS,
  demoStartTimeoutMs,
  equityStatus,
  evaluateQuote,
  isExecutionOp,
  JFOREX_DEMO_SOURCE,
  redactSecrets,
} from "./demoProtocol.js";
import { isAccountFingerprint, readAccountIdentity } from "./manualPreviewCapture.js";
import { evaluateSignalReadiness, type SignalReadinessInput, type SignalReadinessResult } from "./signalReadiness.js";
import type { LiveCandle } from "./liveCandles.js";
import {
  identifyProcessWithin,
  resolveJavaExecutable,
  terminateProcessTreeWithin,
  verifiedJdkExecutable,
  type ProcessIdentity,
  type ProcessObservation,
} from "./processIdentity.js";
import { issueProductionCustody, type ProductionCustody } from "./productionCustody.js";
import { sealClosedBarEvidence, type ClosedBarEvidence } from "./liveObservationEvidence.js";
import { recordAcceptedCandle } from "./liveCandleJournal.js";
import {
  activeDemoSeries,
  appendDemoCandle,
  appendDemoRejection,
  diagnosticRejectionDraft,
  custodyAcceptsClosedBar,
  readDemoCandleStore,
} from "./demoCandleStore.js";
import { createSessionLedger, type ObservedSignal } from "./sessionObservation.js";

export type DemoStatus = {
  connection: string;
  code: string;
  accountType: string | null;
  global: boolean | null;
};

export type DemoAccount = {
  accountType: string | null;
  global: boolean | null;
  currency: string | null;
  balance: number | null;
  balanceMeaning: "previous_end_of_day";
  equity: number | null;
  usedMargin: number | null;
  leverage: number | null;
  baseEquity: number | null;
  baseEquityMeaning: "equity_without_open_profit_loss";
  useOfLeverage: number | null;
  creditLine: number | null;
  creditLineMeaning: "available_credit";
  marginCutLevel: number | null;
  overWeekEndLeverage: number | null;
  accountState: string | null;
  connected: boolean | null;
  observedAt: number | null;
  observationSource: "login_cache" | "account_callback" | "sdk_cache_poll" | null;
  observationSequence: number | null;
  fresh: boolean;
  equityStatus: string;
  accountIdStatus: "available" | "ACCOUNT_ID_UNAVAILABLE";
  accountIdFingerprint: string | null;
  orderAuthorized: false;
};

export type SessionDiagnostics = {
  strategyStarted: boolean;
  h1Callbacks: number;
  h4Callbacks: number;
  h1Accepted: number;
  h4Accepted: number;
  h1Rejected: number;
  h4Rejected: number;
  h1RejectionReason: string | null;
  h4RejectionReason: string | null;
  h1RejectionCounts: string | null;
  h4RejectionCounts: string | null;
  h1OpenTimestamp: number | null;
  h1CloseTimestamp: number | null;
  h4OpenTimestamp: number | null;
  h4CloseTimestamp: number | null;
  h1DeliveryAt: number | null;
  h4DeliveryAt: number | null;
  h1AcceptedOpen: number | null;
  h4AcceptedOpen: number | null;
  lastH1BrokerTimestamp: number | null;
  lastH4BrokerTimestamp: number | null;
  lastDeliveryAt: number | null;
  lastRejection: string | null;
  accountCallbacks: number;
  accountPolls: number;
  totalBarCallbacks: number;
  irrelevantCallbacks: number;
  targetPeriodCallbacks: number;
  missingBidBars: number;
  acceptedBars: number;
  eurusdTicks: number;
  usdchfTicks: number;
};

export type SessionTerminal = {
  reason: string;
  frozenAt: number;
  connection: string;
  accountType: string | null;
  account: DemoAccount | null;
  bars: { hourly: number; fourHour: number; hourlyTimeMs: number | null; fourHourTimeMs: number | null };
  diagnostics: SessionDiagnostics;
  eurusd: { bid: number; ask: number; timestamp: number } | null;
  usdchf: { bid: number; ask: number; timestamp: number } | null;
  book: { filled: number | null; pending: number | null; observedAt: number | null; known: boolean } | null;
};

export type DemoInstrument = {
  symbol: "EURUSD";
  instrumentName: string | null;
  tradable: boolean | null;
  primaryCurrency: string | null;
  secondaryCurrency: string | null;
  pipValue: number | null;
  pipScale: number | null;
  tickScale: number | null;
  minTradeAmount: number | null;
  minTradeAmountUnit: "contracts";
  tradeAmountIncrement: number | null;
  maxTradeAmount: number | null;
  amountPerContract: number | null;
  leverageUse: number | null;
  leverageUseUnit: "undocumented";
  requiredMargin: "unavailable";
  pipCost: number | null;
  pipCostCurrency: string | null;
  pipCostStatus: string | null;
  quoteToAccountRate: number | null;
  quoteToAccountBid: number | null;
  quoteToAccountAsk: number | null;
  quoteToAccountStatus: string | null;
  quoteToAccountSide: string | null;
  usdChfBid: number | null;
  usdChfAsk: number | null;
  usdChfTimestamp: number | null;
  exposureStatus: string | null;
  filledOrderCount: number | null;
  pendingOrderCount: number | null;
  filledApiAmount: number | null;
  requiredMarginStatus: "unknown";
  observedAfterTick: boolean;
  orderAuthorized: false;
  source: typeof JFOREX_DEMO_SOURCE;
};

export type DemoQuote = {
  symbol: "EURUSD";
  bid: number;
  ask: number;
  timestamp: number;
  ageMs: number;
  connection: string;
  source: typeof JFOREX_DEMO_SOURCE;
  fresh: true;
};

export type DemoClosedBars = {
  /** Informational adapter text. It is never trusted provenance. */
  sourceLabel: string | null;
  /** The adapter string is not accepted as live provenance. */
  provenance: null;
  h1Status: string | null;
  h1Count: number | null;
  h1Candles: string | null;
  h4Status: string | null;
  h4Count: number | null;
  h4Candles: string | null;
  orderAuthorized: false;
};

export type DemoResult = {
  ok: boolean;
  code: string;
  connection: string;
};

export type AdapterProcess = {
  stdin: { write: (chunk: string) => void };
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  kill: () => void;
  onExit: (listener: (code: number | null) => void) => void;
  /**
   * The OS process id. The client reads this process's creation time before it sends
   * anything to it, and refuses the launch if that fails.
   * Omitted only by in-memory test doubles, which have no OS process.
   */
  pid?: number;
};

/**
 * One deadline for the whole of stop(): the stop request, both kills,
 * the exit waits and every identity lookup. Nothing in stop() waits past it.
 */
export const DEFAULT_STOP_TIMEOUT_MS = 15_000;
/** How long a launch may spend reading the new JVM's creation time before the JVM is refused and killed. */
export const DEFAULT_LAUNCH_IDENTITY_TIMEOUT_MS = 10_000;
const LAUNCH_ABORT_EXIT_WAIT_MS = 5_000;
const HANDLE_KILL_WAIT_MS = 2_000;
const IDENTITY_GONE_ATTEMPTS = 5;
const IDENTITY_GONE_RETRY_MS = 200;

export type JforexDemoClient = {
  start: () => Promise<DemoResult>;
  getStatus: () => Promise<DemoStatus>;
  getAccountSnapshot: () => Promise<DemoAccount | null>;
  getInstrument: () => Promise<DemoInstrument | null>;
  getClosedBars: () => Promise<DemoClosedBars | null>;
  subscribeQuotes: (onQuote: (quote: DemoQuote) => void) => Promise<DemoResult>;
  evaluateObservedSignal: () => ObservedSignal;
  observedBars: () => { hourly: number; fourHour: number; hourlyTimeMs: number | null; fourHourTimeMs: number | null };
  /** Hash-bound closed-bar decisions from this process. Not a broker attestation. */
  closedBarEvidence: () => readonly ClosedBarEvidence[];
  sessionDiagnostics: () => SessionDiagnostics;
  terminalReport: () => SessionTerminal | null;
  evaluateReadiness: (input: Omit<SignalReadinessInput, "dataset" | "sessionObservation"> & { dataset?: unknown }) => SignalReadinessResult;
  /**
   * Resolves only after the adapter process has exited and its PID plus creation time are gone.
   * Settles within the stop timeout. Rejects with shutdown_timeout when no exit was seen by then,
   * or shutdown_unverified when the exit was seen but the identity check did not finish.
   */
  stop: () => Promise<void>;
};

const MODULE_DIR = resolve("services/dukascopy-demo-adapter");

/** Copies an adapter label for display. The returned provenance is always null. */
export function readAdapterBarMetadata(message: Record<string, unknown>): {
  sourceLabel: string | null;
  provenance: null;
} {
  const raw = typeof message.sourceLabel === "string"
    ? message.sourceLabel
    : typeof message.provenance === "string"
      ? message.provenance
      : null;
  return {
    sourceLabel: raw !== null && raw.length > 0 ? raw : null,
    provenance: null,
  };
}

export function createJforexDemoClient(options: {
  env?: NodeJS.ProcessEnv;
  spawnProcess?: (env: NodeJS.ProcessEnv) => AdapterProcess;
  now?: () => number;
  requestTimeoutMs?: number;
  startTimeoutMs?: number;
  quoteMaxAgeMs?: number;
  equityMaxAgeMs?: number;
  stopTimeoutMs?: number;
  launchIdentityTimeoutMs?: number;
  identifyProcess?: (pid: number, timeoutMs: number) => Promise<ProcessObservation>;
  terminateProcessTree?: (pid: number, timeoutMs: number) => Promise<unknown>;
  /**
   * Optional timestamp journal. It does not rebuild the strategy series and it does not
   * authorize an IHistory repair. A write failure never changes an outcome.
   */
  journalPath?: string;
  /**
   * Append-only DEMO callback candles. Restored only for the same account fingerprint.
   * history_backfill and historical files are never written here.
   */
  demoCandleStorePath?: string;
} = {}): JforexDemoClient {
  const parent = options.env ?? {};
  const now = options.now ?? (() => Date.now());
  const requestTimeoutMs = options.requestTimeoutMs ?? 5_000;
  const stopTimeoutMs = options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;
  const launchIdentityTimeoutMs = options.launchIdentityTimeoutMs ?? DEFAULT_LAUNCH_IDENTITY_TIMEOUT_MS;
  const lookUp = options.identifyProcess ?? identifyProcessWithin;
  const killTree = options.terminateProcessTree ?? terminateProcessTreeWithin;
  /** A lookup that fails, rejects, or is still running at waitMs counts as unknown. */
  const identify = (pid: number, waitMs: number): Promise<ProcessObservation> => (
    waitMs > 0 ? within(guarded(() => lookUp(pid, waitMs)), waitMs, { state: "unknown" }) : Promise.resolve({ state: "unknown" })
  );
  const startTimeoutMs = demoStartTimeoutMs(parent, options.requestTimeoutMs, options.startTimeoutMs);
  const quoteMaxAgeMs = options.quoteMaxAgeMs ?? positive(parent.TRADEXA_JFOREX_QUOTE_MAX_AGE_MS, DEFAULT_QUOTE_MAX_AGE_MS);
  const equityMaxAgeMs = options.equityMaxAgeMs ?? positive(parent.TRADEXA_JFOREX_EQUITY_MAX_AGE_MS, DEFAULT_EQUITY_MAX_AGE_MS);
  const secrets = [parent.JFOREX_DEMO_USERNAME, parent.JFOREX_DEMO_PASSWORD].filter((value): value is string => typeof value === "string" && value.length > 0);
  let process: AdapterProcess | null = null;
  let launched: Launched | null = null;
  let stopInFlight: Promise<void> | null = null;
  let status: DemoStatus = { connection: "stopped", code: configurationCode(parent), accountType: null, global: null };
  let account: DemoAccount | null = null;
  let instrument: DemoInstrument | null = null;
  let bars: DemoClosedBars | null = null;
  let diagnostics: SessionDiagnostics = emptyDiagnostics();
  let terminal: SessionTerminal | null = null;
  const session = createSessionLedger();
  const closedBars: ClosedBarEvidence[] = [];
  const issued = issueProductionCustody(options.spawnProcess === undefined);
  const custody: ProductionCustody | null = issued?.custody ?? null;
  const productionToken = issued?.token;
  let pendingAccount: Record<string, unknown> | null = null;
  let quoteListener: ((quote: DemoQuote) => void) | null = null;
  const seenEvents = new Set<string>();
  const loggedDiagnosticRejections = new Set<string>();
  const recordDiagnosticRejection = (message: Record<string, unknown>): void => {
    if (options.demoCandleStorePath === undefined) {
      return;
    }
    const runId = globalThis.process.env.TRADEXA_DEMO_COLLECTION_RUN_ID;
    const epochId = session.lastAcceptance()?.epochId ?? "";
    const rows = [
      { timeframe: "H1" as const, reason: message.h1RejectionReason, openMs: message.h1OpenTimestamp, callbackAtMs: message.h1DeliveryAt },
      { timeframe: "H4" as const, reason: message.h4RejectionReason, openMs: message.h4OpenTimestamp, callbackAtMs: message.h4DeliveryAt },
    ];
    for (const row of rows) {
      const draft = diagnosticRejectionDraft({
        timeframe: row.timeframe,
        reason: row.reason,
        openMs: row.openMs,
        callbackAtMs: row.callbackAtMs,
        recordedAtMs: now(),
        ...(typeof runId === "string" && runId.length > 0 ? { runId } : {}),
        ...(epochId.length > 0 ? { epochId } : {}),
      });
      if (draft === null) {
        continue;
      }
      const key = `${draft.timeframe}|${draft.timeMs}|${draft.reason}`;
      if (loggedDiagnosticRejections.has(key)) {
        continue;
      }
      if (appendDemoRejection(options.demoCandleStorePath, draft).ok) {
        loggedDiagnosticRejections.add(key);
      }
    }
  };
  const pending = new Map<string, { resolve: (result: DemoResult) => void; reject: (error: Error) => void }>();
  let requestNumber = 0;
  let startRequestId: string | null = null;
  let startClosed = false;
  let startConnected = false;
  let stdoutBuffer = "";
  const stdoutDecoder = new StringDecoder("utf8");
  const stderrDecoder = new StringDecoder("utf8");

  function failClosed(code: string): DemoResult {
    status = { connection: "disabled", code, accountType: null, global: null };
    return { ok: false, code, connection: "disabled" };
  }

  function ensureProcess(): DemoResult | null {
    if (!canAttemptLogin(parent)) {
      return failClosed(configurationCode(parent));
    }
    if (process !== null) {
      return null;
    }
    try {
      process = (options.spawnProcess ?? spawnJava)(childEnvironment(parent));
    } catch (error) {
      const code = error instanceof Error && (error.message === "adapter_not_built" || error.message === "java_executable_unverified")
        ? error.message
        : "process_failed";
      status = { connection: "failed", code, accountType: null, global: null };
      return { ok: false, code, connection: "failed" };
    }
    process.stdout.on("data", (chunk: Buffer | string) => {
      stdoutBuffer += stdoutDecoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      let newline = stdoutBuffer.indexOf("\n");
      while (newline >= 0) {
        const line = stdoutBuffer.slice(0, newline).trim();
        stdoutBuffer = stdoutBuffer.slice(newline + 1);
        if (line.length > 0) {
          handleLine(line);
        }
        newline = stdoutBuffer.indexOf("\n");
      }
    });
    process.stderr.on("data", (chunk: Buffer | string) => {
      const text = redactSecrets(stderrDecoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)), secrets);
      if (text.includes(secrets[0] ?? "\u0000") || text.includes(secrets[1] ?? "\u0000")) {
        status = { ...status, code: "secret_leak" };
      }
    });
    let markExited: () => void = () => undefined;
    const handle = process;
    const record: Launched = {
      handle,
      exited: false,
      confirmedGone: false,
      exit: new Promise<void>((done) => {
        markExited = done;
      }),
      launch: handle.pid === undefined ? "in_memory" : "pending",
      identity: null,
      verification: null,
      abandoned: false,
    };
    launched = record;
    process.onExit((code) => {
      record.exited = true;
      markExited();
      endObservation();
      if (record.launch !== "unidentified") {
        status = { connection: "crashed", code: code === 0 ? "exited" : "crashed", accountType: status.accountType, global: status.global };
      }
      for (const waiter of pending.values()) {
        waiter.resolve({ ok: false, code: "crashed", connection: "crashed" });
      }
      pending.clear();
      if (process === handle) {
        process = null;
      }
    });
    if (handle.pid !== undefined) {
      record.verification = verifyLaunch(record, handle.pid);
    }
    return null;
  }

  /**
   * Reads the new process's creation time. Settles with null once the PID and creation time
   * are recorded, otherwise with the failure every request on this launch then reports.
   * A process that cannot be identified is killed through its own handle, never by PID,
   * and nothing is sent to it.
   */
  async function verifyLaunch(record: Launched, pid: number): Promise<DemoResult | null> {
    const seen = await identify(pid, launchIdentityTimeoutMs);
    if (record.exited || record.abandoned) {
      return { ok: false, code: "crashed", connection: "crashed" };
    }
    if (seen.state === "alive") {
      record.identity = { pid, creationFileTime: seen.creationFileTime };
      record.launch = "identified";
      return null;
    }
    record.launch = "unidentified";
    status = { connection: "failed", code: "process_identity_unverified", accountType: null, global: null };
    record.handle.kill();
    await exitWithin(record, LAUNCH_ABORT_EXIT_WAIT_MS);
    return { ok: false, code: "process_identity_unverified", connection: "failed" };
  }

  function handleLine(line: string): void {
    let message: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("invalid_json");
      }
      message = parsed as Record<string, unknown>;
    } catch {
      // SDK diagnostics share the process output until logging is isolated. The line is not protocol state and is not retained.
      return;
    }
    if (message.kind === "response" && typeof message.id === "string") {
      const waiter = pending.get(message.id);
      const result = {
        ok: message.ok === true,
        code: typeof message.code === "string" ? message.code : "invalid_message",
        connection: typeof message.connection === "string" ? message.connection : status.connection,
      };
      if (message.id === startRequestId && !startClosed) {
        if (waiter !== undefined && result.ok && result.connection === "connected") {
          startConnected = true;
        } else {
          startClosed = true;
          startConnected = false;
        }
      }
      if (message.name === undefined && message.equityStatus !== undefined) {
        storeAccount(message);
      }
      if (message.report === "instrument") {
        storeInstrument(message);
      }
      if (message.report === "bars") {
        bars = readBars(message);
      }
      if (waiter !== undefined) {
        pending.delete(message.id);
        waiter.resolve(result);
      }
      status = { ...status, connection: result.connection, code: result.code };
      syncSession();
      return;
    }
    if (message.kind !== "event" || typeof message.eventId !== "string" || typeof message.name !== "string") {
      status = { ...status, code: "invalid_message" };
      return;
    }
    if (seenEvents.has(message.eventId)) {
      status = { ...status, code: "duplicate_event" };
      return;
    }
    seenEvents.add(message.eventId);
    if (message.name === "status") {
      const accountType = typeof message.accountType === "string" ? message.accountType : null;
      status = {
        connection: typeof message.connection === "string" ? message.connection : "failed",
        code: typeof message.code === "string" ? message.code : "status",
        accountType,
        global: typeof message.global === "boolean" ? message.global : null,
      };
      if (accountType !== null && !acceptAccountType(accountType)) {
        status = { ...status, connection: "rejected", code: "account_type_rejected" };
      }
      syncSession();
      return;
    }
    if (message.name === "account") {
      storeAccount(message);
      return;
    }
    if (message.name === "diagnostics") {
      diagnostics = readDiagnostics(message, diagnostics);
      recordDiagnosticRejection(message);
      return;
    }
    if (message.name === "closed_bar") {
      // history_backfill is evidence only. It cannot reach the strategy series or custody.
      const recorded = !sessionObserving()
        ? "rejected"
        : message.origin === "history_backfill"
          ? session.recordBackfillBar(message, now())
          : session.recordClosedBar(message, now());
      closedBars.push(sealClosedBarEvidence(message, recorded, now()));
      if (recorded === "accepted") {
        journalAccepted(message);
        if (options.demoCandleStorePath !== undefined) {
          syncDemoStore();
        } else if (custody !== null && custodyAcceptsClosedBar(message.origin, recorded, message.timeframe)) {
          pushCustodyCandle(message);
        }
      } else if (options.demoCandleStorePath !== undefined) {
        const runId = globalThis.process.env.TRADEXA_DEMO_COLLECTION_RUN_ID;
        const epochId = session.lastAcceptance()?.epochId ?? "";
        appendDemoRejection(options.demoCandleStorePath, {
          timeframe: message.timeframe,
          timeMs: message.timeMs,
          origin: message.origin,
          reason: recorded,
          recordedAtMs: now(),
          callbackAtMs: now(),
          ...(typeof runId === "string" && runId.length > 0 ? { runId } : {}),
          ...(epochId.length > 0 ? { epochId } : {}),
        });
      }
      diagnostics = {
        ...diagnostics,
        lastRejection: recorded === "accepted" ? diagnostics.lastRejection : recorded,
        lastDeliveryAt: recorded === "accepted" ? now() : diagnostics.lastDeliveryAt,
      };
      return;
    }
    if (message.name === "instrument") {
      storeInstrument(message);
      return;
    }
    if (message.name === "quote") {
      const decision = evaluateQuote({
        symbol: message.symbol,
        bid: message.bid,
        ask: message.ask,
        timestamp: message.timestamp,
        nowMs: now(),
        maxAgeMs: quoteMaxAgeMs,
      });
      if (decision.fresh && sessionObserving() && custody !== null && (custody.eurusd === null || decision.timestamp > custody.eurusd.timestamp)) {
        custody.eurusd = { bid: decision.bid, ask: decision.ask, timestamp: decision.timestamp };
        diagnostics = { ...diagnostics, eurusdTicks: diagnostics.eurusdTicks + 1 };
      }
      if (decision.fresh && quoteListener !== null && readsAllowed()) {
        quoteListener({ ...decision, connection: status.connection });
      } else if (!decision.fresh) {
        status = { ...status, code: decision.reason };
      }
    }
  }

  function sessionObserving(): boolean {
    return !startClosed && status.connection === "connected" && acceptAccountType(status.accountType);
  }

  /** Persists the accepted open. Journal failure is bookkeeping loss only, never a session outcome. */
  function journalAccepted(message: Record<string, unknown>): void {
    const path = options.journalPath;
    if (path === undefined || (message.timeframe !== "H1" && message.timeframe !== "H4") || typeof message.timeMs !== "number") {
      return;
    }
    try {
      recordAcceptedCandle(path, {
        timeframe: message.timeframe,
        openMs: message.timeMs,
        sessionFingerprint: account?.accountIdFingerprint ?? null,
        nowMs: now(),
      });
    } catch {
      // The validated candle is already recorded in memory; losing the journal entry is safe.
    }
  }

  function syncSession(): void {
    if (sessionObserving()) {
      session.activate();
      if (custody !== null) {
        custody.active = true;
        custody.demoEngineVerified = true;
      }
      if (pendingAccount !== null) {
        applyAccount(pendingAccount);
        pendingAccount = null;
      }
      return;
    }
    endObservation();
  }

  function freezeTerminal(reason: string): SessionTerminal {
    return {
      reason,
      frozenAt: now(),
      connection: status.connection,
      accountType: status.accountType,
      account: account === null ? null : { ...account, accountIdFingerprint: null },
      bars: session.counts(),
      diagnostics: { ...diagnostics },
      eurusd: custody?.eurusd ?? null,
      usdchf: custody?.usdchf ?? null,
      book: custody?.book ?? null,
    };
  }

  function endObservation(): void {
    const observed = account !== null || diagnostics.strategyStarted || diagnostics.eurusdTicks > 0 || diagnostics.usdchfTicks > 0;
    if (terminal === null && observed) {
      terminal = freezeTerminal(status.connection);
    }
    session.retire();
    account = null;
    pendingAccount = null;
    if (custody !== null) {
      custody.active = false;
      custody.demoEngineVerified = false;
      custody.account = null;
      custody.eurusd = null;
      custody.usdchf = null;
      custody.book = null;
      custody.hourly = [];
      custody.fourHour = [];
    }
  }

  function storeAccount(message: Record<string, unknown>): void {
    if (!sessionObserving()) {
      pendingAccount = message;
      return;
    }
    applyAccount(message);
  }

  function applyAccount(message: Record<string, unknown>): void {
    const next = readAccount(message);
    if (next.equity === null) {
      rememberAccount(next);
      return;
    }
    if (next.observationSource === "login_cache") {
      if (account?.observationSource === "account_callback" || account?.observationSource === "sdk_cache_poll") {
        return;
      }
      if (account?.observationSource === "login_cache" && account.observationSequence === next.observationSequence) {
        rememberAccount(recomputeFreshness(account));
        return;
      }
      rememberAccount(next);
      return;
    }
    if (next.observationSource === null) {
      if (account?.observationSource === "account_callback" || account?.observationSource === "sdk_cache_poll") {
        return;
      }
      rememberAccount(next);
      return;
    }
    if (
      account?.observationSource === next.observationSource
      && account.observationSequence != null
      && next.observationSequence === account.observationSequence
    ) {
      rememberAccount(recomputeFreshness(account));
      return;
    }
    if (
      account?.observationSource === next.observationSource
      && account.observationSequence != null
      && (next.observationSequence == null || next.observationSequence < account.observationSequence)
    ) {
      return;
    }
    if (account?.observedAt != null && next.observedAt != null && next.observedAt < account.observedAt) {
      return;
    }
    rememberAccount(next);
  }

  function rememberAccount(next: DemoAccount): void {
    account = next;
    if (custody !== null) {
      custody.account = next;
    }
    if (options.demoCandleStorePath !== undefined) {
      syncDemoStore();
    }
  }

  let boundFingerprint: string | null = null;

  /** Writes pending callback candles and reloads the active epoch. A corrupt store blocks signals. */
  function syncDemoStore(): void {
    const path = options.demoCandleStorePath;
    const fingerprint = account?.accountIdFingerprint ?? null;
    if (path === undefined || !isAccountFingerprint(fingerprint)) {
      return;
    }
    if (boundFingerprint !== null && boundFingerprint !== fingerprint) {
      session.blockSeries("account_fingerprint_changed");
      clearCustodyCandles();
      return;
    }
    boundFingerprint = fingerprint;
    const pending = [...session.peekPending()];
    for (const item of pending) {
      const written = appendDemoCandle(path, {
        period: item.timeframe,
        timeMs: item.candle.timeMs,
        open: item.candle.open,
        high: item.candle.high,
        low: item.candle.low,
        close: item.candle.close,
        volume: item.candle.volume,
        origin: item.origin,
        accountFingerprint: fingerprint,
        acceptedAtMs: now(),
      });
      if (!written.ok) {
        session.blockSeries(written.reason);
        clearCustodyCandles();
        return;
      }
      session.markPersisted(1);
    }
    const reloaded = readDemoCandleStore(path);
    if (reloaded.status === "corrupt") {
      session.blockSeries(reloaded.reason);
      clearCustodyCandles();
      return;
    }
    if (reloaded.status !== "ok") {
      return;
    }
    const series = activeDemoSeries(reloaded.records, fingerprint);
    if (series.status === "corrupt") {
      session.blockSeries(series.reason);
      clearCustodyCandles();
      return;
    }
    if (series.status === "rejected_fingerprint") {
      session.blockSeries("fingerprint_rejected");
      clearCustodyCandles();
      return;
    }
    session.restoreActiveEpoch(series);
    if (custody !== null) {
      custody.hourly = series.hourly.map((candle) => ({ ...candle }));
      custody.fourHour = series.fourHour.map((candle) => ({ ...candle }));
    }
  }

  function clearCustodyCandles(): void {
    if (custody !== null) {
      custody.hourly = [];
      custody.fourHour = [];
    }
  }

  function pushCustodyCandle(message: Record<string, unknown>): void {
    if (custody === null || !custodyAcceptsClosedBar(message.origin, "accepted", message.timeframe)) {
      return;
    }
    const candle = custodyCandle(message);
    if (candle === null) {
      return;
    }
    if (message.timeframe === "H1") {
      custody.hourly.push(candle);
    } else if (message.timeframe === "H4") {
      custody.fourHour.push(candle);
    }
  }

  function recomputeFreshness(current: DemoAccount): DemoAccount {
    const statusName = equityStatus(current.equity);
    const fresh = accountObservationIsFresh(current.observationSource, current.observedAt, now(), equityMaxAgeMs, current.equity);
    return {
      ...current,
      fresh: fresh && statusName === "valid",
      equityStatus: fresh ? statusName : statusName === "valid" ? "stale" : statusName,
    };
  }

  function readAccount(message: Record<string, unknown>): DemoAccount {
    const equity = typeof message.equity === "number" ? message.equity : null;
    const observedAt = typeof message.observedAt === "number" ? message.observedAt : null;
    const observationSource = message.observationSource === "account_callback"
      || message.observationSource === "login_cache"
      || message.observationSource === "sdk_cache_poll"
      ? message.observationSource
      : null;
    const observationSequence = typeof message.observationSequence === "number" && Number.isFinite(message.observationSequence)
      ? message.observationSequence
      : null;
    const statusName = equityStatus(equity);
    const fresh = accountObservationIsFresh(observationSource, observedAt, now(), equityMaxAgeMs, equity);
    const identity = readAccountIdentity(message.accountIdStatus, message.accountIdFingerprint);
    return {
      accountType: typeof message.accountType === "string" ? message.accountType : null,
      global: typeof message.global === "boolean" ? message.global : null,
      currency: typeof message.currency === "string" ? message.currency : null,
      balance: typeof message.balance === "number" ? message.balance : null,
      balanceMeaning: "previous_end_of_day",
      equity,
      usedMargin: finiteNumber(message.usedMargin),
      leverage: finiteNumber(message.leverage),
      baseEquity: finiteNumber(message.baseEquity),
      baseEquityMeaning: "equity_without_open_profit_loss",
      useOfLeverage: finiteNumber(message.useOfLeverage),
      creditLine: finiteNumber(message.creditLine),
      creditLineMeaning: "available_credit",
      marginCutLevel: finiteNumber(message.marginCutLevel),
      overWeekEndLeverage: finiteNumber(message.overWeekEndLeverage),
      accountState: typeof message.accountState === "string" ? message.accountState : null,
      connected: typeof message.connected === "boolean" ? message.connected : null,
      observedAt,
      observationSource,
      observationSequence,
      fresh: fresh && statusName === "valid",
      equityStatus: fresh ? statusName : statusName === "valid" ? "stale" : statusName,
      accountIdStatus: identity.accountIdStatus,
      accountIdFingerprint: identity.accountIdFingerprint,
      orderAuthorized: false,
    };
  }

  function storeInstrument(message: Record<string, unknown>): void {
    const next = readInstrument(message);
    if (instrument?.usdChfTimestamp != null && (next.usdChfTimestamp == null || next.usdChfTimestamp <= instrument.usdChfTimestamp)) {
      return;
    }
    instrument = next;
    if (custody !== null && sessionObserving()) {
      if (next.usdChfBid !== null && next.usdChfAsk !== null && next.usdChfTimestamp !== null && next.usdChfBid > 0 && next.usdChfAsk > next.usdChfBid) {
        custody.usdchf = { bid: next.usdChfBid, ask: next.usdChfAsk, timestamp: next.usdChfTimestamp };
        diagnostics = { ...diagnostics, usdchfTicks: diagnostics.usdchfTicks + 1 };
      }
      if (next.observedAfterTick && next.filledOrderCount !== null && next.pendingOrderCount !== null) {
        custody.book = { filled: next.filledOrderCount, pending: next.pendingOrderCount, observedAt: now(), known: true };
      }
    }
  }

  function readInstrument(message: Record<string, unknown>): DemoInstrument {
    return {
      symbol: "EURUSD",
      instrumentName: typeof message.instrumentName === "string" ? message.instrumentName : null,
      tradable: typeof message.tradable === "boolean" ? message.tradable : null,
      primaryCurrency: typeof message.primaryCurrency === "string" ? message.primaryCurrency : null,
      secondaryCurrency: typeof message.secondaryCurrency === "string" ? message.secondaryCurrency : null,
      pipValue: finiteNumber(message.pipValue),
      pipScale: finiteNumber(message.pipScale),
      tickScale: finiteNumber(message.tickScale),
      minTradeAmount: finiteNumber(message.minTradeAmount),
      minTradeAmountUnit: "contracts",
      tradeAmountIncrement: finiteNumber(message.tradeAmountIncrement),
      maxTradeAmount: finiteNumber(message.maxTradeAmount),
      amountPerContract: finiteNumber(message.amountPerContract),
      leverageUse: finiteNumber(message.leverageUse),
      leverageUseUnit: "undocumented",
      requiredMargin: "unavailable",
      pipCost: finiteNumber(message.pipCost),
      pipCostCurrency: typeof message.pipCostCurrency === "string" ? message.pipCostCurrency : null,
      pipCostStatus: typeof message.pipCostStatus === "string" ? message.pipCostStatus : null,
      quoteToAccountRate: finiteNumber(message.quoteToAccountRate),
      quoteToAccountBid: finiteNumber(message.quoteToAccountBid),
      quoteToAccountAsk: finiteNumber(message.quoteToAccountAsk),
      quoteToAccountStatus: typeof message.quoteToAccountStatus === "string" ? message.quoteToAccountStatus : null,
      quoteToAccountSide: typeof message.quoteToAccountSide === "string" ? message.quoteToAccountSide : null,
      usdChfBid: finiteNumber(message.usdChfBid),
      usdChfAsk: finiteNumber(message.usdChfAsk),
      usdChfTimestamp: finiteNumber(message.usdChfTimestamp),
      exposureStatus: typeof message.exposureStatus === "string" ? message.exposureStatus : null,
      filledOrderCount: finiteNumber(message.filledOrderCount),
      pendingOrderCount: finiteNumber(message.pendingOrderCount),
      filledApiAmount: finiteNumber(message.filledApiAmount),
      requiredMarginStatus: "unknown",
      observedAfterTick: message.observedAfterTick === true,
      orderAuthorized: false,
      source: JFOREX_DEMO_SOURCE,
    };
  }

  function readBars(message: Record<string, unknown>): DemoClosedBars {
    const metadata = readAdapterBarMetadata(message);
    return {
      sourceLabel: metadata.sourceLabel,
      provenance: null,
      h1Status: typeof message.h1Status === "string" ? message.h1Status : null,
      h1Count: finiteNumber(message.h1Count),
      h1Candles: typeof message.h1Candles === "string" ? message.h1Candles : null,
      h4Status: typeof message.h4Status === "string" ? message.h4Status : null,
      h4Count: finiteNumber(message.h4Count),
      h4Candles: typeof message.h4Candles === "string" ? message.h4Candles : null,
      orderAuthorized: false,
    };
  }

  function readsAllowed(): boolean {
    return !startClosed && startConnected && status.connection === "connected" && acceptAccountType(status.accountType);
  }

  function request(op: string, extra?: Record<string, string>, timeoutMs = requestTimeoutMs): Promise<DemoResult> {
    if (isExecutionOp(op)) {
      return Promise.resolve({ ok: false, code: "execution_not_available", connection: status.connection });
    }
    const blocked = ensureProcess();
    if (blocked !== null) {
      return Promise.resolve(blocked);
    }
    const record = launched;
    if (process === null || record === null) {
      return Promise.resolve({ ok: false, code: "process_failed", connection: "failed" });
    }
    if (record.verification === null) {
      return send(record.handle, op, extra, timeoutMs);
    }
    return record.verification.then((failure) => {
      if (failure !== null) {
        return failure;
      }
      if (record.exited) {
        return { ok: false, code: "crashed", connection: "crashed" };
      }
      return send(record.handle, op, extra, timeoutMs);
    });
  }

  function send(active: AdapterProcess, op: string, extra: Record<string, string> | undefined, timeoutMs: number): Promise<DemoResult> {
    const id = `r${++requestNumber}`;
    if (op === "start") {
      startRequestId = id;
    }
    const message: Record<string, string | number> = { v: 1, kind: "request", id, op };
    if (extra !== undefined) {
      Object.assign(message, extra);
    }
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        if (id === startRequestId) {
          startClosed = true;
          startConnected = false;
        }
        resolvePromise({ ok: false, code: "timeout", connection: status.connection });
      }, timeoutMs);
      pending.set(id, {
        resolve: (result) => {
          clearTimeout(timer);
          resolvePromise(result);
        },
        reject,
      });
      active.stdin.write(`${JSON.stringify(message)}\n`);
    });
  }

  /**
   * Asks the adapter to stop, kills its process handle, waits for the exit event, then
   * checks that the launch identity is gone. All of it runs against one monotonic deadline.
   *
   * The last fifth of the budget is kept for the identity check. Before that point:
   * the stop request gets at most a third of the budget, the handle kill at most two seconds,
   * and if no exit is seen the tree is killed by PID, only while the creation time still matches.
   * A process that was never identified has no creation time to check, so its own exit event
   * is the confirmation, and it is never killed by PID.
   */
  async function runStop(): Promise<void> {
    if (terminal === null) {
      terminal = freezeTerminal("stop");
    }
    endObservation();
    const target = launched;
    if (target === null || target.confirmedGone) {
      status = { ...status, connection: "stopped", code: "stopped" };
      return;
    }
    const deadline = performance.now() + stopTimeoutMs;
    const remaining = (): number => Math.max(0, deadline - performance.now());
    const exitDeadline = deadline - stopTimeoutMs / 5;
    const untilExitDeadline = (): number => Math.max(0, exitDeadline - performance.now());

    if (target.launch === "pending" && target.verification !== null) {
      await within(target.verification, untilExitDeadline() / 3, null);
      if (!target.exited && lookupStillPending(target)) {
        target.abandoned = true;
      }
    }
    if (!target.exited && (target.launch === "in_memory" || target.launch === "identified")) {
      await request("stop", undefined, Math.min(requestTimeoutMs, stopTimeoutMs / 3, untilExitDeadline()));
    }
    if (!target.exited) {
      target.handle.kill();
    }
    let exited = await exitWithin(target, Math.min(HANDLE_KILL_WAIT_MS, untilExitDeadline() / 2));
    if (!exited) {
      await terminateIfSameProcess(target, untilExitDeadline);
      exited = await exitWithin(target, untilExitDeadline());
    }
    if (!exited) {
      failStop("shutdown_timeout");
    }
    if (target.identity !== null && !(await identityGone(target.identity, remaining))) {
      failStop("shutdown_unverified");
    }
    target.confirmedGone = true;
    status = { ...status, connection: "stopped", code: "stopped" };
  }

  function failStop(code: "shutdown_timeout" | "shutdown_unverified"): never {
    status = { ...status, connection: "failed", code };
    throw new Error(code);
  }

  /** taskkill goes by PID, so it runs only while that PID still has the creation time recorded at launch. */
  async function terminateIfSameProcess(target: Launched, budget: () => number): Promise<void> {
    const recorded = target.identity;
    if (recorded === null) {
      return;
    }
    const seen = await identify(recorded.pid, budget() / 2);
    if (target.exited || seen.state !== "alive" || seen.creationFileTime !== recorded.creationFileTime) {
      return;
    }
    const waitMs = budget() / 2;
    if (waitMs > 0) {
      await within(guarded(() => killTree(recorded.pid, waitMs)), waitMs, null);
    }
  }

  /**
   * True when the recorded process is gone: its PID is absent, or now belongs to a process
   * with another creation time. An unknown answer is retried, and is never read as gone.
   */
  async function identityGone(recorded: ProcessIdentity, budget: () => number): Promise<boolean> {
    for (let attempt = 0; attempt < IDENTITY_GONE_ATTEMPTS && budget() > 0; attempt += 1) {
      const seen = await identify(recorded.pid, budget());
      if (seen.state === "dead" || (seen.state === "alive" && seen.creationFileTime !== recorded.creationFileTime)) {
        return true;
      }
      const pause = Math.min(IDENTITY_GONE_RETRY_MS, budget());
      if (pause > 0) {
        await new Promise((done) => setTimeout(done, pause));
      }
    }
    return false;
  }

  return {
    async start() {
      return request("start", undefined, startTimeoutMs);
    },
    async getStatus() {
      if (process === null) {
        return status;
      }
      await request("status");
      return status;
    },
    async getAccountSnapshot() {
      if (!readsAllowed()) {
        return null;
      }
      if (process === null) {
        return account;
      }
      const result = await request("account");
      if (!result.ok) {
        return account;
      }
      return account;
    },
    async getClosedBars() {
      if (!readsAllowed()) {
        return null;
      }
      if (process === null) {
        return bars;
      }
      const result = await request("bars");
      if (!result.ok) {
        return bars;
      }
      return bars;
    },
    async getInstrument() {
      if (!readsAllowed()) {
        return null;
      }
      if (process === null) {
        return instrument;
      }
      const result = await request("instrument", { symbol: "EURUSD" });
      if (!result.ok) {
        return instrument;
      }
      return instrument;
    },
    async subscribeQuotes(onQuote) {
      if (!readsAllowed()) {
        return { ok: false, code: "demo_identity_required", connection: status.connection };
      }
      quoteListener = onQuote;
      return request("subscribe", { symbol: "EURUSD" });
    },
    evaluateObservedSignal() {
      return session.evaluate(now());
    },
    observedBars() {
      return session.counts();
    },
    closedBarEvidence() {
      return closedBars.map((bar) => Object.freeze({ ...bar }));
    },
    sessionDiagnostics() {
      return diagnostics;
    },
    terminalReport() {
      return terminal;
    },
    evaluateReadiness(input) {
      return evaluateSignalReadiness({
        ...input,
        dataset: (input.dataset ?? null) as SignalReadinessInput["dataset"],
        sessionObservation: productionToken,
      });
    },
    async stop() {
      if (stopInFlight === null) {
        const run = runStop();
        stopInFlight = run;
        const clear = (): void => {
          if (stopInFlight === run) {
            stopInFlight = null;
          }
        };
        run.then(clear, clear);
      }
      return stopInFlight;
    },
  };
}

type Launched = {
  handle: AdapterProcess;
  exited: boolean;
  confirmedGone: boolean;
  exit: Promise<void>;
  /**
   * in_memory: a test double with no OS process. pending: the creation-time lookup is running.
   * identified: PID and creation time are recorded. unidentified: the lookup failed and the process was refused.
   */
  launch: "in_memory" | "pending" | "identified" | "unidentified";
  identity: ProcessIdentity | null;
  /** Settles with null once identified, otherwise with the failure to report. Null for a test double. */
  verification: Promise<DemoResult | null> | null;
  /** stop() began before the lookup finished, so nothing may be sent to this process. */
  abandoned: boolean;
};

function lookupStillPending(target: Launched): boolean {
  return target.launch === "pending";
}

function exitWithin(target: Launched, waitMs: number): Promise<boolean> {
  if (target.exited) {
    return Promise.resolve(true);
  }
  return new Promise((done) => {
    const timer = setTimeout(() => done(target.exited), Math.max(0, waitMs));
    void target.exit.then(() => {
      clearTimeout(timer);
      done(true);
    });
  });
}

/** The work's value, or the fallback if it rejects or has not settled after waitMs. */
function within<T>(work: Promise<T>, waitMs: number, fallback: T): Promise<T> {
  return new Promise((done) => {
    const timer = setTimeout(() => done(fallback), Math.max(0, waitMs));
    work.then((value) => {
      clearTimeout(timer);
      done(value);
    }, () => {
      clearTimeout(timer);
      done(fallback);
    });
  });
}

/** Turns a synchronous throw from an injected function into a rejection. */
function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return Promise.resolve(work());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error("lookup_failed"));
  }
}

/**
 * Command line for the DEMO adapter JVM. The executable is the JDK's own
 * java.home\bin\java.exe, never PATH `java`: that can be the Oracle javapath
 * shim, whose JVM child keeps running when only the shim is killed.
 * Throws java_executable_unverified when that file cannot be confirmed.
 */
export function adapterLaunchCommand(
  resolveExecutable: () => string | null = resolveJavaExecutable,
): { executable: string; args: string[] } {
  const classpathFile = resolve(MODULE_DIR, "target/classpath.txt");
  const classes = resolve(MODULE_DIR, "target/classes");
  if (!existsSync(classpathFile) || !existsSync(classes)) {
    throw new Error("adapter_not_built");
  }
  const executable = verifiedJdkExecutable(resolveExecutable());
  if (executable === null) {
    throw new Error("java_executable_unverified");
  }
  const dependencies = readFileSync(classpathFile, "utf8").trim();
  return {
    executable,
    args: [
      "--add-exports", "java.base/sun.net.www.protocol.http=ALL-UNNAMED",
      "--add-exports", "java.base/sun.net.www.protocol.https=ALL-UNNAMED",
      "-cp",
      `${classes}${delimiter}${dependencies}`,
      "com.tradexa.jforexdemo.DemoAdapterMain",
    ],
  };
}

export function spawnJava(
  env: NodeJS.ProcessEnv,
  resolveExecutable: () => string | null = resolveJavaExecutable,
): AdapterProcess {
  const command = adapterLaunchCommand(resolveExecutable);
  const child = spawn(command.executable, command.args, { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  return adaptJavaChild(child);
}

/**
 * Wraps a spawned JVM with its PID, which the client must identify before using it.
 * A child with no PID never started, so it is refused instead of being tracked.
 */
export function adaptJavaChild(child: ChildProcessWithoutNullStreams): AdapterProcess {
  const pid = child.pid;
  if (pid === undefined) {
    child.on("error", () => undefined);
    throw new Error("process_failed");
  }
  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    kill: () => child.kill(),
    onExit: (listener) => {
      child.once("exit", (code) => listener(code));
    },
    pid,
  };
}

function emptyDiagnostics(): SessionDiagnostics {
  return {
    strategyStarted: false,
    h1Callbacks: 0,
    h4Callbacks: 0,
    h1Accepted: 0,
    h4Accepted: 0,
    h1Rejected: 0,
    h4Rejected: 0,
    h1RejectionReason: null,
    h4RejectionReason: null,
    h1RejectionCounts: null,
    h4RejectionCounts: null,
    h1OpenTimestamp: null,
    h1CloseTimestamp: null,
    h4OpenTimestamp: null,
    h4CloseTimestamp: null,
    h1DeliveryAt: null,
    h4DeliveryAt: null,
    h1AcceptedOpen: null,
    h4AcceptedOpen: null,
    lastH1BrokerTimestamp: null,
    lastH4BrokerTimestamp: null,
    lastDeliveryAt: null,
    lastRejection: null,
    accountCallbacks: 0,
    accountPolls: 0,
    totalBarCallbacks: 0,
    irrelevantCallbacks: 0,
    targetPeriodCallbacks: 0,
    missingBidBars: 0,
    acceptedBars: 0,
    eurusdTicks: 0,
    usdchfTicks: 0,
  };
}

function readDiagnostics(message: Record<string, unknown>, current: SessionDiagnostics): SessionDiagnostics {
  return {
    strategyStarted: message.strategyStarted === true || current.strategyStarted,
    h1Callbacks: Math.max(current.h1Callbacks, finiteNumber(message.h1Callbacks) ?? 0),
    h4Callbacks: Math.max(current.h4Callbacks, finiteNumber(message.h4Callbacks) ?? 0),
    h1Accepted: Math.max(current.h1Accepted, finiteNumber(message.h1Accepted) ?? 0),
    h4Accepted: Math.max(current.h4Accepted, finiteNumber(message.h4Accepted) ?? 0),
    h1Rejected: Math.max(current.h1Rejected, finiteNumber(message.h1Rejected) ?? 0),
    h4Rejected: Math.max(current.h4Rejected, finiteNumber(message.h4Rejected) ?? 0),
    h1RejectionReason: keepText(message.h1RejectionReason, current.h1RejectionReason),
    h4RejectionReason: keepText(message.h4RejectionReason, current.h4RejectionReason),
    h1RejectionCounts: keepText(message.h1RejectionCounts, current.h1RejectionCounts),
    h4RejectionCounts: keepText(message.h4RejectionCounts, current.h4RejectionCounts),
    h1OpenTimestamp: positiveTime(message.h1OpenTimestamp) ?? current.h1OpenTimestamp,
    h1CloseTimestamp: positiveTime(message.h1CloseTimestamp) ?? current.h1CloseTimestamp,
    h4OpenTimestamp: positiveTime(message.h4OpenTimestamp) ?? current.h4OpenTimestamp,
    h4CloseTimestamp: positiveTime(message.h4CloseTimestamp) ?? current.h4CloseTimestamp,
    h1DeliveryAt: positiveTime(message.h1DeliveryAt) ?? current.h1DeliveryAt,
    h4DeliveryAt: positiveTime(message.h4DeliveryAt) ?? current.h4DeliveryAt,
    h1AcceptedOpen: positiveTime(message.h1AcceptedOpen) ?? current.h1AcceptedOpen,
    h4AcceptedOpen: positiveTime(message.h4AcceptedOpen) ?? current.h4AcceptedOpen,
    lastH1BrokerTimestamp: positiveTime(message.lastH1BrokerTimestamp) ?? current.lastH1BrokerTimestamp,
    lastH4BrokerTimestamp: positiveTime(message.lastH4BrokerTimestamp) ?? current.lastH4BrokerTimestamp,
    lastDeliveryAt: positiveTime(message.lastDeliveryAt) ?? current.lastDeliveryAt,
    lastRejection: typeof message.lastRejection === "string" ? message.lastRejection : current.lastRejection,
    accountCallbacks: Math.max(current.accountCallbacks, finiteNumber(message.accountCallbacks) ?? 0),
    accountPolls: Math.max(current.accountPolls, finiteNumber(message.accountPolls) ?? 0),
    totalBarCallbacks: Math.max(current.totalBarCallbacks, finiteNumber(message.totalBarCallbacks) ?? 0),
    irrelevantCallbacks: Math.max(current.irrelevantCallbacks, finiteNumber(message.irrelevantCallbacks) ?? 0),
    targetPeriodCallbacks: Math.max(current.targetPeriodCallbacks, finiteNumber(message.targetPeriodCallbacks) ?? 0),
    missingBidBars: Math.max(current.missingBidBars, finiteNumber(message.missingBidBars) ?? 0),
    acceptedBars: Math.max(current.acceptedBars, finiteNumber(message.acceptedBars) ?? 0),
    eurusdTicks: Math.max(current.eurusdTicks, finiteNumber(message.eurusdTicks) ?? 0),
    usdchfTicks: Math.max(current.usdchfTicks, finiteNumber(message.usdchfTicks) ?? 0),
  };
}

function custodyCandle(message: Record<string, unknown>): LiveCandle | null {
  const timeMs = finiteNumber(message.timeMs);
  const open = finiteNumber(message.open);
  const high = finiteNumber(message.high);
  const low = finiteNumber(message.low);
  const close = finiteNumber(message.close);
  const volume = finiteNumber(message.volume);
  if (timeMs === null || open === null || high === null || low === null || close === null || volume === null) {
    return null;
  }
  return { timeMs, open, high, low, close, volume };
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function keepText(value: unknown, current: string | null): string | null {
  return typeof value === "string" && value.length > 0 ? value : current;
}

function positiveTime(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : null;
}

function positive(raw: string | undefined, fallback: number): number {
  if (raw === undefined || !/^[0-9]+$/.test(raw)) {
    return fallback;
  }
  const value = Number(raw);
  return value > 0 ? value : fallback;
}
