import { readFileSync, writeFileSync } from "node:fs";

const summary = JSON.parse(readFileSync("E:/Tradexa-main/output/phase34-summary.json", "utf8")) as {
  currentEvaluations: Array<{
    symbol: string;
    setupType: string;
    rejectionReason: string | null;
    setupScore: number | null;
    invalidationLevel: number | null;
  }>;
  detections: Array<{
    symbol: string;
    setupType: string;
    detectionTimestampUtc: string;
    setupScore: number | null;
    invalidationLevel: number | null;
    continuationMissing: boolean;
    outcome: string;
  }>;
  continuationMissing: Array<{ symbol: string; setupType: string }>;
};

const current = [
  "| Symbol | Strategy | Rejection | Score | Invalidation |",
  "| --- | --- | --- | ---: | ---: |",
  ...summary.currentEvaluations.map((item) =>
    `| ${item.symbol} | ${item.setupType} | ${item.rejectionReason ?? "none"} | ${item.setupScore ?? "n/a"} | ${item.invalidationLevel ?? "n/a"} |`,
  ),
].join("\n");

const replay = [
  "| Symbol | Strategy | Detection timestamp | Score | Invalidation | Continuation missing | Outcome |",
  "| --- | --- | --- | ---: | ---: | --- | --- |",
  ...summary.detections.map((item) =>
    `| ${item.symbol} | ${item.setupType} | ${item.detectionTimestampUtc} | ${item.setupScore ?? "n/a"} | ${item.invalidationLevel ?? "n/a"} | ${item.continuationMissing ? "yes" : "no"} | ${item.outcome} |`,
  ),
].join("\n");

const continuationByStrategy = summary.continuationMissing.reduce<Record<string, number>>((acc, item) => {
  acc[item.setupType] = (acc[item.setupType] ?? 0) + 1;
  return acc;
}, {});

writeFileSync("E:/Tradexa-main/output/phase34-tables.md", `# Current scan\n\n${current}\n\n# Replay\n\n${replay}\n\ncontinuationByStrategy ${JSON.stringify(continuationByStrategy)}\n`);
console.log(JSON.stringify({ currentRows: summary.currentEvaluations.length, replayRows: summary.detections.length, continuationByStrategy }, null, 2));
