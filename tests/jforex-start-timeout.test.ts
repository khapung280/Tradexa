import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createJforexDemoClient, type AdapterProcess } from "../src/jforex/demoClient.ts";
import { demoStartTimeoutMs, javaConnectBudgetMs } from "../src/jforex/demoProtocol.ts";

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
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
  let killed = false;
  const exits: Array<(code: number | null) => void> = [];
  stdin.setEncoding("utf8");
  stdin.on("data", (chunk: string) => {
    text += chunk;
  });
  const process: AdapterProcess = {
    stdin,
    stdout,
    stderr,
    kill() {
      killed = true;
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
    killed: () => killed,
    write(message: Record<string, unknown>) {
      stdout.write(`${JSON.stringify(message)}\n`);
    },
    requests() {
      return text.trim().split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line) as Record<string, unknown>);
    },
  };
}

function status(eventId: string, accountType: string | null, connection = "connected") {
  return { v: 1, kind: "event", eventId, name: "status", connection, code: connection, accountType, global: false };
}

function startResponse(ok: boolean, code: string, connection: string) {
  return { v: 1, kind: "response", id: "r1", ok, code, connection };
}

describe("DEMO start response timeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the Node wait 15 seconds past the Java 95-second budget", () => {
    expect(javaConnectBudgetMs({})).toBe(95_000);
    expect(demoStartTimeoutMs({})).toBe(110_000);
    expect(demoStartTimeoutMs({}) - javaConnectBudgetMs({})).toBe(15_000);
    expect(demoStartTimeoutMs({}, 40)).toBe(40);
    expect(demoStartTimeoutMs({}, undefined, 80)).toBe(80);
  });

  it("accepts a start response that arrives at the end of the Java budget", async () => {
    vi.useFakeTimers();
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW });
    const starting = client.start();
    io.write(status("e1", "DEMO"));
    await vi.advanceTimersByTimeAsync(95_000);
    let settled = false;
    void starting.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    io.write(startResponse(true, "connected", "connected"));
    await expect(starting).resolves.toMatchObject({ ok: true, code: "connected", connection: "connected" });
    const reading = client.getAccountSnapshot();
    io.write({ v: 1, kind: "response", id: "r2", ok: true, code: "connected", connection: "connected", name: undefined, equityStatus: "valid", observedAt: NOW, currency: "CHF", accountState: "OK", equity: 10000, usedMargin: 0, accountType: "DEMO" });
    await expect(reading).resolves.toMatchObject({ currency: "CHF", accountState: "OK", equity: 10000, usedMargin: 0, orderAuthorized: false });
    const stopping = client.stop();
    io.write({ v: 1, kind: "response", id: "r3", ok: true, code: "stopped", connection: "stopped" });
    await stopping;
    expect(io.killed()).toBe(true);
    expect(io.requests().some((item) => item.op === "stop")).toBe(true);
  });

  it("fails closed on a genuine timeout and still stops", async () => {
    vi.useFakeTimers();
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW });
    const starting = client.start();
    io.write(status("e1", "DEMO"));
    await vi.advanceTimersByTimeAsync(110_000);
    await expect(starting).resolves.toMatchObject({ ok: false, code: "timeout" });
    io.write(startResponse(true, "connected", "connected"));
    await expect(client.getAccountSnapshot()).resolves.toBeNull();
    await expect(client.subscribeQuotes(() => undefined)).resolves.toMatchObject({ ok: false, code: "demo_identity_required" });
    const stopping = client.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    await stopping;
    expect(io.killed()).toBe(true);
    expect(io.requests().some((item) => item.op === "stop")).toBe(true);
  });

  it("does not treat a connection failure as a timeout", async () => {
    const io = harness();
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => io.process,
      now: () => NOW,
      requestTimeoutMs: 200,
    });
    const starting = client.start();
    io.write(status("e1", null, "failed"));
    io.write(startResponse(false, "connection_failed", "failed"));
    await expect(starting).resolves.toMatchObject({ ok: false, code: "connection_failed", connection: "failed" });
    await expect(client.getAccountSnapshot()).resolves.toBeNull();
  });

  it("refuses account and quote reads when connected without DEMO identity", async () => {
    const io = harness();
    const quotes: number[] = [];
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => io.process,
      now: () => NOW,
      requestTimeoutMs: 200,
    });
    const starting = client.start();
    io.write(status("e1", null));
    io.write({ v: 1, kind: "event", eventId: "acct", name: "account", accountType: null, currency: "CHF", equity: 10000, usedMargin: 0, accountState: "OK" });
    io.write(startResponse(true, "connected", "connected"));
    await expect(starting).resolves.toMatchObject({ ok: true, code: "connected", connection: "connected" });
    await expect(client.getAccountSnapshot()).resolves.toBeNull();
    await expect(client.getInstrument()).resolves.toBeNull();
    await expect(client.subscribeQuotes((quote) => quotes.push(quote.bid))).resolves.toMatchObject({ ok: false, code: "demo_identity_required" });
    io.write({ v: 1, kind: "event", eventId: "q1", name: "quote", symbol: "EURUSD", bid: 1.1, ask: 1.1002, timestamp: NOW, connection: "connected" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(quotes).toEqual([]);
    expect(io.requests().some((item) => item.op === "account" || item.op === "subscribe" || item.op === "instrument")).toBe(false);
    const stopping = client.stop();
    io.write({ v: 1, kind: "response", id: "r2", ok: true, code: "stopped", connection: "stopped" });
    await stopping;
    expect(io.killed()).toBe(true);
  });

  it("permits read-only continuation only after a verified DEMO status", async () => {
    const io = harness();
    const quotes: number[] = [];
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => io.process,
      now: () => NOW,
      requestTimeoutMs: 200,
    });
    const starting = client.start();
    io.write(status("e-live", "LIVE"));
    io.write(startResponse(false, "live_rejected", "rejected"));
    await expect(starting).resolves.toMatchObject({ ok: false, code: "live_rejected" });
    await expect(client.getAccountSnapshot()).resolves.toBeNull();

    const demo = harness();
    const demoClient = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => demo.process,
      now: () => NOW,
      requestTimeoutMs: 200,
    });
    const demoStart = demoClient.start();
    demo.write(status("e-demo", "DEMO"));
    demo.write(startResponse(true, "connected", "connected"));
    await expect(demoStart).resolves.toMatchObject({ ok: true, code: "connected" });
    const reading = demoClient.getAccountSnapshot();
    demo.write({ v: 1, kind: "response", id: "r2", ok: true, code: "connected", connection: "connected", equityStatus: "valid", observedAt: NOW, currency: "CHF", accountState: "OK", equity: 10000, usedMargin: 0, accountType: "DEMO" });
    await expect(reading).resolves.toMatchObject({ accountType: "DEMO", currency: "CHF", orderAuthorized: false });
    const subscribed = demoClient.subscribeQuotes((quote) => quotes.push(quote.bid));
    demo.write({ v: 1, kind: "response", id: "r3", ok: true, code: "subscribed", connection: "connected" });
    demo.write({ v: 1, kind: "event", eventId: "q1", name: "quote", symbol: "EURUSD", bid: 1.1, ask: 1.1002, timestamp: NOW, connection: "connected" });
    await expect(subscribed).resolves.toMatchObject({ ok: true });
    expect(quotes).toEqual([1.1]);
    const stopping = demoClient.stop();
    demo.write({ v: 1, kind: "response", id: "r4", ok: true, code: "stopped", connection: "stopped" });
    await stopping;
    expect(demo.killed()).toBe(true);
  });
});
