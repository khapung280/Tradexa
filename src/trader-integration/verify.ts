import { existsSync, readFileSync } from "node:fs";
import { fingerprint } from "../trader-risk/fingerprint.js";
import { planFingerprint } from "./fingerprint.js";
import type { IntegrationPaths } from "./paths.js";
import { readIntegrationDocument } from "./persist.js";
import type { IntegrationDocument } from "./types.js";

export type VerdictBinding = {
  readonly ok: boolean;
  readonly reason: string | null;
  readonly planFingerprint: string | null;
  readonly orderFingerprint: string | null;
};

export function bindSavedVerdicts(paths: IntegrationPaths, saved: IntegrationDocument | null = readIntegrationDocument(paths.integration)): VerdictBinding {
  if (saved === null) return { ok: false, reason: "no saved integration assessment", planFingerprint: null, orderFingerprint: null };
  if (saved.status === "incomplete") {
    return { ok: false, reason: "the saved workflow is incomplete and is not a successful stage", planFingerprint: null, orderFingerprint: null };
  }
  const candidate = saved.candidates[0];
  if (candidate === undefined) {
    return { ok: saved.status !== "passed", reason: saved.reason, planFingerprint: null, orderFingerprint: null };
  }
  let currentPlanFp: string | null = null;
  if (existsSync(paths.plan)) {
    try {
      currentPlanFp = planFingerprint(JSON.parse(readFileSync(paths.plan, "utf8")) as Record<string, unknown>);
    } catch {
      return { ok: false, reason: `${paths.plan} is not valid JSON`, planFingerprint: null, orderFingerprint: null };
    }
  }
  if (candidate.planFingerprint !== null && currentPlanFp !== candidate.planFingerprint) {
    return {
      ok: false,
      reason: "the plan changed after TimeMachine evaluation; the previous result is invalid",
      planFingerprint: currentPlanFp,
      orderFingerprint: candidate.orderFingerprint,
    };
  }
  if (existsSync(paths.timemachine) && currentPlanFp !== null) {
    try {
      const tm = JSON.parse(readFileSync(paths.timemachine, "utf8")) as { plan?: Record<string, unknown> };
      if (tm.plan !== undefined) {
        const tmFp = planFingerprint(tm.plan);
        if (tmFp !== currentPlanFp) {
          return {
            ok: false,
            reason: "TimeMachine did not evaluate the current Exit plan",
            planFingerprint: currentPlanFp,
            orderFingerprint: candidate.orderFingerprint,
          };
        }
      }
    } catch {
      return { ok: false, reason: `${paths.timemachine} is not valid JSON`, planFingerprint: currentPlanFp, orderFingerprint: null };
    }
  }
  let currentOrderFp: string | null = null;
  if (existsSync(paths.orders)) {
    try {
      const ordersDoc = JSON.parse(readFileSync(paths.orders, "utf8")) as { orders?: Array<Record<string, unknown>> };
      const order = ordersDoc.orders?.[0];
      if (order !== undefined) currentOrderFp = fingerprint(order);
    } catch {
      return { ok: false, reason: `${paths.orders} is not valid JSON`, planFingerprint: currentPlanFp, orderFingerprint: null };
    }
  }
  if (candidate.orderFingerprint !== null && currentOrderFp !== candidate.orderFingerprint) {
    return {
      ok: false,
      reason: "the order changed after Risk evaluation; the previous verdict is invalid",
      planFingerprint: currentPlanFp,
      orderFingerprint: currentOrderFp,
    };
  }
  if (existsSync(paths.risk) && currentOrderFp !== null) {
    try {
      const risk = JSON.parse(readFileSync(paths.risk, "utf8")) as {
        date?: string;
        results?: Array<{ fingerprint?: string; symbol?: string; verdict?: string }>;
      };
      const row = risk.results?.[0];
      if (row?.fingerprint !== currentOrderFp) {
        return {
          ok: false,
          reason: "the saved Risk verdict is not bound to the current order",
          planFingerprint: currentPlanFp,
          orderFingerprint: currentOrderFp,
        };
      }
      if (candidate.symbol !== "" && row.symbol !== candidate.symbol) {
        return {
          ok: false,
          reason: "the Risk verdict is not bound to this symbol",
          planFingerprint: currentPlanFp,
          orderFingerprint: currentOrderFp,
        };
      }
      if (candidate.date !== null && risk.date !== candidate.date) {
        return {
          ok: false,
          reason: "the Risk verdict is not bound to this New York trading date",
          planFingerprint: currentPlanFp,
          orderFingerprint: currentOrderFp,
        };
      }
    } catch {
      return { ok: false, reason: `${paths.risk} is not valid JSON`, planFingerprint: currentPlanFp, orderFingerprint: currentOrderFp };
    }
  }
  return { ok: true, reason: null, planFingerprint: currentPlanFp, orderFingerprint: currentOrderFp };
}
