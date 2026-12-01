import { renameSync, writeFileSync } from "node:fs";

const FOUR_HOURS_MS = 14_400_000;

export const ALIGNED_SESSION_LEAD_MS = 15 * 60 * 1000;
export const CALLBACK_DELIVERY_MARGIN_MS = 120_000;

export function nextSharedBarBoundary(nowMs: number): number {
  return Math.floor(nowMs / FOUR_HOURS_MS) * FOUR_HOURS_MS + FOUR_HOURS_MS;
}

export function alignedSessionPlan(nowMs: number, leadMs = ALIGNED_SESSION_LEAD_MS): {
  start: boolean;
  reason: "aligned" | "WAIT_FOR_ALIGNED_OBSERVATION_WINDOW";
  boundaryMs: number;
  deadlineMs: number;
  leadMs: number;
} {
  const boundaryMs = nextSharedBarBoundary(nowMs);
  const remaining = boundaryMs - nowMs;
  const deadlineMs = boundaryMs + CALLBACK_DELIVERY_MARGIN_MS;
  if (remaining > leadMs) {
    return { start: false, reason: "WAIT_FOR_ALIGNED_OBSERVATION_WINDOW", boundaryMs, deadlineMs, leadMs: remaining };
  }
  return { start: true, reason: "aligned", boundaryMs, deadlineMs, leadMs: remaining };
}

export function writeAtomicJson(path: string, value: unknown): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(value));
  renameSync(temporary, path);
}
