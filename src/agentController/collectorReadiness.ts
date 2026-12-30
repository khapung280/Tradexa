import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { activeDemoSeries, readDemoCandleStore } from "../jforex/demoCandleStore.js";
import { MINIMUM_BARS } from "../jforex/liveCandles.js";
import { isBrokerAccountStatusRejection } from "../jforex/startupEvidence.js";

export type CollectorReadiness = {
  storeStatus: string;
  h1Accepted: number | null;
  h4Accepted: number | null;
  h1EpochId: string | null;
  h4EpochId: string | null;
  warmupRequired: number;
  holdPresent: boolean;
  recoveryLockPresent: boolean;
  error823Recorded: boolean;
  recordedRunId: string | null;
  recordedStartupCategory: string | null;
  recordedObservedCode: string | null;
  ordersEnabled: false;
  collectorStartAuthorized: false;
  nextAction: string;
};

const NEXT_ACTION = "Confirm the Dukascopy DEMO account with the provider and resolve Error 823. Then request a separate explicit approval before any collector start. This report does not start the collector.";

export function readCollectorReadiness(input: { storePath: string; holdPath: string; collectionDir: string }): CollectorReadiness {
  const holdPresent = existsSync(input.holdPath);
  const recoveryLockPresent = lockPresent(input.collectionDir);
  const account = latestAccountRejection(input.collectionDir);
  const base = {
    warmupRequired: MINIMUM_BARS,
    holdPresent,
    recoveryLockPresent,
    error823Recorded: account !== null,
    recordedRunId: account?.runId ?? null,
    recordedStartupCategory: account?.startupCategory ?? null,
    recordedObservedCode: account?.observedCode ?? null,
    ordersEnabled: false as const,
    collectorStartAuthorized: false as const,
    nextAction: NEXT_ACTION,
  };
  const store = readDemoCandleStore(input.storePath);
  if (store.status !== "ok") {
    return { ...base, storeStatus: store.status === "corrupt" ? store.reason : store.status, h1Accepted: null, h4Accepted: null, h1EpochId: null, h4EpochId: null };
  }
  const fingerprints = [...new Set(store.records.map((record) => record.accountFingerprint))];
  const fingerprint = fingerprints[0];
  if (fingerprint === undefined || fingerprints.length !== 1) {
    return { ...base, storeStatus: fingerprints.length === 0 ? "empty" : "mixed_fingerprint", h1Accepted: null, h4Accepted: null, h1EpochId: null, h4EpochId: null };
  }
  const series = activeDemoSeries(store.records, fingerprint);
  if (series.status !== "ok") {
    return { ...base, storeStatus: series.status === "corrupt" ? series.reason : series.status, h1Accepted: null, h4Accepted: null, h1EpochId: null, h4EpochId: null };
  }
  return {
    ...base,
    storeStatus: "ok",
    h1Accepted: series.hourly.length,
    h4Accepted: series.fourHour.length,
    h1EpochId: series.hourlyEpochId,
    h4EpochId: series.fourHourEpochId,
  };
}

function lockPresent(dir: string): boolean {
  if (!existsSync(dir)) return false;
  return readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isFile() && entry.name.startsWith("recovery.lock"));
}

function latestAccountRejection(dir: string): { runId: string; startupCategory: string | null; observedCode: string | null } | null {
  if (!existsSync(dir)) return null;
  let selected: { at: string; runId: string; startupCategory: string | null; observedCode: string | null } | null = null;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const path = join(dir, entry.name, "exit.json");
    if (!existsSync(path)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object") continue;
    const record = parsed as { at?: unknown; runId?: unknown; startupCategory?: unknown; observedCode?: unknown; exceptionMessage?: unknown; ordersEnabled?: unknown };
    if (!isBrokerAccountStatusRejection(typeof record.exceptionMessage === "string" ? record.exceptionMessage : null)) continue;
    if (record.ordersEnabled !== false) continue;
    const at = typeof record.at === "string" ? record.at : "";
    if (selected !== null && at <= selected.at) continue;
    selected = {
      at,
      runId: typeof record.runId === "string" ? record.runId : entry.name,
      startupCategory: typeof record.startupCategory === "string" ? record.startupCategory : null,
      observedCode: typeof record.observedCode === "string" ? record.observedCode : null,
    };
  }
  if (selected === null) return null;
  return { runId: selected.runId, startupCategory: selected.startupCategory, observedCode: selected.observedCode };
}

if (process.argv.includes("--print")) {
  const cwd = process.cwd();
  const readiness = readCollectorReadiness({
    storePath: join(cwd, "output", "demo-signal-candles", "eurusd-bid.jsonl"),
    holdPath: join(cwd, "output", "demo-collection", "supervisor.hold.json"),
    collectionDir: join(cwd, "output", "demo-collection"),
  });
  console.log(JSON.stringify(readiness));
}
