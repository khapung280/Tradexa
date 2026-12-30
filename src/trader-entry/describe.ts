import { INTERVAL_SECONDS, type TraderEntryResult } from "./types.js";

const LABEL: Record<string, string> = {
  triggered: "TRIGGERED",
  waiting: "WAITING",
  expired: "EXPIRED",
  "no-data": "NO DATA",
};

const PHASE_LABEL: Record<string, string> = {
  "pre-open": "NOT OPEN YET",
  forming: "RANGE FORMING",
  closed: "MARKET CLOSED",
};

export function describeTraderEntry(result: TraderEntryResult): string[] {
  const bars = result.interval === "5m" ? "5-minute" : "1-minute";
  const setupName = result.setup === "orb"
    ? `opening-range breakout (${result.orMinutes}-minute range)`
    : result.level === null ? "close above a level" : `close above $${result.level.toFixed(2)}`;
  const provider = result.unofficial
    ? `${result.source}, unofficial, can lag`
    : `${result.source} ${result.feed}`;
  const lines = [
    `${result.symbol}  ${result.now} ET  ${setupName} on ${bars} bars (${provider})`,
  ];
  if (result.openingRange !== null) {
    lines.push(
      `Opening range: high $${result.openingRange.high.toFixed(2)}, low $${result.openingRange.low.toFixed(2)} (${result.openingRange.bars} of ${result.openingRange.of} bars${result.openingRange.complete ? "" : ", still forming"}).`,
    );
  }
  if (result.trigger !== null) {
    const volume = result.minVolumeX !== null && result.trigger.volumeX !== null
      ? `, ${result.trigger.volumeX.toFixed(2)}x the range's volume`
      : "";
    lines.push(
      `TRIGGERED ${result.trigger.time} at $${result.trigger.price.toFixed(2)}: the ${result.trigger.barStart} bar (bar ${result.trigger.barIndex}) closed above ${result.setup === "orb" ? "the range high" : "the level"} $${(result.level ?? 0).toFixed(2)} (${result.trigger.pctOver >= 0 ? "+" : ""}${result.trigger.pctOver.toFixed(2)}%${volume}).`,
    );
    const step = INTERVAL_SECONDS[result.interval] / 60;
    if ((result.minutesSince ?? 0) > step && result.last !== null) {
      lines.push(`That was ${result.minutesSince} minutes ago; the last close is $${result.last.close.toFixed(2)} (${result.last.barStart} bar). A late entry is a different trade.`);
    }
    if (result.dataNote !== null) lines.push(`${result.dataNote}.`);
    lines.push(result.trigger.late ? "Nothing was placed." : "This is a research entry time, if the setup is taken. Nothing was placed.");
  } else {
    const label = PHASE_LABEL[result.phase] ?? LABEL[result.status] ?? result.displayStatus;
    lines.push(`${label}  ${result.reason}.`);
    if (result.lagNote !== null && result.status === "waiting") lines.push(`${result.lagNote}.`);
    else if (result.forming !== null && result.status === "waiting" && (result.phase === "open" || result.phase === "forming")) {
      lines.push(`The ${result.forming.barStart} bar is still forming ($${result.forming.price.toFixed(2)} so far, closes ${result.forming.closes}); it does not count until it closes.`);
    }
    if (result.status === "expired") lines.push("No entry on this setup today. Nothing was placed.");
    if (result.nextOpen !== null) lines.push(`Next open: ${result.nextOpen} New York.`);
  }
  if (result.earlyClose !== null) {
    lines.push(`Early close today at 1:00 p.m. (${result.earlyClose}): no new entries after ${result.noEntriesAfter}.`);
  }
  lines.push("Long side only. No order was placed. Monitoring pauses if the computer or dashboard process stops.");
  return lines;
}
