import { config as loadDotenv } from "dotenv";
import { writeFileSync } from "node:fs";
import { newYorkParts } from "../src/stocks/data/time.ts";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";
import { DEFAULT_TRADER_SCANNER_RULES } from "../src/trader-scanner/config.ts";
import { createAlpacaFetchTransport, traderScannerAlpacaUrlAllowed } from "../src/trader-scanner/provider/alpaca.ts";
import { completedDailyCandles, normalizeAlpacaDailyBars, readAlpacaBarsBySymbol } from "../src/trader-scanner/provider/normalize.ts";
import { replayTraderScannerHistory } from "../src/trader-scanner/replay.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";
import type { TraderScannerCandle } from "../src/trader-scanner/types.ts";

loadDotenv({ path: "E:/Tradexa-main/.env", quiet: true });

const NYSE_2026_CLOSED = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
  "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
]);

function sessionDate(timestampUtc: string): string | null {
  const parts = newYorkParts(Date.parse(timestampUtc));
  if (parts === null) return null;
  if (parts.hour === 23) {
    return new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1)).toISOString().slice(0, 10);
  }
  return parts.dateKey;
}

function continuationMissing(evaluation: { setupType: string; conditionsMissing: readonly string[] }): boolean {
  return (evaluation.setupType === "bull_flag" || evaluation.setupType === "bear_flag")
    && evaluation.conditionsMissing.some((label) => label.includes("breaks the flag"));
}

function bounceVolumeMissing(evaluation: { setupType: string; conditionsMissing: readonly string[] }): boolean {
  return evaluation.setupType === "oversold_bounce"
    && evaluation.conditionsMissing.some((label) => label.includes("recent average"));
}

async function fetchRaw(nowMs: number): Promise<Record<string, TraderScannerCandle[]>> {
  const config = readStockMarketDataConfig(process.env);
  if (!config.ok) throw new Error(config.reason);
  const symbols = DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol);
  const url = new URL("https://data.alpaca.markets/v2/stocks/bars");
  url.searchParams.set("symbols", symbols.join(","));
  url.searchParams.set("timeframe", "1Day");
  url.searchParams.set("start", new Date(nowMs - 365 * 24 * 60 * 60 * 1000).toISOString());
  url.searchParams.set("end", new Date(nowMs).toISOString());
  url.searchParams.set("feed", "iex");
  url.searchParams.set("adjustment", "raw");
  url.searchParams.set("limit", "10000");
  url.searchParams.set("sort", "asc");
  if (!traderScannerAlpacaUrlAllowed(url.toString())) throw new Error("endpoint_rejected");
  const response = await createAlpacaFetchTransport()({
    method: "GET",
    url: url.toString(),
    headers: { "APCA-API-KEY-ID": config.keyId, "APCA-API-SECRET-KEY": config.secretKey },
  });
  if (response.status !== 200) throw new Error(`status_${response.status}`);
  const parsed = readAlpacaBarsBySymbol(JSON.parse(response.body) as unknown);
  if (parsed === null) throw new Error("invalid_history");
  const candles: Record<string, TraderScannerCandle[]> = {};
  for (const symbol of symbols) {
    const normalized = normalizeAlpacaDailyBars(parsed.bars[symbol] ?? [], symbol, nowMs);
    candles[symbol] = normalized.ok ? completedDailyCandles(normalized.candles) : [];
  }
  return candles;
}

function summarize(rows: Array<{ outcome: string }>) {
  const labeled = rows.filter((row) => row.outcome !== "insufficient_followthrough");
  const invalidated = rows.filter((row) => row.outcome === "invalidated").length;
  return {
    detections: rows.length,
    continued: rows.filter((row) => row.outcome === "continued").length,
    invalidated,
    unconfirmed: rows.filter((row) => row.outcome === "unconfirmed").length,
    insufficientFollowthrough: rows.filter((row) => row.outcome === "insufficient_followthrough").length,
    labeledSample: labeled.length,
    invalidatedOutcomeRate: labeled.length === 0 ? null : Number((invalidated / labeled.length).toFixed(4)),
  };
}

async function main() {
  const nowMs = Date.now();
  const book = await fetchRaw(nowMs);
  const completeness = DEFAULT_TRADER_SCANNER_UNIVERSE.map((instrument) => {
    const dates = (book[instrument.symbol] ?? [])
      .map((candle) => sessionDate(candle.timestampUtc))
      .filter((item): item is string => item !== null && item.startsWith("2026-"));
    const expected: string[] = [];
    const cursor = new Date("2026-01-02T12:00:00.000Z");
    const end = new Date("2026-12-18T12:00:00.000Z");
    while (cursor <= end) {
      const key = cursor.toISOString().slice(0, 10);
      const day = cursor.getUTCDay();
      if (day !== 0 && day !== 6 && !NYSE_2026_CLOSED.has(key)) expected.push(key);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return {
      symbol: instrument.symbol,
      bars2026: dates.length,
      missing2026: expected.filter((date) => !dates.includes(date)),
      extra2026: dates.filter((date) => !expected.includes(date)),
    };
  });

  type Row = {
    setupType: string;
    split: "train" | "validation" | "test";
    outcome: string;
    continuationMissing: boolean;
    bounceVolumeMissing: boolean;
    experimentalKept: boolean;
  };
  const rows: Row[] = [];
  for (const instrument of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    const candles = book[instrument.symbol] ?? [];
    const replay = replayTraderScannerHistory({
      symbol: instrument.symbol,
      exchange: instrument.exchange,
      candles,
      provider: "alpaca_iex",
      feed: "iex",
      rules: DEFAULT_TRADER_SCANNER_RULES,
    });
    for (const detection of replay.detections) {
      const date = sessionDate(detection.detectionTimestampUtc) ?? "";
      const split = date <= "2026-06-23" ? "train" : date <= "2026-09-21" ? "validation" : "test";
      const missingContinuation = continuationMissing(detection.evaluation);
      const missingBounceVolume = bounceVolumeMissing(detection.evaluation);
      rows.push({
        setupType: detection.setupType,
        split,
        outcome: detection.outcome,
        continuationMissing: missingContinuation,
        bounceVolumeMissing: missingBounceVolume,
        experimentalKept: !(
          ((detection.setupType === "bull_flag" || detection.setupType === "bear_flag") && missingContinuation)
          || (detection.setupType === "oversold_bounce" && missingBounceVolume)
        ),
      });
    }
  }

  const strategies = ["breakout", "bull_flag", "bear_flag", "oversold_bounce"];
  const byStrategySplit = Object.fromEntries(strategies.map((setup) => [setup, {
    train: {
      baseline: summarize(rows.filter((row) => row.setupType === setup && row.split === "train")),
      experimental: summarize(rows.filter((row) => row.setupType === setup && row.split === "train" && row.experimentalKept)),
    },
    validation: {
      baseline: summarize(rows.filter((row) => row.setupType === setup && row.split === "validation")),
      experimental: summarize(rows.filter((row) => row.setupType === setup && row.split === "validation" && row.experimentalKept)),
    },
    test: {
      baseline: summarize(rows.filter((row) => row.setupType === setup && row.split === "test")),
      experimental: summarize(rows.filter((row) => row.setupType === setup && row.split === "test" && row.experimentalKept)),
    },
  }]));

  const flagContinuation = {
    bullWithContinuation: summarize(rows.filter((row) => row.setupType === "bull_flag" && !row.continuationMissing)),
    bullWithoutContinuation: summarize(rows.filter((row) => row.setupType === "bull_flag" && row.continuationMissing)),
    bearWithContinuation: summarize(rows.filter((row) => row.setupType === "bear_flag" && !row.continuationMissing)),
    bearWithoutContinuation: summarize(rows.filter((row) => row.setupType === "bear_flag" && row.continuationMissing)),
  };
  const bounceVolume = {
    withVolume: summarize(rows.filter((row) => row.setupType === "oversold_bounce" && !row.bounceVolumeMissing)),
    withoutVolume: summarize(rows.filter((row) => row.setupType === "oversold_bounce" && row.bounceVolumeMissing)),
  };

  const report = { completeness, byStrategySplit, flagContinuation, bounceVolume };
  writeFileSync("E:/Tradexa-main/output/phase35-followup.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

await main();
