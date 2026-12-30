import { durationMs, type OandaGranularity } from "./candles.js";
import { PRACTICE_INSTRUMENTS, type PracticeInstrument, type SplitInstrument } from "./instruments.js";
import { OANDA_MAX_CANDLES_PER_RESPONSE } from "./marketData.js";
import { oandaCandleOpenIsClosed } from "./session.js";

export const PRACTICE_HISTORY_CANDLES = 500;
export const PRACTICE_FETCH_MAXIMUM = 11;

export type PracticeFetchRequest = {
  readonly method: "GET";
  readonly instrument: PracticeInstrument;
  readonly granularity: OandaGranularity;
  readonly from: string;
  readonly to: string;
  readonly completedCandles: number;
  readonly purpose: "historical_baseline" | "eurusd_catchup";
  readonly query: {
    readonly price: "B";
    readonly granularity: OandaGranularity;
    readonly from: string;
    readonly to: string;
    readonly smooth: "false";
    readonly includeFirst: "true";
    readonly dailyAlignment: "0";
    readonly alignmentTimezone: "UTC";
  };
};

export type PracticeFetchPlan = {
  readonly requests: readonly PracticeFetchRequest[];
  readonly maximum: typeof PRACTICE_FETCH_MAXIMUM;
  readonly withinMaximum: boolean;
  readonly blockers: readonly string[];
};

/**
 * Describes the practice candle reads. It does not call OANDA.
 * Empty instruments need one request per timeframe. EUR/USD is only a catch-up range.
 */
export function buildPracticeFetchPlan(input: {
  nowMs: number;
  eurH1LastOpenMs: number | null;
  eurH4LastOpenMs: number | null;
}): PracticeFetchPlan {
  const requests: PracticeFetchRequest[] = [];
  for (const instrument of PRACTICE_INSTRUMENTS) {
    if (instrument === "EUR_USD") continue;
    requests.push(historyRequest(instrument, "H1", input.nowMs));
    requests.push(historyRequest(instrument, "H4", input.nowMs));
  }
  const h1Missing = input.eurH1LastOpenMs === null ? [] : missingCompletedOpens(input.eurH1LastOpenMs, "H1", input.nowMs);
  const h4Missing = input.eurH4LastOpenMs === null ? [] : missingCompletedOpens(input.eurH4LastOpenMs, "H4", input.nowMs);
  if (h1Missing.length > 0) requests.push(catchUpRequest("H1", h1Missing));
  if (h4Missing.length > 0) requests.push(catchUpRequest("H4", h4Missing));
  const blockers: string[] = [];
  if (input.eurH1LastOpenMs === null || input.eurH4LastOpenMs === null) blockers.push("eurusd_baseline_missing");
  if (requests.length > PRACTICE_FETCH_MAXIMUM) blockers.push("plan_exceeds_11");
  for (const request of requests) {
    if (request.completedCandles > OANDA_MAX_CANDLES_PER_RESPONSE) blockers.push("range_exceeds_response_limit");
  }
  return { requests, maximum: PRACTICE_FETCH_MAXIMUM, withinMaximum: requests.length <= PRACTICE_FETCH_MAXIMUM && blockers.length === 0, blockers };
}

export function completedOpens(timeframe: OandaGranularity, count: number, nowMs: number): number[] {
  const duration = durationMs(timeframe);
  let open = nowMs - (nowMs % duration);
  const found: number[] = [];
  for (let step = 0; step < count * 8 + 2_000 && found.length < count; step += 1) {
    if (!oandaCandleOpenIsClosed(open) && open + duration <= nowMs) found.push(open);
    open -= duration;
  }
  return found.reverse();
}

export function missingCompletedOpens(lastOpenMs: number, timeframe: OandaGranularity, nowMs: number): number[] {
  const duration = durationMs(timeframe);
  const found: number[] = [];
  let open = lastOpenMs + duration;
  for (let step = 0; step < 24 * 21 && found.length < 200; step += 1) {
    if (!oandaCandleOpenIsClosed(open)) {
      if (open + duration <= nowMs) found.push(open);
      else break;
    }
    open += duration;
  }
  return found;
}

function historyRequest(instrument: SplitInstrument, timeframe: OandaGranularity, nowMs: number): PracticeFetchRequest {
  const opens = completedOpens(timeframe, PRACTICE_HISTORY_CANDLES, nowMs);
  const first = opens[0];
  const last = opens[opens.length - 1];
  if (first === undefined || last === undefined) {
    throw new Error(`No completed ${timeframe} opens are available.`);
  }
  return request(instrument, timeframe, first, last + durationMs(timeframe), opens.length, "historical_baseline");
}

function catchUpRequest(timeframe: OandaGranularity, opens: readonly number[]): PracticeFetchRequest {
  const first = opens[0];
  const last = opens[opens.length - 1];
  if (first === undefined || last === undefined) {
    throw new Error("EUR/USD catch-up has no open.");
  }
  return request("EUR_USD", timeframe, first, last + durationMs(timeframe), opens.length, "eurusd_catchup");
}

function request(
  instrument: PracticeInstrument,
  timeframe: OandaGranularity,
  fromMs: number,
  toMs: number,
  completedCandles: number,
  purpose: PracticeFetchRequest["purpose"],
): PracticeFetchRequest {
  const from = new Date(fromMs).toISOString();
  const to = new Date(toMs).toISOString();
  return {
    method: "GET",
    instrument,
    granularity: timeframe,
    from,
    to,
    completedCandles,
    purpose,
    query: {
      price: "B",
      granularity: timeframe,
      from,
      to,
      smooth: "false",
      includeFirst: "true",
      dailyAlignment: "0",
      alignmentTimezone: "UTC",
    },
  };
}
