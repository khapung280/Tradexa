import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendDemoCandle,
  type DemoCandleDraft,
} from "../src/jforex/demoCandleStore.ts";
import {
  collectionProcessEnvironment,
  DEMO_COLLECTION_COMMAND,
  DEMO_COLLECTION_JNLP,
  demoSignalStatusReport,
  runAuthorizedDemoCollection,
  type CollectionClient,
} from "../src/jforex/demoCollectionRun.ts";
import { connectTimeoutSelection } from "../src/jforex/javaRunMetadata.ts";
import type { LiveCandle } from "../src/jforex/liveCandles.ts";

const NOW = Date.UTC(2026, 10, 23, 12, 0, 0);
const HOUR = 3_600_000;
const ACCOUNT = "ab".repeat(32);
const PASSWORD = "demo-secret-value";
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-collection-"));
  tempDirs.push(dir);
  return dir;
}

function candle(timeMs: number): LiveCandle {
  return { timeMs, open: 1.1, high: 1.101, low: 1.099, close: 1.1, volume: 1 };
}

function draft(bar: LiveCandle): DemoCandleDraft {
  return {
    period: "H1",
    timeMs: bar.timeMs,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    origin: "on_bar",
    accountFingerprint: ACCOUNT,
    acceptedAtMs: NOW,
  };
}

function authorized(runId: string): NodeJS.ProcessEnv {
  return {
    TRADEXA_DEMO_COLLECTION_AUTHORIZED: "true",
    TRADEXA_DEMO_COLLECTION_RUN_ID: runId,
    TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
    TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
    JFOREX_DEMO_USERNAME: "demo-user",
    JFOREX_DEMO_PASSWORD: PASSWORD,
    TRADEXA_JFOREX_CONNECT_TIMEOUT_MS: "90000",
  };
}

function fakeClient(): CollectionClient & { stopped: boolean } {
  const client = {
    stopped: false,
    async start() {
      return { ok: true, connection: "connected" };
    },
    async stop() {
      client.stopped = true;
    },
    async getStatus() {
      return { connection: "connected" };
    },
    async getAccountSnapshot() {
      return { accountType: "DEMO", global: false, accountIdFingerprint: ACCOUNT, currency: "USD" };
    },
    observedBars() {
      return { hourly: 0, fourHour: 0 };
    },
    sessionDiagnostics() {
      return { h1Callbacks: 0, h4Callbacks: 0, h1Accepted: 0, h4Accepted: 0, lastRejection: null };
    },
    evaluateObservedSignal() {
      return { verdict: "NO VALID SIGNAL", reason: "missing_bars" };
    },
  };
  return client;
}

describe("DEMO collection run plan", () => {
  it("does not forward the 90-second connect override and does not start without authorization", async () => {
    const child = collectionProcessEnvironment(authorized("run1"));
    expect(connectTimeoutSelection(child)).toEqual({ timeoutMs: 30_000, source: "default" });
    expect(DEMO_COLLECTION_JNLP).toBe("http://platform.dukascopy.com/demo_3/jforex_3.jnlp");
    expect(readFileSync("services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/DemoConfig.java", "utf8")).toContain(DEMO_COLLECTION_JNLP);
    expect(DEMO_COLLECTION_COMMAND).toBe("npx tsx scripts/demo-collection-20261130.ts");
    const directory = root();
    let started = false;
    const code = await runAuthorizedDemoCollection({
      env: { TRADEXA_DEMO_COLLECTION_RUN_ID: "run1" },
      outputRoot: directory,
      storePath: join(directory, "store.jsonl"),
      startClient: () => {
        started = true;
        return Promise.reject(new Error("started"));
      },
    });
    expect(code).toBe(2);
    expect(started).toBe(false);
    expect(demoSignalStatusReport(join(directory, "missing.jsonl"), NOW).panelState).toBe("DEMO_NOT_CONNECTED");
    expect(demoSignalStatusReport(join(directory, "missing.jsonl"), NOW).candidate).toBeNull();
  });

  it("refuses an existing run directory and a corrupt store without rewriting them", async () => {
    const directory = root();
    const storePath = join(directory, "store.jsonl");
    writeFileSync(storePath, "{not-json");
    const before = readFileSync(storePath);
    let started = false;
    const corrupt = await runAuthorizedDemoCollection({
      env: authorized("run-corrupt"),
      outputRoot: directory,
      storePath,
      startClient: () => {
        started = true;
        return Promise.reject(new Error("started"));
      },
    });
    expect(corrupt).toBe(2);
    expect(started).toBe(false);
    expect(readFileSync(storePath).equals(before)).toBe(true);

    const occupied = root();
    const occupiedStore = join(occupied, "store.jsonl");
    mkdirSync(join(occupied, "run-occupied"));
    const existing = await runAuthorizedDemoCollection({
      env: authorized("run-occupied"),
      outputRoot: occupied,
      storePath: occupiedStore,
      startClient: () => {
        started = true;
        return Promise.reject(new Error("started"));
      },
    });
    expect(existing).toBe(2);
    expect(started).toBe(false);
  });

  it("uses a new run directory, strips the timeout, and stops when the epoch changes", async () => {
    const directory = root();
    const storePath = join(directory, "store.jsonl");
    expect(appendDemoCandle(storePath, draft(candle(NOW - 8 * HOUR))).ok).toBe(true);
    const seen: NodeJS.ProcessEnv[] = [];
    const client = fakeClient();
    let slept = false;
    const code = await runAuthorizedDemoCollection({
      env: authorized("run-gap"),
      outputRoot: directory,
      storePath,
      maxPolls: 3,
      handleSignals: false,
      sleep: async () => {
        if (!slept) {
          slept = true;
          expect(appendDemoCandle(storePath, draft(candle(NOW - 2 * HOUR))).ok).toBe(true);
        }
      },
      log() {
        return undefined;
      },
      startClient: (env) => {
        seen.push(env);
        return Promise.resolve(client);
      },
    });
    expect(code).toBe(3);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.TRADEXA_JFOREX_CONNECT_TIMEOUT_MS).toBeUndefined();
    expect(client.stopped).toBe(true);
    const progress = readFileSync(join(directory, "run-gap", "progress.jsonl"), "utf8");
    const exit = readFileSync(join(directory, "run-gap", "exit.json"), "utf8");
    expect(progress).not.toContain(PASSWORD);
    expect(exit).not.toContain(PASSWORD);
    expect(exit).toContain("h1_continuity_failure");
    expect(readFileSync(storePath, "utf8").trim().split("\n")).toHaveLength(2);
  });

  it("does not stop after one disconnected probe and does stop after three", async () => {
    const directory = root();
    const storePath = join(directory, "store.jsonl");
    let calls = 0;
    const client = fakeClient();
    client.getStatus = async () => {
      calls += 1;
      return calls === 1 ? { connection: "disconnected", code: "disconnect" } : { connection: "connected" };
    };
    const recovered = await runAuthorizedDemoCollection({
      env: authorized("run-suspected"),
      outputRoot: directory,
      storePath,
      maxPolls: 2,
      handleSignals: false,
      sleep: async () => undefined,
      log() {
        return undefined;
      },
      startClient: () => Promise.resolve(client),
    });
    expect(recovered).toBe(0);
    expect(readFileSync(join(directory, "run-suspected", "exit.json"), "utf8")).toContain("poll_limit");

    const failedDir = root();
    const failedStore = join(failedDir, "store.jsonl");
    const failing = fakeClient();
    failing.getStatus = async () => ({ connection: "disconnected", code: "disconnect" });
    const failed = await runAuthorizedDemoCollection({
      env: authorized("run-disconnected"),
      outputRoot: failedDir,
      storePath: failedStore,
      handleSignals: false,
      sleep: async () => undefined,
      log() {
        return undefined;
      },
      startClient: () => Promise.resolve(failing),
    });
    expect(failed).toBe(3);
    expect(readFileSync(join(failedDir, "run-disconnected", "exit.json"), "utf8")).toContain("session_not_connected");
    expect(failing.stopped).toBe(true);
  });
});
