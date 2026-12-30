import { readFileSync, writeFileSync } from "node:fs";

const report = JSON.parse(readFileSync("E:/Tradexa-main/output/phase34-detection-validation.json", "utf8")) as {
  scan: {
    evaluations: Array<{
      symbol: string;
      exchange: string;
      setupType: string;
      rejectionReason: string | null;
      setupScore: number | null;
      invalidationLevel: number | null;
      freshness: string;
      conditionsMissing: string[];
    }>;
    issues: Array<{ symbol: string | null; code: string }>;
    freshness: string;
  };
  coverage: Array<{
    symbol: string;
    exchange: string;
    completedBars: number;
    firstTimestampUtc: string | null;
    latestTimestampUtc: string | null;
    allComplete: boolean;
    ohlcvConsistent: boolean;
    latestVolumePresent: boolean;
    source: string;
    feed: string | null;
  }>;
  replay: {
    detections: Array<{
      symbol: string;
      setupType: string;
      detectionTimestampUtc: string;
      setupScore: number | null;
      invalidationLevel: number | null;
      detectionPrice: number | null;
      conditionsMissing: string[];
      outcome: string;
      followthroughBars: number;
    }>;
    perSymbol: Array<{ symbol: string; evaluatedCloses: number; detectionCount: number }>;
  };
};

const interesting = report.scan.evaluations.filter((item) =>
  item.rejectionReason === "relative_volume_unconfirmed" || item.rejectionReason === "flag_range_invalid",
);

const continuationMissing = report.replay.detections.filter((item) =>
  (item.setupType === "bull_flag" || item.setupType === "bear_flag")
  && item.conditionsMissing.some((label) => label.includes("breaks the flag")),
);

const byStrategyOutcome: Record<string, Record<string, number>> = {};
for (const detection of report.replay.detections) {
  byStrategyOutcome[detection.setupType] ??= {};
  const bucket = byStrategyOutcome[detection.setupType]!;
  bucket[detection.outcome] = (bucket[detection.outcome] ?? 0) + 1;
}

const summary = {
  issueCounts: report.scan.issues.reduce<Record<string, number>>((acc, item) => {
    acc[item.code] = (acc[item.code] ?? 0) + 1;
    return acc;
  }, {}),
  scanFreshness: report.scan.freshness,
  evaluationFreshness: [...new Set(report.scan.evaluations.map((item) => item.freshness))],
  coverage: report.coverage,
  currentInteresting: interesting,
  currentEvaluations: report.scan.evaluations.map((item) => ({
    symbol: item.symbol,
    setupType: item.setupType,
    rejectionReason: item.rejectionReason,
    setupScore: item.setupScore,
    invalidationLevel: item.invalidationLevel,
  })),
  replayPerSymbol: report.replay.perSymbol,
  byStrategyOutcome,
  continuationMissingCount: continuationMissing.length,
  continuationMissing: continuationMissing.map((item) => ({
    symbol: item.symbol,
    setupType: item.setupType,
    detectionTimestampUtc: item.detectionTimestampUtc,
    setupScore: item.setupScore,
    outcome: item.outcome,
  })),
  detections: report.replay.detections.map((item) => ({
    symbol: item.symbol,
    setupType: item.setupType,
    detectionTimestampUtc: item.detectionTimestampUtc,
    setupScore: item.setupScore,
    invalidationLevel: item.invalidationLevel,
    continuationMissing: item.conditionsMissing.some((label) => label.includes("breaks the flag")),
    outcome: item.outcome,
    followthroughBars: item.followthroughBars,
  })),
};

writeFileSync("E:/Tradexa-main/output/phase34-summary.json", `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({
  issueCounts: summary.issueCounts,
  evaluationFreshness: summary.evaluationFreshness,
  currentInteresting: summary.currentInteresting,
  byStrategyOutcome: summary.byStrategyOutcome,
  continuationMissingCount: summary.continuationMissingCount,
  replayPerSymbol: summary.replayPerSymbol,
  detectionCount: summary.detections.length,
}, null, 2));
