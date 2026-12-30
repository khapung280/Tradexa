import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderExitError } from "./errors.js";
import { DEFAULT_PLAN_PATH, type TraderExitPlan } from "./types.js";

export { DEFAULT_PLAN_PATH };

export function readJsonFile(path: string, what: string): unknown {
  if (!existsSync(path)) throw new TraderExitError(`no ${what} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderExitError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
}

export function readPlanDocument(path = DEFAULT_PLAN_PATH): TraderExitPlan | null {
  if (!existsSync(path)) return null;
  const doc = readJsonFile(path, "plan");
  if (doc === null || typeof doc !== "object") throw new TraderExitError(`${path} is not valid JSON: expected an object`);
  return doc as TraderExitPlan;
}

export function writePlanDocument(path: string, plan: TraderExitPlan): void {
  atomicWriteJson(path, plan);
}

export function refuseWidenedStop(input: {
  readonly path: string;
  readonly plan: TraderExitPlan;
}): void {
  const existing = readPlanDocument(input.path);
  if (existing === null) return;
  if (existing.symbol !== input.plan.symbol || existing.date !== input.plan.date) return;
  if (typeof existing.stop !== "number" || !Number.isFinite(existing.stop)) return;
  if (input.plan.stop < existing.stop) {
    throw new TraderExitError(
      `the existing stop ${existing.stop} for ${existing.symbol} on ${existing.date} is already set: never move a stop further away once the trade is on`,
    );
  }
}
