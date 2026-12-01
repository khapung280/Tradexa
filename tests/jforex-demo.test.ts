import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { createJforexDemoClient, type AdapterProcess } from "../src/jforex/demoClient.ts";
import {
  acceptAccountType,
  accountIsFresh,
  childEnvironment,
  readOnlyLoginEnvironment,
  configurationCode,
  equityStatus,
  evaluateQuote,
  isExecutionOp,
  redactSecrets,
} from "../src/jforex/demoProtocol.ts";

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const ENABLED = {
  TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
  TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
  JFOREX_DEMO_USERNAME: "demo-user",
  JFOREX_DEMO_PASSWORD: "demo-secret",
  AI_API_KEY: "should-not-pass",
  BOT_TOKEN: "123456:should-not-pass",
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
    crash(code = 1) {
      for (const listener of exits) {
        listener(code);
      }
    },
    reply(message: Record<string, unknown>) {
      stdout.write(`${JSON.stringify(message)}\n`);
    },
    raw(line: string) {
      stdout.write(line);
    },
    requests() {
      return text.trim().split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line) as Record<string, unknown>);
    },
  };
}

describe("JForex demo read-only protocol", () => {
  it("rejects live, test, and unknown account types and missing authorization", () => {
    expect(acceptAccountType("DEMO")).toBe(true);
    expect(acceptAccountType("LIVE")).toBe(false);
    expect(acceptAccountType("TEST")).toBe(false);
    expect(acceptAccountType(null)).toBe(false);
    expect(configurationCode({})).toBe("authorization_disabled");
    expect(configurationCode({
      TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
      TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
    })).toBe("credentials_missing");
    const parent = {
      JFOREX_USERNAME: "legacy-user",
      JFOREX_PASSWORD: "legacy-secret",
      PATH: "C:\\Windows",
      AI_API_KEY: "should-not-pass",
    };
    const mapped = readOnlyLoginEnvironment(parent);
    expect(parent.JFOREX_USERNAME).toBe("legacy-user");
    expect(mapped.JFOREX_DEMO_USERNAME).toBeUndefined();
    expect(mapped.JFOREX_DEMO_PASSWORD).toBeUndefined();
    expect(mapped.JFOREX_USERNAME).toBeUndefined();
    expect(mapped.JFOREX_PASSWORD).toBeUndefined();
    expect(mapped.TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED).toBeUndefined();
    const dedicated = readOnlyLoginEnvironment({
      JFOREX_DEMO_USERNAME: "dedicated-user",
      JFOREX_USERNAME: "legacy-user",
      JFOREX_PASSWORD: "legacy-secret",
    });
    expect(dedicated.JFOREX_DEMO_USERNAME).toBe("dedicated-user");
    expect(dedicated.JFOREX_DEMO_PASSWORD).toBeUndefined();
    const child = childEnvironment(mapped);
    expect(child.JFOREX_DEMO_USERNAME).toBeUndefined();
    expect(child.JFOREX_USERNAME).toBeUndefined();
    expect(child.AI_API_KEY).toBeUndefined();
  });

  it("validates quotes without inventing a price", () => {
    const base = { symbol: "EURUSD", bid: 1.1, ask: 1.1002, timestamp: NOW, nowMs: NOW, maxAgeMs: 15_000 };
    expect(evaluateQuote(base).fresh).toBe(true);
    expect(evaluateQuote({ ...base, bid: null }).reason).toBe("missing_bid");
    expect(evaluateQuote({ ...base, ask: null }).reason).toBe("missing_ask");
    expect(evaluateQuote({ ...base, bid: 0 }).reason).toBe("non_positive_price");
    expect(evaluateQuote({ ...base, ask: -1 }).reason).toBe("non_positive_price");
    expect(evaluateQuote({ ...base, bid: 1.2, ask: 1.1 }).reason).toBe("crossed");
    expect(evaluateQuote({ ...base, timestamp: 0 }).reason).toBe("invalid_timestamp");
    expect(evaluateQuote({ ...base, timestamp: NOW + 10_000 }).reason).toBe("future_timestamp");
    expect(evaluateQuote({ ...base, timestamp: NOW - 60_000 }).reason).toBe("stale");
    expect(evaluateQuote({ ...base, symbol: "GBPUSD" }).reason).toBe("subscription_failed");
  });

  it("does not treat missing, zero, negative, or stale equity as a fresh account", () => {
    expect(equityStatus(null)).toBe("missing");
    expect(equityStatus(Number.NaN)).toBe("missing");
    expect(equityStatus(0)).toBe("zero");
    expect(equityStatus(-5)).toBe("negative");
    expect(accountIsFresh(NOW, NOW, 10_000, 25)).toBe(true);
    expect(accountIsFresh(NOW - 30_000, NOW, 10_000, 25)).toBe(false);
    expect(accountIsFresh(NOW, NOW, 10_000, null)).toBe(false);
  });

  it("keeps child environment free of unrelated secrets", () => {
    const child = childEnvironment(ENABLED);
    expect(child.JFOREX_DEMO_USERNAME).toBe("demo-user");
    expect(child.AI_API_KEY).toBeUndefined();
    expect(child.BOT_TOKEN).toBeUndefined();
    expect(redactSecrets("password demo-secret", ["demo-secret"])).toBe("password [redacted]");
  });

  it("talks JSONL, rejects execution, and handles timeout, crash, and duplicate events", async () => {
    const io = harness();
    const quotes: number[] = [];
    const client = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: (env) => {
        expect(env.AI_API_KEY).toBeUndefined();
        expect(env.JFOREX_DEMO_PASSWORD).toBe("demo-secret");
        return io.process;
      },
      now: () => NOW,
      requestTimeoutMs: 40,
    });
    const disabled = createJforexDemoClient({ env: {}, spawnProcess: () => { throw new Error("should not spawn"); } });
    await expect(disabled.start()).resolves.toMatchObject({ ok: false, code: "authorization_disabled" });

    const starting = client.start();
    await waitFor(() => io.requests().some((item) => item.op === "start"));
    io.reply({ v: 1, kind: "event", eventId: "e1", name: "status", connection: "connected", code: "connected", accountType: "DEMO", global: false });
    io.reply({ v: 1, kind: "response", id: "r1", ok: true, code: "connected", connection: "connected" });
    await expect(starting).resolves.toMatchObject({ ok: true, connection: "connected" });

    const subscribed = client.subscribeQuotes((quote) => quotes.push(quote.bid));
    await waitFor(() => io.requests().some((item) => item.op === "subscribe"));
    io.reply({ v: 1, kind: "response", id: "r2", ok: true, code: "subscribed", connection: "connected" });
    io.raw("not-json\n");
    io.reply({ v: 1, kind: "event", eventId: "q1", name: "quote", symbol: "EURUSD", bid: 1.1, ask: 1.1002, timestamp: NOW, connection: "connected" });
    io.reply({ v: 1, kind: "event", eventId: "q1", name: "quote", symbol: "EURUSD", bid: 9, ask: 9.1, timestamp: NOW, connection: "connected" });
    await expect(subscribed).resolves.toMatchObject({ ok: true });
    await waitFor(() => quotes.length === 1);
    expect(quotes).toEqual([1.1]);

    io.reply({ v: 1, kind: "event", eventId: "e-live", name: "status", connection: "connected", code: "connected", accountType: "LIVE", global: false });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const statusRequest = client.getStatus();
    await waitFor(() => io.requests().some((item) => item.op === "status"));
    io.reply({ v: 1, kind: "response", id: "r3", ok: true, code: "account_type_rejected", connection: "rejected" });
    await expect(statusRequest).resolves.toMatchObject({ connection: "rejected", accountType: "LIVE" });
    io.reply({ v: 1, kind: "event", eventId: "q2", name: "quote", symbol: "EURUSD", bid: 1.2, ask: 1.2002, timestamp: NOW, connection: "rejected" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(quotes).toEqual([1.1]);
    await expect(client.subscribeQuotes(() => quotes.push(9))).resolves.toMatchObject({ ok: false, code: "demo_identity_required" });

    const slow = harness();
    const timeoutClient = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => slow.process,
      requestTimeoutMs: 30,
    });
    await expect(timeoutClient.start()).resolves.toMatchObject({ ok: false, code: "timeout" });

    const crashing = harness();
    const crashClient = createJforexDemoClient({
      env: ENABLED,
      spawnProcess: () => crashing.process,
      requestTimeoutMs: 200,
    });
    const pending = crashClient.start();
    crashing.crash(1);
    await expect(pending).resolves.toMatchObject({ ok: false, code: "crashed" });
    expect(isExecutionOp("submitOrder")).toBe(true);
    expect(isExecutionOp("start")).toBe(false);
  });

  it("has no order API and no live endpoint in the Stage 1 sources", () => {
    const sources = [
      "src/jforex/demoClient.ts",
      "src/jforex/demoProtocol.ts",
      "services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/DemoConfig.java",
      "services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/JforexReadOnlySession.java",
      "services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/ProtocolServer.java",
      "services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/EurusdFacts.java",
      "services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/AmountConversion.java",
      "src/jforex/amount.ts",
      "src/jforex/conversion.ts",
      "src/jforex/margin.ts",
      "src/jforex/marginEstimate.ts",
      "src/jforex/brokerQuote.ts",
      "src/jforex/positionPlan.ts",
      "src/jforex/amountUnits.ts",
      "src/jforex/marginReconcile.ts",
      "src/jforex/marginPolicyCandidates.ts",
      "src/jforex/demoRiskPolicy.ts",
      "src/jforex/preflight.ts",
      "src/jforex/firstOrderReadiness.ts",
      "src/jforex/execution/states.ts",
      "src/jforex/execution/authorization.ts",
      "src/jforex/execution/store.ts",
      "src/jforex/execution/mockBroker.ts",
      "src/jforex/execution/lifecycle.ts",
      "src/jforex/execution/futureInterface.ts",
      "src/jforex/execution/diagnostics.ts",
      "src/jforex/execution/guardedDemo.ts",
      "src/jforex/riskGate.ts",
    ].map((path) => readFileSync(path, "utf8")).join("\n");
    expect(sources.includes(".submitOrder(")).toBe(false);
    expect(sources.includes("openPosition(")).toBe(false);
    expect(sources.includes("closePosition(")).toBe(false);
    expect(sources.includes("execution_not_available")).toBe(true);
    expect(sources.includes("live_3")).toBe(false);
    expect(sources.includes("http://platform.dukascopy.com/demo_3/jforex_3.jnlp")).toBe(true);
  });
});

async function waitFor(ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 1_000) {
      throw new Error("timed out waiting for the adapter request");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
