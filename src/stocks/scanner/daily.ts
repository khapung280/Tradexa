import type { StockCandle } from "../types/market.js";
import { smaAt, wilderRsi } from "./indicators.js";
import type { StockScanIssue, StockSetupObservation, StockSetupType } from "./types.js";

const MIN_DAILY_BARS = 30;

export function detectDailySetups(input: {
  candles: readonly StockCandle[];
  detectedAtUtc: string;
}): { observations: StockSetupObservation[]; issues: StockScanIssue[] } {
  const issues: StockScanIssue[] = [];
  if (input.candles.length < MIN_DAILY_BARS) {
    issues.push({
      code: "insufficient_history",
      detail: `Daily scan needs ${MIN_DAILY_BARS} completed daily candles. ${input.candles.length} were available. No candle was invented.`,
    });
    return { observations: [], issues };
  }
  const closes = input.candles.map((candle) => candle.close);
  const latest = input.candles[input.candles.length - 1];
  const previous = input.candles[input.candles.length - 2];
  if (latest === undefined || previous === undefined) {
    return { observations: [], issues };
  }
  const observations: StockSetupObservation[] = [];
  const breakout = detectBreakout20d(closes, latest, input.detectedAtUtc);
  const flag = detectBullFlag(closes, latest, input.detectedAtUtc);
  const reclaim = detectMa20Reclaim(closes, latest, previous, input.detectedAtUtc);
  const bounce = detectRsiBounce(input.candles, closes, latest, previous, input.detectedAtUtc);
  for (const item of [breakout, flag, reclaim, bounce]) {
    if (item !== null) {
      observations.push(item);
    }
  }
  return { observations, issues };
}

function detectBreakout20d(
  closes: readonly number[],
  latest: StockCandle,
  detectedAtUtc: string,
): StockSetupObservation | null {
  const window = closes.slice(-21, -1);
  if (window.length !== 20) {
    return null;
  }
  const referenceHigh = Math.max(...window);
  if (!(latest.close > referenceHigh)) {
    return null;
  }
  return observation({
    latest,
    detectedAtUtc,
    setupType: "breakout_20d",
    lifecycle: "DETECTED",
    priceLevels: { referenceHigh, breakoutClose: latest.close },
    conditionsMet: [
      "The latest completed daily close is strictly above every close of the previous 20 completed sessions.",
    ],
    conditionsFailed: [],
  });
}

function detectBullFlag(closes: readonly number[], latest: StockCandle, detectedAtUtc: string): StockSetupObservation | null {
  const start = closes[closes.length - 16];
  const poleEnd = closes[closes.length - 6];
  const lastFive = closes.slice(-5);
  if (start === undefined || poleEnd === undefined || lastFive.length !== 5 || !(start > 0) || !(latest.close > 0)) {
    return null;
  }
  const run = poleEnd / start - 1;
  const range5 = (Math.max(...lastFive) - Math.min(...lastFive)) / latest.close;
  if (!(run > 0.10 && range5 < 0.05)) {
    return null;
  }
  return observation({
    latest,
    detectedAtUtc,
    setupType: "bull_flag",
    lifecycle: "DETECTED",
    priceLevels: {
      poleStartClose: start,
      poleEndClose: poleEnd,
      runPct: run * 100,
      range5Pct: range5 * 100,
      lastClose: latest.close,
    },
    conditionsMet: [
      "The 10-session move from the close 16 sessions ago to the close 6 sessions ago exceeds 10%.",
      "The last 5 completed daily closes stay inside a range strictly below 5% of the latest close.",
    ],
    conditionsFailed: [],
  });
}

function detectMa20Reclaim(
  closes: readonly number[],
  latest: StockCandle,
  previous: StockCandle,
  detectedAtUtc: string,
): StockSetupObservation | null {
  const ma20 = smaAt(closes, 20, closes.length - 1);
  const ma20Prev = smaAt(closes, 20, closes.length - 2);
  if (ma20 === null || ma20Prev === null) {
    return null;
  }
  if (!(previous.close < ma20Prev && latest.close > ma20)) {
    return null;
  }
  return observation({
    latest,
    detectedAtUtc,
    setupType: "ma20_reclaim",
    lifecycle: "DETECTED",
    priceLevels: {
      previousClose: previous.close,
      previousSma20: ma20Prev,
      latestClose: latest.close,
      latestSma20: ma20,
    },
    conditionsMet: [
      "MA20 is the simple moving average of completed daily closes, not an EMA.",
      "The previous completed close was strictly below its 20-session SMA.",
      "The latest completed close is strictly above its 20-session SMA.",
    ],
    conditionsFailed: [],
  });
}

function detectRsiBounce(
  candles: readonly StockCandle[],
  closes: readonly number[],
  latest: StockCandle,
  previous: StockCandle,
  detectedAtUtc: string,
): StockSetupObservation | null {
  const series = wilderRsi(closes, 14);
  const latestRsi = series[series.length - 1];
  const previousRsi = series[series.length - 2];
  if (latestRsi === undefined || previousRsi === undefined || latestRsi === null || previousRsi === null) {
    return null;
  }
  if (!(previousRsi < 30 && latest.close > previous.close)) {
    return null;
  }
  return observation({
    latest,
    detectedAtUtc,
    setupType: "rsi_oversold_bounce",
    lifecycle: "DETECTED",
    priceLevels: {
      previousRsi,
      latestRsi,
      previousClose: previous.close,
      latestClose: latest.close,
    },
    conditionsMet: [
      "RSI 14 uses Wilder smoothing on completed daily closes.",
      "The previous completed daily RSI was strictly below 30.",
      "The latest completed daily candle closed higher than the previous completed daily close.",
      `Previous candle ${previous.timestampUtc}; latest candle ${latest.timestampUtc}.`,
    ],
    conditionsFailed: [],
  });
}

export function applyDailyLifecycle(
  observation: StockSetupObservation,
  candles: readonly StockCandle[],
): StockSetupObservation {
  const latest = candles[candles.length - 1];
  if (latest === undefined) {
    return observation;
  }
  if (latest.timestampUtc !== observation.candleTimestampUtc) {
    const closes = candles.map((candle) => candle.close);
    if (observation.setupType === "breakout_20d") {
      const reference = observation.priceLevels.referenceHigh;
      if (reference !== undefined && latest.close <= reference) {
        return { ...observation, lifecycle: "INVALIDATED", conditionsFailed: ["A later completed daily close is at or below the 20-day reference high."] };
      }
    }
    if (observation.setupType === "ma20_reclaim") {
      const ma20 = smaAt(closes, 20, closes.length - 1);
      if (ma20 !== null && latest.close <= ma20) {
        return { ...observation, lifecycle: "INVALIDATED", conditionsFailed: ["A later completed daily close is at or below the 20-session SMA."] };
      }
    }
    if (observation.setupType === "bull_flag") {
      const lastFive = closes.slice(-5);
      if (lastFive.length === 5 && latest.close > 0) {
        const range5 = (Math.max(...lastFive) - Math.min(...lastFive)) / latest.close;
        if (!(range5 < 0.05)) {
          return { ...observation, lifecycle: "INVALIDATED", conditionsFailed: ["The latest 5 completed daily closes are no longer inside a 5% range."] };
        }
      }
    }
    if (observation.setupType === "rsi_oversold_bounce") {
      const bounceClose = observation.priceLevels.latestClose;
      if (bounceClose !== undefined && latest.close < bounceClose) {
        return { ...observation, lifecycle: "INVALIDATED", conditionsFailed: ["A later completed daily close is below the bounce candle close."] };
      }
    }
    return { ...observation, lifecycle: "EXPIRED", conditionsFailed: ["A newer completed daily candle is now the latest session."] };
  }
  return observation;
}

function observation(input: {
  latest: StockCandle;
  detectedAtUtc: string;
  setupType: StockSetupType;
  lifecycle: StockSetupObservation["lifecycle"];
  priceLevels: Readonly<Record<string, number>>;
  conditionsMet: readonly string[];
  conditionsFailed: readonly string[];
}): StockSetupObservation {
  return {
    symbol: "TSLA",
    setupType: input.setupType,
    lifecycle: input.lifecycle,
    detectedAtUtc: input.detectedAtUtc,
    candleTimestampUtc: input.latest.timestampUtc,
    provider: input.latest.provider,
    feed: input.latest.feed,
    freshness: input.latest.timeliness === "real_time" ? "fresh" : "historical",
    timeliness: input.latest.timeliness,
    volumeScope: input.latest.volumeScope,
    priceLevels: input.priceLevels,
    conditionsMet: input.conditionsMet,
    conditionsFailed: input.conditionsFailed,
    note: "A scanner match is not a trade recommendation.",
  };
}
