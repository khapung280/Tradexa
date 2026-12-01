import { isAccountFingerprint } from "./manualPreviewCapture.js";
import {
  readDemoCandleStore,
  readDemoRejections,
  type DemoCandleRecord,
} from "./demoCandleStore.js";
import { activeDemoSeries } from "./demoCandleStore.js";
import {
  evaluateClosedCandleStrategies,
  MINIMUM_BARS,
  type CandleSeriesStatus,
  type StrategyVerdict,
} from "./liveCandles.js";

/**
 * Read-only view of the DEMO callback store.
 * Historical CSV, fixtures, and caller-supplied verdicts are not inputs.
 * A candidate exists only when evaluateClosedCandleStrategies returns one.
 */
export const DEMO_SIGNAL_PANEL_STATES = [
  "DEMO_NOT_CONNECTED",
  "COLLECTING_WARMUP",
  "INSUFFICIENT_DATA",
  "DATA_GAP",
  "WAITING_FOR_COMPLETED_CANDLE",
  "NO_VALID_SIGNAL",
  "BUY_CANDIDATE",
  "SELL_CANDIDATE",
  "SIGNAL_STALE",
  "PROVENANCE_REJECTED",
] as const;

export type DemoSignalPanelState = (typeof DEMO_SIGNAL_PANEL_STATES)[number];

export const DEFAULT_DEMO_CANDLE_STORE_PATH = "output/demo-signal-candles/eurusd-bid.jsonl";

const HOUR_MS = 3_600_000;
const FOUR_HOUR_MS = 14_400_000;

export type DemoSignalCandidate = {
  direction: "BUY" | "SELL";
  instrument: "EURUSD";
  timeframeContext: "H1_H4";
  h1OpenUtc: string;
  h1CloseUtc: string;
  h4OpenUtc: string;
  h4CloseUtc: string;
  h1: { open: number; high: number; low: number; close: number };
  h4: { open: number; high: number; low: number; close: number };
  h1Decisions: { id: string; decision: string }[];
  h4Decisions: { id: string; decision: string }[];
  consensus: "BUY CANDIDATE" | "SELL CANDIDATE";
  provenance: { environment: "DEMO"; offerSide: "BID"; h1Origin: "on_bar"; h4Origin: "bar_feed" };
  accountFingerprintMasked: string;
  signalEventUtc: string;
  evidenceReference: string;
};

export type DemoSignalPanel = {
  panelState: DemoSignalPanelState;
  detail: string;
  environmentVerified: boolean;
  accountFingerprintMasked: string | null;
  storedRecords: number;
  h1AcceptedCount: number;
  h4AcceptedCount: number;
  h1LatestOpenUtc: string | null;
  h4LatestOpenUtc: string | null;
  h1EpochId: string | null;
  h4EpochId: string | null;
  continuityStatus: string;
  lastRejected: { timeframe: "H1" | "H4" | null; timeMs: number | null; reason: string } | null;
  rejectionLog: "missing" | "ok" | "corrupt";
  lastAcceptedAtUtc: string | null;
  warmupEligible: boolean;
  hourlyStatus: CandleSeriesStatus | null;
  fourHourStatus: CandleSeriesStatus | null;
  consensus: StrategyVerdict | null;
  candidate: DemoSignalCandidate | null;
  ordersEnabled: false;
  orderAuthorized: false;
  executionAvailable: false;
  manualDemoExecutionEnabled: false;
  liveTradingEnabled: false;
  historicalCandlesUsed: false;
  orderSubmission: "NO ORDER SUBMISSION";
};

const LOCKED = {
  ordersEnabled: false,
  orderAuthorized: false,
  executionAvailable: false,
  manualDemoExecutionEnabled: false,
  liveTradingEnabled: false,
  historicalCandlesUsed: false,
  orderSubmission: "NO ORDER SUBMISSION",
} as const;

export function maskAccountFingerprint(fingerprint: string): string {
  return `${fingerprint.slice(0, 6)}…${fingerprint.slice(-4)}`;
}

export function readDemoSignalPanel(storePath: string, nowMs: number): DemoSignalPanel {
  const rejection = rejectionView(storePath);
  const read = readDemoCandleStore(storePath);
  if (read.status === "missing") {
    return panel("DEMO_NOT_CONNECTED", "store_missing", rejection, blankSeries());
  }
  if (read.status === "corrupt") {
    return panel("PROVENANCE_REJECTED", read.reason, rejection, blankSeries());
  }
  if (read.records.length === 0) {
    return panel("DEMO_NOT_CONNECTED", "no_demo_candles", rejection, blankSeries());
  }
  const fingerprints = uniqueFingerprints(read.records);
  const fingerprint = fingerprints[0];
  if (fingerprints.length !== 1 || fingerprint === undefined || !isAccountFingerprint(fingerprint)) {
    return panel("PROVENANCE_REJECTED", "multiple_account_fingerprints", rejection, {
      ...blankSeries(),
      storedRecords: read.records.length,
      environmentVerified: true,
      lastAcceptedAtUtc: utc(latestAcceptedAt(read.records)),
    });
  }
  const series = activeDemoSeries(read.records, fingerprint);
  if (series.status !== "ok") {
    return panel("PROVENANCE_REJECTED", series.status === "corrupt" ? series.reason : "fingerprint_rejected", rejection, blankSeries());
  }
  const h1 = periodMeta(read.records, fingerprint, "H1");
  const h4 = periodMeta(read.records, fingerprint, "H4");
  const evaluated = evaluateClosedCandleStrategies({ hourly: series.hourly, fourHour: series.fourHour, nowMs });
  const restarted = h1.restarted || h4.restarted;
  const state = chooseState({
    hourlyStatus: evaluated.hourlyStatus,
    fourHourStatus: evaluated.fourHourStatus,
    verdict: evaluated.verdict,
    h1: series.hourly.length,
    h4: series.fourHour.length,
    restarted,
  });
  const latestH1 = series.hourly[series.hourly.length - 1];
  const latestH4 = series.fourHour[series.fourHour.length - 1];
  const masked = maskAccountFingerprint(fingerprint);
  const candidate = candidateFrom(state, evaluated.verdict, evaluated.decisions, latestH1, latestH4, series.hourlyEpochId, series.fourHourEpochId, masked);
  return panel(state, `${evaluated.hourlyStatus}/${evaluated.fourHourStatus}`, rejection, {
    environmentVerified: true,
    accountFingerprintMasked: masked,
    storedRecords: read.records.length,
    h1AcceptedCount: series.hourly.length,
    h4AcceptedCount: series.fourHour.length,
    h1LatestOpenUtc: utc(latestH1?.timeMs ?? null),
    h4LatestOpenUtc: utc(latestH4?.timeMs ?? null),
    h1EpochId: series.hourlyEpochId,
    h4EpochId: series.fourHourEpochId,
    continuityStatus: continuityText(h1.continuity, h4.continuity, restarted),
    lastAcceptedAtUtc: utc(latestAcceptedAt(read.records.filter((record) => record.accountFingerprint === fingerprint))),
    warmupEligible: series.hourly.length >= MINIMUM_BARS && series.fourHour.length >= MINIMUM_BARS,
    hourlyStatus: evaluated.hourlyStatus,
    fourHourStatus: evaluated.fourHourStatus,
    consensus: evaluated.verdict,
    candidate,
  });
}

function chooseState(input: {
  hourlyStatus: CandleSeriesStatus;
  fourHourStatus: CandleSeriesStatus;
  verdict: StrategyVerdict;
  h1: number;
  h4: number;
  restarted: boolean;
}): DemoSignalPanelState {
  if (input.hourlyStatus === "wrong_provenance" || input.fourHourStatus === "wrong_provenance") {
    return "PROVENANCE_REJECTED";
  }
  if (
    input.hourlyStatus === "forming_bar"
    || input.fourHourStatus === "forming_bar"
    || input.hourlyStatus === "future_timestamp"
    || input.fourHourStatus === "future_timestamp"
  ) {
    return "WAITING_FOR_COMPLETED_CANDLE";
  }
  if (input.hourlyStatus === "stale" || input.fourHourStatus === "stale") {
    return "SIGNAL_STALE";
  }
  if (
    input.hourlyStatus === "excessive_gap"
    || input.fourHourStatus === "excessive_gap"
    || (input.restarted && (input.h1 < MINIMUM_BARS || input.h4 < MINIMUM_BARS))
  ) {
    return "DATA_GAP";
  }
  if (input.hourlyStatus === "valid" && input.fourHourStatus === "valid") {
    if (input.verdict === "BUY CANDIDATE") {
      return "BUY_CANDIDATE";
    }
    if (input.verdict === "SELL CANDIDATE") {
      return "SELL_CANDIDATE";
    }
    return "NO_VALID_SIGNAL";
  }
  if (input.h1 > 0 && input.h4 > 0 && input.h1 < MINIMUM_BARS && input.h4 < MINIMUM_BARS) {
    return "COLLECTING_WARMUP";
  }
  return "INSUFFICIENT_DATA";
}

function candidateFrom(
  state: DemoSignalPanelState,
  verdict: StrategyVerdict,
  decisions: readonly { timeframe: "H1" | "H4"; id: string; decision: string }[],
  hourly: { timeMs: number; open: number; high: number; low: number; close: number } | undefined,
  fourHour: { timeMs: number; open: number; high: number; low: number; close: number } | undefined,
  hourlyEpochId: string | null,
  fourHourEpochId: string | null,
  masked: string,
): DemoSignalCandidate | null {
  if (state !== "BUY_CANDIDATE" && state !== "SELL_CANDIDATE") {
    return null;
  }
  if ((verdict !== "BUY CANDIDATE" && verdict !== "SELL CANDIDATE") || hourly === undefined || fourHour === undefined || hourlyEpochId === null || fourHourEpochId === null) {
    return null;
  }
  const h1Close = hourly.timeMs + HOUR_MS;
  const h4Close = fourHour.timeMs + FOUR_HOUR_MS;
  return {
    direction: verdict === "BUY CANDIDATE" ? "BUY" : "SELL",
    instrument: "EURUSD",
    timeframeContext: "H1_H4",
    h1OpenUtc: utc(hourly.timeMs) ?? "",
    h1CloseUtc: utc(h1Close) ?? "",
    h4OpenUtc: utc(fourHour.timeMs) ?? "",
    h4CloseUtc: utc(h4Close) ?? "",
    h1: { open: hourly.open, high: hourly.high, low: hourly.low, close: hourly.close },
    h4: { open: fourHour.open, high: fourHour.high, low: fourHour.low, close: fourHour.close },
    h1Decisions: decisions.filter((item) => item.timeframe === "H1").map((item) => ({ id: item.id, decision: item.decision })),
    h4Decisions: decisions.filter((item) => item.timeframe === "H4").map((item) => ({ id: item.id, decision: item.decision })),
    consensus: verdict,
    provenance: { environment: "DEMO", offerSide: "BID", h1Origin: "on_bar", h4Origin: "bar_feed" },
    accountFingerprintMasked: masked,
    signalEventUtc: utc(Math.max(h1Close, h4Close)) ?? "",
    evidenceReference: `H1:${hourlyEpochId}:${hourly.timeMs};H4:${fourHourEpochId}:${fourHour.timeMs}`,
  };
}

type SeriesFields = Pick<
  DemoSignalPanel,
  | "environmentVerified"
  | "accountFingerprintMasked"
  | "storedRecords"
  | "h1AcceptedCount"
  | "h4AcceptedCount"
  | "h1LatestOpenUtc"
  | "h4LatestOpenUtc"
  | "h1EpochId"
  | "h4EpochId"
  | "continuityStatus"
  | "lastAcceptedAtUtc"
  | "warmupEligible"
  | "hourlyStatus"
  | "fourHourStatus"
  | "consensus"
  | "candidate"
>;

function blankSeries(): SeriesFields {
  return {
    environmentVerified: false,
    accountFingerprintMasked: null,
    storedRecords: 0,
    h1AcceptedCount: 0,
    h4AcceptedCount: 0,
    h1LatestOpenUtc: null,
    h4LatestOpenUtc: null,
    h1EpochId: null,
    h4EpochId: null,
    continuityStatus: "none",
    lastAcceptedAtUtc: null,
    warmupEligible: false,
    hourlyStatus: null,
    fourHourStatus: null,
    consensus: null,
    candidate: null,
  };
}

function panel(
  panelState: DemoSignalPanelState,
  detail: string,
  rejection: { log: "missing" | "ok" | "corrupt"; last: DemoSignalPanel["lastRejected"] },
  series: SeriesFields,
): DemoSignalPanel {
  return {
    panelState,
    detail,
    ...series,
    lastRejected: rejection.last,
    rejectionLog: rejection.log,
    ...LOCKED,
  };
}

function rejectionView(storePath: string): { log: "missing" | "ok" | "corrupt"; last: DemoSignalPanel["lastRejected"] } {
  const read = readDemoRejections(storePath);
  if (read.status === "missing") {
    return { log: "missing", last: null };
  }
  if (read.status === "corrupt") {
    return { log: "corrupt", last: null };
  }
  const last = read.records[read.records.length - 1];
  if (last === undefined) {
    return { log: "ok", last: null };
  }
  return { log: "ok", last: { timeframe: last.timeframe, timeMs: last.timeMs, reason: last.reason } };
}

function uniqueFingerprints(records: readonly DemoCandleRecord[]): string[] {
  const seen: string[] = [];
  for (const record of records) {
    if (!seen.includes(record.accountFingerprint)) {
      seen.push(record.accountFingerprint);
    }
  }
  return seen;
}

function periodMeta(records: readonly DemoCandleRecord[], fingerprint: string, period: "H1" | "H4"): { continuity: string; restarted: boolean } {
  const mine = records.filter((record) => record.accountFingerprint === fingerprint && record.period === period);
  const epochs = new Set(mine.map((record) => record.epochId));
  const latest = mine[mine.length - 1];
  return { continuity: latest?.continuity ?? "none", restarted: epochs.size > 1 };
}

function continuityText(hourly: string, fourHour: string, restarted: boolean): string {
  const base = `H1 ${hourly}; H4 ${fourHour}`;
  return restarted ? `${base}; restarted_after_gap` : base;
}

function latestAcceptedAt(records: readonly DemoCandleRecord[]): number | null {
  let latest: number | null = null;
  for (const record of records) {
    if (latest === null || record.acceptedAtMs > latest) {
      latest = record.acceptedAtMs;
    }
  }
  return latest;
}

function utc(timeMs: number | null): string | null {
  if (timeMs === null || !Number.isFinite(timeMs)) {
    return null;
  }
  return new Date(timeMs).toISOString();
}
