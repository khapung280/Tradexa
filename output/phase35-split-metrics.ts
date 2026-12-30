import { readFileSync, writeFileSync } from "node:fs";

const report = JSON.parse(readFileSync("E:/Tradexa-main/output/phase35-research.json", "utf8")) as {
  quality: Array<{
    symbol: string;
    missingSessions: string[];
    extraSessions: string[];
    sessionHoursUtc: string[];
    firstTimestampUtc: string | null;
    latestTimestampUtc: string | null;
    relativeVolumeMedian: number | null;
    relativeVolumeP90: number | null;
    latestRelativeVolume: number | null;
    latestCloseAboveResistance: boolean | null;
  }>;
};

const missing = [...new Set(report.quality.flatMap((item) => item.missingSessions))];
const extra = [...new Set(report.quality.flatMap((item) => item.extraSessions))];
const hours = [...new Set(report.quality.flatMap((item) => item.sessionHoursUtc))];
console.log(JSON.stringify({
  missing,
  extra,
  hours,
  first: report.quality[0]?.firstTimestampUtc,
  latest: report.quality[0]?.latestTimestampUtc,
  medians: report.quality.map((item) => ({
    symbol: item.symbol,
    median: item.relativeVolumeMedian,
    p90: item.relativeVolumeP90,
    latest: item.latestRelativeVolume,
    closeAbove: item.latestCloseAboveResistance,
  })),
}, null, 2));
writeFileSync("E:/Tradexa-main/output/phase35-quality-brief.json", `${JSON.stringify({ missing, extra, hours }, null, 2)}\n`);
