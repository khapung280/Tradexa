import { scanPracticeDirectory } from "../src/oanda/multiPairScan.js";
import { durationMs } from "../src/oanda/candles.js";
import { oandaCandleOpenIsClosed } from "../src/oanda/session.js";

const nowMs = Date.now();
const scan = scanPracticeDirectory(process.cwd(), nowMs);
console.log(`scannedAtUtc: ${new Date(nowMs).toISOString()}`);
console.log(`scannedAtNepal: ${nepal(nowMs)}`);
console.log("ordersEnabled: false");
console.log("signalEligible: false");
console.log("This scan does not submit an order.");
for (const row of scan) {
  console.log([
    row.instrument,
    `availability=${row.availability}`,
    `confirmed=${row.confirmed}`,
    `reason=${row.confirmedReason}`,
    `early=${row.early}`,
    `h1=${row.h1LatestOpen ?? "none"}`,
    `h4=${row.h4LatestOpen ?? "none"}`,
    `nextH1Close=${nextClose(row.h1LatestOpen, "H1")}`,
    `nextH4Close=${nextClose(row.h4LatestOpen, "H4")}`,
  ].join(" "));
}

function nextClose(latestOpen: string | null, timeframe: "H1" | "H4"): string {
  if (latestOpen === null) return "none";
  const duration = durationMs(timeframe);
  let open = Date.parse(latestOpen) + duration;
  const missed: number[] = [];
  let upcoming: number | null = null;
  for (let step = 0; step < 24 * 7; step += 1) {
    if (!oandaCandleOpenIsClosed(open)) {
      const close = open + duration;
      if (close <= nowMs) missed.push(close);
      else {
        upcoming = close;
        break;
      }
    }
    open += duration;
  }
  const missedText = missed.length === 0 ? "none" : missed.map((close) => new Date(close).toISOString()).join(",");
  const upcomingText = upcoming === null ? "none" : `${new Date(upcoming).toISOString()} Nepal ${nepal(upcoming)}`;
  return `closedNotStored=${missedText} next=${upcomingText}`;
}

function nepal(timeMs: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kathmandu",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(new Date(timeMs));
}
