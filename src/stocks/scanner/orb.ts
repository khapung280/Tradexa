import { newYorkParts } from "../data/time.js";
import { stockSession } from "../data/session.js";
import { TSLA_INSTRUMENT } from "../instruments/catalog.js";
import type { StockCandle } from "../types/market.js";
import { isRegularSessionTimestamp, newYorkDateKey, sessionSlotMinutes, tradingDayStatus } from "./candles.js";
import type { StockScanIssue, StockSetupObservation } from "./types.js";

const RANGE_SLOTS = [9 * 60 + 30, 9 * 60 + 35, 9 * 60 + 40] as const;

export function detectOpeningRangeBreakout(input: {
  candles: readonly StockCandle[];
  nowMs: number;
  detectedAtUtc: string;
}): { observation: StockSetupObservation | null; issues: StockScanIssue[] } {
  const issues: StockScanIssue[] = [];
  const day = tradingDayStatus(input.nowMs);
  const scanParts = newYorkParts(input.nowMs);
  if (scanParts === null) {
    return { observation: null, issues: [{ code: "invalid_clock", detail: "Scan clock could not be converted to New York time." }] };
  }
  const sessionDate = scanParts.dateKey;
  const dayCandles = input.candles.filter((candle) => newYorkDateKey(candle.timestampUtc) === sessionDate && isRegularSessionTimestamp(candle.timestampUtc));
  if (!day.open && dayCandles.length === 0) {
    issues.push({ code: "session_closed", detail: day.reason });
    return { observation: null, issues };
  }
  const bySlot = new Map<number, StockCandle>();
  for (const candle of dayCandles) {
    const slot = sessionSlotMinutes(candle.timestampUtc);
    if (slot === null || slot % 5 !== 0) {
      issues.push({ code: "off_grid_candle", detail: `Candle ${candle.timestampUtc} is not on the 5-minute session grid.` });
      continue;
    }
    bySlot.set(slot, candle);
  }
  const rangeBars: StockCandle[] = [];
  for (const slot of RANGE_SLOTS) {
    const bar = bySlot.get(slot);
    if (bar === undefined) {
      issues.push({
        code: "missing_candle",
        detail: `Opening-range candle at ${formatSlot(slot)} New York time is missing. No candle was invented.`,
      });
    } else {
      rangeBars.push(bar);
    }
  }
  if (rangeBars.length !== 3) {
    return { observation: null, issues };
  }
  const first = rangeBars[0];
  if (first === undefined) {
    return { observation: null, issues };
  }
  const rangeHigh = Math.max(...rangeBars.map((bar) => bar.high));
  const rangeLow = Math.min(...rangeBars.map((bar) => bar.low));
  const later = [...bySlot.entries()]
    .filter(([slot]) => slot >= 9 * 60 + 45)
    .sort((left, right) => left[0] - right[0]);
  const session = stockSession(TSLA_INSTRUMENT, input.nowMs);
  const closeMinutes = session.regularCloseLocal === "13:00" ? 13 * 60 : 16 * 60;
  const scanMinutes = scanParts.hour * 60 + scanParts.minute;
  let expected = 9 * 60 + 45;
  let breakout: StockCandle | null = null;
  let invalidated = false;
  for (const [slot, candle] of later) {
    if (slot !== expected) {
      issues.push({
        code: "missing_candle",
        detail: `Missing 5-minute candle at ${formatSlot(expected)} New York time before ${candle.timestampUtc}. No candle was invented.`,
      });
      return { observation: null, issues };
    }
    if (candle.high > rangeHigh && candle.close <= rangeHigh) {
      issues.push({
        code: "wick_not_trigger",
        detail: `Candle ${candle.timestampUtc} wicked above the opening-range high and closed at or below it. A wick is not a trigger.`,
      });
    }
    if (breakout === null && candle.close > rangeHigh) {
      breakout = candle;
    } else if (breakout !== null && candle.close <= rangeHigh) {
      invalidated = true;
    }
    expected += 5;
  }
  const freshness = first.timeliness === "real_time" ? "fresh" : "historical";
  if (breakout === null) {
    const watchingExpired = scanMinutes >= closeMinutes || !day.open;
    return {
      observation: {
        symbol: "TSLA",
        setupType: "opening_range_breakout",
        lifecycle: watchingExpired ? "EXPIRED" : "WATCHING",
        detectedAtUtc: input.detectedAtUtc,
        candleTimestampUtc: rangeBars[2]?.timestampUtc ?? first.timestampUtc,
        provider: first.provider,
        feed: first.feed,
        freshness,
        timeliness: first.timeliness,
        volumeScope: first.volumeScope,
        priceLevels: { rangeHigh, rangeLow },
        conditionsMet: [
          "Three completed 5-minute candles cover 09:30, 09:35, and 09:40 New York time.",
          "Range high is the highest high of those three candles.",
          "Range low is the lowest low of those three candles.",
        ],
        conditionsFailed: ["No subsequent completed 5-minute candle has closed above the opening-range high."],
        note: "Opening range is recorded. A scanner match is not a trade recommendation.",
      },
      issues,
    };
  }
  let lifecycle: StockSetupObservation["lifecycle"] = "DETECTED";
  if (invalidated) {
    lifecycle = "INVALIDATED";
  } else if (scanMinutes >= closeMinutes || !day.open) {
    lifecycle = "EXPIRED";
  }
  return {
    observation: {
      symbol: "TSLA",
      setupType: "opening_range_breakout",
      lifecycle,
      detectedAtUtc: input.detectedAtUtc,
      candleTimestampUtc: breakout.timestampUtc,
      provider: breakout.provider,
      feed: breakout.feed,
      freshness: breakout.timeliness === "real_time" ? "fresh" : "historical",
      timeliness: breakout.timeliness,
      volumeScope: breakout.volumeScope,
      priceLevels: {
        rangeHigh,
        rangeLow,
        breakoutClose: breakout.close,
        breakoutHigh: breakout.high,
      },
      conditionsMet: [
        "Opening range uses the first 15 minutes of the regular session.",
        "The first subsequent completed 5-minute candle closed above the range high.",
        "The trigger uses the candle close. A wick above the range is not a trigger.",
      ],
      conditionsFailed: invalidated ? ["A later completed 5-minute candle closed back at or below the opening-range high."] : [],
      note: "A scanner match is not a trade recommendation.",
    },
    issues,
  };
}

function formatSlot(slot: number): string {
  const hour = Math.floor(slot / 60);
  const minute = slot % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
