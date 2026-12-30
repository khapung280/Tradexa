import { newYorkParts } from "../stocks/data/time.js";
import { DEFAULT_TRADER_SCANNER_RULES, type TraderScannerRules } from "../trader-scanner/config.js";
import { validateTraderScannerCandles } from "../trader-scanner/candles.js";
import { traderScannerDailyCompletion } from "../trader-scanner/provider/normalize.js";
import type { TraderScannerCandle, TraderScannerScan } from "../trader-scanner/types.js";
import type { PaperReadinessCheck, PaperReadinessMarketData } from "./types.js";

const NYSE_2026_CLOSED = new Set([
  "2026-01-01",
  "2026-01-19",
  "2026-02-16",
  "2026-04-03",
  "2026-05-25",
  "2026-06-19",
  "2026-07-03",
  "2026-09-07",
  "2026-11-26",
  "2026-12-25",
]);

export type MarketDataSymbolResult = {
  readonly symbol: string;
  readonly candles: readonly TraderScannerCandle[];
  readonly error: string | null;
};

export function evaluateMarketData(input: {
  readonly liveEvaluation: boolean;
  readonly scan: TraderScannerScan | null;
  readonly symbols: readonly MarketDataSymbolResult[];
  readonly nowMs: number;
  readonly expectedProvider: "alpaca_iex" | "fixture";
  readonly expectedFeed: "iex" | "fixture";
  readonly rules?: TraderScannerRules;
}): PaperReadinessMarketData {
  const rules = input.rules ?? DEFAULT_TRADER_SCANNER_RULES;
  const checks: PaperReadinessCheck[] = [];
  const scan = input.scan;
  const provider = scan?.provider ?? "unavailable";
  const feed = scan?.feed ?? null;

  checks.push(check(
    "provider_feed_consistency",
    provider === input.expectedProvider && feed === input.expectedFeed,
    provider === input.expectedProvider && feed === input.expectedFeed
      ? null
      : `Provider/feed mismatch: got ${provider}/${feed ?? "none"}, expected ${input.expectedProvider}/${input.expectedFeed}. Yahoo and mixed feeds are rejected.`,
  ));

  if (input.liveEvaluation) {
    checks.push(check(
      "live_provider",
      provider === "alpaca_iex" && feed === "iex" && scan?.liveDataEnabled === true,
      provider === "alpaca_iex" && feed === "iex" && scan?.liveDataEnabled === true
        ? null
        : "Live evaluation requires Alpaca IEX. Fixture or Yahoo data is not accepted as a live candidate.",
    ));
  }

  const retrievalErrors = input.symbols.filter((item) => item.error !== null);
  const retrieved = input.symbols.filter((item) => item.error === null);
  const firstError = retrievalErrors[0]?.error ?? scan?.providerReason ?? scan?.issues[0]?.code ?? null;
  checks.push(check(
    "historical_retrieval",
    scan !== null && scan.providerAvailable && retrieved.length > 0 && retrievalErrors.length === 0,
    scan === null
      ? "Historical candles were not retrieved. No candle was invented."
      : !scan.providerAvailable
        ? `Market-data provider unavailable: ${scan.providerReason ?? "unknown"}. No candle was invented.`
        : retrieved.length === 0
          ? `Historical candle retrieval failed${firstError ? ` (${firstError})` : ""}. No candle was invented.`
          : retrievalErrors.length > 0
            ? `Historical candle retrieval failed for ${retrievalErrors[0]?.symbol ?? "a symbol"} (${retrievalErrors[0]?.error ?? "unknown"}). No candle was invented.`
            : null,
  ));

  let completedCount = 0;
  let latest: string | null = null;
  let freshness = "unknown";
  const qualityFailures: string[] = [];

  for (const item of retrieved) {
    const quality = validateSymbolCandles(item.symbol, item.candles, input.nowMs, rules);
    if (!quality.ok) qualityFailures.push(`${item.symbol}: ${quality.detail}`);
    completedCount += quality.completedCount;
    if (quality.latest !== null && (latest === null || quality.latest > latest)) latest = quality.latest;
    if (quality.freshness === "fresh") freshness = "fresh";
    else if (freshness !== "fresh") freshness = quality.freshness;
  }

  const retrievalOk = checks.find((item) => item.name === "historical_retrieval")?.ok === true;
  const unevaluated = "Not evaluated because historical candle retrieval failed. No candle was invented.";
  checks.push(check("ohlcv_valid", retrievalOk && qualityFailures.every((item) => !item.includes("OHLC") && !item.includes("volume")), retrievalOk ? firstDetail(qualityFailures, ["OHLC", "volume"]) : unevaluated));
  checks.push(check("chronological_order", retrievalOk && qualityFailures.every((item) => !item.includes("chronological")), retrievalOk ? firstDetail(qualityFailures, ["chronological"]) : unevaluated));
  checks.push(check("duplicate_candles", retrievalOk && qualityFailures.every((item) => !item.includes("Duplicate")), retrievalOk ? firstDetail(qualityFailures, ["Duplicate"]) : unevaluated));
  checks.push(check("incomplete_exclusion", retrievalOk && qualityFailures.every((item) => !item.includes("incomplete") && !item.includes("Incomplete")), retrievalOk ? firstDetail(qualityFailures, ["incomplete", "Incomplete"]) : unevaluated));
  checks.push(check("timezone_session", retrievalOk && qualityFailures.every((item) => !item.includes("session") && !item.includes("timezone") && !item.includes("New York")), retrievalOk ? firstDetail(qualityFailures, ["session", "timezone", "New York"]) : unevaluated));
  checks.push(check("missing_sessions", retrievalOk && qualityFailures.every((item) => !item.includes("Missing")), retrievalOk ? firstDetail(qualityFailures, ["Missing"]) : unevaluated));
  checks.push(check("coverage", retrievalOk && qualityFailures.every((item) => !item.includes("completed daily")), retrievalOk ? firstDetail(qualityFailures, ["completed daily"]) : unevaluated));
  checks.push(check("freshness", retrievalOk && qualityFailures.every((item) => !item.includes("stale")), retrievalOk ? firstDetail(qualityFailures, ["stale"]) : unevaluated));
  checks.push(check(
    "completed_candle_filter",
    retrievalOk && retrieved.every((item) => item.candles.every((candle) => candle.completion === "complete")),
    !retrievalOk
      ? unevaluated
      : retrieved.every((item) => item.candles.every((candle) => candle.completion === "complete"))
        ? null
        : "An incomplete candle was present after retrieval. Incomplete bars are excluded from readiness.",
  ));
  checks.push(check("data_quality", retrievalOk && qualityFailures.length === 0, retrievalOk ? (qualityFailures[0] ?? null) : unevaluated));

  return {
    provider,
    feed,
    intended_feed: "iex",
    live_evaluation: input.liveEvaluation,
    retrieval_ok: retrievalOk,
    error_code: retrievalOk && qualityFailures.length === 0 ? null : firstError ?? qualityFailures[0] ?? "data_quality",
    symbols_requested: input.symbols.length,
    symbols_with_candles: retrieved.length,
    completed_candle_count: completedCount,
    latest_completed_candle_utc: latest,
    freshness: retrievalOk && qualityFailures.length === 0 ? freshness : (scan?.freshness ?? "unavailable"),
    checks,
  };
}

export function validateSymbolCandles(
  symbol: string,
  candles: readonly TraderScannerCandle[],
  nowMs: number,
  rules: TraderScannerRules = DEFAULT_TRADER_SCANNER_RULES,
): { readonly ok: true; readonly completedCount: number; readonly latest: string; readonly freshness: "fresh" } | { readonly ok: false; readonly detail: string; readonly completedCount: number; readonly latest: string | null; readonly freshness: string } {
  if (candles.length === 0) {
    return { ok: false, detail: "No completed daily candles were available. No candle was invented.", completedCount: 0, latest: null, freshness: "unavailable" };
  }
  const seen = new Set<string>();
  let previous = Number.NEGATIVE_INFINITY;
  const sessionDates: string[] = [];
  for (const candle of candles) {
    if (candle.symbol !== symbol) {
      return fail(`Candle symbol ${candle.symbol} does not match ${symbol}.`, candles.length, null, "unknown");
    }
    if (!validOhlcv(candle)) {
      return fail("A candle had invalid OHLCV values. No price was invented.", candles.length, null, "unknown");
    }
    const stamped = Date.parse(candle.timestampUtc);
    if (!Number.isFinite(stamped)) {
      return fail("A candle timestamp was invalid. Timezone handling failed.", candles.length, null, "unknown");
    }
    const parts = newYorkParts(stamped);
    if (parts === null) {
      return fail("A candle timestamp could not be converted to America/New_York.", candles.length, null, "unknown");
    }
    if (seen.has(candle.timestampUtc)) {
      return fail("Duplicate candle timestamps were rejected. No candle was invented.", candles.length, null, "unknown");
    }
    seen.add(candle.timestampUtc);
    if (stamped < previous) {
      return fail("Candles were not in chronological order.", candles.length, null, "unknown");
    }
    previous = stamped;
    if (candle.completion !== "complete" || stamped > nowMs || traderScannerDailyCompletion(candle.timestampUtc, nowMs) !== "complete") {
      return fail("An incomplete candle was rejected. No incomplete bar was scanned.", candles.length, null, "unknown");
    }
    const sessionDate = sessionDateKey(candle.timestampUtc);
    if (sessionDate === null) {
      return fail("A candle session date could not be resolved in America/New_York.", candles.length, null, "unknown");
    }
    if (!isUsEquitySessionDate(sessionDate)) {
      return fail(`Candle session date ${sessionDate} is not a US equity trading session.`, candles.length, null, "unknown");
    }
    sessionDates.push(sessionDate);
  }
  const missing = missingSessions(sessionDates);
  if (missing !== null) {
    return fail(`Missing candle/session detected: ${missing}. No candle was invented.`, candles.length, sessionDates.at(-1) ?? null, "unknown");
  }
  const checked = validateTraderScannerCandles(candles, nowMs, rules);
  if (!checked.ok) {
    return fail(checked.detail, candles.length, candles[candles.length - 1]?.timestampUtc ?? null, checked.code === "stale_data" ? "stale" : "unknown");
  }
  return { ok: true, completedCount: checked.candles.length, latest: checked.latest.timestampUtc, freshness: "fresh" };
}

export function sessionDateKey(timestampUtc: string): string | null {
  const stamped = Date.parse(timestampUtc);
  if (!Number.isFinite(stamped)) return null;
  const parts = newYorkParts(stamped);
  if (parts === null) return null;
  if (parts.hour === 23) return nextDateKey(parts.dateKey);
  return parts.dateKey;
}

export function isUsEquitySessionDate(dateKey: string): boolean {
  const noon = Date.parse(`${dateKey}T16:00:00.000Z`);
  if (!Number.isFinite(noon)) return false;
  const parts = newYorkParts(noon);
  if (parts === null) return false;
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;
  if (parts.year === 2026 && NYSE_2026_CLOSED.has(dateKey)) return false;
  return true;
}

function missingSessions(dates: readonly string[]): string | null {
  if (dates.length === 0) return null;
  const present = new Set(dates);
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (first === undefined || last === undefined) return null;
  let cursor = first;
  while (cursor <= last) {
    if (isUsEquitySessionDate(cursor) && !present.has(cursor)) return cursor;
    const next = nextDateKey(cursor);
    if (next === null) return cursor;
    cursor = next;
  }
  return null;
}

function nextDateKey(dateKey: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (match === null) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1)).toISOString().slice(0, 10);
}

function validOhlcv(candle: TraderScannerCandle): boolean {
  return Number.isFinite(candle.open)
    && Number.isFinite(candle.high)
    && Number.isFinite(candle.low)
    && Number.isFinite(candle.close)
    && candle.high >= candle.low
    && candle.high >= candle.open
    && candle.high >= candle.close
    && candle.low <= candle.open
    && candle.low <= candle.close
    && candle.close > 0
    && candle.volume !== null
    && Number.isFinite(candle.volume)
    && candle.volume >= 0;
}

function fail(detail: string, completedCount: number, latest: string | null, freshness: string) {
  return { ok: false as const, detail, completedCount, latest, freshness };
}

function check(name: string, ok: boolean, detail: string | null): PaperReadinessCheck {
  return { name, ok, detail: ok ? null : detail };
}

function firstDetail(failures: readonly string[], needles: readonly string[]): string | null {
  return failures.find((item) => needles.some((needle) => item.includes(needle))) ?? null;
}

export function marketDataPassed(market: PaperReadinessMarketData): boolean {
  return market.checks.every((item) => item.ok);
}
