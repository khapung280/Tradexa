import { sessionTimes } from "../trader-entry/calendar.js";
import { newYorkLocalToUtcMs } from "../trader-entry/time.js";
import type { TraderEntryBar } from "../trader-entry/types.js";
import { createAlpacaFetchTransport, fetchAlpacaLatestMinuteBars, type TraderScannerHttpTransport } from "../trader-scanner/provider/alpaca.js";
import type { TraderScannerDataProvider } from "../trader-scanner/provider/contract.js";
import { loadTraderMonitorChart } from "./chart.js";
import type { MarketSessionSnapshot } from "./types.js";

export const CANDIDATE_QUOTE_STALE_MS = 180_000;
export const CANDIDATE_FIVE_MIN_STALE_MS = 10 * 60_000;
export const FIVE_MIN_MS = 5 * 60_000;

export type CandidateRequiredData = {
  readonly ok: boolean;
  readonly reason: string | null;
  readonly quote_status: "LIVE" | "DELAYED" | "STALE" | "DATA UNAVAILABLE";
  readonly quote_timestamp_utc: string | null;
  readonly last_completed_5m_utc: string | null;
  readonly missing_5m_bars: number;
};

export async function inspectCandidateRequiredData(input: {
  readonly symbol: string;
  readonly nowMs: number;
  readonly session: MarketSessionSnapshot;
  readonly provider: TraderScannerDataProvider;
  readonly liveEvaluation: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly workDir?: string;
  readonly fixtureBars?: readonly TraderEntryBar[];
  readonly transport?: TraderScannerHttpTransport;
}): Promise<CandidateRequiredData> {
  const quote = await input.provider.getLatestQuote(input.symbol, input.nowMs);
  const minute = input.liveEvaluation ? await latestMinuteBar(input) : null;
  const price = minute?.close ?? (quote?.lastPrice !== null && quote?.lastPrice !== undefined && quote.lastPrice > 0 ? quote.lastPrice : null);
  const timestampUtc = minute?.timestampUtc ?? quote?.timestampUtc ?? null;
  const quoteMs = timestampUtc === null ? NaN : Date.parse(timestampUtc);
  const quoteAge = Number.isFinite(quoteMs) ? input.nowMs - quoteMs : null;
  const quoteStatus = quoteAge === null || price === null
    ? "DATA UNAVAILABLE"
    : quoteAge > CANDIDATE_QUOTE_STALE_MS
      ? "STALE"
      : quoteAge > 90_000
        ? "DELAYED"
        : "LIVE";

  if (quoteStatus === "DATA UNAVAILABLE") {
    return blocked("candidate quote is unavailable. Required price data was not invented.", quoteStatus, timestampUtc, null, 0);
  }
  if (quoteStatus === "STALE") {
    return blocked(`candidate quote is stale (${Math.round((quoteAge ?? 0) / 1000)}s). The candidate was blocked.`, quoteStatus, timestampUtc, null, 0);
  }

  const chart = await loadTraderMonitorChart({
    symbol: input.symbol,
    interval: "5m",
    nowMs: input.nowMs,
    allowNetwork: input.liveEvaluation,
    ...(input.env !== undefined ? { env: input.env } : {}),
    ...(input.workDir !== undefined ? { workDir: input.workDir } : {}),
    ...(input.fixtureBars !== undefined ? { fixtureBars: input.fixtureBars } : {}),
  });
  if (chart.market_status === "DATA UNAVAILABLE" || chart.bars.length === 0) {
    return blocked(chart.reason ?? "required 5-minute candles are unavailable. No candle was invented.", quoteStatus, timestampUtc, chart.last_completed_candle_utc, 0);
  }
  if (chart.market_status === "STALE") {
    return blocked(chart.reason ?? "required 5-minute candles are stale.", quoteStatus, timestampUtc, chart.last_completed_candle_utc, 0);
  }

  const lastMs = chart.last_completed_candle_utc === null ? NaN : Date.parse(chart.last_completed_candle_utc);
  if (!Number.isFinite(lastMs) || input.nowMs - lastMs > CANDIDATE_FIVE_MIN_STALE_MS) {
    return blocked("required 5-minute candles are stale. The candidate was blocked.", quoteStatus, timestampUtc, chart.last_completed_candle_utc, 0);
  }

  const missing = missingFiveMinuteBars(chart.bars.map((bar) => bar.time_utc), input.session.date_ny, input.nowMs);
  if (missing.missing > 0) {
    return blocked(
      `required 5-minute candles are incomplete (${missing.missing} missing bar${missing.missing === 1 ? "" : "s"}${missing.firstMissing === null ? "" : `, first ${missing.firstMissing}`}). The candidate was blocked.`,
      quoteStatus,
      timestampUtc,
      chart.last_completed_candle_utc,
      missing.missing,
    );
  }

  return {
    ok: true,
    reason: quoteStatus === "DELAYED" ? "candidate quote is delayed but still within the stale limit" : null,
    quote_status: quoteStatus,
    quote_timestamp_utc: timestampUtc,
    last_completed_5m_utc: chart.last_completed_candle_utc,
    missing_5m_bars: 0,
  };
}

async function latestMinuteBar(input: {
  readonly symbol: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly transport?: TraderScannerHttpTransport;
}): Promise<{ close: number; timestampUtc: string } | null> {
  if (input.env === undefined) return null;
  const fetched = await fetchAlpacaLatestMinuteBars({
    env: input.env,
    transport: input.transport ?? createAlpacaFetchTransport(),
    symbols: [input.symbol],
  });
  if (!fetched.ok) return null;
  const raw = fetched.bars[input.symbol];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const close = typeof row.c === "number" && Number.isFinite(row.c) && row.c > 0 ? row.c : null;
  const timestampUtc = typeof row.t === "string" ? row.t : null;
  if (close === null || timestampUtc === null) return null;
  return { close, timestampUtc };
}

export function missingFiveMinuteBars(
  timestamps: readonly string[],
  dateNy: string,
  nowMs: number,
): { readonly missing: number; readonly firstMissing: string | null } {
  const times = sessionTimes(dateNy);
  if (times === null) return { missing: 1, firstMissing: null };
  const openMs = newYorkLocalToUtcMs(dateNy, times.openHour, times.openMinute);
  const closeMs = newYorkLocalToUtcMs(dateNy, times.closeHour, times.closeMinute);
  const lastCompletedEnd = Math.min(closeMs, nowMs - (nowMs % FIVE_MIN_MS));
  const present = new Set(timestamps.map((item) => Date.parse(item)).filter((item) => Number.isFinite(item)));
  let missing = 0;
  let firstMissing: string | null = null;
  for (let start = openMs; start + FIVE_MIN_MS <= lastCompletedEnd; start += FIVE_MIN_MS) {
    if (!present.has(start)) {
      missing += 1;
      if (firstMissing === null) firstMissing = new Date(start).toISOString().replace(/\.\d{3}Z$/, "Z");
    }
  }
  return { missing, firstMissing };
}

function blocked(
  reason: string,
  quoteStatus: CandidateRequiredData["quote_status"],
  quoteTimestamp: string | null,
  lastFive: string | null,
  missing: number,
): CandidateRequiredData {
  return {
    ok: false,
    reason,
    quote_status: quoteStatus,
    quote_timestamp_utc: quoteTimestamp,
    last_completed_5m_utc: lastFive,
    missing_5m_bars: missing,
  };
}
