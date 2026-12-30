import { formatNy, isoUtc } from "../trader-entry/time.js";
import type { PaperReadinessStage } from "../trader-paperreadiness/types.js";
import type { PaperValidationState } from "../trader-papervalidation/types.js";
import {
  OBSERVATION_STAGE_NAMES,
  type ObservationStage,
  type ObservationStageName,
  type ObservationStageStatus,
} from "./types.js";

const PIPELINE_ORDER: readonly ObservationStageName[] = [
  "scanner",
  "entry",
  "exit",
  "timemachine",
  "budget",
  "risk",
  "integration",
  "papervalidation",
];

export function buildObservationStages(input: {
  readonly nowMs: number;
  readonly readinessStages: readonly PaperReadinessStage[];
  readonly validation: PaperValidationState | null;
  readonly freshness: string | null;
  readonly candleTimestampUtc: string | null;
  readonly error?: string | null;
  readonly blockedReason?: string | null;
}): ObservationStage[] {
  const executedUtc = isoUtc(input.nowMs);
  const executedNy = formatNy(input.nowMs);
  if (input.error) {
    return OBSERVATION_STAGE_NAMES.map((name, index) => stage({
      name,
      status: index === 0 ? "ERROR" : "NOT_RUN",
      executedUtc,
      executedNy,
      reason: index === 0 ? input.error ?? "observation error" : `not run because observation failed: ${input.error}`,
      freshness: input.freshness,
      candle: input.candleTimestampUtc,
      fingerprint: null,
      inputRef: null,
      outputRef: null,
    }));
  }
  if (input.blockedReason) {
    return OBSERVATION_STAGE_NAMES.map((name, index) => stage({
      name,
      status: index === 0 ? "BLOCK" : "NOT_RUN",
      executedUtc,
      executedNy,
      reason: index === 0 ? input.blockedReason ?? "candidate blocked" : `not run because ${OBSERVATION_STAGE_NAMES[0]} did not pass`,
      freshness: input.freshness,
      candle: input.candleTimestampUtc,
      fingerprint: null,
      inputRef: name,
      outputRef: name,
    }));
  }

  const byName = new Map(input.readinessStages.map((item) => [item.name, item]));
  const stages: ObservationStage[] = [];
  let blockedBy: string | null = null;
  for (const name of OBSERVATION_STAGE_NAMES) {
    const found = byName.get(name);
    const integration = input.validation?.integration?.candidates[0]?.stages.find((item) => item.name === name);
    if (blockedBy !== null) {
      stages.push(stage({
        name,
        status: "NOT_RUN",
        executedUtc,
        executedNy,
        reason: `not run because ${blockedBy} did not pass`,
        freshness: input.freshness,
        candle: input.candleTimestampUtc,
        fingerprint: integration?.fingerprint ?? null,
        inputRef: integration?.inputFile ?? integration?.inputModule ?? null,
        outputRef: integration?.outputFile ?? integration?.outputModule ?? null,
      }));
      continue;
    }
    const mapped = mapStatus(name, found?.status ?? null, found?.reason ?? integration?.reason ?? null, integration?.freshness ?? null);
    stages.push(stage({
      name,
      status: mapped.status,
      executedUtc,
      executedNy,
      reason: mapped.reason,
      freshness: integration?.freshness ?? input.freshness,
      candle: integration?.dataTimestamp ?? input.candleTimestampUtc,
      fingerprint: integration?.fingerprint ?? input.validation?.order_fingerprint ?? null,
      inputRef: integration?.inputFile ?? integration?.inputModule ?? name,
      outputRef: integration?.outputFile ?? integration?.outputModule ?? name,
    }));
    if (mapped.status === "BLOCK" || mapped.status === "ERROR" || mapped.status === "WAITING") {
      blockedBy = name;
    }
  }
  return stages;
}

export function candidateStatusFromStages(stages: readonly ObservationStage[]): {
  readonly status: "CANDIDATE_DETECTED" | "CANDIDATE_WAITING" | "CANDIDATE_BLOCKED" | "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION";
  readonly reason: string | null;
} {
  const pipeline = stages.filter((item) => PIPELINE_ORDER.includes(item.name));
  if (pipeline.some((item) => item.status === "WAITING")) {
    return { status: "CANDIDATE_WAITING", reason: pipeline.find((item) => item.status === "WAITING")?.reason ?? "candidate waiting" };
  }
  if (pipeline.some((item) => item.status === "BLOCK" || item.status === "ERROR" || item.status === "NOT_RUN")) {
    const failed = pipeline.find((item) => item.status === "BLOCK" || item.status === "ERROR")
      ?? pipeline.find((item) => item.status === "NOT_RUN");
    return { status: "CANDIDATE_BLOCKED", reason: failed?.reason ?? "candidate blocked" };
  }
  const gates = stages.filter((item) => !PIPELINE_ORDER.includes(item.name));
  if (pipeline.every((item) => item.status === "PASS") && gates.every((item) => item.status === "PASS")) {
    return { status: "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION", reason: null };
  }
  if (pipeline.every((item) => item.status === "PASS")) {
    const failed = gates.find((item) => item.status !== "PASS");
    return { status: "CANDIDATE_BLOCKED", reason: failed?.reason ?? "a readiness gate did not pass" };
  }
  return { status: "CANDIDATE_DETECTED", reason: "genuine scanner setup detected" };
}

function mapStatus(
  name: ObservationStageName,
  status: PaperReadinessStage["status"] | null,
  reason: string | null,
  freshness: string | null,
): { status: ObservationStageStatus; reason: string | null } {
  if (status === null) return { status: "NOT_RUN", reason: reason ?? `${name} did not run` };
  if (status === "passed") return { status: "PASS", reason };
  if (status === "skipped" || status === "no_candidate") {
    return { status: "NOT_RUN", reason: reason ?? `${name} was not run` };
  }
  if (name === "entry" && isWaiting(reason, freshness)) {
    return { status: "WAITING", reason: reason ?? "entry is waiting for a completed trigger" };
  }
  if (reason !== null && /error|unavailable|failed|corrupt|rate_limited/i.test(reason) && !/blocked|not triggered|skipped|waiting/i.test(reason)) {
    return { status: "ERROR", reason };
  }
  return { status: "BLOCK", reason: reason ?? `${name} blocked` };
}

function isWaiting(reason: string | null, freshness: string | null): boolean {
  if (freshness === "WAITING" || freshness === "RANGE_FORMING" || freshness === "NOT_OPEN") return true;
  if (reason === null) return false;
  return /waiting|not triggered|RANGE_FORMING|NOT_OPEN|still forming|under the range|under the level/i.test(reason);
}

function stage(input: {
  readonly name: ObservationStageName;
  readonly status: ObservationStageStatus;
  readonly executedUtc: string;
  readonly executedNy: string;
  readonly reason: string | null;
  readonly freshness: string | null;
  readonly candle: string | null;
  readonly fingerprint: string | null;
  readonly inputRef: string | null;
  readonly outputRef: string | null;
}): ObservationStage {
  return {
    name: input.name,
    status: input.status,
    executed_at_utc: input.executedUtc,
    executed_at_ny: input.executedNy,
    input_ref: input.inputRef,
    output_ref: input.outputRef,
    fingerprint: input.fingerprint,
    reason: input.reason,
    freshness: input.freshness,
    candle_timestamp_utc: input.candle,
  };
}
