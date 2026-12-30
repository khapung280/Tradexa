import { utcDayStart } from "../budget/utc.js";
import { validatePracticeDailyLoss, type PracticeDailyLoss } from "./practicePricing.js";

const DAY_MS = 86_400_000;

/**
 * A transaction id range is complete only when every integer id from `fromId`
 * through `toId` is present and `toId` equals the account's `lastTransactionID`.
 * HTTP 200 does not establish that. This module does not call OANDA.
 * The missing live read is:
 * GET https://api-fxpractice.oanda.com/v3/accounts/{accountID}/transactions/idrange?from={fromId}&to={lastTransactionID}
 */
export const PRACTICE_DAILY_LOSS_READ = {
  method: "GET" as const,
  origin: "https://api-fxpractice.oanda.com",
  path: "/v3/accounts/{accountID}/transactions/idrange",
  completeness: "toId must equal lastTransactionID and every id from fromId through toId must be present",
  notCalled: true as const,
};

export const MAX_PRACTICE_TRANSACTION_SPAN = 500;

const TRADING_TYPES = new Set(["ORDER_FILL", "DAILY_FINANCING"]);
const NON_TRADING_TYPES = new Set([
  "TRANSFER_FUNDS",
  "CLIENT_CONFIGURE",
  "CLIENT_CONFIGURE_REJECT",
  "RESET_RESETTABLE_PL",
  "CREATE",
  "MARKET_ORDER",
  "LIMIT_ORDER",
  "STOP_ORDER",
  "MARKET_ORDER_REJECT",
  "ORDER_CANCEL",
  "ORDER_CANCEL_REJECT",
  "TAKE_PROFIT_ORDER",
  "STOP_LOSS_ORDER",
  "GUARANTEED_STOP_LOSS_ORDER",
  "TRAILING_STOP_LOSS_ORDER",
]);

export type PracticeLedgerTransaction = {
  readonly id: string;
  readonly time: string;
  readonly type: string;
  readonly pl?: string | null;
  readonly financing?: string | null;
  readonly commission?: string | null;
  readonly guaranteedExecutionFee?: string | null;
  readonly amount?: string | null;
};

export type PracticeTransactionRange = {
  readonly fromId: number;
  readonly toId: number;
  readonly lastTransactionId: number | null;
  readonly transactions: readonly PracticeLedgerTransaction[];
};

const CLOSED = {
  ordersEnabled: false as const,
  orderAuthorized: false as const,
  executionAvailable: false as const,
  liveTrading: false as const,
  signalEligible: false as const,
  executableOrder: false as const,
};

export type PracticeDailyRealizedLoss = typeof CLOSED & {
  readonly ok: boolean;
  readonly reason: string | null;
  readonly currency: string | null;
  readonly loss: number | null;
  readonly netRealized: number | null;
  readonly dayStartMs: number | null;
  readonly dayEndMs: number | null;
  readonly uniqueTransactions: number | null;
  readonly includedIds: readonly string[];
  readonly rangeComplete: boolean;
  readonly requiredRead: typeof PRACTICE_DAILY_LOSS_READ;
};

/** Sums realized fill and financing components inside one UTC day. It does not call OANDA. */
export function assessPracticeDailyRealizedLoss(input: {
  readonly accountCurrency: string;
  readonly nowMs: number;
  readonly range: PracticeTransactionRange | null;
  readonly coverage?: "account_tail" | "verified_time_window";
}): PracticeDailyRealizedLoss {
  const dayStartMs = utcDayStart(input.nowMs);
  const dayEndMs = dayStartMs + DAY_MS;
  if (input.range === null) return blocked("transaction_range_not_executed", dayStartMs, dayEndMs, false);
  if (!/^[A-Z]{3}$/.test(input.accountCurrency)) return blocked("invalid_currency", dayStartMs, dayEndMs, false);
  const spanClass = classifyTransactionSpan(input.range.fromId, input.range.toId);
  if (spanClass !== "ok") return blocked(spanClass, dayStartMs, dayEndMs, false);
  // account_tail requires the range to end on the account's latest id.
  // verified_time_window is used only after the time-page list proved this id span is the whole UTC day.
  const coverage = input.coverage ?? "account_tail";
  const latest = input.range.lastTransactionId;
  const tailProven = latest !== null && Number.isInteger(latest) && (coverage === "verified_time_window" ? latest >= input.range.toId : latest === input.range.toId);
  if (!tailProven) return blocked("transaction_range_unproven", dayStartMs, dayEndMs, false);
  const indexed = indexTransactions(input.range.transactions, dayStartMs, dayEndMs);
  if (!indexed.ok) return indexed.result;
  for (let id = input.range.fromId; id <= input.range.toId; id += 1) {
    if (!indexed.byId.has(String(id))) return blocked("missing_transaction_id", dayStartMs, dayEndMs, false);
  }
  for (const id of indexed.byId.keys()) {
    const numeric = Number(id);
    if (numeric < input.range.fromId || numeric > input.range.toId) return blocked("unexpected_transaction_id", dayStartMs, dayEndMs, false);
  }
  let net = 0;
  const included: string[] = [];
  for (let id = input.range.fromId; id <= input.range.toId; id += 1) {
    const row = indexed.byId.get(String(id));
    if (row === undefined) return blocked("missing_transaction_id", dayStartMs, dayEndMs, false);
    if (row.timeMs < dayStartMs || row.timeMs >= dayEndMs) continue;
    if (NON_TRADING_TYPES.has(row.transaction.type)) continue;
    if (!TRADING_TYPES.has(row.transaction.type)) return blocked("unclassified_transaction", dayStartMs, dayEndMs, false);
    const part = tradingAmount(row.transaction);
    if (part === null) return blocked(row.transaction.type === "ORDER_FILL" || row.transaction.type === "DAILY_FINANCING" ? amountReason(row.transaction) : "incomplete_transaction", dayStartMs, dayEndMs, false);
    net += part;
    included.push(row.transaction.id);
  }
  const netRealized = Math.round(net * 1e8) / 1e8;
  const loss = netRealized >= 0 ? 0 : Math.round(-netRealized * 1e8) / 1e8;
  const validated = validatePracticeDailyLoss(input.accountCurrency, { currency: input.accountCurrency, loss });
  if (!validated.ok) {
    return {
      ...blocked(validated.reason, dayStartMs, dayEndMs, true),
      currency: input.accountCurrency,
      loss,
      netRealized,
      uniqueTransactions: input.range.toId - input.range.fromId + 1,
      includedIds: included,
    };
  }
  return {
    ...CLOSED,
    ok: true,
    reason: null,
    currency: input.accountCurrency,
    loss,
    netRealized,
    dayStartMs,
    dayEndMs,
    uniqueTransactions: input.range.toId - input.range.fromId + 1,
    includedIds: included,
    rangeComplete: true,
    requiredRead: PRACTICE_DAILY_LOSS_READ,
  };
}

export function practiceUtcDayWindow(nowMs: number): { readonly dayStartMs: number; readonly dayEndMs: number } {
  const dayStartMs = utcDayStart(nowMs);
  return { dayStartMs, dayEndMs: dayStartMs + DAY_MS };
}

export function classifyTransactionSpan(fromId: number, toId: number): "ok" | "invalid_transaction_id_range" | "transaction_range_too_large" {
  if (!Number.isInteger(fromId) || !Number.isInteger(toId) || fromId < 1 || toId < fromId) return "invalid_transaction_id_range";
  if (toId - fromId + 1 > MAX_PRACTICE_TRANSACTION_SPAN) return "transaction_range_too_large";
  return "ok";
}

export function transactionSpan(fromId: number, toId: number): number | null {
  return classifyTransactionSpan(fromId, toId) === "ok" ? toId - fromId + 1 : null;
}

function indexTransactions(
  transactions: readonly PracticeLedgerTransaction[],
  dayStartMs: number,
  dayEndMs: number,
): { ok: true; byId: Map<string, { transaction: PracticeLedgerTransaction; timeMs: number }> } | { ok: false; result: PracticeDailyRealizedLoss } {
  const byId = new Map<string, { transaction: PracticeLedgerTransaction; timeMs: number; signature: string }>();
  for (const transaction of transactions) {
    const signature = JSON.stringify({
      id: transaction.id,
      time: transaction.time,
      type: transaction.type,
      pl: transaction.pl ?? null,
      financing: transaction.financing ?? null,
      commission: transaction.commission ?? null,
      guaranteedExecutionFee: transaction.guaranteedExecutionFee ?? null,
      amount: transaction.amount ?? null,
    });
    const timeMs = transactionTimeMs(transaction.time);
    if (timeMs === null) return { ok: false, result: blocked("invalid_transaction_time", dayStartMs, dayEndMs, false) };
    const previous = byId.get(transaction.id);
    if (previous === undefined) byId.set(transaction.id, { transaction, timeMs, signature });
    else if (previous.signature !== signature) return { ok: false, result: blocked("duplicate_transaction_conflict", dayStartMs, dayEndMs, false) };
  }
  const plain = new Map<string, { transaction: PracticeLedgerTransaction; timeMs: number }>();
  for (const [id, row] of byId) plain.set(id, { transaction: row.transaction, timeMs: row.timeMs });
  return { ok: true, byId: plain };
}

function amountReason(transaction: PracticeLedgerTransaction): string {
  const fields = [transaction.pl, transaction.financing, transaction.commission, transaction.guaranteedExecutionFee];
  if (fields.some((field) => field !== undefined && field !== null && decimal(field) === null)) return "invalid_transaction_amount";
  return "incomplete_transaction";
}

function tradingAmount(transaction: PracticeLedgerTransaction): number | null {
  if (transaction.type === "ORDER_FILL" && decimal(transaction.pl) === null) return null;
  if (transaction.type === "DAILY_FINANCING" && decimal(transaction.financing) === null) return null;
  const parts = [transaction.pl, transaction.financing, transaction.commission, transaction.guaranteedExecutionFee];
  let sum = 0;
  for (const part of parts) {
    if (part === undefined || part === null) continue;
    const parsed = decimal(part);
    if (parsed === null) return null;
    sum += parsed;
  }
  return sum;
}

function decimal(value: string | null | undefined): number | null {
  if (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function transactionTimeMs(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)) return null;
  const normalized = value.replace(/\.(\d{1,9})Z$/, (_match, fraction: string) => `.${fraction.slice(0, 3).padEnd(3, "0")}Z`);
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function blocked(reason: string, dayStartMs: number, dayEndMs: number, rangeComplete: boolean): PracticeDailyRealizedLoss {
  return {
    ...CLOSED,
    ok: false,
    reason,
    currency: null,
    loss: null,
    netRealized: null,
    dayStartMs,
    dayEndMs,
    uniqueTransactions: null,
    includedIds: [],
    rangeComplete,
    requiredRead: PRACTICE_DAILY_LOSS_READ,
  };
}

export type { PracticeDailyLoss };
