import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { verifyCandleDataset } from "../src/jforex/candleProvenance.js";
import { createJforexDemoClient, type AdapterProcess } from "../src/jforex/demoClient.js";
import { openProductionObservation } from "../src/jforex/productionCustody.js";
import { aggregateCompleteBuckets, inspectHistoricalWarmup, joinHistoricalWarmup } from "../src/jforex/historicalWarmup.js";
import { evaluateSignalReadiness, type SignalReadinessInput } from "../src/jforex/signalReadiness.js";
import { evaluateExternalObservation } from "../src/jforex/sessionObservation.js";
import { strategyEvidence } from "./jforex-readiness-fixture.js";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 23, 12, 30, 0);
const ENABLED = {
  TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
  TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
  JFOREX_DEMO_USERNAME: "demo-user",
  JFOREX_DEMO_PASSWORD: "demo-secret",
};

function harness() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let text = "";
  stdin.setEncoding("utf8");
  stdin.on("data", (chunk: string) => {
    text += chunk;
  });
  const exits: Array<(code: number | null) => void> = [];
  const process: AdapterProcess = {
    stdin,
    stdout,
    stderr,
    kill() {
      for (const listener of exits) {
        listener(0);
      }
    },
    onExit(listener) {
      exits.push(listener);
    },
  };
  return {
    process,
    write(message: Record<string, unknown>) {
      stdout.write(`${JSON.stringify(message)}\n`);
    },
    requests() {
      return text.trim().split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line) as Record<string, unknown>);
    },
  };
}

function account(sequence: number, source: "login_cache" | "account_callback" | "sdk_cache_poll", observedAt: number, equity: number | null, usedMargin: number | null) {
  return {
    v: 1,
    kind: "event",
    eventId: `acct-${source}-${sequence}-${observedAt}-${equity ?? "missing"}-${usedMargin ?? "none"}`,
    name: "account",
    accountType: "DEMO",
    global: false,
    currency: equity === null ? "USD" : "CHF",
    equity,
    usedMargin,
    accountState: "OK",
    observedAt,
    observationSource: source,
    observationSequence: sequence,
    orderAuthorized: false,
  };
}

async function connectedClient(io: ReturnType<typeof harness>, now: () => number) {
  const client = createJforexDemoClient({
    env: ENABLED,
    spawnProcess: () => io.process,
    now,
    requestTimeoutMs: 200,
  });
  const starting = client.start();
  io.write({ v: 1, kind: "event", eventId: "e-demo", name: "status", connection: "connected", code: "connected", accountType: "DEMO", global: false });
  io.write({ v: 1, kind: "response", id: "r1", ok: true, code: "connected", connection: "connected" });
  await starting;
  return client;
}

function closedBar(timeframe: "H1" | "H4", timeMs: number, close: number, eventId: string) {
  return {
    v: 1,
    kind: "event",
    eventId,
    name: "closed_bar",
    instrument: "EURUSD",
    timeframe,
    offerSide: "BID",
    origin: timeframe === "H4" ? "bar_feed" : "on_bar",
    timeMs,
    open: close,
    high: close + 0.0002,
    low: close - 0.0002,
    close,
    volume: 1,
    receivedAt: timeMs + (timeframe === "H1" ? HOUR : 4 * HOUR),
    brokerSigned: false,
  };
}

describe("fresh equity observation", () => {
  it("keeps a login cache stale and replaces it only with a newer account callback", async () => {
    const io = harness();
    let clock = NOW;
    const client = await connectedClient(io, () => clock);
    io.write(account(0, "login_cache", NOW, 10_000, 0));
    const cached = client.getAccountSnapshot();
    io.write(accountResponse(io.requests().at(-1)?.id, account(0, "login_cache", clock + 1, 10_000, 0)));
    await expect(cached).resolves.toMatchObject({
      currency: "CHF",
      equity: 10_000,
      usedMargin: 0,
      observedAt: NOW,
      observationSource: "login_cache",
      fresh: false,
      orderAuthorized: false,
    });

    io.write(account(1, "account_callback", NOW, 10_050, 12));
    io.write(account(1, "account_callback", clock, 11_111, 99));
    const updated = client.getAccountSnapshot();
    io.write(accountResponse(io.requests().at(-1)?.id, account(1, "account_callback", NOW, 10_050, 12)));
    await expect(updated).resolves.toMatchObject({
      currency: "CHF",
      equity: 10_050,
      usedMargin: 12,
      observedAt: NOW,
      observationSource: "account_callback",
      observationSequence: 1,
      fresh: true,
    });

    clock = NOW + 11_000;
    const replay = client.getAccountSnapshot();
    io.write(accountResponse(io.requests().at(-1)?.id, { ...account(1, "account_callback", clock, 99_999, 50), currency: "EUR" }));
    await expect(replay).resolves.toMatchObject({
      currency: "CHF",
      equity: 10_050,
      usedMargin: 12,
      observedAt: NOW,
      fresh: false,
      equityStatus: "stale",
    });

    io.write(account(0, "login_cache", clock, 1, 0));
    const older = client.getAccountSnapshot();
    io.write(accountResponse(io.requests().at(-1)?.id, account(0, "login_cache", clock, 1, 0)));
    await expect(older).resolves.toMatchObject({ equity: 10_050, currency: "CHF", usedMargin: 12 });

    io.write(account(2, "account_callback", clock, null, null));
    const missing = client.getAccountSnapshot();
    io.write(accountResponse(io.requests().at(-1)?.id, account(2, "account_callback", clock, null, null)));
    await expect(missing).resolves.toMatchObject({ equity: null, fresh: false, equityStatus: "missing", currency: "USD" });
    const stopping = client.stop();
    io.write({ v: 1, kind: "response", id: io.requests().at(-1)?.id, ok: true, code: "stopped", connection: "stopped" });
    await stopping;
    await expect(client.getAccountSnapshot()).resolves.toBeNull();
    expect(client.evaluateReadiness({
      ...emptyReadiness(clock),
      emergencyHaltObserved: "fail_closed",
    }).state).not.toBe("READINESS_REVIEW_REQUIRED");
  });

  it("accepts a fresh sdk cache poll without relabeling it as a callback", async () => {
    const io = harness();
    let clock = NOW;
    const client = await connectedClient(io, () => clock);
    io.write(account(1, "account_callback", NOW - 11_000, 10_000, 0));
    const stale = client.getAccountSnapshot();
    io.write(accountResponse(io.requests().at(-1)?.id, account(1, "account_callback", NOW - 11_000, 10_000, 0)));
    await expect(stale).resolves.toMatchObject({ observationSource: "account_callback", fresh: false });
    io.write(account(1, "sdk_cache_poll", NOW, 10_000, 4));
    const polled = client.getAccountSnapshot();
    io.write(accountResponse(io.requests().at(-1)?.id, account(1, "sdk_cache_poll", NOW, 10_000, 4)));
    await expect(polled).resolves.toMatchObject({
      observationSource: "sdk_cache_poll",
      equity: 10_000,
      usedMargin: 4,
      observedAt: NOW,
      fresh: true,
    });
    clock = NOW + 1_000;
    io.write(account(1, "sdk_cache_poll", NOW + 1_000, 99_999, 80));
    const replay = client.getAccountSnapshot();
    io.write(accountResponse(io.requests().at(-1)?.id, account(1, "sdk_cache_poll", NOW + 1_000, 99_999, 80)));
    await expect(replay).resolves.toMatchObject({
      observationSource: "sdk_cache_poll",
      equity: 10_000,
      usedMargin: 4,
      observedAt: NOW,
    });
  });
});

describe("process-observed closed bars and deterministic signals", () => {
  it("evaluates callback bars without treating fixtures or labels as broker-signed live data", async () => {
    const sell = strategyEvidence(NOW, "sell_candidate");
    const standing = strategyEvidence(NOW, "standing_trend");
    const buyCloses = sell.hourlyBars.map((bar) => 2.4 - bar.close);
    const io = harness();
    const client = await connectedClient(io, () => NOW);
    expect(client.evaluateObservedSignal()).toMatchObject({ verdict: "NO VALID SIGNAL", reason: "missing_bars", genuineBrokerVerification: false, processObserved: true });

    io.write({
      v: 1,
      kind: "response",
      id: "bars-untrusted",
      ok: true,
      code: "bars",
      connection: "connected",
      report: "bars",
      sourceLabel: "DUKASCOPY_LIVE",
      provenance: "DUKASCOPY_LIVE",
      h1Status: "valid",
      h1Candles: "1,1,1,1,1,1",
    });
    expect(client.evaluateObservedSignal().verdict).toBe("NO VALID SIGNAL");

    feed(io, "H1", sell.hourlyBars);
    feed(io, "H4", sell.fourHourBars);
    const sellSignal = client.evaluateObservedSignal();
    expect(sellSignal).toMatchObject({
      verdict: "SELL CANDIDATE",
      reason: "deterministic_closed_candles",
      brokerSigned: false,
      cryptographicAttestation: false,
      genuineBrokerVerification: false,
      processObserved: true,
      trust: "process_observed_demo_session",
      instrument: "EURUSD",
      hourlyTimeMs: sell.hourlyBars.at(-1)?.timeMs,
      fourHourTimeMs: sell.fourHourBars.at(-1)?.timeMs,
      hourlyClose: sell.hourlyBars.at(-1)?.close,
      fourHourClose: sell.fourHourBars.at(-1)?.close,
    });

    const buyIo = harness();
    const buyClient = await connectedClient(buyIo, () => NOW);
    feed(buyIo, "H1", sell.hourlyBars.map((bar, index) => ({ ...bar, open: buyCloses[index]!, high: buyCloses[index]! + 0.0002, low: buyCloses[index]! - 0.0002, close: buyCloses[index]! })));
    feed(buyIo, "H4", sell.fourHourBars.map((bar, index) => ({ ...bar, open: buyCloses[index]!, high: buyCloses[index]! + 0.0002, low: buyCloses[index]! - 0.0002, close: buyCloses[index]! })));
    expect(buyClient.evaluateObservedSignal().verdict).toBe("BUY CANDIDATE");
    expect(buyClient.evaluateObservedSignal().genuineBrokerVerification).toBe(false);

    const trendIo = harness();
    const trendClient = await connectedClient(trendIo, () => NOW);
    feed(trendIo, "H1", standing.hourlyBars);
    feed(trendIo, "H4", standing.fourHourBars);
    expect(trendClient.evaluateObservedSignal()).toMatchObject({ verdict: "NO VALID SIGNAL", reason: "standing_ema_not_crossover" });

    const last = sell.hourlyBars.at(-1)!;
    io.write(closedBar("H1", last.timeMs, last.close + 0.01, "duplicate-h1"));
    io.write(closedBar("H1", sell.hourlyBars[0]!.timeMs, 1.2, "old-h1"));
    io.write(closedBar("H1", NOW, 1.2, "forming-h1"));
    expect(client.evaluateObservedSignal()).toMatchObject({
      verdict: "SELL CANDIDATE",
      hourlyTimeMs: last.timeMs,
      hourlyClose: last.close,
    });

    const staleIo = harness();
    const staleClient = await connectedClient(staleIo, () => NOW);
    const shift = 5 * 24 * HOUR;
    feed(staleIo, "H1", sell.hourlyBars.map((bar) => ({ ...bar, timeMs: bar.timeMs - shift })));
    feed(staleIo, "H4", sell.fourHourBars.map((bar) => ({ ...bar, timeMs: bar.timeMs - shift })));
    expect(staleClient.evaluateObservedSignal()).toMatchObject({ verdict: "NO VALID SIGNAL", reason: "stale" });

    expect(verifyCandleDataset({ ...sell.dataset, classification: "DUKASCOPY_LIVE" })).toBeNull();
    expect(evaluateExternalObservation(sell.dataset).trust).toBe("rejected");
    expect(evaluateExternalObservation({ classification: "DUKASCOPY_LIVE", provenance: "DUKASCOPY_LIVE", hourly: sell.hourlyBars }).reason).toBe("untrusted_observation");
    const readiness = evaluateSignalReadiness({
      ...emptyReadiness(NOW),
      dataset: sell.dataset,
      hourlyStatus: sell.hourlyStatus,
      fourHourStatus: sell.fourHourStatus,
      decisions: sell.decisions,
      hourlyCloseMs: sell.hourlyCloseMs,
      fourHourCloseMs: sell.fourHourCloseMs,
    });
    expect(readiness.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(readiness.reasonCodes).toContain("wrong_provenance");
    expect(readiness.orderAuthorized).toBe(false);

    for (const lineage of ["historical_file", "backtest", "mock", "fixture"] as const) {
      expect(evaluateExternalObservation({ ...sell.dataset, lineage }).trust).toBe("rejected");
    }

    const stopping = client.stop();
    io.write({ v: 1, kind: "response", id: io.requests().at(-1)?.id, ok: true, code: "stopped", connection: "stopped" });
    await stopping;
    expect(client.evaluateObservedSignal()).toMatchObject({ verdict: "NO VALID SIGNAL", reason: "session_closed", processObserved: false });
    const forged = client.evaluateReadiness({
      ...emptyReadiness(NOW),
      sessionObservation: { classification: "DUKASCOPY_LIVE", brokerSigned: true },
      emergencyHaltObserved: "fail_closed",
    } as never);
    expect(forged.state).not.toBe("READINESS_REVIEW_REQUIRED");
    expect(openProductionObservation({ classification: "DUKASCOPY_LIVE" })).toBeNull();
    expect(openProductionObservation(sell.dataset)).toBeNull();
    const warmup = inspectHistoricalWarmup();
    expect(warmup.ledgerHashMatched).toBe(true);
    expect(warmup.available).toBe(true);
    expect(warmup.reason).toBe("verified_historical_warmup");
    expect(warmup.hourlyBars).toBeGreaterThanOrEqual(200);
    expect(warmup.fourHourBars).toBeGreaterThanOrEqual(200);
    const verifiedWarmup = verifyCandleDataset(warmup.verifiedDataset);
    expect(verifiedWarmup?.classification).toBe("DUKASCOPY_HISTORICAL");
    // Evaluate past the 72h live-evidence window so the assertion holds no matter how far the published data extends.
    const staleNowMs = (verifiedWarmup?.ingestedAtMs ?? 0) + 72 * HOUR + 1;
    const historical = evaluateSignalReadiness({ ...emptyReadiness(staleNowMs), dataset: warmup.verifiedDataset });
    expect(historical.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(historical.reasonCodes).toContain("stale_ingestion");
    expect(historical.orderAuthorized).toBe(false);
    expect(verifyCandleDataset(warmup)).toBeNull();
  });
});

describe("historical warm-up and session snapshot", () => {
  it("aggregates only complete buckets and refuses a non-adjacent live trigger", () => {
    const start = Date.UTC(2026, 10, 2, 0, 0, 0);
    const minutes = Array.from({ length: 60 }, (_, index) => ({
      timeMs: start + index * 60_000,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.15,
      volume: 1,
    }));
    expect(aggregateCompleteBuckets(minutes, HOUR)).toHaveLength(1);
    expect(aggregateCompleteBuckets(minutes.slice(0, 59), HOUR)).toHaveLength(0);
    const hourly = Array.from({ length: 200 }, (_, index) => ({
      timeMs: start + index * HOUR,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.15,
      volume: 1,
    }));
    const fourHour = Array.from({ length: 200 }, (_, index) => ({
      timeMs: start + index * 4 * HOUR,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.15,
      volume: 1,
    }));
    const liveHour = [{ timeMs: start + 210 * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    const liveFour = [{ timeMs: start + 210 * 4 * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    expect(joinHistoricalWarmup(hourly, fourHour, liveHour, liveFour).reason).toBe("warmup_not_adjacent");
    const adjacentHour = [{ timeMs: start + 200 * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    const adjacentFour = [{ timeMs: start + 200 * 4 * HOUR, open: 1.1, high: 1.2, low: 1.0, close: 1.16, volume: 1 }];
    const joined = joinHistoricalWarmup(hourly, fourHour, adjacentHour, adjacentFour);
    expect(joined.joined).toBe(true);
    expect(joined.hourly[joined.hourly.length - 1]?.timeMs).toBe(adjacentHour[0]?.timeMs);
  });

  it("keeps the last observations after the session disconnects", async () => {
    const io = harness();
    const client = await connectedClient(io, () => NOW);
    io.write(account(1, "account_callback", NOW, 10_000, 0));
    io.write({
      v: 1,
      kind: "event",
      eventId: "diag-1",
      name: "diagnostics",
      strategyStarted: true,
      h1Callbacks: 0,
      h4Callbacks: 0,
      accountCallbacks: 1,
      eurusdTicks: 2,
      usdchfTicks: 1,
      lastRejection: "",
    });
    io.write({ v: 1, kind: "event", eventId: "e-down", name: "status", connection: "disconnected", code: "disconnect", accountType: "DEMO", global: false });
    expect(client.terminalReport()).toMatchObject({
      connection: "disconnected",
      diagnostics: { strategyStarted: true, accountCallbacks: 1 },
    });
    expect(client.terminalReport()?.account).toMatchObject({ observationSource: "account_callback", equity: 10_000, accountIdFingerprint: null });
    await expect(client.getAccountSnapshot()).resolves.toBeNull();
    expect(client.evaluateReadiness(emptyReadiness(NOW)).state).not.toBe("READINESS_REVIEW_REQUIRED");
  });

  it("keeps an H1 rejection after a later H4 diagnostic", async () => {
    const io = harness();
    const client = await connectedClient(io, () => NOW);
    io.write({
      v: 1,
      kind: "event",
      eventId: "diag-h1",
      name: "diagnostics",
      strategyStarted: true,
      h1Callbacks: 1,
      h1Rejected: 1,
      h1RejectionReason: "forming_bar",
      h1RejectionCounts: "forming_bar:1,invalid_ohlc:0,other:0",
      h1OpenTimestamp: NOW,
      h1CloseTimestamp: NOW + HOUR,
    });
    io.write({
      v: 1,
      kind: "event",
      eventId: "diag-h4",
      name: "diagnostics",
      strategyStarted: true,
      h4Callbacks: 1,
      h4Accepted: 1,
      h4AcceptedOpen: NOW - 4 * HOUR,
      lastRejection: "",
    });
    expect(client.sessionDiagnostics()).toMatchObject({
      h1RejectionReason: "forming_bar",
      h1Rejected: 1,
      h4Accepted: 1,
    });
    const stopping = client.stop();
    io.write({ v: 1, kind: "response", id: io.requests().at(-1)?.id, ok: true, code: "stopped", connection: "stopped" });
    await stopping;
    expect(client.evaluateObservedSignal()).toMatchObject({ reason: "session_closed", processObserved: false });
  });
});

function feed(io: ReturnType<typeof harness>, timeframe: "H1" | "H4", bars: readonly { timeMs: number; close: number }[]) {
  bars.forEach((bar, index) => {
    io.write(closedBar(timeframe, bar.timeMs, bar.close, `${timeframe}-${index}-${bar.timeMs}`));
  });
}

function accountResponse(id: unknown, message: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...message };
  delete copy.name;
  delete copy.eventId;
  delete copy.kind;
  return {
    ...copy,
    v: 1,
    kind: "response",
    id,
    ok: true,
    code: "account",
    connection: "connected",
    equityStatus: message.equity === null ? "missing" : "valid",
  };
}

function emptyReadiness(nowMs: number): SignalReadinessInput {
  return {
    hourlyStatus: "valid",
    fourHourStatus: "valid",
    decisions: [],
    hourlyCloseMs: null,
    fourHourCloseMs: null,
    nowMs,
    dataset: null,
    formingBarIncluded: false,
    geminiRecommended: null,
    preflightRequested: false,
    seenSignalIds: [],
    accountFingerprint: null,
    quoteTimestampMs: null,
    quoteFresh: null,
    bookKnown: null,
    bookObservedAtMs: null,
    previewCapture: null,
    previewPlan: null,
    userDecisionsComplete: false,
    riskPercent: null,
    positionLots: null,
    projectedUtilizationPercent: null,
    marginClaimedBrokerConfirmed: false,
    quoteSessionId: null,
    bookSessionId: null,
  };
}
