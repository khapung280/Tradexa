import { fingerprint } from "../trader-risk/fingerprint.js";
import { newYorkStamp } from "../trader-entry/time.js";
import { planFingerprint } from "../trader-integration/fingerprint.js";
import { TraderPaperSimError } from "./errors.js";
import { readJsonStrict } from "./persist.js";
import type { PaperSimPaths } from "./paths.js";

export type ValidatedOrder = {
  readonly order: Record<string, unknown>;
  readonly fingerprint: string;
  readonly riskFingerprint: string;
  readonly symbol: string;
  readonly side: "buy";
  readonly qty: number;
  readonly type: "market" | "limit";
  readonly limit: number | null;
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly entryTime: string | null;
  readonly flatBy: string | null;
  readonly date: string;
  readonly planFingerprint: string;
};

export function validatePaperSimInputs(input: {
  readonly paths: PaperSimPaths;
  readonly nowMs: number;
}): { readonly orders: readonly ValidatedOrder[]; readonly date: string; readonly plan: Record<string, unknown> } {
  const stamp = newYorkStamp(input.nowMs);
  if (stamp === null) throw new TraderPaperSimError("Could not read the New York clock.");
  const ordersDoc = readJsonStrict(input.paths.orders, "orders file (run trader-budget first)");
  const riskDoc = readJsonStrict(input.paths.risk, "risk file (run trader-risk first)");
  const planDoc = readJsonStrict(input.paths.plan, "plan file (run trader-exit first)");
  if (ordersDoc === null || typeof ordersDoc !== "object" || Array.isArray(ordersDoc)) {
    throw new TraderPaperSimError(`${input.paths.orders} is not an orders object`);
  }
  if (riskDoc === null || typeof riskDoc !== "object" || Array.isArray(riskDoc)) {
    throw new TraderPaperSimError(`${input.paths.risk} is not a risk assessment`);
  }
  if (planDoc === null || typeof planDoc !== "object" || Array.isArray(planDoc)) {
    throw new TraderPaperSimError(`${input.paths.plan} is not a plan object`);
  }
  const orders = (ordersDoc as { orders?: unknown }).orders;
  if (!Array.isArray(orders) || orders.length === 0) {
    throw new TraderPaperSimError(`no orders in ${input.paths.orders}`);
  }
  const risk = riskDoc as { date?: unknown; results?: unknown };
  if (typeof risk.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(risk.date)) {
    throw new TraderPaperSimError("the Risk verdict has no New York trading date");
  }
  if (risk.date !== stamp.dateKey) {
    throw new TraderPaperSimError(`stale Risk verdict: assessment date ${risk.date} is not the current New York trading date ${stamp.dateKey}`);
  }
  if (!Array.isArray(risk.results)) throw new TraderPaperSimError("the Risk assessment has no results");
  const plan = planDoc as Record<string, unknown>;
  const planFp = planFingerprint(plan);
  const validated: ValidatedOrder[] = [];
  for (let i = 0; i < orders.length; i += 1) {
    const raw = orders[i];
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      throw new TraderPaperSimError(`order ${i + 1} is not an object`);
    }
    const order = raw as Record<string, unknown>;
    const fp = fingerprint(order);
    const row = (risk.results as Array<Record<string, unknown>>).find((item) => item.fingerprint === fp)
      ?? (risk.results as Array<Record<string, unknown>>)[i];
    if (row === undefined) {
      throw new TraderPaperSimError(`no Risk verdict for order ${i + 1}. Missing verdicts are not treated as PASS.`);
    }
    if (row.verdict !== "PASS") {
      throw new TraderPaperSimError(`order ${i + 1} Risk verdict is ${String(row.verdict ?? "missing")}, not PASS. BLOCK orders are not simulated.`);
    }
    if (row.fingerprint !== fp) {
      throw new TraderPaperSimError(`order ${i + 1} fingerprint ${fp} does not match the Risk verdict ${String(row.fingerprint)}. A changed order cannot reuse an old PASS.`);
    }
    const symbol = String(order.symbol ?? "").trim().toUpperCase();
    const side = String(order.side ?? "").trim().toLowerCase();
    const qty = Number(order.qty);
    const type = String(order.type ?? "market").trim().toLowerCase();
    const planFields = order.plan !== null && typeof order.plan === "object" ? order.plan as Record<string, unknown> : {};
    const entry = Number(planFields.entry ?? plan.entry);
    const stop = Number(order.stop_loss_stop_price ?? planFields.stop ?? plan.stop);
    const target = Number(order.take_profit_limit_price ?? planFields.target ?? plan.target);
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(symbol)) throw new TraderPaperSimError(`order ${i + 1} has an invalid symbol`);
    if (side !== "buy") throw new TraderPaperSimError(`order ${i + 1} is not a buy. PaperSim simulates long brackets only.`);
    if (!Number.isInteger(qty) || qty <= 0) throw new TraderPaperSimError(`order ${i + 1} quantity must be a positive whole number`);
    if (type !== "market" && type !== "limit") throw new TraderPaperSimError(`order ${i + 1} type must be market or limit`);
    if (!(entry > 0) || !(stop > 0) || !(target > 0) || !(stop < entry && entry < target)) {
      throw new TraderPaperSimError(`order ${i + 1} needs valid entry, stop, and target with stop < entry < target`);
    }
    if (String(plan.date ?? "") !== stamp.dateKey) {
      throw new TraderPaperSimError(`plan date ${String(plan.date)} is not the current New York trading date ${stamp.dateKey}`);
    }
    if (String(plan.symbol ?? "").toUpperCase() === symbol) {
      if (Number(plan.entry) !== entry || Number(plan.stop) !== stop || Number(plan.target) !== target) {
        throw new TraderPaperSimError("the plan changed after Risk evaluation. The previous PASS cannot be reused.");
      }
    } else if (Number(planFields.entry) !== entry || Number(planFields.stop) !== stop || Number(planFields.target) !== target) {
      throw new TraderPaperSimError(`order ${i + 1} plan fields do not match the bracket prices`);
    }
    const limit = type === "limit" ? Number(order.limit_price) : null;
    if (type === "limit" && !(limit !== null && limit > 0)) {
      throw new TraderPaperSimError(`limit order ${i + 1} needs a positive limit_price`);
    }
    validated.push({
      order,
      fingerprint: fp,
      riskFingerprint: String(row.fingerprint),
      symbol,
      side: "buy",
      qty,
      type,
      limit,
      entry,
      stop,
      target,
      entryTime: typeof planFields.entry_time === "string" ? planFields.entry_time : (typeof plan.entry_time === "string" ? plan.entry_time : null),
      flatBy: typeof planFields.flat_by === "string" ? planFields.flat_by : (typeof plan.flat_by === "string" ? plan.flat_by : null),
      date: stamp.dateKey,
      planFingerprint: planFp,
    });
  }
  return { orders: validated, date: stamp.dateKey, plan };
}
