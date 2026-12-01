import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BrokerQuote } from "../src/jforex/brokerQuote.js";
import { DEMO_RISK_POLICY } from "../src/jforex/demoRiskPolicy.js";
import type { BoundOrderParameters } from "../src/jforex/execution/authorization.js";
import {
  assessGuardedDemo,
  DEMO_EXECUTION_ENDPOINT,
  GUARDED_EXECUTION_FLAGS,
  issueFirstOrderAuthorization,
  mapBrokerEvent,
  runMockGuardedDemo,
  type GuardedDemoRequest,
  type MockExecutionProvider,
} from "../src/jforex/execution/guardedDemo.js";
import { recoverUnresolvedSubmissions } from "../src/jforex/execution/lifecycle.js";
import { DemoExecutionStore, readEmergencyHalt } from "../src/jforex/execution/store.js";
import type { BrokerPreview } from "../src/jforex/firstOrderReadiness.js";
import { computePreviewIdentity, fingerprintAccountId } from "../src/jforex/manualPreviewCapture.js";
import type { PreflightInput } from "../src/jforex/preflight.js";

const NOW = 1_700_000_000_000;
const ACCOUNT = fingerprintAccountId("fixture-demo-account") ?? "";
const paths: string[] = [];

function openForMock(store: DemoExecutionStore): void {
  store.recordSeparatelyAuthorizedHaltClear("halt_clear_test_only", NOW);
}

function temporaryStore(): DemoExecutionStore {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-guarded-"));
  paths.push(dir);
  return new DemoExecutionStore(join(dir, "tradexa-demo.db"));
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

function quote(symbol: string, bid: number, ask: number, ageMs = 1_000): BrokerQuote {
  return { symbol, bid, ask, brokerTimestamp: NOW - ageMs, receivedAt: NOW - ageMs, source: "dukascopy_jforex_demo" };
}

function preview(overrides: Partial<BrokerPreview> = {}): BrokerPreview {
  const base: BrokerPreview = {
    accountType: "DEMO",
    accountCurrency: "CHF",
    instrument: "EURUSD",
    marginScenario: "weekend",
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
    holdingHorizon: "unknown",
    weekendPermission: true,
    marginScenario: "weekend",
    expiresAt: NOW + 10_000,
    ...overrides,
  };
}

function request(overrides: Partial<GuardedDemoRequest> = {}): GuardedDemoRequest {
  const bound = overrides.parameters ?? parameters();
  const preflight: PreflightInput = {
    direction: bound.direction,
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
    riskPercent: bound.riskPercent,
    stopLossPips: 50,
    takeProfitPips: 100,
    entryPrice: bound.entryAsk,
    stopLossPrice: bound.stopLossPrice,
    takeProfitPrice: bound.takeProfitPrice,
    eurusd: quote("EURUSD", bound.entryBid, bound.entryAsk),
    usdchf: quote("USDCHF", bound.usdchfBid, bound.usdchfAsk),
    spreadTreatment: bound.spreadTreatment,
    spreadPips: bound.spreadPips,
    slippagePips: bound.slippagePips,
    commissionChfPerLotRoundTrip: bound.commissionChfPerLotRoundTrip,
    holdingHorizon: "unknown",
    weekendPermission: true,
    entryType: "MARKET",
    marginSafetyFactor: null,
    maxUtilizationPercent: null,
    incrementUnitVerified: false,
    amountSpec: null,
    requestedUnits: bound.baseUnits,
    nowMs: NOW,
  };
  return {
    ...preflight,
    endpoint: DEMO_EXECUTION_ENDPOINT,
    connectionState: "connected",
    emergencyHaltEnabled: false,
    unmatchedPosition: false,
    pendingOrderCount: 0,
    filledOrderCount: 0,
    parameters: bound,
    authorizationId: null,
    clientOrderId: "client-1",
    idempotencyKey: "idem-1",
    broker: "mock",
    ...overrides,
  };
}

function provider(scenario: MockExecutionProvider["scenario"] = "full_fill"): MockExecutionProvider {
  return { kind: "mock", scenario, fillPrice: scenario === "full_fill" || scenario === "partial_fill" ? 1.1002 : null, calls: 0 };
}

describe("guarded DEMO execution", () => {
  it("keeps the real adapter unarmed and maps broker messages without client-side protection", () => {
    expect(GUARDED_EXECUTION_FLAGS).toEqual({
      executionAvailable: false,
      liveTradingEnabled: false,
      manualDemoExecutionEnabled: false,
    });
    expect(mapBrokerEvent("CREATED", null, "1000").acceptance).toBe(false);
    expect(mapBrokerEvent("ORDER_SUBMIT_OK", null, "1000")).toMatchObject({ state: "ACKNOWLEDGED", acceptance: true, clientSideProtection: false });
    expect(mapBrokerEvent("ORDER_SUBMIT_REJECTED", null, "1000").state).toBe("REJECTED");
    expect(mapBrokerEvent("ORDER_FILL_OK", "1000", "1000").state).toBe("FILLED");
    expect(mapBrokerEvent("ORDER_FILL_OK", "500", "1000").state).toBe("PARTIALLY_FILLED");
    expect(mapBrokerEvent("ORDER_CLOSE_OK", "1000", "1000").state).toBe("CLOSED");
    const source = readFileSync("src/jforex/execution/guardedDemo.ts", "utf8");
    const decision = readFileSync("src/decision/run.ts", "utf8");
    const protocol = readFileSync("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/ProtocolServer.java", "utf8");
    const readOnly = readFileSync("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/JforexReadOnlySession.java", "utf8");
    expect(source.includes(".submitOrder(")).toBe(false);
    expect(source.includes("from \"../decision/") || source.includes("from \"../../decision/")).toBe(false);
    expect(decision.includes('finalClassification: "WAIT"')).toBe(true);
    expect(decision.includes("actionable: false")).toBe(true);
    expect(protocol.includes("JForexArmedSubmit")).toBe(false);
    expect(protocol.includes("GuardedDemoExecution")).toBe(false);
    expect(readOnly.includes(".submitOrder(")).toBe(false);
  });

  it("keeps a missing or fail-closed halt closed across a restart", () => {
    const store = temporaryStore();
    expect(store.emergencyHaltState()).toBe("fail_closed");
    store.recordReadOnlyNote("emergency_halt", "fail_closed", NOW);
    expect(runMockGuardedDemo(store, request(), provider()).reason).toBe("emergency_halt");
    const path = store.path;
    store.close();
    const reopened = new DemoExecutionStore(path);
    expect(reopened.emergencyHaltState()).toBe("fail_closed");
    expect(issueFirstOrderAuthorization(reopened, request()).reason).toBe("emergency_halt");
    expect(() => reopened.recordReadOnlyNote("emergency_halt", "separately_authorized_clear", NOW)).toThrow("halt_clear_not_authorized");
    expect(() => reopened.recordSeparatelyAuthorizedHaltClear("clear", NOW)).toThrow("halt_clear_not_authorized");
    reopened.close();
    const corrupt = new DatabaseSync(path);
    corrupt.prepare(`
      INSERT INTO demo_audit_events (id, intent_id, kind, detail, created_at)
      VALUES ('halt_corrupt', NULL, 'emergency_halt', 'garbage', ?)
    `).run(NOW + 1);
    corrupt.close();
    expect(readEmergencyHalt(path)).toBe("fail_closed");
    const afterCorrupt = new DemoExecutionStore(path);
    expect(afterCorrupt.emergencyHaltState()).toBe("fail_closed");
    expect(issueFirstOrderAuthorization(afterCorrupt, request()).reason).toBe("emergency_halt");
    afterCorrupt.close();
    expect(readEmergencyHalt(join(tmpdir(), "tradexa-missing-demo.db"))).toBe("fail_closed");
  });

  it("runs one mock fill and refuses a second real or repeated submission", () => {
    const store = temporaryStore();
    openForMock(store);
    const issued = issueFirstOrderAuthorization(store, request());
    expect(issued.ok).toBe(true);
    expect(issued.dukascopyCalled).toBe(false);
    expect(issued.executionAvailable).toBe(false);
    const mock = provider("full_fill");
    const filled = runMockGuardedDemo(store, request({ authorizationId: issued.authorizationId }), mock);
    expect(filled).toMatchObject({
      ok: true,
      state: "FILLED",
      dukascopyCalled: false,
      clientSideProtection: false,
      manualDemoExecutionEnabled: false,
      resubmitted: false,
      mockCalls: 1,
    });
    expect(store.brokerOrders()[0]).toMatchObject({ source: "MOCK", fillPrice: 1.1002 });
    const replay = runMockGuardedDemo(store, request({
      authorizationId: issued.authorizationId,
      clientOrderId: "client-2",
      idempotencyKey: "idem-2",
    }), mock);
    expect(replay).toMatchObject({ ok: false, reason: "open_intent_blocks_new_entries", mockCalls: 1, dukascopyCalled: false });
    const duplicate = runMockGuardedDemo(store, request({ authorizationId: issued.authorizationId }), mock);
    expect(duplicate.reason).toBe("duplicate_submission");
    expect(duplicate.mockCalls).toBe(1);
    const live = runMockGuardedDemo(store, request({ broker: "dukascopy", authorizationId: "other" }), provider());
    expect(live).toMatchObject({ ok: false, reason: "real_broker_not_armed", mockCalls: 0, dukascopyCalled: false });
    store.close();
  });

  it("rejects the closed gates before the mock provider is called", () => {
    const cases: Array<[Partial<GuardedDemoRequest>, string]> = [
      [{ accountType: "LIVE" }, "live_rejected"],
      [{ accountType: "TEST" }, "test_rejected"],
      [{ accountType: null }, "account_type_unverified"],
      [{ endpoint: "http://example.invalid/not-demo" }, "endpoint_rejected"],
      [{ global: true }, "global_account_rejected"],
      [{ accountState: "MARGIN_CALL" }, "account_state_rejected"],
      [{ connectionState: "disconnected" }, "broker_connection_unstable"],
      [{ emergencyHaltEnabled: true }, "emergency_halt"],
      [{ unmatchedPosition: true }, "unmatched_position"],
      [{ pendingOrderCount: 1 }, "unmatched_position"],
      [{ requestedUnits: "10000" }, "invalid_amount"],
      [{ direction: null }, "direction_missing"],
      [{ slippagePips: Number.NaN, parameters: parameters({ slippagePips: Number.NaN }) }, "slippage_not_explicit"],
      [{ slippagePips: Number.POSITIVE_INFINITY, parameters: parameters({ slippagePips: Number.POSITIVE_INFINITY }) }, "slippage_not_explicit"],
      [{ commissionChfPerLotRoundTrip: null, parameters: parameters({ commissionChfPerLotRoundTrip: Number.NaN }) }, "commission_not_explicit"],
      [{ parameters: parameters({ preview: preview({ displayedRequiredMarginChf: null }) }) }, "missing_margin_preview"],
      [{ parameters: parameters({ expiresAt: NOW - 1 }) }, "authorization_window_invalid"],
      [{ riskPercent: 3, parameters: parameters({ riskPercent: 3 }) }, "risk_percent_invalid"],
      [{ usedMargin: 2_500 }, "margin_above_policy"],
      [{ equityObservedAt: NOW - 20_000 }, "stale_equity"],
      [{ eurusd: quote("EURUSD", 1.0998, 1.1, 20_000) }, "stale_quote"],
      [{ authorizationId: null, clientOrderId: "missing", idempotencyKey: "missing" }, "authorization_missing"],
    ];
    for (const [overrides, reason] of cases) {
      const store = temporaryStore();
      openForMock(store);
      const mock = provider();
      const result = runMockGuardedDemo(store, request(overrides), mock);
      expect(result.reason, reason).toBe(reason);
      expect(result.dukascopyCalled).toBe(false);
      expect(result.mockCalls).toBe(0);
      expect(mock.calls).toBe(0);
      store.close();
    }
    expect(assessGuardedDemo(request({ broker: "live" }))).toBe("real_broker_not_armed");
  });

  it("covers acknowledgement, rejection, partial fill, protection rejection, timeout, and restart", () => {
    for (const scenario of ["acknowledged", "rejected", "partial_fill", "protection_rejected", "timeout", "disconnect"] as const) {
      const store = temporaryStore();
      openForMock(store);
      const issued = issueFirstOrderAuthorization(store, request({ clientOrderId: scenario, idempotencyKey: scenario }));
      expect(issued.ok, scenario).toBe(true);
      const mock = provider(scenario);
      const result = runMockGuardedDemo(store, request({
        authorizationId: issued.authorizationId,
        clientOrderId: scenario,
        idempotencyKey: scenario,
      }), mock);
      expect(result.dukascopyCalled).toBe(false);
      expect(result.resubmitted).toBe(false);
      expect(mock.calls).toBe(1);
      if (scenario === "acknowledged") {
        expect(result.state).toBe("ACKNOWLEDGED");
      }
      if (scenario === "rejected" || scenario === "protection_rejected") {
        expect(result.state).toBe("REJECTED");
        expect(result.clientSideProtection).toBe(false);
      }
      if (scenario === "rejected") {
        const replay = runMockGuardedDemo(store, request({
          authorizationId: issued.authorizationId,
          clientOrderId: "rejected-again",
          idempotencyKey: "rejected-again",
        }), mock);
        expect(replay).toMatchObject({ reason: "authorization_parameter_mismatch", mockCalls: 1, dukascopyCalled: false });
      }
      if (scenario === "partial_fill") {
        expect(result.state).toBe("PARTIALLY_FILLED");
        expect(store.brokerOrders()[0]?.filledAmount).toBe("500");
      }
      if (scenario === "timeout" || scenario === "disconnect") {
        expect(result.state).toBe("SUBMISSION_UNKNOWN");
        expect(store.getIntent(store.listIntents()[0]?.id ?? "")?.submissionAttempts).toBe(1);
      }
      store.close();
    }
    const store = temporaryStore();
    openForMock(store);
    const issued = issueFirstOrderAuthorization(store, request());
    const mock = provider("delayed");
    const pending = runMockGuardedDemo(store, request({ authorizationId: issued.authorizationId }), mock);
    expect(pending.state).toBe("SUBMISSION_PENDING");
    const path = store.path;
    const intentId = store.listIntents()[0]?.id ?? "";
    store.close();
    const reopened = new DemoExecutionStore(path);
    const recovered = recoverUnresolvedSubmissions(reopened, NOW);
    expect(recovered).toEqual({ moved: [intentId], resubmitted: false });
    expect(reopened.getIntent(intentId)?.submissionAttempts).toBe(1);
    const retry = runMockGuardedDemo(reopened, request({ authorizationId: issued.authorizationId }), mock);
    expect(retry).toMatchObject({ reason: "duplicate_submission", mockCalls: 1, resubmitted: false });
    reopened.close();
  });

  it("invalidates an authorization when a bound price changes", () => {
    const store = temporaryStore();
    openForMock(store);
    const issued = issueFirstOrderAuthorization(store, request());
    expect(issued.ok).toBe(true);
    const mock = provider();
    const changed = runMockGuardedDemo(store, request({
      authorizationId: issued.authorizationId,
      parameters: parameters({ stopLossPrice: 1.094 }),
      stopLossPrice: 1.094,
    }), mock);
    expect(changed).toMatchObject({ ok: false, reason: "authorization_parameter_mismatch", mockCalls: 0, dukascopyCalled: false });
    store.close();
  });
});
