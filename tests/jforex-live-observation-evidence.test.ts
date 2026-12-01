import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { createJforexDemoClient, type AdapterProcess } from "../src/jforex/demoClient.js";
import { sealClosedBarEvidence, sealObservationEvidence } from "../src/jforex/liveObservationEvidence.js";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 23, 12, 30, 0);
const FINGERPRINT = createHash("sha256").update("demo-account", "utf8").digest("hex");
const ENABLED = {
  TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
  TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
  JFOREX_DEMO_USERNAME: "demo-user",
  JFOREX_DEMO_PASSWORD: "demo-secret",
};

function bar(timeMs: number, close: number): Record<string, unknown> {
  return {
    instrument: "EURUSD",
    timeframe: "H1",
    offerSide: "BID",
    origin: "on_bar",
    timeMs,
    open: close,
    high: close + 0.0002,
    low: close - 0.0002,
    close,
    volume: 3,
    receivedAt: timeMs + HOUR + 800,
  };
}

describe("live observation evidence", () => {
  it("binds the observed candle and refuses to turn a label into attestation", () => {
    const sealed = sealClosedBarEvidence({
      ...bar(NOW - 2 * HOUR, 1.1),
      brokerSigned: true,
      provenance: "DUKASCOPY_LIVE",
      accountId: "raw-account-must-not-be-stored",
    }, "accepted", NOW);
    expect(sealed.brokerAttested).toBe(false);
    expect(sealed.cryptographicAttestation).toBe(false);
    expect(sealed.outcome).toBe("accepted");
    expect(sealed.close).toBe(1.1);
    expect(sealed.receivedAtMs).toBe(NOW - 2 * HOUR + HOUR + 800);
    expect(sealed.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(sealed)).not.toContain("raw-account-must-not-be-stored");
    expect(JSON.stringify(sealed)).not.toContain("DUKASCOPY_LIVE");
    const changed = sealClosedBarEvidence(bar(NOW - 2 * HOUR, 1.2), "accepted", NOW);
    expect(changed.contentSha256).not.toBe(sealed.contentSha256);
  });

  it("keeps a fingerprinted non-global DEMO identity and drops every other identity", () => {
    const accepted = sealObservationEvidence({
      accountIdFingerprint: FINGERPRINT,
      accountType: "DEMO",
      global: false,
      connection: "connected",
      bars: [sealClosedBarEvidence(bar(NOW - 2 * HOUR, 1.1), "accepted", NOW)],
    });
    expect(accepted.identityGate).toBe("demo_non_global_fingerprinted");
    expect(accepted.accountIdFingerprint).toBe(FINGERPRINT);
    expect(accepted.brokerAttested).toBe(false);
    expect(accepted.orderAuthorized).toBe(false);
    expect(accepted.executionAvailable).toBe(false);
    expect(accepted.liveTradingEnabled).toBe(false);
    expect(accepted.bundleSha256).toMatch(/^[0-9a-f]{64}$/);

    expect(sealObservationEvidence({
      accountIdFingerprint: "raw-account-must-not-be-stored",
      accountType: "DEMO",
      global: false,
      connection: "connected",
      bars: [],
    }).identityGate).toBe("identity_incomplete");
    expect(sealObservationEvidence({
      accountIdFingerprint: FINGERPRINT,
      accountType: "LIVE",
      global: false,
      connection: "connected",
      bars: [],
    }).identityGate).toBe("identity_incomplete");
    expect(sealObservationEvidence({
      accountIdFingerprint: FINGERPRINT,
      accountType: "DEMO",
      global: true,
      connection: "connected",
      bars: [],
    }).accountIdFingerprint).toBe(FINGERPRINT);
    expect(sealObservationEvidence({
      accountIdFingerprint: FINGERPRINT,
      accountType: "DEMO",
      global: true,
      connection: "connected",
      bars: [],
    }).identityGate).toBe("identity_incomplete");
  });

  it("records accepted, duplicate, conflicting, and forming bars without enabling execution", async () => {
    const io = harness();
    const client = createJforexDemoClient({ env: ENABLED, spawnProcess: () => io.process, now: () => NOW, requestTimeoutMs: 200 });
    const starting = client.start();
    io.write({ v: 1, kind: "event", eventId: "e-demo", name: "status", connection: "connected", code: "connected", accountType: "DEMO", global: false });
    io.write({ v: 1, kind: "response", id: "r1", ok: true, code: "connected", connection: "connected" });
    await starting;
    const first = NOW - 2 * HOUR;
    io.write({ v: 1, kind: "event", eventId: "bar-1", name: "closed_bar", ...bar(first, 1.1), accountId: "raw-account-must-not-be-stored" });
    io.write({ v: 1, kind: "event", eventId: "bar-1b", name: "closed_bar", ...bar(first, 1.1) });
    io.write({ v: 1, kind: "event", eventId: "bar-1c", name: "closed_bar", ...bar(first, 1.1004) });
    io.write({ v: 1, kind: "event", eventId: "bar-forming", name: "closed_bar", ...bar(NOW - HOUR / 2, 1.1) });
    const evidence = client.closedBarEvidence();
    expect(evidence.map((item) => item.outcome)).toEqual(["accepted", "duplicate_bar", "conflicting_bar", "forming_bar"]);
    expect(client.observedBars().hourly).toBe(1);
    expect(evidence.every((item) => item.brokerAttested === false && item.cryptographicAttestation === false)).toBe(true);
    expect(JSON.stringify(evidence)).not.toContain("raw-account-must-not-be-stored");
    expect(client.evaluateObservedSignal().genuineBrokerVerification).toBe(false);
    expect(client.terminalReport()?.account?.accountIdFingerprint ?? null).toBeNull();
  });
});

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
    write(message: Record<string, unknown>) {
      stdout.write(`${JSON.stringify(message)}\n`);
    },
  };
}
