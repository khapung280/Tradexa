import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import type { BrokerQuote } from "../src/jforex/brokerQuote.js";
import { DEMO_RISK_POLICY } from "../src/jforex/demoRiskPolicy.js";
import { assessBoundAuthorization, orderParameterHash, type BoundOrderParameters } from "../src/jforex/execution/authorization.js";
import { demoPlanningDiagnostics } from "../src/jforex/execution/diagnostics.js";
import { explicitSlippageAccepted, FUTURE_JFOREX_EXECUTION } from "../src/jforex/execution/futureInterface.js";
import { applyMockScenario, beginMockSubmission, reconcileMockBook, recoverUnresolvedSubmissions, rejectBlindRetry } from "../src/jforex/execution/lifecycle.js";
import { planMockScenario } from "../src/jforex/execution/mockBroker.js";
import { assertDemoDatabasePath, DemoExecutionStore } from "../src/jforex/execution/store.js";
import type { BrokerPreview } from "../src/jforex/firstOrderReadiness.js";
import { computePreviewIdentity, fingerprintAccountId } from "../src/jforex/manualPreviewCapture.js";
import { validateDemoPreflight, type PreflightInput } from "../src/jforex/preflight.js";

const NOW = 1_700_000_000_000;
const ACCOUNT = fingerprintAccountId("fixture-demo-account") ?? "";
const paths: string[] = [];

function temporaryStore(): DemoExecutionStore {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-demo-exec-"));
  const path = join(dir, "tradexa-demo.db");
  paths.push(dir);
  return new DemoExecutionStore(path);
}

afterEach(() => {
  while (paths.length > 0) {
    const path = paths.pop() ?? "";
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // A just-closed SQLite handle can linger on Windows. The file is outside the repository.
    }
  }
});

function quote(symbol: string, bid: number, ask: number): BrokerQuote {
  return { symbol, bid, ask, brokerTimestamp: NOW - 1_000, receivedAt: NOW - 1_000, source: "dukascopy_jforex_demo" };
}

function preview(overrides: Partial<BrokerPreview> = {}): BrokerPreview {
  const base: BrokerPreview = {
    accountType: "DEMO",
    accountCurrency: "CHF",
    instrument: "EURUSD",
    marginScenario: "normal",
    eurusdUnits: "1000",
    displayedRequiredMarginChf: 9,
    displayedWeekendRequiredMarginChf: 18,
    previewTimestamp: NOW - 1_000,
    eurusdBid: 1.0998,
    eurusdAsk: 1.1,
    eurusdTimestamp: NOW - 1_000,
    usdchfBid: 0.8998,
    usdchfAsk: 0.9,
    usdchfTimestamp: NOW - 1_000,
    policyVersion: DEMO_RISK_POLICY.approvedOn,
    accountIdentity: ACCOUNT,
    amountUnit: "base_units",
    sourceClassification: "TIMESTAMPED_BROKER_UI",
    verificationStatus: "matched_to_quote",
    ...overrides,
  };
  return { ...base, previewIdentity: computePreviewIdentity(base) };
}

function parameters(overrides: Partial<BoundOrderParameters> = {}): BoundOrderParameters {
  return {
    accountType: "DEMO",
    accountCurrency: "CHF",
    accountIdentity: ACCOUNT,
    symbol: "EURUSD",
    direction: "BUY",
    entryType: "MARKET",
    baseUnits: "1000",
    standardLots: "0.01",
    apiAmount: "0.001",
    entryBid: 1.0998,
    entryAsk: 1.1,
    entryTimestamp: NOW - 1_000,
    stopLossPrice: 1.095,
    takeProfitPrice: 1.11,
    riskPercent: 1,
    usdchfBid: 0.8998,
    usdchfAsk: 0.9,
    usdchfTimestamp: NOW - 1_000,
    preview: preview(),
    policyVersion: "2026-11-20",
    slippagePips: 1,
    commissionChfPerLotRoundTrip: 0,
    spreadTreatment: "included_in_stop",
    spreadPips: null,
    holdingHorizon: "intraday",
    weekendPermission: false,
    marginScenario: "normal",
    expiresAt: NOW + 10_000,
    ...overrides,
  };
}

function preflightInput(): PreflightInput {
  return {
    direction: "BUY",
    verifiedDemo: true,
    accountType: "DEMO",
    accountCurrency: "CHF",
    connected: true,
    global: false,
    accountState: "OK",
    exposureKnown: true,
    leverageInputsVerified: true,
    equity: 10_000,
    equityObservedAt: NOW - 1_000,
    usedMargin: 0,
    normalLeverage: 100,
    weekendLeverage: 50,
    riskPercent: 1,
    stopLossPips: 50,
    takeProfitPips: 100,
    entryPrice: 1.1,
    stopLossPrice: 1.095,
    takeProfitPrice: 1.11,
    eurusd: quote("EURUSD", 1.0998, 1.1),
    usdchf: quote("USDCHF", 0.8998, 0.9),
    spreadTreatment: "included_in_stop",
    spreadPips: null,
    slippagePips: 1,
    commissionChfPerLotRoundTrip: 0,
    holdingHorizon: "intraday",
    weekendPermission: false,
    entryType: "MARKET",
    marginSafetyFactor: null,
    maxUtilizationPercent: null,
    incrementUnitVerified: false,
    amountSpec: null,
    requestedUnits: "1000",
    nowMs: NOW,
  };
}

describe("mock demo execution", () => {
  it("keeps the approved policy and an explicit slippage rule", () => {
    expect(DEMO_RISK_POLICY.marginSafetyFactor).toBe(2);
    expect(DEMO_RISK_POLICY.maxProjectedMarginUtilizationPercent).toBe(25);
    expect(DEMO_RISK_POLICY.policyScope).toBe("DEMO_PLANNING_AND_TESTING_ONLY");
    expect(FUTURE_JFOREX_EXECUTION.submitImplemented).toBe(false);
    expect(FUTURE_JFOREX_EXECUTION.serverSideProtectionTested).toBe(false);
    expect(FUTURE_JFOREX_EXECUTION.automaticResubmitAfterTimeout).toBe(false);
    expect(explicitSlippageAccepted(Number.NaN)).toBe(false);
    expect(explicitSlippageAccepted(-1)).toBe(false);
    expect(explicitSlippageAccepted(1)).toBe(true);
    expect(assertDemoDatabasePath("data/tradexa-demo.db")).toBeUndefined();
    expect(() => assertDemoDatabasePath("E:/Tradexa-main/data/tradexa.db")).toThrow("demo_database_path_rejected");
    const decision = readFileSync("src/decision/run.ts", "utf8");
    expect(decision.includes('finalClassification: "WAIT"')).toBe(true);
    expect(decision.includes("actionable: false")).toBe(true);
    expect(decision.includes("jforex/execution")).toBe(false);
    const diagnostics = demoPlanningDiagnostics();
    expect(diagnostics.ordersEnabled).toBe(false);
    expect(diagnostics.labels).toEqual(["SHADOW MODE", "DEMO PLANNING", "MOCK EXECUTION", "LIVE MODE NOT AVAILABLE"]);
  });

  it("rejects an authorization that is stale, reused, rebound, or incomplete", () => {
    const store = temporaryStore();
    const current = parameters();
    const granted = store.grantAuthorization(current, NOW);
    expect(granted.ok).toBe(true);
    if (!granted.ok) {
      return;
    }
    expect(store.grantAuthorization(current, NOW).ok).toBe(false);
    expect(store.consumeAuthorization(granted.id, `${granted.hash}nope`, NOW).ok).toBe(false);
    expect(store.consumeAuthorization(granted.id, granted.hash, NOW + 10_000).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ accountType: "LIVE" }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ symbol: "GBPUSD" }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ baseUnits: "999", standardLots: "0.00999", apiAmount: "0.000999" }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ baseUnits: "1000.5" }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ slippagePips: Number.NaN }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ commissionChfPerLotRoundTrip: Number.NaN }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ spreadTreatment: null }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ stopLossPrice: Number.NaN }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ entryTimestamp: NOW - 60_000 }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({
      preview: { ...preview(), displayedRequiredMarginChf: null },
    }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ policyVersion: "2020-01-01" }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ riskPercent: 3 }), NOW).ok).toBe(false);
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({ stopLossPrice: 1.094 })));
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({ holdingHorizon: "overnight" })));
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({ weekendPermission: true })));
    expect(assessBoundAuthorization(parameters({ weekendPermission: true }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({
      holdingHorizon: "weekend",
      weekendPermission: true,
      marginScenario: "weekend",
      preview: preview({ marginScenario: "weekend" }),
    }), NOW).ok).toBe(true);
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({
      holdingHorizon: "weekend",
      weekendPermission: true,
      marginScenario: "weekend",
    })));
    expect(assessBoundAuthorization(parameters({
      holdingHorizon: "unknown",
      weekendPermission: false,
      marginScenario: "weekend",
    }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ entryType: null }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({ direction: "SELL" }), NOW).ok).toBe(false);
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({ entryType: null })));
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({ direction: "SELL" })));
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({ baseUnits: "2000", standardLots: "0.02", apiAmount: "0.002" })));
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({ entryAsk: 1.1001 })));
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({ marginScenario: "weekend" })));
    expect(assessBoundAuthorization(parameters({
      preview: preview({ eurusdBid: 1.0997 }),
    }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({
      preview: preview({ marginScenario: "weekend" }),
    }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({
      preview: preview({ instrument: "USDCHF" }),
    }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({
      preview: preview({ sourceClassification: "USER_REPORTED_MANUAL_PREVIEW" }),
    }), NOW).ok).toBe(false);
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({
      preview: preview({ sourceClassification: "USER_REPORTED_MANUAL_PREVIEW" }),
    })));
    const rebound = parameters();
    rebound.preview = { ...rebound.preview, previewIdentity: "different-preview-identity" };
    expect(assessBoundAuthorization(rebound, NOW).ok).toBe(false);
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(rebound));
    expect(orderParameterHash(current)).not.toBe(orderParameterHash(parameters({ accountIdentity: fingerprintAccountId("other-demo-account") })));
    const alias = assessBoundAuthorization(parameters({
      accountIdentity: "CHF",
      preview: preview({ accountIdentity: "CHF" }),
    }), NOW);
    expect(alias.ok).toBe(false);
    if (!alias.ok) {
      expect(alias.reasons).toContain("ACCOUNT_ID_UNAVAILABLE");
    }
    expect(assessBoundAuthorization(parameters({ accountIdentity: null }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({
      preview: preview({ sourceClassification: "BROKER_API_CONFIRMED" }),
    }), NOW).ok).toBe(false);
    expect(assessBoundAuthorization(parameters({
      preview: preview({ sourceClassification: "ESTIMATED_MARGIN" }),
    }), NOW).ok).toBe(false);
    store.close();
  });

  it("persists one mock lifecycle and refuses a second submission", () => {
    const store = temporaryStore();
    expect(store.integrity()).toEqual({ foreignKeys: 1, journalMode: "wal" });
    const preflight = validateDemoPreflight(preflightInput());
    expect(preflight.failedReasons).toEqual([]);
    expect(preflight.orderAuthorized).toBe(false);
    expect(preflight.policyApproved).toBe(true);
    const started = beginMockSubmission(store, {
      parameters: parameters(),
      preflight,
      clientOrderId: "client-1",
      idempotencyKey: "idem-1",
      nowMs: NOW,
      submitPending: true,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) {
      return;
    }
    expect(started.intent.state).toBe("SUBMISSION_PENDING");
    expect(started.intent.submissionAttempts).toBe(1);
    expect(started.intent.brokerLabel.startsWith("TX")).toBe(true);
    expect(started.intent.brokerLabel.includes("-")).toBe(false);
    const duplicate = beginMockSubmission(store, {
      parameters: parameters(),
      preflight,
      clientOrderId: "client-1",
      idempotencyKey: "idem-1",
      nowMs: NOW,
      submitPending: true,
    });
    expect(duplicate).toMatchObject({ ok: true, status: "duplicate", dukascopyExecution: false });
    const filled = applyMockScenario(store, started.intent.id, "full_fill", 1.1002, NOW);
    expect(filled).toMatchObject({ ok: true, state: "FILLED", source: "MOCK", dukascopyExecution: false, resubmitted: false });
    const orders = store.brokerOrders();
    expect(orders[0]?.source).toBe("MOCK");
    expect(orders[0]?.fillPrice).toBe(1.1002);
    expect(store.events(started.intent.id).every((event) => event.dukascopyExecution === 0)).toBe(true);
    expect(store.events(started.intent.id).some((event) => event.source === "MOCK" && event.eventType === "full_fill")).toBe(true);
    const second = beginMockSubmission(store, {
      parameters: parameters({ expiresAt: NOW + 9_000 }),
      preflight,
      clientOrderId: "client-2",
      idempotencyKey: "idem-2",
      nowMs: NOW,
      submitPending: true,
    });
    expect(second).toMatchObject({ ok: false, reason: "open_intent_blocks_new_entries" });
    expect(store.transition(started.intent.id, "FILLED", "bad", "bad", "LOCAL", {}, NOW).ok).toBe(false);
    store.close();
  });

  it("covers rejection, partial fill, timeout, delay, cancel, close, and duplicate events", () => {
    const scenarios = ["rejected", "partial_fill", "timeout", "delayed", "cancel", "close", "duplicate_event"] as const;
    for (const scenario of scenarios) {
      const store = temporaryStore();
      const preflight = validateDemoPreflight(preflightInput());
      const started = beginMockSubmission(store, {
        parameters: parameters(),
        preflight,
        clientOrderId: scenario,
        idempotencyKey: scenario,
        nowMs: NOW,
        submitPending: true,
      });
      expect(started.ok).toBe(true);
      if (!started.ok) {
        store.close();
        continue;
      }
      const applied = applyMockScenario(store, started.intent.id, scenario, 1.1002, NOW);
      expect(applied.ok).toBe(true);
      if (!applied.ok) {
        store.close();
        continue;
      }
      expect(applied.dukascopyExecution).toBe(false);
      expect(applied.resubmitted).toBe(false);
      if (scenario === "rejected") {
        expect(applied.state).toBe("REJECTED");
      }
      if (scenario === "partial_fill") {
        expect(applied.state).toBe("PARTIALLY_FILLED");
        expect(store.brokerOrders()[0]?.filledAmount).toBe("500");
      }
      if (scenario === "timeout") {
        expect(applied.state).toBe("SUBMISSION_UNKNOWN");
        expect(rejectBlindRetry(store, started.intent.id, NOW)).toEqual({ ok: false, reason: "blind_retry_forbidden", resubmitted: false });
        expect(started.intent.submissionAttempts).toBe(1);
      }
      if (scenario === "delayed") {
        expect(applied.state).toBe("SUBMISSION_PENDING");
        const released = applyMockScenario(store, started.intent.id, "acknowledged", null, NOW);
        expect(released).toMatchObject({ ok: true, state: "ACKNOWLEDGED" });
      }
      if (scenario === "cancel") {
        expect(applied.state).toBe("CANCELLED");
      }
      if (scenario === "close") {
        expect(applied.state).toBe("CLOSED");
      }
      if (scenario === "duplicate_event") {
        expect(applied.duplicateEvents).toBe(1);
        expect(applied.state).toBe("FILLED");
      }
      expect(planMockScenario(scenario, { units: "1000", fillPrice: 1.1002, eventSalt: "x" }).source).toBe("MOCK");
      store.close();
    }
  });

  it("recovers a pending submission without resubmitting and blocks an unmatched position", () => {
    const store = temporaryStore();
    const preflight = validateDemoPreflight(preflightInput());
    const persisted = beginMockSubmission(store, {
      parameters: parameters(),
      preflight,
      clientOrderId: "persist",
      idempotencyKey: "persist",
      nowMs: NOW,
      submitPending: false,
    });
    expect(persisted).toMatchObject({ ok: true, intent: { state: "PERSISTED", submissionAttempts: 0 } });
    const pendingStore = temporaryStore();
    const pending = beginMockSubmission(pendingStore, {
      parameters: parameters(),
      preflight,
      clientOrderId: "pending",
      idempotencyKey: "pending",
      nowMs: NOW,
      submitPending: true,
    });
    expect(pending.ok).toBe(true);
    if (!pending.ok) {
      return;
    }
    const path = pendingStore.path;
    const intentId = pending.intent.id;
    pendingStore.close();
    const reopened = new DemoExecutionStore(path);
    const recovered = recoverUnresolvedSubmissions(reopened, NOW);
    expect(recovered).toEqual({ moved: [intentId], resubmitted: false });
    expect(reopened.getIntent(intentId)?.state).toBe("SUBMISSION_UNKNOWN");
    expect(reopened.getIntent(intentId)?.submissionAttempts).toBe(1);
    expect(applyMockScenario(reopened, intentId, "full_fill", 1.1002, NOW).ok).toBe(false);
    const book = reconcileMockBook(reopened, ["PLATFORM_ONLY"], NOW);
    expect(book).toEqual({ status: "mismatch", blocksNewEntries: true });
    reopened.close();
    store.close();
  });

  it("rejects a changed authorization hash before creating a second intent", () => {
    const store = temporaryStore();
    const granted = store.grantAuthorization(parameters(), NOW);
    expect(granted.ok).toBe(true);
    if (!granted.ok) {
      return;
    }
    const mismatched = store.beginIntent({
      authorizationId: granted.id,
      parameterHash: `${granted.hash}changed`,
      clientOrderId: "changed",
      idempotencyKey: "changed",
      symbol: "EURUSD",
      direction: "BUY",
      baseUnits: "1000",
      apiAmount: "0.001",
      stopLossPrice: 1.094,
      takeProfitPrice: 1.11,
      slippagePips: 1,
      nowMs: NOW,
      submitPending: true,
    });
    expect(mismatched).toEqual({ status: "blocked", reason: "authorization_parameter_mismatch" });
    expect(store.listIntents()).toEqual([]);
    const database = new DatabaseSync(store.path);
    database.exec("PRAGMA foreign_keys = ON");
    expect(() => database.prepare(`
      INSERT INTO demo_execution_events (
        id, intent_id, event_key, event_type, source, dukascopy_execution, payload, created_at
      ) VALUES ('evt', 'missing', 'k', 't', 'MOCK', 0, '{}', 1)
    `).run()).toThrow(/FOREIGN KEY/);
    database.close();
    store.close();
  });

  it("lets only one of two concurrent inserts keep an idempotency key", async () => {
    const store = temporaryStore();
    const granted = store.grantAuthorization(parameters(), NOW);
    expect(granted.ok).toBe(true);
    if (!granted.ok) {
      return;
    }
    const path = store.path;
    store.close();
    const workers = [0, 1].map((index) => new Worker(`
      const { workerData, parentPort } = require("node:worker_threads");
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(workerData.path, { timeout: 2000 });
      db.exec("PRAGMA busy_timeout = 2000");
      db.exec("PRAGMA foreign_keys = ON");
      try {
        db.exec("BEGIN IMMEDIATE");
        db.prepare(\`
          INSERT INTO demo_order_intents (
            id, client_order_id, idempotency_key, broker_label, authorization_id, symbol, direction,
            base_units, api_amount, state, submission_attempts, parameter_hash, stop_loss_price,
            take_profit_price, slippage_pips, created_at, updated_at
          ) VALUES (?, 'client', 'same-key', 'TXSAME', ?, 'EURUSD', 'BUY', '1000', '0.001',
            'PERSISTED', 0, 'hash', 1.095, 1.11, 1, ?, ?)
        \`).run("I" + workerData.index, workerData.authorizationId, workerData.nowMs, workerData.nowMs);
        db.exec("COMMIT");
        parentPort.postMessage({ ok: true });
      } catch (error) {
        try { db.exec("ROLLBACK"); } catch (rollbackError) {}
        parentPort.postMessage({ ok: false, message: String(error.message) });
      } finally {
        db.close();
      }
    `, { eval: true, workerData: { path, index, authorizationId: granted.id, nowMs: NOW } }));
    const results = await Promise.all(workers.map((worker) => new Promise<{ ok: boolean; message?: string }>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
    })));
    await Promise.all(workers.map((worker) => worker.terminate()));
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.some((result) => result.ok === false && (result.message ?? "").includes("UNIQUE"))).toBe(true);
  });
});
