import { readFileSync } from "node:fs";

type Horizon = {
  horizon: number;
  complete: number;
  incomplete: number;
  followThrough: number;
  recaptured: number;
  medianForwardCloseReturnPct: number | null;
  medianMfePct: number | null;
  medianMaePct: number | null;
};

type Summary = {
  symbol: string;
  sessionsEvaluated: number;
  sessionsSkipped: number;
  skipReasons: Record<string, number>;
  triggers: number;
  horizons: Horizon[];
};

const audit = JSON.parse(readFileSync("output/phase40-walk-forward.json", "utf8")) as {
  quality: Record<string, {
    completeSessions: number;
    incompleteSessions: number;
    missingBars: number;
    duplicates: number;
    outOfOrder: number;
    incompleteSessionDates: string[];
  }>;
  exclusions: Record<string, { incompleteSessions: string[]; skippedLevel: Array<{ date: string; reason: string }> }>;
  primary: { orb: Summary[]; level: Summary[] };
  splits: Array<{
    split: string;
    startDate: string;
    endDate: string;
    officialSessions: number;
    orb: Summary[];
    level: Summary[];
  }>;
  walkForward: Array<{
    index: number;
    startDate: string;
    endDate: string;
    officialSessions: number;
    orb: Summary[];
    level: Summary[];
  }>;
};

function h(summary: Summary, horizon: number): Horizon {
  const found = summary.horizons.find((item) => item.horizon === horizon);
  if (found === undefined) throw new Error("missing horizon");
  return found;
}

function line(label: string, summary: Summary) {
  const one = h(summary, 1);
  const ten = h(summary, 10);
  console.log([
    label,
    summary.symbol,
    `sessions=${summary.sessionsEvaluated}`,
    `skipped=${summary.sessionsSkipped}`,
    `triggers=${summary.triggers}`,
    `ft1=${one.followThrough}/${one.complete}`,
    `ft10=${ten.followThrough}/${ten.complete}`,
    `rec10=${ten.recaptured}/${ten.complete}`,
    `inc10=${ten.incomplete}`,
    `medRet10=${ten.medianForwardCloseReturnPct}`,
    `medMfe10=${ten.medianMfePct}`,
    `medMae10=${ten.medianMaePct}`,
    `skip=${JSON.stringify(summary.skipReasons)}`,
  ].join(" | "));
}

console.log("QUALITY");
for (const [symbol, item] of Object.entries(audit.quality)) {
  console.log(JSON.stringify({ symbol, ...item, incompleteSessionDates: item.incompleteSessionDates }));
}

console.log("EXCLUSIONS");
for (const [symbol, item] of Object.entries(audit.exclusions)) {
  const reasons: Record<string, number> = {};
  for (const skip of item.skippedLevel) reasons[skip.reason] = (reasons[skip.reason] ?? 0) + 1;
  console.log(JSON.stringify({ symbol, incomplete: item.incompleteSessions, skippedLevel: item.skippedLevel, reasons }));
}

console.log("PRIMARY");
for (const summary of audit.primary.orb) line("ORB", summary);
for (const summary of audit.primary.level) line("LEVEL", summary);

console.log("SPLITS");
for (const split of audit.splits) {
  console.log(`SPLIT ${split.split} ${split.startDate} ${split.endDate} official=${split.officialSessions}`);
  for (const summary of split.orb) line(`ORB ${split.split}`, summary);
  for (const summary of split.level) line(`LEVEL ${split.split}`, summary);
  for (const setup of ["orb", "level"] as const) {
    const summary = (setup === "orb" ? split.orb : split.level).find((item) => item.symbol === "ALL");
    if (summary === undefined) continue;
    for (const horizon of summary.horizons) {
      console.log([
        `${setup.toUpperCase()} ${split.split} H${horizon.horizon}`,
        `ft=${horizon.followThrough}/${horizon.complete}`,
        `rec=${horizon.recaptured}/${horizon.complete}`,
        `inc=${horizon.incomplete}`,
        `medRet=${horizon.medianForwardCloseReturnPct}`,
        `medMfe=${horizon.medianMfePct}`,
        `medMae=${horizon.medianMaePct}`,
      ].join(" | "));
    }
  }
}

console.log("WALK FORWARD ALL");
for (const window of audit.walkForward) {
  const orb = window.orb.find((item) => item.symbol === "ALL");
  const level = window.level.find((item) => item.symbol === "ALL");
  if (orb === undefined || level === undefined) continue;
  const orb10 = h(orb, 10);
  const level10 = h(level, 10);
  console.log([
    `W${window.index}`,
    `${window.startDate}..${window.endDate}`,
    `orbTrig=${orb.triggers}`,
    `orbFt10=${orb10.followThrough}/${orb10.complete}`,
    `orbMed10=${orb10.medianForwardCloseReturnPct}`,
    `lvlTrig=${level.triggers}`,
    `lvlFt10=${level10.followThrough}/${level10.complete}`,
    `lvlMed10=${level10.medianForwardCloseReturnPct}`,
  ].join(" | "));
}
