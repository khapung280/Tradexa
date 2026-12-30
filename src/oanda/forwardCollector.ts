import { fetchPracticeCandles, type OandaTransport } from "./client.js";
import { durationMs, type OandaAcceptedCandle, type OandaGranularity } from "./candles.js";
import { appendOandaCandle, fingerprintOandaAccount, OANDA_PRACTICE_LEDGER_RELATIVE_PATH, readOandaLedger, type OandaLedgerRecord } from "./ledger.js";
import { readOandaConfig } from "./marketData.js";
import { classifyOandaStep, oandaCandleOpenIsClosed } from "./session.js";

const CLOSED = {
  ordersEnabled: false as const,
  orderAuthorized: false as const,
  executionAvailable: false as const,
  liveTrading: false as const,
  signalEligible: false as const,
  activeProvider: "jforex" as const,
  cutover: "not_approved" as const,
};

export type ForwardFrameResult = {
  readonly timeframe: OandaGranularity;
  readonly status: "NO_NEW_COMPLETED_CANDLES" | "APPENDED" | "REJECTED";
  readonly reason: string | null;
  readonly appended: number;
  readonly duplicates: number;
  readonly fromMs: number | null;
  readonly toMs: number | null;
  readonly epochId: string | null;
};

export type ForwardCollectionResult = {
  readonly h1: ForwardFrameResult;
  readonly h4: ForwardFrameResult;
} & typeof CLOSED;

/**
 * Appends completed Practice candles that open after the latest accepted candle.
 * A direct `appendOandaCandle` call still stores a non-weekend hole as a new epoch.
 * This runner does not make that call unless `classifyOandaStep` returns
 * `contiguous` or `weekend_closure`.
 * The injected transport is the only network path. No scheduler is started.
 */
export async function collectOandaForwardCandles(input: {
  env: NodeJS.ProcessEnv;
  nowMs: number;
  transport: OandaTransport;
  path?: string;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}): Promise<ForwardCollectionResult> {
  const path = input.path ?? OANDA_PRACTICE_LEDGER_RELATIVE_PATH;
  const h1 = await collectTimeframe(input, path, "H1");
  const h4 = await collectTimeframe(input, path, "H4");
  return { ...CLOSED, h1, h4 };
}

/** Ledger-join decision. Weekend membership uses the OANDA New York session. */
export function evaluateForwardStep(
  previousOpenMs: number,
  nextOpenMs: number,
  duration: number,
): "contiguous" | "weekend_closure" | "duplicate" | "gap" | "out_of_order" | "epoch_reset_rejected" {
  const step = classifyOandaStep(previousOpenMs, nextOpenMs, duration);
  if (step === "contiguous" || step === "weekend_closure" || step === "duplicate") return step;
  if (step === "gap" || step === "out_of_order") return step;
  return "epoch_reset_rejected";
}

async function collectTimeframe(
  input: {
    env: NodeJS.ProcessEnv;
    nowMs: number;
    transport: OandaTransport;
    sleep?: (ms: number) => Promise<void>;
    timeoutMs?: number;
  },
  path: string,
  timeframe: OandaGranularity,
): Promise<ForwardFrameResult> {
  try {
    const read = readOandaLedger(path);
    if (read.status !== "ok") {
      return frame(timeframe, "REJECTED", read.status === "missing" ? "no_baseline" : read.reason, 0, 0, null, null, null);
    }
    const config = readOandaConfig(input.env);
    if (!config.ok) {
      return frame(timeframe, "REJECTED", config.reason, 0, 0, null, null, null);
    }
    const fingerprint = fingerprintOandaAccount(config.accountId);
    if (fingerprint === null) {
      return frame(timeframe, "REJECTED", "invalid_account_id", 0, 0, null, null, null);
    }
    const bound = read.records[0]?.accountFingerprint;
    if (bound !== undefined && bound !== fingerprint) {
      return frame(timeframe, "REJECTED", "account_fingerprint_changed", 0, 0, null, null, null);
    }
    const latest = read.records.filter((record) => record.timeframe === timeframe).at(-1);
    if (latest === undefined) {
      return frame(timeframe, "REJECTED", "no_baseline", 0, 0, null, null, null);
    }
    const duration = durationMs(timeframe);
    const fromMs = latest.timeMs + duration;
    const toMs = completedExclusiveEnd(input.nowMs, duration);
    if (toMs === null) {
      return frame(timeframe, "REJECTED", "invalid_clock", 0, 0, null, null, latest.epochId);
    }
    if (fromMs >= toMs) {
      return frame(timeframe, "NO_NEW_COMPLETED_CANDLES", null, 0, 0, fromMs, toMs, latest.epochId);
    }
    return await appendForwardWindow(input, path, timeframe, latest, fromMs, toMs, duration);
  } catch {
    return frame(timeframe, "REJECTED", "forward_failed", 0, 0, null, null, null);
  }
}

async function appendForwardWindow(
  input: {
    env: NodeJS.ProcessEnv;
    nowMs: number;
    transport: OandaTransport;
    sleep?: (ms: number) => Promise<void>;
    timeoutMs?: number;
  },
  path: string,
  timeframe: OandaGranularity,
  latest: OandaLedgerRecord,
  fromMs: number,
  toMs: number,
  duration: number,
): Promise<ForwardFrameResult> {
  let lastAccepted = latest.timeMs;
  let epochId = latest.epochId;
  let scan = latest.timeMs;
  let appended = 0;
  let duplicates = 0;
  while (scan + duration < toMs) {
    const candidate = scan + duration;
    if (oandaCandleOpenIsClosed(candidate)) {
      scan = candidate;
      continue;
    }
    const page = await fetchPracticeCandles({
      env: input.env,
      granularity: timeframe,
      fromMs: candidate,
      toMs: candidate + duration,
      nowMs: input.nowMs,
      transport: input.transport,
      ...(input.sleep !== undefined ? { sleep: input.sleep } : {}),
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    });
    if (!page.ok) {
      const reason = page.reason === "empty" ? "gap" : page.reason;
      return frame(timeframe, "REJECTED", reason, appended, duplicates, fromMs, toMs, epochId);
    }
    const candle = page.candles[0];
    if (page.candles.length !== 1 || candle === undefined || candle.timeMs !== candidate) {
      return frame(timeframe, "REJECTED", "unexpected_candle", appended, duplicates, fromMs, toMs, epochId);
    }
    const step = evaluateForwardStep(lastAccepted, candle.timeMs, duration);
    if (step === "gap" || step === "out_of_order" || step === "epoch_reset_rejected") {
      return frame(timeframe, "REJECTED", step, appended, duplicates, fromMs, toMs, epochId);
    }
    const written = appendOandaCandle(path, {
      accountId: accountIdFrom(input.env),
      candle: candlePayload(candle),
      granularity: timeframe,
      acquisition: "forward_rest",
      acceptedAtMs: input.nowMs,
      nowMs: input.nowMs,
    });
    if (!written.ok) {
      return frame(timeframe, "REJECTED", written.reason, appended, duplicates, fromMs, toMs, epochId);
    }
    if (written.gap || written.epochId !== epochId || written.continuity === "epoch_start") {
      return frame(timeframe, "REJECTED", "epoch_reset_rejected", appended, duplicates, fromMs, toMs, epochId);
    }
    if (written.duplicate) duplicates += 1;
    else appended += 1;
    lastAccepted = candle.timeMs;
    epochId = written.epochId;
    scan = candidate;
  }
  if (appended === 0 && duplicates === 0) {
    return frame(timeframe, "NO_NEW_COMPLETED_CANDLES", null, 0, 0, fromMs, toMs, epochId);
  }
  return frame(timeframe, "APPENDED", null, appended, duplicates, fromMs, toMs, epochId);
}

function completedExclusiveEnd(nowMs: number, duration: number): number | null {
  if (!Number.isInteger(nowMs) || nowMs <= 0 || !Number.isInteger(duration) || duration <= 0) return null;
  return nowMs - (nowMs % duration);
}

function accountIdFrom(env: NodeJS.ProcessEnv): string {
  const config = readOandaConfig(env);
  return config.ok ? config.accountId : "";
}

function candlePayload(candle: OandaAcceptedCandle): Record<string, unknown> {
  return {
    complete: true,
    volume: candle.volume,
    time: new Date(candle.timeMs).toISOString(),
    bid: {
      o: priceText(candle.open),
      h: priceText(candle.high),
      l: priceText(candle.low),
      c: priceText(candle.close),
    },
  };
}

function priceText(value: number): string {
  return value.toFixed(5);
}

function frame(
  timeframe: OandaGranularity,
  status: ForwardFrameResult["status"],
  reason: string | null,
  appended: number,
  duplicates: number,
  fromMs: number | null,
  toMs: number | null,
  epochId: string | null,
): ForwardFrameResult {
  return { timeframe, status, reason, appended, duplicates, fromMs, toMs, epochId };
}
