import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, resolve } from "node:path";
import { assessBoundAuthorization, type BoundOrderParameters } from "./authorization.js";
import { assertTransition, type OrderState } from "./states.js";

export const DEFAULT_DEMO_DATABASE_PATH = resolve("data/tradexa-demo.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS demo_account_snapshots (
  id TEXT PRIMARY KEY,
  account_type TEXT NOT NULL,
  account_currency TEXT NOT NULL,
  global_account INTEGER NOT NULL CHECK (global_account IN (0, 1)),
  equity REAL,
  used_margin REAL,
  observed_at INTEGER NOT NULL,
  source TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_authorizations (
  id TEXT PRIMARY KEY,
  parameter_hash TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL,
  granted_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('active', 'consumed', 'expired'))
);

CREATE TABLE IF NOT EXISTS demo_order_intents (
  id TEXT PRIMARY KEY,
  client_order_id TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  broker_label TEXT NOT NULL UNIQUE,
  authorization_id TEXT NOT NULL REFERENCES demo_authorizations(id),
  symbol TEXT NOT NULL,
  direction TEXT NOT NULL,
  base_units TEXT NOT NULL,
  api_amount TEXT NOT NULL,
  state TEXT NOT NULL,
  submission_attempts INTEGER NOT NULL CHECK (submission_attempts >= 0),
  parameter_hash TEXT NOT NULL,
  stop_loss_price REAL NOT NULL,
  take_profit_price REAL NOT NULL,
  slippage_pips REAL NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_execution_events (
  id TEXT PRIMARY KEY,
  intent_id TEXT NOT NULL REFERENCES demo_order_intents(id),
  event_key TEXT NOT NULL,
  event_type TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('MOCK', 'LOCAL')),
  dukascopy_execution INTEGER NOT NULL CHECK (dukascopy_execution = 0),
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (intent_id, event_key)
);

CREATE TABLE IF NOT EXISTS demo_broker_orders (
  id TEXT PRIMARY KEY,
  intent_id TEXT REFERENCES demo_order_intents(id),
  broker_label TEXT NOT NULL UNIQUE,
  broker_order_id TEXT,
  api_state TEXT NOT NULL,
  requested_amount TEXT NOT NULL,
  filled_amount TEXT,
  fill_price REAL,
  source TEXT NOT NULL CHECK (source = 'MOCK'),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_position_snapshots (
  id TEXT PRIMARY KEY,
  broker_label TEXT,
  intent_id TEXT,
  units TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source = 'MOCK'),
  observed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_reconciliations (
  id TEXT PRIMARY KEY,
  intent_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('match', 'mismatch')),
  detail TEXT NOT NULL,
  blocks_new_entries INTEGER NOT NULL CHECK (blocks_new_entries IN (0, 1)),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_audit_events (
  id TEXT PRIMARY KEY,
  intent_id TEXT,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`;

export type StoredIntent = {
  id: string;
  clientOrderId: string;
  idempotencyKey: string;
  brokerLabel: string;
  authorizationId: string;
  symbol: string;
  direction: string;
  baseUnits: string;
  apiAmount: string;
  state: OrderState;
  submissionAttempts: number;
  parameterHash: string;
  stopLossPrice: number;
  takeProfitPrice: number;
  slippagePips: number;
  createdAt: number;
  updatedAt: number;
};

type IntentRow = {
  id: string;
  client_order_id: string;
  idempotency_key: string;
  broker_label: string;
  authorization_id: string;
  symbol: string;
  direction: string;
  base_units: string;
  api_amount: string;
  state: OrderState;
  submission_attempts: number;
  parameter_hash: string;
  stop_loss_price: number;
  take_profit_price: number;
  slippage_pips: number;
  created_at: number;
  updated_at: number;
};

/** Reads the latest halt note without creating or clearing it. Any other state stays fail-closed. */
export function readEmergencyHalt(dbPath: string): "fail_closed" | "separately_cleared" {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true, timeout: 2_000 });
    const row = db.prepare(`
      SELECT detail FROM demo_audit_events WHERE kind = 'emergency_halt' ORDER BY created_at DESC LIMIT 1
    `).get() as { detail: string } | undefined;
    return row?.detail === "separately_authorized_clear" ? "separately_cleared" : "fail_closed";
  } catch {
    return "fail_closed";
  } finally {
    db?.close();
  }
}

export function assertDemoDatabasePath(dbPath: string): void {
  const normalized = dbPath.replace(/\\/g, "/");
  if (normalized.endsWith("/tradexa.db") || normalized.endsWith("/data/tradexa.db")) {
    throw new Error("demo_database_path_rejected");
  }
}

export class DemoExecutionStore {
  readonly path: string;
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    assertDemoDatabasePath(dbPath);
    this.path = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath, { timeout: 5_000 });
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec("PRAGMA foreign_keys = ON");
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL");
    }
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  integrity(): { foreignKeys: number; journalMode: string } {
    const foreignKeys = this.db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
    const journal = this.db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
    return { foreignKeys: foreignKeys.foreign_keys, journalMode: journal.journal_mode };
  }

  grantAuthorization(input: BoundOrderParameters, nowMs: number, id = `auth_${randomUUID().replace(/-/g, "")}`):
    | { ok: true; id: string; hash: string }
    | { ok: false; reasons: string[] } {
    const decision = assessBoundAuthorization(input, nowMs);
    if (!decision.ok) {
      this.audit(null, "authorization_rejected", decision.reasons.join(","), nowMs);
      return decision;
    }
    try {
      this.db.prepare(`
        INSERT INTO demo_authorizations (
          id, parameter_hash, payload, granted_at, expires_at, consumed_at, status
        ) VALUES (?, ?, ?, ?, ?, NULL, 'active')
      `).run(id, decision.hash, JSON.stringify(input), nowMs, input.expiresAt);
    } catch (error) {
      if (!isUnique(error)) {
        throw error;
      }
      this.audit(null, "authorization_reused", decision.hash, nowMs);
      return { ok: false, reasons: ["authorization_not_reusable"] };
    }
    this.audit(null, "authorization_granted", id, nowMs);
    return { ok: true, id, hash: decision.hash };
  }

  grantPrepared(hash: string, payload: string, expiresAt: number, nowMs: number, id = `auth_${randomUUID().replace(/-/g, "")}`):
    | { ok: true; id: string; hash: string }
    | { ok: false; reason: "authorization_not_reusable" } {
    try {
      this.db.prepare(`
        INSERT INTO demo_authorizations (
          id, parameter_hash, payload, granted_at, expires_at, consumed_at, status
        ) VALUES (?, ?, ?, ?, ?, NULL, 'active')
      `).run(id, hash, payload, nowMs, expiresAt);
    } catch (error) {
      if (!isUnique(error)) {
        throw error;
      }
      this.audit(null, "authorization_reused", hash, nowMs);
      return { ok: false, reason: "authorization_not_reusable" };
    }
    this.audit(null, "authorization_granted", id, nowMs);
    return { ok: true, id, hash };
  }

  beginIntent(input: {
    authorizationId: string;
    parameterHash: string;
    clientOrderId: string;
    idempotencyKey: string;
    symbol: string;
    direction: string;
    baseUnits: string;
    apiAmount: string;
    stopLossPrice: number;
    takeProfitPrice: number;
    slippagePips: number;
    nowMs: number;
    submitPending: boolean;
  }): { status: "created" | "duplicate"; intent: StoredIntent } | { status: "blocked"; reason: string } {
    const existing = this.intentByIdempotency(input.idempotencyKey);
    if (existing !== null) {
      return { status: "duplicate", intent: existing };
    }
    const blocking = this.blockingReason();
    if (blocking !== null) {
      return { status: "blocked", reason: blocking };
    }
    const id = `I${randomUUID().replace(/-/g, "")}`;
    const label = `TX${id.replace(/[^A-Za-z0-9]/g, "")}`.slice(0, 64);
    const finalState: OrderState = input.submitPending ? "SUBMISSION_PENDING" : "PERSISTED";
    const path: OrderState[] = input.submitPending
      ? ["VALIDATED", "AUTHORIZATION_PENDING", "AUTHORIZED", "PERSISTED", "SUBMISSION_PENDING"]
      : ["VALIDATED", "AUTHORIZATION_PENDING", "AUTHORIZED", "PERSISTED"];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const raced = this.intentByIdempotency(input.idempotencyKey);
      if (raced !== null) {
        this.db.exec("ROLLBACK");
        return { status: "duplicate", intent: raced };
      }
      this.db.prepare(`
        INSERT INTO demo_order_intents (
          id, client_order_id, idempotency_key, broker_label, authorization_id, symbol, direction,
          base_units, api_amount, state, submission_attempts, parameter_hash, stop_loss_price,
          take_profit_price, slippage_pips, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', 0, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        input.clientOrderId,
        input.idempotencyKey,
        label,
        input.authorizationId,
        input.symbol,
        input.direction,
        input.baseUnits,
        input.apiAmount,
        input.parameterHash,
        input.stopLossPrice,
        input.takeProfitPrice,
        input.slippagePips,
        input.nowMs,
        input.nowMs,
      );
      let state: OrderState = "DRAFT";
      for (const next of path) {
        assertTransition(state, next);
        this.writeState(id, next, input.nowMs, next === "SUBMISSION_PENDING" ? 1 : 0);
        this.insertEvent(id, `local:${next}`, "state", "LOCAL", { from: state, to: next, dukascopyExecution: false }, input.nowMs);
        state = next;
      }
      const consumed = this.consumeInTransaction(input.authorizationId, input.parameterHash, input.nowMs);
      if (!consumed.ok) {
        this.db.exec("ROLLBACK");
        return { status: "blocked", reason: consumed.reason };
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollback();
      if (isUnique(error)) {
        const duplicate = this.intentByIdempotency(input.idempotencyKey);
        if (duplicate !== null) {
          return { status: "duplicate", intent: duplicate };
        }
      }
      throw error;
    }
    const created = this.getIntent(id);
    if (created === null || created.state !== finalState) {
      throw new Error("intent_persist_failed");
    }
    return { status: "created", intent: created };
  }

  transition(intentId: string, to: OrderState, eventKey: string, eventType: string, source: "MOCK" | "LOCAL", payload: unknown, nowMs: number):
    | { ok: true; duplicate: false; state: OrderState }
    | { ok: true; duplicate: true; state: OrderState }
    | { ok: false; reason: string } {
    const current = this.getIntent(intentId);
    if (current === null) {
      return { ok: false, reason: "missing_intent" };
    }
    if (this.eventExists(intentId, eventKey)) {
      return { ok: true, duplicate: true, state: current.state };
    }
    if (!assertSafe(current.state, to)) {
      return { ok: false, reason: `invalid_transition:${current.state}:${to}` };
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (this.eventExists(intentId, eventKey)) {
        this.db.exec("ROLLBACK");
        return { ok: true, duplicate: true, state: current.state };
      }
      const attempts = to === "SUBMISSION_PENDING" ? current.submissionAttempts + 1 : current.submissionAttempts;
      if (to === "SUBMISSION_PENDING" && current.submissionAttempts > 0) {
        this.db.exec("ROLLBACK");
        return { ok: false, reason: "blind_retry_forbidden" };
      }
      this.writeState(intentId, to, nowMs, attempts);
      this.insertEvent(intentId, eventKey, eventType, source, payload, nowMs);
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollback();
      if (isUnique(error)) {
        const latest = this.getIntent(intentId);
        return { ok: true, duplicate: true, state: latest?.state ?? current.state };
      }
      throw error;
    }
    const updated = this.getIntent(intentId);
    return { ok: true, duplicate: false, state: updated?.state ?? to };
  }

  recordMockBrokerOrder(input: {
    intentId: string;
    label: string;
    apiState: string;
    requestedAmount: string;
    filledAmount: string | null;
    fillPrice: number | null;
    nowMs: number;
  }): void {
    const id = `MOCK-${input.label}`;
    this.db.prepare(`
      INSERT INTO demo_broker_orders (
        id, intent_id, broker_label, broker_order_id, api_state, requested_amount,
        filled_amount, fill_price, source, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'MOCK', ?)
      ON CONFLICT(broker_label) DO UPDATE SET
        api_state = excluded.api_state,
        filled_amount = excluded.filled_amount,
        fill_price = excluded.fill_price,
        source = 'MOCK',
        updated_at = excluded.updated_at
    `).run(id, input.intentId, input.label, id, input.apiState, input.requestedAmount, input.filledAmount, input.fillPrice, input.nowMs);
  }

  recordMockPosition(label: string, intentId: string | null, units: string, nowMs: number): void {
    this.db.prepare(`
      INSERT INTO demo_position_snapshots (id, broker_label, intent_id, units, source, observed_at)
      VALUES (?, ?, ?, ?, 'MOCK', ?)
    `).run(`pos_${randomUUID().replace(/-/g, "")}`, label, intentId, units, nowMs);
  }

  recordReconciliation(intentId: string | null, status: "match" | "mismatch", detail: string, blocks: boolean, nowMs: number): void {
    this.db.prepare(`
      INSERT INTO demo_reconciliations (id, intent_id, status, detail, blocks_new_entries, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(`rec_${randomUUID().replace(/-/g, "")}`, intentId, status, detail, blocks ? 1 : 0, nowMs);
  }

  resolveReconciliation(nowMs: number): void {
    this.db.prepare(`
      UPDATE demo_reconciliations SET blocks_new_entries = 0 WHERE blocks_new_entries = 1
    `).run();
    this.audit(null, "reconciliation_human_review", "blocks_cleared", nowMs);
  }

  listIntents(): StoredIntent[] {
    const rows = this.db.prepare("SELECT * FROM demo_order_intents ORDER BY created_at").all() as IntentRow[];
    return rows.map(mapIntent);
  }

  brokerOrders(): { label: string; source: string; fillPrice: number | null; filledAmount: string | null }[] {
    return this.db.prepare(`
      SELECT broker_label AS label, source, fill_price AS fillPrice, filled_amount AS filledAmount
      FROM demo_broker_orders ORDER BY broker_label
    `).all() as { label: string; source: string; fillPrice: number | null; filledAmount: string | null }[];
  }

  events(intentId: string): { eventKey: string; source: string; dukascopyExecution: number; eventType: string }[] {
    return this.db.prepare(`
      SELECT event_key AS eventKey, source, dukascopy_execution AS dukascopyExecution, event_type AS eventType
      FROM demo_execution_events WHERE intent_id = ? ORDER BY created_at
    `).all(intentId) as { eventKey: string; source: string; dukascopyExecution: number; eventType: string }[];
  }

  getIntent(id: string): StoredIntent | null {
    const row = this.db.prepare("SELECT * FROM demo_order_intents WHERE id = ?").get(id) as IntentRow | undefined;
    return row === undefined ? null : mapIntent(row);
  }

  findByIdempotency(key: string): StoredIntent | null {
    return this.intentByIdempotency(key);
  }

  consumeAuthorization(id: string, hash: string, nowMs: number): { ok: true } | { ok: false; reason: string } {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.consumeInTransaction(id, hash, nowMs);
      if (!result.ok) {
        this.db.exec("ROLLBACK");
        return result;
      }
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.rollback();
      throw error;
    }
  }

  blockingReason(): string | null {
    const reconciliation = this.db.prepare(`
      SELECT COUNT(*) AS n FROM demo_reconciliations WHERE blocks_new_entries = 1
    `).get() as { n: number };
    if (reconciliation.n > 0) {
      return "reconciliation_blocks_new_entries";
    }
    const open = this.db.prepare(`
      SELECT COUNT(*) AS n FROM demo_order_intents
      WHERE state NOT IN ('REJECTED', 'CANCELLED', 'CLOSED')
    `).get() as { n: number };
    if (open.n > 0) {
      return "open_intent_blocks_new_entries";
    }
    return null;
  }

  recordReadOnlyNote(kind: "emergency_halt" | "order_not_authorized" | "broker_book", detail: string, nowMs: number): void {
    if (kind === "emergency_halt" && detail !== "fail_closed") {
      throw new Error("halt_clear_not_authorized");
    }
    this.audit(null, kind, detail, nowMs);
  }

  emergencyHaltState(): "fail_closed" | "separately_cleared" {
    const row = this.db.prepare(`
      SELECT detail FROM demo_audit_events WHERE kind = 'emergency_halt' ORDER BY created_at DESC LIMIT 1
    `).get() as { detail: string } | undefined;
    if (row?.detail === "separately_authorized_clear") {
      return "separately_cleared";
    }
    return "fail_closed";
  }

  /**
   * The future clear operation. Startup and this preflight never call it.
   * The reference must name a separate authorization.
   */
  recordSeparatelyAuthorizedHaltClear(reference: string, nowMs: number): void {
    if (!/^halt_clear_[A-Za-z0-9_]{8,64}$/.test(reference)) {
      throw new Error("halt_clear_not_authorized");
    }
    this.audit(null, "emergency_halt", "separately_authorized_clear", nowMs);
  }

  readOnlyCounts(): {
    intents: number;
    authorizations: number;
    brokerOrders: number;
    positions: number;
    reconciliations: number;
    blockingReconciliations: number;
    auditEvents: number;
  } {
    const count = (table: string, where = ""): number => {
      const row = this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get() as { n: number };
      return row.n;
    };
    return {
      intents: count("demo_order_intents"),
      authorizations: count("demo_authorizations"),
      brokerOrders: count("demo_broker_orders"),
      positions: count("demo_position_snapshots"),
      reconciliations: count("demo_reconciliations"),
      blockingReconciliations: count("demo_reconciliations", "WHERE blocks_new_entries = 1"),
      auditEvents: count("demo_audit_events"),
    };
  }

  recordAccountSnapshot(input: {
    accountType: string;
    accountCurrency: string;
    globalAccount: boolean;
    equity: number | null;
    usedMargin: number | null;
    observedAt: number;
    source: string;
  }): void {
    this.db.prepare(`
      INSERT INTO demo_account_snapshots (
        id, account_type, account_currency, global_account, equity, used_margin, observed_at, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `acct_${randomUUID().replace(/-/g, "")}`,
      input.accountType,
      input.accountCurrency,
      input.globalAccount ? 1 : 0,
      input.equity,
      input.usedMargin,
      input.observedAt,
      input.source,
    );
  }

  private intentByIdempotency(key: string): StoredIntent | null {
    const row = this.db.prepare("SELECT * FROM demo_order_intents WHERE idempotency_key = ?").get(key) as IntentRow | undefined;
    return row === undefined ? null : mapIntent(row);
  }

  private consumeInTransaction(id: string, hash: string, nowMs: number): { ok: true } | { ok: false; reason: string } {
    const row = this.db.prepare(`
      SELECT status, parameter_hash, expires_at FROM demo_authorizations WHERE id = ?
    `).get(id) as { status: string; parameter_hash: string; expires_at: number } | undefined;
    if (row === undefined) {
      return { ok: false, reason: "authorization_missing" };
    }
    if (row.parameter_hash !== hash) {
      return { ok: false, reason: "authorization_parameter_mismatch" };
    }
    if (row.status !== "active") {
      return { ok: false, reason: "authorization_not_reusable" };
    }
    if (nowMs >= row.expires_at) {
      this.db.prepare("UPDATE demo_authorizations SET status = 'expired' WHERE id = ?").run(id);
      return { ok: false, reason: "authorization_expired" };
    }
    this.db.prepare(`
      UPDATE demo_authorizations SET status = 'consumed', consumed_at = ? WHERE id = ? AND status = 'active'
    `).run(nowMs, id);
    return { ok: true };
  }

  private writeState(id: string, state: OrderState, nowMs: number, attempts: number): void {
    this.db.prepare(`
      UPDATE demo_order_intents
      SET state = ?, updated_at = ?, submission_attempts = ?
      WHERE id = ?
    `).run(state, nowMs, attempts, id);
  }

  private insertEvent(intentId: string, eventKey: string, eventType: string, source: "MOCK" | "LOCAL", payload: unknown, nowMs: number): void {
    this.db.prepare(`
      INSERT INTO demo_execution_events (
        id, intent_id, event_key, event_type, source, dukascopy_execution, payload, created_at
      ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)
    `).run(`evt_${randomUUID().replace(/-/g, "")}`, intentId, eventKey, eventType, source, JSON.stringify(payload), nowMs);
  }

  private eventExists(intentId: string, eventKey: string): boolean {
    const row = this.db.prepare(`
      SELECT 1 AS present FROM demo_execution_events WHERE intent_id = ? AND event_key = ?
    `).get(intentId, eventKey) as { present: number } | undefined;
    return row !== undefined;
  }

  private audit(intentId: string | null, kind: string, detail: string, nowMs: number): void {
    this.db.prepare(`
      INSERT INTO demo_audit_events (id, intent_id, kind, detail, created_at) VALUES (?, ?, ?, ?, ?)
    `).run(`aud_${randomUUID().replace(/-/g, "")}`, intentId, kind, detail, nowMs);
  }

  private rollback(): void {
    try {
      this.db.exec("ROLLBACK");
    } catch {
      // The transaction was already closed.
    }
  }
}

function mapIntent(row: IntentRow): StoredIntent {
  return {
    id: row.id,
    clientOrderId: row.client_order_id,
    idempotencyKey: row.idempotency_key,
    brokerLabel: row.broker_label,
    authorizationId: row.authorization_id,
    symbol: row.symbol,
    direction: row.direction,
    baseUnits: row.base_units,
    apiAmount: row.api_amount,
    state: row.state,
    submissionAttempts: row.submission_attempts,
    parameterHash: row.parameter_hash,
    stopLossPrice: row.stop_loss_price,
    takeProfitPrice: row.take_profit_price,
    slippagePips: row.slippage_pips,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function assertSafe(from: OrderState, to: OrderState): boolean {
  try {
    assertTransition(from, to);
    return true;
  } catch {
    return false;
  }
}

function isUnique(error: unknown): boolean {
  return error instanceof Error && error.message.includes("UNIQUE");
}
