import { classifyDemoStep, type DemoCallbackOrigin, type DemoContinuity } from "./demoCandleStore.js";
import { evaluateClosedCandleStrategies, type LiveCandle, type StrategyVerdict } from "./liveCandles.js";

/**
 * Process-observed DEMO session candles.
 *
 * Trust model:
 * - `IStrategy.onBar` delivers a completed H1 bar. That origin is `on_bar`.
 * - `IBarFeedListener` delivers the EURUSD H4 bid feed. That origin is `bar_feed`.
 * - An H4 bar from `onBar`, or an H1 bar from the feed, does not enter the series and does not consume the open.
 * - `history_backfill` is evidence only. It never enters the arrays passed to the strategy.
 * - A JSON label, including `DUKASCOPY_LIVE`, cannot enter this ledger.
 * - Historical, backtest, mock, and fixture datasets stay on `verifyCandleDataset` and are not accepted here.
 * - An unexpected gap ends the current epoch. Previous candles stay out of the active series.
 * - `genuineBrokerVerification` stays false. A unit-test child process is not a broker session.
 */
const sessionBrand = Symbol("tradexa.processObservedDemoSession");

const HOUR_MS = 3_600_000;

export type ObservedSignal = {
  verdict: StrategyVerdict | "NO VALID SIGNAL";
  reason: string;
  brokerSigned: false;
  cryptographicAttestation: false;
  genuineBrokerVerification: false;
  processObserved: boolean;
  trust: "process_observed_demo_session" | "rejected";
  instrument: "EURUSD" | null;
  hourlyTimeMs: number | null;
  fourHourTimeMs: number | null;
  hourlyClose: number | null;
  fourHourClose: number | null;
  decisions: { timeframe: "H1" | "H4"; id: string; decision: string }[];
};

/**
 * Deterministic outcome of a single closed-bar ingestion attempt.
 * "quarantined" means the bar was retained as non-strategy evidence.
 * "rejected" is reserved for an inactive (closed) session.
 */
export type RecordOutcome =
  | "accepted"
  | "quarantined"
  | "rejected"
  | "wrong_instrument"
  | "wrong_offer_side"
  | "wrong_origin"
  | "wrong_timeframe"
  | "label_rejected"
  | "invalid_candle"
  | "forming_bar"
  | "duplicate_bar"
  | "conflicting_bar"
  | "out_of_order";

export type AcceptedCallback = {
  timeframe: "H1" | "H4";
  origin: DemoCallbackOrigin;
  continuity: DemoContinuity;
  epochId: string;
  candle: LiveCandle;
};

export type SessionLedger = {
  activate: () => void;
  retire: () => void;
  recordClosedBar: (message: Record<string, unknown>, nowMs: number) => RecordOutcome;
  /**
   * Evidence intake for IHistory bars. These candles are not strategy input and are not
   * returned by the active series.
   */
  recordBackfillBar: (message: Record<string, unknown>, nowMs: number) => RecordOutcome;
  evaluate: (nowMs: number) => ObservedSignal;
  counts: () => { hourly: number; fourHour: number; hourlyTimeMs: number | null; fourHourTimeMs: number | null };
  originCounts: () => { onBar: number; barFeed: number; backfill: number };
  lastAcceptance: () => AcceptedCallback | null;
  peekPending: () => readonly AcceptedCallback[];
  markPersisted: (count: number) => void;
  restoreActiveEpoch: (input: { hourly: readonly LiveCandle[]; fourHour: readonly LiveCandle[]; hourlyEpochId: string | null; fourHourEpochId: string | null }) => void;
  blockSeries: (reason: string) => void;
};

export function createSessionLedger(): SessionLedger {
  let active = false;
  let blockedReason: string | null = null;
  const hourly: LiveCandle[] = [];
  const fourHour: LiveCandle[] = [];
  const backfillHourly: LiveCandle[] = [];
  const backfillFourHour: LiveCandle[] = [];
  const pending: AcceptedCallback[] = [];
  let hourlyEpoch = "";
  let fourHourEpoch = "";
  let acceptedOnBar = 0;
  let acceptedBarFeed = 0;
  let acceptedBackfill = 0;
  let lastAccepted: AcceptedCallback | null = null;

  function clear(): void {
    hourly.length = 0;
    fourHour.length = 0;
    backfillHourly.length = 0;
    backfillFourHour.length = 0;
    pending.length = 0;
    hourlyEpoch = "";
    fourHourEpoch = "";
    acceptedOnBar = 0;
    acceptedBarFeed = 0;
    acceptedBackfill = 0;
    lastAccepted = null;
    blockedReason = null;
  }

  function screen(message: Record<string, unknown>, nowMs: number, origin: string): { candle: LiveCandle; timeframe: "H1" | "H4" } | RecordOutcome {
    if (!active) {
      return "rejected";
    }
    if (message.instrument !== "EURUSD") {
      return "wrong_instrument";
    }
    if (message.offerSide !== "BID") {
      return "wrong_offer_side";
    }
    if (message.origin !== origin) {
      return "wrong_origin";
    }
    if (message.timeframe !== "H1" && message.timeframe !== "H4") {
      return "wrong_timeframe";
    }
    if (message.brokerSigned === true || message.provenance === "DUKASCOPY_LIVE" || message.classification === "DUKASCOPY_LIVE") {
      return "label_rejected";
    }
    const candle = candleFrom(message);
    if (candle === null) {
      return "invalid_candle";
    }
    const duration = message.timeframe === "H1" ? HOUR_MS : 4 * HOUR_MS;
    if (candle.timeMs + duration > nowMs) {
      return "forming_bar";
    }
    return { candle, timeframe: message.timeframe };
  }

  function recordCallback(message: Record<string, unknown>, nowMs: number, origin: DemoCallbackOrigin): RecordOutcome {
    const screened = screen(message, nowMs, origin);
    if (typeof screened === "string") {
      return screened;
    }
    const { candle, timeframe } = screened;
    if (timeframe === "H1" && origin !== "on_bar") {
      return "wrong_origin";
    }
    if (timeframe === "H4" && origin !== "bar_feed") {
      return "wrong_origin";
    }
    const series = timeframe === "H1" ? hourly : fourHour;
    const duration = timeframe === "H1" ? HOUR_MS : 4 * HOUR_MS;
    const previous = series[series.length - 1];
    let continuity: DemoContinuity;
    let epochId: string;
    if (previous === undefined) {
      continuity = "epoch_start";
      epochId = `e-${candle.timeMs}`;
    } else if (candle.timeMs === previous.timeMs) {
      return sameCandle(candle, previous) ? "duplicate_bar" : "conflicting_bar";
    } else if (candle.timeMs < previous.timeMs) {
      return "out_of_order";
    } else {
      const step = classifyDemoStep(previous.timeMs, candle.timeMs, duration);
      if (step === "gap") {
        series.length = 0;
        continuity = "epoch_start";
        epochId = `e-${candle.timeMs}`;
      } else if (step === "contiguous" || step === "weekend_closure") {
        continuity = step;
        epochId = timeframe === "H1" ? hourlyEpoch : fourHourEpoch;
      } else {
        return "out_of_order";
      }
    }
    const accepted: AcceptedCallback = { timeframe, origin, continuity, epochId, candle: Object.freeze(candle) };
    series.push(accepted.candle);
    pending.push(accepted);
    lastAccepted = accepted;
    if (timeframe === "H1") {
      hourlyEpoch = epochId;
    } else {
      fourHourEpoch = epochId;
    }
    if (origin === "on_bar") {
      acceptedOnBar += 1;
    } else {
      acceptedBarFeed += 1;
    }
    return "accepted";
  }

  return {
    activate() {
      active = true;
    },
    retire() {
      active = false;
      clear();
    },
    recordClosedBar(message, nowMs) {
      if (message.origin !== "on_bar" && message.origin !== "bar_feed") {
        return "wrong_origin";
      }
      return recordCallback(message, nowMs, message.origin);
    },
    recordBackfillBar(message, nowMs) {
      const screened = screen(message, nowMs, "history_backfill");
      if (typeof screened === "string") {
        return screened;
      }
      const evidence = screened.timeframe === "H1" ? backfillHourly : backfillFourHour;
      const previous = evidence[evidence.length - 1];
      if (previous !== undefined) {
        if (screened.candle.timeMs < previous.timeMs) {
          return "out_of_order";
        }
        if (screened.candle.timeMs === previous.timeMs) {
          return sameCandle(screened.candle, previous) ? "duplicate_bar" : "conflicting_bar";
        }
      }
      evidence.push(Object.freeze(screened.candle));
      acceptedBackfill += 1;
      return "quarantined";
    },
    originCounts() {
      return { onBar: acceptedOnBar, barFeed: acceptedBarFeed, backfill: acceptedBackfill };
    },
    lastAcceptance() {
      return lastAccepted;
    },
    peekPending() {
      return pending;
    },
    markPersisted(count) {
      pending.splice(0, count);
    },
    restoreActiveEpoch(input) {
      hourly.length = 0;
      fourHour.length = 0;
      for (const candle of input.hourly) {
        hourly.push(Object.freeze({ ...candle }));
      }
      for (const candle of input.fourHour) {
        fourHour.push(Object.freeze({ ...candle }));
      }
      hourlyEpoch = input.hourlyEpochId ?? "";
      fourHourEpoch = input.fourHourEpochId ?? "";
    },
    blockSeries(reason) {
      blockedReason = reason;
      hourly.length = 0;
      fourHour.length = 0;
    },
    counts() {
      return {
        hourly: hourly.length,
        fourHour: fourHour.length,
        hourlyTimeMs: hourly[hourly.length - 1]?.timeMs ?? null,
        fourHourTimeMs: fourHour[fourHour.length - 1]?.timeMs ?? null,
      };
    },
    evaluate(nowMs) {
      if (!active) {
        return rejected("session_closed");
      }
      if (blockedReason !== null) {
        return observed("NO VALID SIGNAL", blockedReason, null, null, null, null, []);
      }
      const evaluated = evaluateClosedCandleStrategies({ hourly, fourHour, nowMs });
      const hourlyCandle = hourly[hourly.length - 1];
      const fourHourCandle = fourHour[fourHour.length - 1];
      if (evaluated.hourlyStatus !== "valid" || evaluated.fourHourStatus !== "valid") {
        return observed("NO VALID SIGNAL", evaluated.hourlyStatus !== "valid" ? evaluated.hourlyStatus : evaluated.fourHourStatus, null, null, null, null, []);
      }
      const verdict = evaluated.verdict === "BUY CANDIDATE" || evaluated.verdict === "SELL CANDIDATE"
        ? evaluated.verdict
        : "NO VALID SIGNAL";
      return observed(
        verdict,
        signalReason(evaluated.verdict, evaluated.decisions),
        hourlyCandle?.timeMs ?? null,
        fourHourCandle?.timeMs ?? null,
        hourlyCandle?.close ?? null,
        fourHourCandle?.close ?? null,
        evaluated.decisions,
      );
    },
  };
}

/** External objects, labels, and sealed non-live datasets are not session observations. */
export function evaluateExternalObservation(value: unknown): ObservedSignal {
  if (value !== null && typeof value === "object" && sessionBrand in value) {
    return rejected("brand_is_not_a_credential");
  }
  return rejected("untrusted_observation");
}

function candleFrom(message: Record<string, unknown>): LiveCandle | null {
  const timeMs = finite(message.timeMs);
  const open = finite(message.open);
  const high = finite(message.high);
  const low = finite(message.low);
  const close = finite(message.close);
  const volume = finite(message.volume);
  if (timeMs === null || open === null || high === null || low === null || close === null || volume === null) {
    return null;
  }
  if (timeMs <= 0 || open <= 0 || high <= 0 || low <= 0 || close <= 0 || volume < 0) {
    return null;
  }
  if (high < low || high < open || high < close || low > open || low > close) {
    return null;
  }
  return { timeMs, open, high, low, close, volume };
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Two candles at the same timestamp are an exact duplicate only when every value matches. */
function sameCandle(candle: LiveCandle, previous: LiveCandle): boolean {
  return candle.open === previous.open
    && candle.high === previous.high
    && candle.low === previous.low
    && candle.close === previous.close
    && candle.volume === previous.volume;
}

function signalReason(
  verdict: StrategyVerdict,
  decisions: readonly { id: string; decision: string }[],
): string {
  if (verdict === "BUY CANDIDATE" || verdict === "SELL CANDIDATE") {
    return "deterministic_closed_candles";
  }
  const entries = decisions.filter((item) => item.decision === "buy" || item.decision === "sell");
  if (entries.length > 0 && entries.every((item) => item.id === "EMA_TREND")) {
    return "standing_ema_not_crossover";
  }
  if (verdict === "STRATEGY DISAGREEMENT") {
    return "strategy_disagreement";
  }
  return "no_valid_signal";
}

function observed(
  verdict: ObservedSignal["verdict"],
  reason: string,
  hourlyTimeMs: number | null,
  fourHourTimeMs: number | null,
  hourlyClose: number | null,
  fourHourClose: number | null,
  decisions: ObservedSignal["decisions"],
): ObservedSignal {
  return {
    verdict,
    reason,
    brokerSigned: false,
    cryptographicAttestation: false,
    genuineBrokerVerification: false,
    processObserved: true,
    trust: "process_observed_demo_session",
    instrument: "EURUSD",
    hourlyTimeMs,
    fourHourTimeMs,
    hourlyClose,
    fourHourClose,
    decisions,
  };
}

function rejected(reason: string): ObservedSignal {
  return {
    verdict: "NO VALID SIGNAL",
    reason,
    brokerSigned: false,
    cryptographicAttestation: false,
    genuineBrokerVerification: false,
    processObserved: false,
    trust: "rejected",
    instrument: null,
    hourlyTimeMs: null,
    fourHourTimeMs: null,
    hourlyClose: null,
    fourHourClose: null,
    decisions: [],
  };
}
