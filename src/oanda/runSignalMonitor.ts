import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { mapOandaLedger } from "./closeSeries.js";
import { activeOandaSeries, OANDA_PRACTICE_LEDGER_RELATIVE_PATH, readOandaLedger } from "./ledger.js";
import { readOandaSignalReport } from "./readSignalReport.js";
import type { EarlyBarReading, EarlySignalReport } from "./earlySignal.js";
import {
  evaluateSignalSeries,
  readSeenAlert,
  type MonitorCandidate,
  type MonitorEvaluation,
} from "./signalMonitor.js";

const ledgerPath = path.resolve(OANDA_PRACTICE_LEDGER_RELATIVE_PATH);
const checkpointPath = path.resolve("output", "signal-monitor", "eurusd-last-alert.json");

/** One manual read of the stored EUR/USD ledger. It does not poll, fetch, or submit an order. */
export function runEurUsdSignalMonitor(argv: readonly string[] = process.argv.slice(2)): number {
  if (argv.length > 0) {
    console.log("BLOCKED This monitor accepts no arguments and does not submit orders.");
    return 2;
  }
  if (path.resolve(checkpointPath) === ledgerPath) {
    console.log("BLOCKED checkpoint_path");
    return 2;
  }
  let before: ReturnType<typeof statSync>;
  let bytes: Buffer;
  try {
    before = statSync(ledgerPath);
    bytes = readFileSync(ledgerPath);
  } catch {
    console.log("BLOCKED ledger_unreadable");
    return 2;
  }
  const read = readOandaLedger(ledgerPath);
  const after = statSync(ledgerPath);
  if (before.mtimeMs !== after.mtimeMs || before.size !== after.size) {
    console.log("BLOCKED ledger_changed_during_read");
    return 2;
  }
  if (read.status !== "ok") {
    console.log(`BLOCKED ledger_${read.status === "missing" ? "missing" : read.reason}`);
    return 2;
  }
  const active = activeOandaSeries(read.records);
  if (active.status !== "ok") {
    console.log(`BLOCKED series_${active.reason}`);
    return 2;
  }
  const mapped = mapOandaLedger([...active.h1, ...active.h4]);
  if (!mapped.ok) {
    console.log(`BLOCKED series_${mapped.reason}`);
    return 2;
  }
  const nowMs = Date.now();
  const seen = readCheckpoint(checkpointPath);
  const evaluation = evaluateSignalSeries({
    h1: mapped.h1.candles,
    h4: mapped.h4.candles,
    nowMs,
    seen,
  });
  if (!evaluation.ok) {
    console.log(`BLOCKED ${evaluation.reason}`);
    return 2;
  }
  const report = readOandaSignalReport(ledgerPath, nowMs, new Date(nowMs).toISOString());
  if (report.combined.finalStatus !== evaluation.officialStatus || report.combined.classifierReason !== evaluation.officialReason) {
    console.log("BLOCKED official_signal_mismatch");
    return 2;
  }
  const ended = statSync(ledgerPath);
  if (ended.mtimeMs !== before.mtimeMs || ended.size !== before.size) {
    console.log("BLOCKED ledger_changed_during_monitor");
    return 2;
  }
  console.log(formatEvaluation(evaluation, createHash("sha256").update(bytes).digest("hex"), read.records.length));
  if (evaluation.checkpoint !== null && (seen === null || seen.alertKey !== evaluation.checkpoint.alertKey || seen.alerted !== evaluation.checkpoint.alerted)) {
    try {
      mkdirSync(path.dirname(checkpointPath), { recursive: true });
      writeFileSync(checkpointPath, `${JSON.stringify({ v: 1, ...evaluation.checkpoint, observedAtUtc: new Date(nowMs).toISOString() })}\n`);
    } catch {
      console.log("checkpoint_not_saved");
    }
  }
  return 0;
}

function formatEvaluation(evaluation: Extract<MonitorEvaluation, { ok: true }>, sha256: string, records: number): string {
  const strategyEntries = evaluation.strategies
    .filter((strategy) => strategy.decision !== "NO_SIGNAL")
    .map((strategy) => `${strategy.timeframe} ${strategy.strategyId} ${strategy.decision}`)
    .join(", ") || "none";
  const advisoryEntries = advisoryText(evaluation);
  const lines = [
    evaluation.alert ? `ALERT ${evaluation.classification}` : `NO_ALERT ${evaluation.classification}`,
    `reason: ${evaluation.alertReason}`,
    "approvedTrade: false",
    "ordersEnabled: false",
    "signalEligible: false",
    `official: ${evaluation.officialStatus} ${evaluation.officialReason}`,
    `strategyEntries: ${strategyEntries}`,
    `advisoryReadings: ${advisoryEntries}`,
    ...formatEarly(evaluation.early),
    `storedH1: ${evaluation.tail.h1OpenUtc ?? "none"} close ${evaluation.tail.h1CloseUtc ?? "none"}`,
    `storedH4: ${evaluation.tail.h4OpenUtc ?? "none"} close ${evaluation.tail.h4CloseUtc ?? "none"}`,
    `unstoredCompletedH1: ${evaluation.tail.unstoredH1}`,
    `unstoredCompletedH4: ${evaluation.tail.unstoredH4}`,
    `ledgerSha256: ${sha256}`,
    `ledgerRecords: ${records}`,
  ];
  if (!evaluation.alert) return lines.join("\n");
  lines.push(`previous: ${evaluation.previousClassification ?? "none"}`);
  if (evaluation.candidates.length === 0) lines.push("candidate: none");
  for (const candidate of evaluation.candidates) lines.push(formatCandidate(candidate));
  lines.push("This alert does not authorize an order.");
  return lines.join("\n");
}

function formatEarly(early: EarlySignalReport): string[] {
  const lines = [
    `EARLY_SIGNAL: ${early.label}`,
    "earlyAdvisory: true",
    "earlyApprovedTrade: false",
    "earlyConfirmed: false",
    `earlyDisagreement: ${early.disagreement}`,
  ];
  lines.push(formatEarlyBar("H1", early.h1));
  lines.push(formatEarlyBar("H4", early.h4));
  lines.push(`earlyHistory: ${historyLine("H1", early.history.h1)} ; ${historyLine("H4", early.history.h4)}`);
  lines.push(early.history.spreadAssumption);
  return lines;
}

function formatEarlyBar(timeframe: "H1" | "H4", reading: EarlyBarReading): string {
  const lines = [
    `${timeframe} early: ${reading.label}`,
    `${timeframe} timestamp: ${reading.timestamp || "none"}`,
    `${timeframe} direction: ${reading.direction ?? "none"}`,
    `${timeframe} entry: ${reading.entryReference ?? "none"}`,
    `${timeframe} invalidation: ${reading.invalidation ?? "none"}`,
    `${timeframe} invalidationNote: ${reading.invalidationNote}`,
    `${timeframe} atrStopReference: ${reading.atrStopReference ?? "none"}`,
    `${timeframe} supporting: ${reading.supporting.join("; ") || "none"}`,
    `${timeframe} conflicting: ${reading.conflicting.join("; ") || "none"}`,
  ];
  return lines.join("\n");
}

function historyLine(timeframe: "H1" | "H4", history: EarlySignalReport["history"]["h1"]): string {
  const sample = history.spreads["1.4"];
  const out = sample?.outOfSample;
  const inside = sample?.inSample;
  return `${timeframe} 1.4pip inSample trades ${inside?.trades ?? 0} expectancy ${inside?.expectancy ?? "none"} drawdown ${inside?.maxDrawdownR ?? "none"}; outOfSample trades ${out?.trades ?? 0} expectancy ${out?.expectancy ?? "none"} drawdown ${out?.maxDrawdownR ?? "none"}; insufficient ${history.insufficientOutOfSample}`;
}

function advisoryText(evaluation: Extract<MonitorEvaluation, { ok: true }>): string {
  const hits: string[] = [];
  for (const [timeframe, latest] of [["H1", evaluation.advisory.h1], ["H4", evaluation.advisory.h4]] as const) {
    if (latest === null) continue;
    for (const [method, reading] of Object.entries(latest.readings)) {
      if (reading === "NO_TRADE") continue;
      hits.push(`${timeframe} ${method} ${reading === "buy" ? "BUY" : "SELL"}`);
    }
  }
  return hits.join(", ") || "none";
}

function formatCandidate(candidate: MonitorCandidate): string {
  return [
    `candidate: ${candidate.classification} ${candidate.direction} ${candidate.timeframe} ${candidate.timestamp} ${candidate.source}`,
    `entry: ${candidate.entryReference}`,
    `invalidation: ${candidate.invalidation ?? "none"}`,
    `invalidationNote: ${candidate.invalidationNote}`,
    `atrStopReference: ${candidate.atrStopReference ?? "none"}`,
    `supporting: ${candidate.supporting.join("; ") || "none"}`,
    `conflicting: ${candidate.conflicting.join("; ") || "none"}`,
    "approvedTrade: false",
  ].join("\n");
}

function readCheckpoint(file: string): ReturnType<typeof readSeenAlert> {
  try {
    return readSeenAlert(JSON.parse(readFileSync(file, "utf8")) as unknown);
  } catch {
    return null;
  }
}
