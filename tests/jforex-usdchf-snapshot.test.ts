import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { createJforexDemoClient, type AdapterProcess } from "../src/jforex/demoClient.ts";
import { evaluateQuote } from "../src/jforex/demoProtocol.ts";

const NOW = Date.UTC(2026, 10, 23, 12, 25, 49);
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

function usdChf(eventId: string, bid: number, ask: number, timestamp: number) {
  return {
    v: 1,
    kind: "event",
    eventId,
    name: "instrument",
    symbol: "EURUSD",
    instrumentName: "EUR/USD",
    usdChfBid: bid,
    usdChfAsk: ask,
    usdChfTimestamp: timestamp,
    observedAfterTick: true,
    exposureStatus: "available",
    filledOrderCount: 0,
    pendingOrderCount: 0,
  };
}

async function connectedClient(io: ReturnType<typeof harness>) {
  const client = createJforexDemoClient({
    env: ENABLED,
    spawnProcess: () => io.process,
    now: () => NOW,
    requestTimeoutMs: 200,
  });
  const starting = client.start();
  io.write({ v: 1, kind: "event", eventId: "e-demo", name: "status", connection: "connected", code: "connected", accountType: "DEMO", global: false });
  io.write({ v: 1, kind: "response", id: "r1", ok: true, code: "connected", connection: "connected" });
  await starting;
  return client;
}

describe("USDCHF live snapshot updates", () => {
  it("keeps the newest USDCHF tick and rejects an older callback", async () => {
    const io = harness();
    const quotes: number[] = [];
    const client = await connectedClient(io);
    const first = NOW - 2_000;
    const second = NOW - 1_000;
    const third = NOW - 100;
    io.write(usdChf("u1", 0.8371, 0.8372, first));
    const firstRead = client.getInstrument();
    const firstRequest = io.requests().at(-1);
    io.write({ v: 1, kind: "response", id: firstRequest?.id, ok: true, code: "instrument", connection: "connected", report: "instrument", usdChfBid: 0.8371, usdChfAsk: 0.8372, usdChfTimestamp: first, observedAfterTick: true });
    await expect(firstRead).resolves.toMatchObject({ usdChfBid: 0.8371, usdChfAsk: 0.8372, usdChfTimestamp: first, symbol: "EURUSD" });

    io.write(usdChf("u2", 0.8373, 0.8374, second));
    io.write(usdChf("u3", 0.8375, 0.8376, third));
    io.write(usdChf("u-old", 0.8301, 0.8302, first));
    io.write(usdChf("u-same", 0.1111, 0.1112, third));
    const latest = client.getInstrument();
    const latestRequest = io.requests().at(-1);
    io.write({ v: 1, kind: "response", id: latestRequest?.id, ok: true, code: "instrument", connection: "connected", report: "instrument", usdChfBid: 0.8301, usdChfAsk: 0.8302, usdChfTimestamp: first, observedAfterTick: true });
    await expect(latest).resolves.toMatchObject({ usdChfBid: 0.8375, usdChfAsk: 0.8376, usdChfTimestamp: third });

    const subscribed = client.subscribeQuotes((quote) => quotes.push(quote.bid));
    io.write({ v: 1, kind: "response", id: io.requests().at(-1)?.id, ok: true, code: "subscribed", connection: "connected" });
    io.write({ v: 1, kind: "event", eventId: "q-stale", name: "quote", symbol: "EURUSD", bid: 1.09, ask: 1.0902, timestamp: NOW - 20_000, connection: "connected" });
    io.write({ v: 1, kind: "event", eventId: "q-fresh", name: "quote", symbol: "EURUSD", bid: 1.09604, ask: 1.09608, timestamp: NOW, connection: "connected" });
    await expect(subscribed).resolves.toMatchObject({ ok: true });
    expect(quotes).toEqual([1.09604]);
    expect(evaluateQuote({ symbol: "EURUSD", bid: 1.09, ask: 1.0902, timestamp: NOW - 20_000, nowMs: NOW, maxAgeMs: 15_000 }).reason).toBe("stale");
  });
});
