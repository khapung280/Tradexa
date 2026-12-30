import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../trader-scanner/universe.js";
import { createAlpacaFetchTransport, fetchAlpacaLatestMinuteBars, type TraderScannerHttpTransport } from "../trader-scanner/provider/alpaca.js";
import type { TraderScannerDataProvider } from "../trader-scanner/provider/contract.js";
import type { TraderScannerScan } from "../trader-scanner/types.js";
import type { MarketMonitorWatchlistRow, MarketQuoteStatus, MarketSessionSnapshot } from "./types.js";

export type WatchlistCandidateHint = {
  readonly symbol: string;
  readonly setup_type: MarketMonitorWatchlistRow["setup_type"];
  readonly status: string;
  readonly stages: readonly { readonly name: string; readonly status: string }[];
};

const LIVE_QUOTE_MAX_AGE_MS = 15_000;
const DELAYED_QUOTE_MAX_AGE_MS = 60_000;
const LIVE_BAR_MAX_AGE_MS = 90_000;
const DELAYED_BAR_MAX_AGE_MS = 180_000;

export async function buildWatchlistSnapshot(input: {
  readonly provider: TraderScannerDataProvider;
  readonly scan: TraderScannerScan;
  readonly session: MarketSessionSnapshot;
  readonly nowMs: number;
  readonly candidates: readonly WatchlistCandidateHint[];
  readonly env?: NodeJS.ProcessEnv;
  readonly transport?: TraderScannerHttpTransport;
}): Promise<MarketMonitorWatchlistRow[]> {
  const minuteBars = await loadLatestMinuteBars(input);
  const rows: MarketMonitorWatchlistRow[] = [];
  for (const instrument of DEFAULT_TRADER_SCANNER_UNIVERSE) {
    const evaluations = input.scan.evaluations.filter((item) => item.symbol === instrument.symbol);
    const matched = evaluations.find((item) => item.matched) ?? null;
    const candidate = input.candidates.find((item) => item.symbol === instrument.symbol) ?? null;
    const quote = await input.provider.getLatestQuote(instrument.symbol, input.nowMs);
    const daily = await input.provider.getDailyCandles(instrument.symbol, input.nowMs);
    const previousClose = previousCompletedClose(daily, input.nowMs, input.session.date_ny);
    const bar = minuteBars.get(instrument.symbol) ?? null;
    const quotePrice = quote?.lastPrice !== null && quote?.lastPrice !== undefined && quote.lastPrice > 0 ? quote.lastPrice : null;
    const lastPrice = bar?.close ?? quotePrice;
    const timestampUtc = bar?.timestampUtc ?? quote?.timestampUtc ?? null;
    const priceMs = timestampUtc === null ? NaN : Date.parse(timestampUtc);
    const ageMs = Number.isFinite(priceMs) ? input.nowMs - priceMs : null;
    const status = quoteStatus({
      session: input.session,
      lastPrice,
      ageMs,
      scanUnavailable: input.scan.scanStatus === "DATA_UNAVAILABLE" || evaluations.length === 0,
      liveMaxAgeMs: bar === null ? LIVE_QUOTE_MAX_AGE_MS : LIVE_BAR_MAX_AGE_MS,
      delayedMaxAgeMs: bar === null ? DELAYED_QUOTE_MAX_AGE_MS : DELAYED_BAR_MAX_AGE_MS,
    });
    const change = lastPrice !== null && previousClose !== null ? round(lastPrice - previousClose) : null;
    const changePct = lastPrice !== null && previousClose !== null && previousClose !== 0
      ? round(((lastPrice - previousClose) / previousClose) * 100)
      : null;
    rows.push({
      symbol: instrument.symbol,
      name: instrument.name,
      exchange: instrument.exchange,
      last_price: lastPrice,
      change,
      change_pct: changePct,
      previous_close: previousClose,
      quote_timestamp_utc: timestampUtc,
      quote_status: status,
      scanner_status: scannerStatus(input.scan, evaluations, matched !== null),
      setup_type: matched?.setupType ?? candidate?.setup_type ?? null,
      entry_status: candidate === null ? null : entryStatus(candidate),
      rejection_reason: matched === null ? evaluations.find((item) => item.rejectionReason !== null)?.rejectionReason ?? null : null,
    });
  }
  return rows;
}

export function emptyWatchlist(status: MarketQuoteStatus): MarketMonitorWatchlistRow[] {
  return DEFAULT_TRADER_SCANNER_UNIVERSE.map((instrument) => ({
    symbol: instrument.symbol,
    name: instrument.name,
    exchange: instrument.exchange,
    last_price: null,
    change: null,
    change_pct: null,
    previous_close: null,
    quote_timestamp_utc: null,
    quote_status: status,
    scanner_status: status === "DATA UNAVAILABLE" ? "Data unavailable" : "No setup",
    setup_type: null,
    entry_status: null,
    rejection_reason: null,
  }));
}

function previousCompletedClose(
  daily: Awaited<ReturnType<TraderScannerDataProvider["getDailyCandles"]>>,
  nowMs: number,
  todayNy: string,
): number | null {
  if ("error" in daily) return null;
  const completed = daily.candles.filter((candle) => candle.completion === "complete" && Date.parse(candle.timestampUtc) <= nowMs);
  const latest = completed.at(-1);
  if (latest === undefined) return null;
  const latestDate = new Date(latest.timestampUtc).toISOString().slice(0, 10);
  if (latestDate < todayNy) return latest.close;
  return completed.at(-2)?.close ?? null;
}

async function loadLatestMinuteBars(input: {
  readonly provider: TraderScannerDataProvider;
  readonly env?: NodeJS.ProcessEnv;
  readonly transport?: TraderScannerHttpTransport;
}): Promise<Map<string, { close: number; timestampUtc: string }>> {
  const bars = new Map<string, { close: number; timestampUtc: string }>();
  if (input.provider.describe().providerId !== "alpaca_iex" || input.env === undefined) return bars;
  const fetched = await fetchAlpacaLatestMinuteBars({
    env: input.env,
    transport: input.transport ?? createAlpacaFetchTransport(),
    symbols: DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol),
  });
  if (!fetched.ok) return bars;
  for (const [symbol, raw] of Object.entries(fetched.bars)) {
    const parsed = readMinuteBar(raw);
    if (parsed !== null) bars.set(symbol, parsed);
  }
  return bars;
}

function readMinuteBar(value: unknown): { close: number; timestampUtc: string } | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const close = typeof row.c === "number" && Number.isFinite(row.c) && row.c > 0 ? row.c : null;
  const timestampUtc = typeof row.t === "string" ? row.t : null;
  if (close === null || timestampUtc === null || !Number.isFinite(Date.parse(timestampUtc))) return null;
  return { close, timestampUtc };
}

function quoteStatus(input: {
  readonly session: MarketSessionSnapshot;
  readonly lastPrice: number | null;
  readonly ageMs: number | null;
  readonly scanUnavailable: boolean;
  readonly liveMaxAgeMs: number;
  readonly delayedMaxAgeMs: number;
}): MarketQuoteStatus {
  if (input.lastPrice === null) return input.session.cash_session_open ? "DATA UNAVAILABLE" : (input.scanUnavailable ? "DATA UNAVAILABLE" : "MARKET CLOSED");
  if (!input.session.cash_session_open) return "MARKET CLOSED";
  if (input.ageMs === null) return "DATA UNAVAILABLE";
  if (input.ageMs <= input.liveMaxAgeMs) return "LIVE";
  if (input.ageMs <= input.delayedMaxAgeMs) return "DELAYED";
  return "STALE";
}

function scannerStatus(
  scan: TraderScannerScan,
  evaluations: TraderScannerScan["evaluations"],
  matched: boolean,
): MarketMonitorWatchlistRow["scanner_status"] {
  if (scan.scanStatus === "DATA_UNAVAILABLE" || evaluations.length === 0) return "Data unavailable";
  if (matched) return "Setup detected";
  if (evaluations.some((item) => /forming|incomplete|waiting/i.test(item.rejectionReason ?? ""))) return "Waiting for completed candle";
  if (evaluations.every((item) => !item.matched)) return evaluations.some((item) => item.rejectionReason !== null) ? "Rejected" : "No setup";
  return "No setup";
}

function entryStatus(candidate: WatchlistCandidateHint): string {
  const entry = candidate.stages.find((item) => item.name === "entry");
  if (entry === undefined) return candidate.status;
  return entry.status;
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}
