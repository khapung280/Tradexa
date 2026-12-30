import type { OandaTransport } from "./client.js";
import { readOandaConfig, resolveCollectionProvider } from "./marketData.js";
import { readPracticeEurUsdQuoteObservation, type PracticeEurUsdQuoteObservation } from "./practicePricing.js";
import { readEurUsdInstrument, readPracticeAccountSummary, type EurUsdInstrumentMetadata, type PracticeAccountSummary } from "./practiceRead.js";
import { emptyPracticeReadiness } from "./practiceReadinessReport.js";
import type { PracticeReadinessQuote, PracticeReadinessSnapshotInput } from "./practiceReadinessSnapshot.js";
import { retrievePracticeUtcDayTransactions, type PracticeTransactionRetrieval } from "./practiceTransactionOrchestrator.js";
import { readPracticeH1BidCandles, type PracticeStopCandle } from "./practiceStopTarget.js";
import { readOandaSignalReport } from "./readSignalReport.js";
import type { OandaSignalReport } from "./signalReport.js";

export type PracticeReaderQuality = "valid" | "missing" | "stale" | "invalid" | "unavailable";

export type PracticeReaderOutcome = {
  readonly attempted: boolean;
  readonly ok: boolean;
  readonly reason: string | null;
  readonly quality: PracticeReaderQuality;
};

export type PracticeReadinessReaders = {
  readonly account: PracticeReaderOutcome;
  readonly instrument: PracticeReaderOutcome;
  readonly quote: PracticeReaderOutcome;
  readonly dailyLoss: PracticeReaderOutcome;
  readonly signal: PracticeReaderOutcome;
};

export type PracticeEnvironmentStatus = {
  readonly selected: "practice" | null;
  readonly marketDataEnabled: boolean;
  readonly status: "PASS" | "NOT VERIFIED";
  readonly reason: string | null;
};

export type PracticeReadinessLoad = {
  readonly signal: OandaSignalReport;
  readonly readiness: PracticeReadinessSnapshotInput;
  readonly transactionRetrieval: PracticeTransactionRetrieval | null;
  readonly readers: PracticeReadinessReaders;
  readonly environment: PracticeEnvironmentStatus;
  readonly providerReason: string;
  readonly h1Candles: readonly PracticeStopCandle[] | null;
  readonly h1CandleReasons: readonly string[];
};

/**
 * Loads the existing read-only Practice readers for the dashboard.
 * Failed readers stay null. This does not write a ledger or submit an order.
 */
export async function loadPracticeReadinessDashboard(input: {
  env: NodeJS.ProcessEnv;
  transport: OandaTransport;
  nowMs: number;
  halt: unknown;
  ledgerPath: string;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
}): Promise<PracticeReadinessLoad> {
  const clock = input.clock ?? (() => input.nowMs);
  const generatedAtUtc = new Date(input.nowMs).toISOString();
  const signal = readOandaSignalReport(input.ledgerPath, input.nowMs, generatedAtUtc);
  const h1 = readPracticeH1BidCandles(input.ledgerPath);
  const provider = resolveCollectionProvider(input.env);
  const config = readOandaConfig(input.env);
  const environment: PracticeEnvironmentStatus = {
    selected: trimmed(input.env.OANDA_ENVIRONMENT) === "practice" ? "practice" : null,
    marketDataEnabled: trimmed(input.env.OANDA_MARKET_DATA_ENABLED) === "true",
    status: config.ok ? "PASS" : "NOT VERIFIED",
    reason: config.ok ? null : config.reason,
  };
  const signalReader = signalReaderOutcome(signal);
  if (!config.ok) {
    return {
      signal,
      readiness: emptyPracticeReadiness(input.nowMs, input.halt),
      transactionRetrieval: null,
      readers: {
        account: unavailable(false, config.reason),
        instrument: unavailable(false, config.reason),
        quote: unavailable(false, config.reason),
        dailyLoss: unavailable(false, config.reason),
        signal: signalReader,
      },
      environment,
      providerReason: provider.reason,
      h1Candles: h1.candles,
      h1CandleReasons: h1.reasons,
    };
  }

  const sleep = input.sleep;
  const account = await readPracticeAccountSummary({
    env: input.env,
    transport: input.transport,
    ...(sleep !== undefined ? { sleep } : {}),
  });
  const instrument = await readEurUsdInstrument({
    env: input.env,
    transport: input.transport,
    ...(sleep !== undefined ? { sleep } : {}),
  });

  let quoteObservation: PracticeEurUsdQuoteObservation | null = null;
  let quoteReader: PracticeReaderOutcome;
  if (!instrument.ok) {
    quoteReader = unavailable(false, "missing_instrument");
  } else {
    const quote = await readPracticeEurUsdQuoteObservation({
      env: input.env,
      transport: input.transport,
      nowMs: clock(),
      displayPrecision: instrument.value.displayPrecision,
      clock,
      ...(sleep !== undefined ? { sleep } : {}),
    });
    if (!quote.ok) {
      quoteReader = unavailable(true, quote.reason);
    } else {
      quoteObservation = quote.value;
      quoteReader = {
        attempted: true,
        ok: quote.value.validity === "valid",
        reason: quote.value.reason,
        quality: quote.value.validity === "valid" ? "valid" : quote.value.validity,
      };
    }
  }

  let transactionRetrieval: PracticeTransactionRetrieval | null = null;
  let dailyLossReader: PracticeReaderOutcome;
  if (!account.ok) {
    dailyLossReader = unavailable(false, "missing_account_summary");
  } else {
    transactionRetrieval = await retrievePracticeUtcDayTransactions({
      env: input.env,
      transport: input.transport,
      nowMs: clock(),
      accountCurrency: account.value.currency,
    });
    dailyLossReader = transactionRetrieval.ok && transactionRetrieval.loss !== null
      ? { attempted: true, ok: true, reason: null, quality: "valid" }
      : { attempted: true, ok: false, reason: transactionRetrieval.reason, quality: "unavailable" };
  }

  const summary: PracticeAccountSummary | null = account.ok ? account.value : null;
  const metadata: EurUsdInstrumentMetadata | null = instrument.ok ? instrument.value : null;
  const quote: PracticeReadinessQuote | null = quoteObservation === null
    ? null
    : {
        bid: quoteObservation.bid,
        ask: quoteObservation.ask,
        tradeable: quoteObservation.tradeable,
        quoteObservedAtMs: quoteObservation.quoteObservedAtMs,
      };

  const observedAtMs = clock();
  return {
    signal,
    readiness: {
      nowMs: observedAtMs,
      summary,
      instrument: metadata,
      quote,
      dailyLoss: null,
      quoteToAccountRate: summary?.currency === "USD" ? 1 : null,
      accountObservedAtMs: account.ok ? observedAtMs : null,
      instrumentObservedAtMs: instrument.ok ? observedAtMs : null,
      halt: input.halt,
    },
    transactionRetrieval,
    readers: {
      account: account.ok
        ? { attempted: true, ok: true, reason: null, quality: "valid" }
        : unavailable(true, account.reason),
      instrument: instrument.ok
        ? { attempted: true, ok: true, reason: null, quality: "valid" }
        : unavailable(true, instrument.reason),
      quote: quoteReader,
      dailyLoss: dailyLossReader,
      signal: signalReader,
    },
    environment,
    providerReason: provider.reason,
    h1Candles: h1.candles,
    h1CandleReasons: h1.reasons,
  };
}

function signalReaderOutcome(signal: OandaSignalReport): PracticeReaderOutcome {
  if (signal.metadata.ledgerStatus !== "ok") {
    return { attempted: true, ok: false, reason: signal.metadata.ledgerStatus, quality: "unavailable" };
  }
  if (signal.metadata.h1LatestCandleUtc === null || signal.metadata.h4LatestCandleUtc === null) {
    return { attempted: true, ok: false, reason: "missing_candle", quality: "missing" };
  }
  if (signal.combined.evidenceStatus !== "EVIDENCE_VALID") {
    return { attempted: true, ok: false, reason: signal.combined.classifierReason, quality: "invalid" };
  }
  return { attempted: true, ok: true, reason: null, quality: "valid" };
}

function unavailable(attempted: boolean, reason: string): PracticeReaderOutcome {
  return { attempted, ok: false, reason, quality: "unavailable" };
}

function trimmed(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}
