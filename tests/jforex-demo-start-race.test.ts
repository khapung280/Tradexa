import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { createJforexDemoClient, type AdapterProcess } from "../src/jforex/demoClient.ts";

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
    write(message: Record<string, unknown> | string) {
      stdout.write(typeof message === "string" ? message : `${JSON.stringify(message)}\n`);
    },
    crash(code = 1) {
      for (const listener of exits) {
        listener(code);
      }
    },
    requests() {
      return text.trim().split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line) as { op?: string; id?: string });
    },
  };
}

function status(eventId: string, accountType: string | null, connection = "connected") {
  return { v: 1, kind: "event", eventId, name: "status", connection, code: connection, accountType, global: false };
}

function startResponse(id: string, ok: boolean, code: string, connection: string) {
  return { v: 1, kind: "response", id, ok, code, connection };
}

describe("JForex demo client start request registration", () => {
  it("accepts a connected response written immediately after start", async () => {
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW, requestTimeoutMs: 200 });
    const starting = client.start();
    io.write(status("e-demo", "DEMO"));
    io.write(startResponse("r1", true, "connected", "connected"));
    await expect(starting).resolves.toMatchObject({ ok: true, code: "connected", connection: "connected" });
    expect(io.requests().filter((item) => item.op === "start")).toEqual([{ v: 1, kind: "request", id: "r1", op: "start" }]);
  });

  it("keeps JSONL state when a diagnostic line arrives before the response", async () => {
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW, requestTimeoutMs: 200 });
    const starting = client.start();
    io.write(`${JSON.stringify(status("e1", null, "connecting"))}\n`);
    io.write("2026-11-21 10:05:00.000 INFO connect - user demo-secret\n");
    io.write(status("e2", "DEMO"));
    io.write(startResponse("r1", true, "connected", "connected"));
    const started = await starting;
    expect(started).toMatchObject({ ok: true, code: "connected", connection: "connected" });
    expect(JSON.stringify(started).includes("demo-secret")).toBe(false);
  });

  it("returns crashed when the process exits before the start response", async () => {
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW, requestTimeoutMs: 200 });
    const starting = client.start();
    io.crash(1);
    await expect(starting).resolves.toMatchObject({ ok: false, code: "crashed", connection: "crashed" });
  });

  it("returns connection_failed for an immediate failed response", async () => {
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW, requestTimeoutMs: 200 });
    const starting = client.start();
    io.write(status("e1", null, "failed"));
    io.write(startResponse("r1", false, "connection_failed", "failed"));
    await expect(starting).resolves.toMatchObject({ ok: false, code: "connection_failed", connection: "failed" });
    await expect(client.getAccountSnapshot()).resolves.toBeNull();
  });

  it("rejects LIVE identity and accepts a later DEMO connection", async () => {
    const live = harness();
    const liveClient = createJforexDemoClient({ env: ENABLED, spawnProcess: () => live.process, now: () => NOW, requestTimeoutMs: 200 });
    const liveStart = liveClient.start();
    live.write(status("e-live", "LIVE"));
    live.write(startResponse("r1", false, "live_rejected", "rejected"));
    await expect(liveStart).resolves.toMatchObject({ ok: false, code: "live_rejected" });
    await expect(liveClient.getAccountSnapshot()).resolves.toBeNull();

    const demo = harness();
    const demoClient = createJforexDemoClient({ env: ENABLED, spawnProcess: () => demo.process, now: () => NOW, requestTimeoutMs: 200 });
    const demoStart = demoClient.start();
    demo.write(status("e-demo", null));
    demo.write(startResponse("r1", true, "connected", "connected"));
    await expect(demoStart).resolves.toMatchObject({ ok: true, code: "connected" });
    await expect(demoClient.getAccountSnapshot()).resolves.toBeNull();
    await expect(demoClient.getInstrument()).resolves.toBeNull();
  });

  it("shares one pending start across concurrent callers", async () => {
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW, requestTimeoutMs: 200 });
    const first = client.start();
    const second = client.start();
    io.write(status("e-demo", "DEMO"));
    io.write(startResponse("r1", true, "connected", "connected"));
    await expect(first).resolves.toMatchObject({ ok: true, code: "connected" });
    await expect(second).resolves.toMatchObject({ ok: true, code: "connected" });
    expect(io.requests().filter((item) => item.op === "start")).toHaveLength(1);
  });

  it("times out when no response arrives and ignores a late response", async () => {
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW, requestTimeoutMs: 30 });
    const starting = client.start();
    await expect(starting).resolves.toMatchObject({ ok: false, code: "timeout" });
    io.write(status("e-late", "DEMO"));
    io.write(startResponse("r1", true, "connected", "connected"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(client.getAccountSnapshot()).resolves.toBeNull();
    expect(io.requests().filter((item) => item.op === "start")).toHaveLength(1);

    const retry = client.start();
    io.write(status("e-retry", "DEMO"));
    io.write(startResponse("r2", true, "connected", "connected"));
    await expect(retry).resolves.toMatchObject({ ok: true, code: "connected" });
    const reading = client.getAccountSnapshot();
    io.write({ v: 1, kind: "response", id: "r3", ok: true, code: "connected", connection: "connected", equityStatus: "valid", observedAt: NOW, currency: "CHF", accountState: "OK", equity: 10000, usedMargin: 0, accountType: "DEMO" });
    await expect(reading).resolves.toMatchObject({ currency: "CHF", equity: 10000, orderAuthorized: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const stillReading = client.getAccountSnapshot();
    io.write({ v: 1, kind: "response", id: "r4", ok: true, code: "connected", connection: "connected", equityStatus: "valid", observedAt: NOW, currency: "CHF", accountState: "OK", equity: 10000, usedMargin: 0, accountType: "DEMO" });
    await expect(stillReading).resolves.toMatchObject({ currency: "CHF", orderAuthorized: false });
  });
});
