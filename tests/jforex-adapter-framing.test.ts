import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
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
    write(chunk: string) {
      stdout.write(chunk);
    },
  };
}

describe("JForex adapter stdout framing", () => {
  it("waits for the Java connect budget unless a test timeout is supplied", () => {
    expect(javaConnectBudgetMs({})).toBe(95_000);
    expect(demoStartTimeoutMs({})).toBe(110_000);
    expect(demoStartTimeoutMs({ TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "1000" })).toBe(23_000);
    expect(demoStartTimeoutMs({ TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "0" })).toBe(110_000);
    expect(demoStartTimeoutMs({ TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "nope" })).toBe(110_000);
    expect(demoStartTimeoutMs({}, 40)).toBe(40);
    expect(demoStartTimeoutMs({}, 40, 80)).toBe(80);
  });

  it("keeps protocol state when stdout contains a diagnostic line", async () => {
    const io = harness();
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => io.process,
      now: () => NOW,
      requestTimeoutMs: 30,
      startTimeoutMs: 200,
    });
    const starting = client.start();
    io.write(`${JSON.stringify({ v: 1, kind: "event", eventId: "e1", name: "status", connection: "connecting", code: "connecting", accountType: null, global: null })}\n`);
    io.write("2026-11-21 10:05:00.000 INFO connect - user demo-secret\n");
    io.write(`${JSON.stringify({ v: 1, kind: "event", eventId: "e2", name: "status", connection: "connected", code: "connected", accountType: "DEMO", global: false })}\r\n`);
    io.write(`${JSON.stringify({ v: 1, kind: "response", id: "r1", ok: true, code: "connected", connection: "connected" })}\n`);
    const started = await starting;
    const status = await client.getStatus();
    const encoded = JSON.stringify({ started, status });
    expect(started).toMatchObject({ ok: true, code: "connected", connection: "connected" });
    expect(status).toMatchObject({ connection: "connected", code: "connected", accountType: "DEMO", global: false });
    expect(encoded.includes("demo-secret")).toBe(false);
    expect(encoded.includes("invalid_json")).toBe(false);
  });

  it("buffers a partial line and accepts two protocol messages in one chunk", async () => {
    const io = harness();
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => io.process,
      now: () => NOW,
      requestTimeoutMs: 40,
      startTimeoutMs: 200,
    });
    const starting = client.start();
    const event = JSON.stringify({ v: 1, kind: "event", eventId: "e1", name: "status", connection: "connecting", code: "connecting", accountType: null, global: null });
    io.write(event.slice(0, 12));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await client.getStatus()).toMatchObject({ connection: "stopped", code: "ready" });
    const response = JSON.stringify({ v: 1, kind: "response", id: "r1", ok: true, code: "connected", connection: "connected" });
    io.write(`${event.slice(12)}\n${response}\n`);
    await expect(starting).resolves.toMatchObject({ ok: true, code: "connected" });
  });

  it("reports timeout without adopting a malformed line as the protocol code", async () => {
    const io = harness();
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => io.process,
      now: () => NOW,
      requestTimeoutMs: 40,
      startTimeoutMs: 50,
    });
    const starting = client.start();
    io.write("not-json demo-secret\n");
    const started = await starting;
    const status = await client.getStatus();
    expect(started).toMatchObject({ ok: false, code: "timeout", connection: "stopped" });
    expect(status.code).toBe("ready");
    expect(JSON.stringify({ started, status }).includes("demo-secret")).toBe(false);
  });
});
