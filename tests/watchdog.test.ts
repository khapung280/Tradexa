import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { externalHostView } from "../src/alerts/externalHeartbeat.ts";
import { registerDevice, registrationRefs } from "../src/alerts/pushRegistry.ts";
import { createPushTransport, deliverTestNotification, deliveryLog, httpV1Transport, notConfiguredTransport, readPushConfig, validatePushMessage, type PushMessage, type PushTransport } from "../src/alerts/pushTransport.ts";
import { emptyWatchdogMemory, evaluateWatchdog, type WatchdogMemory, type WatchdogObservation } from "../src/alerts/watchdog.ts";
import { handleDashboardRequest } from "../src/web/api.ts";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const PHONE = "203.0.113.20";
const LAPTOP = "203.0.113.10";
const TOKEN = "device-token-abcdefghijklmnopqrstuvwxyz";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.TAILSCALE_BIND_IP;
  delete process.env.TAILSCALE_ALLOWED_PEER_IP;
  delete process.env.TAILSCALE_ALLOWED_HOST;
  delete process.env.TAILSCALE_ALLOWED_ORIGIN;
  delete process.env.FCM_SERVICE_ACCOUNT_FILE;
  delete process.env.TRADEXA_PUSH_TEST;
  delete process.env.TRADEXA_WATCHDOG_ENABLED;
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-watchdog-"));
  dirs.push(dir);
  return dir;
}

function observe(overrides: Partial<WatchdogObservation> = {}): WatchdogObservation {
  return {
    nowMs: NOW,
    hostReachable: true,
    collectorProcess: "alive",
    brokerProcess: "alive",
    loggedConnection: "connected",
    heartbeatAgeMs: 1_000,
    collectionHealth: "COLLECTING",
    supervisorTaskRegistered: true,
    supervisorTaskState: "ready",
    taskLastResult: 0,
    storeStatus: "ok",
    h1Continuity: "contiguous",
    h4Continuity: "contiguous",
    h1LatestCloseMs: NOW - 60_000,
    h4LatestCloseMs: NOW - 60_000,
    recoveryState: "COLLECTOR_RUNNING",
    signalState: "NO_VALID_SIGNAL",
    acceptedCandleKey: "h1-open|h4-open",
    ...overrides,
  };
}

function kinds(events: { kind: string }[]): string[] {
  return events.map((event) => event.kind);
}

function run(memory: WatchdogMemory, observation: WatchdogObservation, times: number) {
  let current = memory;
  let events: ReturnType<typeof evaluateWatchdog>["events"] = [];
  for (let index = 0; index < times; index += 1) {
    const step = evaluateWatchdog(current, observation);
    current = step.memory;
    events = events.concat(step.events);
  }
  return { memory: current, events };
}

describe("watchdog evidence", () => {
  it("suppresses a repeated collector stop and separates it from a stale heartbeat", () => {
    const stopped = run(emptyWatchdogMemory(), observe({ collectorProcess: "stopped", brokerProcess: "stopped", loggedConnection: null, heartbeatAgeMs: null, collectionHealth: "DISCONNECTED" }), 3);
    expect(kinds(stopped.events)).toEqual(["COLLECTOR_DISCONNECTED"]);
    const stale = run(emptyWatchdogMemory(), observe({ heartbeatAgeMs: 120_000, collectionHealth: "STALE_HEARTBEAT" }), 2);
    expect(kinds(stale.events)).toEqual(["HEARTBEAT_STALE"]);
  });

  it("does not call an orphaned Java adapter a normal collector stop", () => {
    const orphan = run(emptyWatchdogMemory(), observe({ collectorProcess: "stopped", brokerProcess: "alive", loggedConnection: null, heartbeatAgeMs: null, collectionHealth: "DISCONNECTED" }), 2);
    expect(kinds(orphan.events)).toEqual(["OWNERSHIP_UNCERTAIN"]);
  });

  it("reports an unreachable host without claiming the collector stopped", () => {
    const missing = run(emptyWatchdogMemory(), observe({ hostReachable: false, collectorProcess: "stopped", brokerProcess: "stopped" }), 2);
    expect(kinds(missing.events)).toEqual(["HOST_UNREACHABLE"]);
  });

  it("emits recovery once and then collection resumed once", () => {
    const failed = run(emptyWatchdogMemory(), observe({ collectorProcess: "stopped", brokerProcess: "stopped", loggedConnection: null, heartbeatAgeMs: null, collectionHealth: "DISCONNECTED" }), 2);
    const recovered = evaluateWatchdog(failed.memory, observe());
    expect(kinds(recovered.events)).toEqual(["COLLECTOR_RECOVERY_SUCCEEDED", "COLLECTION_RESUMED"]);
    const again = evaluateWatchdog(recovered.memory, observe());
    expect(again.events).toEqual([]);
  });

  it("emits a pending recovery request once and a continuity gap with its timeframe", () => {
    const requested = run(emptyWatchdogMemory(), observe({ recoveryState: "WAITING_FOR_SUPERVISOR" }), 3);
    expect(kinds(requested.events)).toEqual(["COLLECTOR_RECOVERY_REQUESTED"]);
    const gap = run(emptyWatchdogMemory(), observe({ h1Continuity: "gap" }), 2);
    expect(gap.events[0]?.kind).toBe("CONTINUITY_FAILURE");
    expect(gap.events[0]?.timeframe).toBe("H1");
    expect(gap.events[0]?.severity).toBe("WARNING");
  });

  it("does not repeat a candle or a signal that is already known", () => {
    const first = evaluateWatchdog(emptyWatchdogMemory(), observe({ signalState: "BUY_CANDIDATE" }));
    expect(first.events).toEqual([]);
    const second = evaluateWatchdog(first.memory, observe({ signalState: "BUY_CANDIDATE", acceptedCandleKey: "next-h1|next-h4" }));
    expect(kinds(second.events)).toEqual(["CANDLE_ACCEPTED"]);
    const third = evaluateWatchdog(second.memory, observe({ signalState: "SELL_CANDIDATE", acceptedCandleKey: "next-h1|next-h4" }));
    expect(kinds(third.events)).toEqual(["SIGNAL_AVAILABLE"]);
  });
});

describe("push transport", () => {
  it("stays not configured and does not call fetch when credentials are missing", async () => {
    let called = false;
    const transport = createPushTransport({}, resolve("E:/Tradexa-main"), async () => {
      called = true;
      throw new Error("network");
    });
    const result = await transport.send(message());
    expect(transport.status()).toBe("NOT_CONFIGURED");
    expect(result.status).toBe("NOT_CONFIGURED");
    expect(called).toBe(false);
    expect(await deliverTestNotification({ testEnabled: false, transport, token: TOKEN })).toMatchObject({ status: "NOT_CONFIGURED" });
  });

  it("rejects an inside-repo credential path and an invalid payload", () => {
    const repo = temp();
    writeFileSync(join(repo, "secret.json"), "{}");
    expect(readPushConfig({ FCM_SERVICE_ACCOUNT_FILE: join(repo, "secret.json") }, repo).status).toBe("NOT_CONFIGURED");
    expect(validatePushMessage({ ...message(), token: "short" })).toBe("invalid_device_token");
    expect(validatePushMessage({ ...message(), title: "" })).toBe("invalid_notification_payload");
  });

  it("rotates a token reference without putting the token in the delivery log", async () => {
    const root = temp();
    const first = registerDevice(root, TOKEN, NOW);
    const second = registerDevice(root, `${TOKEN}-rotated`, NOW + 1);
    expect(first.ok && second.ok).toBe(true);
    expect(registrationRefs(root)).toHaveLength(2);
    const line = deliveryLog({ token: TOKEN, kind: "HEARTBEAT_STALE", result: "sent" });
    expect(line).not.toContain(TOKEN);
    const sent: string[] = [];
    const transport = httpV1Transport(account(), async (_url, init) => {
      sent.push(String(init?.body));
      return new Response(JSON.stringify({ name: "projects/test/messages/1" }), { status: 200 });
    });
    const result = await transport.send(message());
    expect(result).toMatchObject({ status: "sent" });
    expect(sent[0]).toContain(TOKEN);
    expect(deliveryLog({ token: TOKEN, kind: "LOCAL_TEST", result: "sent" })).not.toContain(TOKEN);
  });
});

describe("external heartbeat", () => {
  it("treats a silent laptop as unreachable without a local power-off report", () => {
    expect(externalHostView({ source: "external-vps", observedAtMs: NOW, lastLocalReportAtMs: NOW - 120_000 }, NOW, 90_000).hostReachable).toBe(false);
    expect(externalHostView({ source: "external-vps", observedAtMs: NOW, lastLocalReportAtMs: NOW - 10_000 }, NOW, 90_000)).toMatchObject({ hostReachable: true, reason: "local_report_current" });
  });
});

describe("push registration route", () => {
  it("stores a phone registration without returning the token or sending a push", async () => {
    const outputRoot = temp();
    const response = await phone(outputRoot, { path: "/api/mobile/push/register", body: JSON.stringify({ token: TOKEN }) });
    expect(response.status).toBe(200);
    expect(response.body).not.toContain(TOKEN);
    expect(JSON.parse(response.body).push).toBe("NOT_CONFIGURED");
    expect(JSON.parse(response.body).sent).toBe(false);
  });

  it("rejects an invalid payload and does not send a test push offline", async () => {
    const outputRoot = temp();
    const invalid = await phone(outputRoot, { path: "/api/mobile/push/register", body: "{\"token\":\"short\"}" });
    expect(invalid.status).toBe(400);
    let sent = 0;
    const transport: PushTransport = { status: () => "CONFIGURED", send: async () => { sent += 1; return { status: "sent", messageName: "projects/test/messages/1" }; } };
    const blocked = await phone(outputRoot, { path: "/api/mobile/push/test", body: JSON.stringify({ token: TOKEN }), pushTransport: transport });
    expect(blocked.status).toBe(409);
    expect(JSON.parse(blocked.body).push).toBe("NOT_CONFIGURED");
    expect(sent).toBe(0);
    process.env.TRADEXA_PUSH_TEST = "true";
    const allowed = await phone(outputRoot, { path: "/api/mobile/push/test", body: JSON.stringify({ token: TOKEN }), pushTransport: transport });
    expect(allowed.status).toBe(200);
    expect(sent).toBe(1);
    expect(allowed.body).not.toContain(TOKEN);
  });
});

function message(): PushMessage {
  return { token: TOKEN, title: "Tradexa", body: "Heartbeat stale.", data: { kind: "HEARTBEAT_STALE" } };
}

function account() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { projectId: "test-project", clientEmail: "push-test@test-project.iam.gserviceaccount.com", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
}

function phone(outputRoot: string, extras: Partial<Parameters<typeof handleDashboardRequest>[0]>) {
  process.env.TAILSCALE_BIND_IP = LAPTOP;
  process.env.TAILSCALE_ALLOWED_PEER_IP = PHONE;
  process.env.TAILSCALE_ALLOWED_HOST = `${LAPTOP}:8787`;
  process.env.TAILSCALE_ALLOWED_ORIGIN = `http://${LAPTOP}:8787`;
  return handleDashboardRequest({
    method: "POST",
    path: "/api/mobile/push/register",
    search: new URLSearchParams(),
    peer: PHONE,
    authorization: "Bearer operator-token",
    host: `${LAPTOP}:8787`,
    origin: `http://${LAPTOP}:8787`,
    nowMs: NOW,
    token: "operator-token",
    operationsOutputRoot: outputRoot,
    pushTransport: notConfiguredTransport("firebase_credentials_missing"),
    ...extras,
  });
}
