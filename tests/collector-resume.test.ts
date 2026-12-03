import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  describeCollectorControl,
  evaluateResumeRequest,
  readResumeRequest,
  RESUME_AUDIT_FILE,
  submitResumeRequest,
  settleResumeRequest,
} from "../src/jforex/collectorResume.ts";
import { runDemoCollectionSupervisor, type SpawnCollection } from "../src/jforex/demoCollectionSupervisor.ts";
import { handleDashboardRequest } from "../src/web/api.ts";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const PHONE = "203.0.113.20";
const LAPTOP = "203.0.113.10";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.TAILSCALE_BIND_IP;
  delete process.env.TAILSCALE_ALLOWED_PEER_IP;
  delete process.env.TAILSCALE_ALLOWED_HOST;
  delete process.env.TAILSCALE_ALLOWED_ORIGIN;
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-resume-"));
  dirs.push(dir);
  return dir;
}

function phoneRequest(outputRoot: string, extras: Partial<Parameters<typeof handleDashboardRequest>[0]> = {}) {
  process.env.TAILSCALE_BIND_IP = LAPTOP;
  process.env.TAILSCALE_ALLOWED_PEER_IP = PHONE;
  process.env.TAILSCALE_ALLOWED_HOST = `${LAPTOP}:8787`;
  process.env.TAILSCALE_ALLOWED_ORIGIN = `http://${LAPTOP}:8787`;
  return handleDashboardRequest({
    method: "POST",
    path: "/api/mobile/collector/resume-request",
    search: new URLSearchParams(),
    peer: PHONE,
    authorization: "Bearer operator-token",
    host: `${LAPTOP}:8787`,
    origin: `http://${LAPTOP}:8787`,
    nowMs: NOW,
    token: "operator-token",
    operationsOutputRoot: outputRoot,
    demoCandleStorePath: join(outputRoot, "absent.jsonl"),
    resumeCollectors: () => [],
    ...extras,
  });
}

describe("remote collector resume", () => {
  it("accepts one authenticated phone request and repeats the same request", async () => {
    const outputRoot = root();
    const first = await phoneRequest(outputRoot);
    const second = await phoneRequest(outputRoot);
    expect(first.status).toBe(202);
    expect(JSON.parse(first.body).message).toBe("Resume request submitted. Awaiting Supervisor verification.");
    expect(JSON.parse(second.body).idempotent).toBe(true);
    expect(JSON.parse(second.body).requestId).toBe(JSON.parse(first.body).requestId);
    expect(JSON.parse(first.body).ordersEnabled).toBe(false);
    expect(JSON.parse(first.body).liveTradingEnabled).toBe(false);
    const stored = readResumeRequest(outputRoot);
    expect(stored?.state).toBe("pending");
    expect(readFileSync(join(outputRoot, RESUME_AUDIT_FILE), "utf8")).not.toContain("operator-token");
  });

  it("rejects another peer, a bad host, a bad origin, and a missing token", async () => {
    const outputRoot = root();
    expect((await phoneRequest(outputRoot, { peer: "100.64.0.8" })).status).toBe(403);
    expect((await phoneRequest(outputRoot, { host: "evil.example" })).status).toBe(403);
    expect((await phoneRequest(outputRoot, { origin: "http://evil.example" })).status).toBe(403);
    expect((await phoneRequest(outputRoot, { authorization: null })).status).toBe(403);
    expect(readResumeRequest(outputRoot)).toBeNull();
  });

  it("refuses a running collector, an orphaned adapter, an unknown probe, a supervisor, and a hold", async () => {
    const outputRoot = root();
    const running = await phoneRequest(outputRoot, { resumeCollectors: () => [{ pid: 1, command: "node scripts/demo-collection-20261130.ts" }] });
    expect(running.status).toBe(409);
    const orphan = await phoneRequest(outputRoot, { resumeCollectors: () => [{ pid: 2, command: "java com.tradexa.jforexdemo.DemoAdapterMain" }] });
    expect(JSON.parse(orphan.body).state).toBe("OWNERSHIP_UNCERTAIN");
    const unknown = await phoneRequest(outputRoot, { resumeCollectors: () => "unknown" });
    expect(unknown.status).toBe(409);
    const busy = await phoneRequest(outputRoot, { resumeCollectors: () => [{ pid: 3, command: "node scripts/demo-collection-supervisor.ts" }] });
    expect(busy.status).toBe(409);
    writeFileSync(join(outputRoot, "supervisor.hold.json"), "{}\n");
    const held = await phoneRequest(outputRoot);
    expect(JSON.parse(held.body).error).toContain("hold");
    expect(readResumeRequest(outputRoot)).toBeNull();
  });

  it("expires a request, processes it once, and reports a mocked run without enabling orders", async () => {
    const outputRoot = root();
    const created = submitResumeRequest(outputRoot, { nowMs: NOW, expectedRunId: "20261203T0845Z", observedCollectorStatus: "COLLECTOR_STOPPED" });
    expect(created.ok).toBe(true);
    const expired = evaluateResumeRequest(created.ok ? created.request : fail(), {
      nowMs: NOW + 16 * 60 * 1000,
      holdActive: false,
      sightings: [],
      selfPid: 9,
      lock: "absent",
      identityReady: true,
    });
    expect(expired.proceed).toBe(false);
    if (!expired.proceed) expect(expired.state).toBe("expired");
    const stale = evaluateResumeRequest(created.ok ? created.request : fail(), {
      nowMs: NOW + 1000,
      holdActive: false,
      sightings: [],
      selfPid: 9,
      lock: "stale",
      identityReady: true,
    });
    expect(stale.proceed).toBe(true);
    const unverified = evaluateResumeRequest(created.ok ? created.request : fail(), {
      nowMs: NOW + 1000,
      holdActive: false,
      sightings: [],
      selfPid: 9,
      lock: "unverified",
      identityReady: true,
    });
    expect(unverified.proceed).toBe(false);
    const calls: string[] = [];
    const spawn: SpawnCollection = (request) => {
      calls.push(request.runId);
      let release = (): void => undefined;
      const stopped = new Promise<void>((resolve) => { release = resolve; });
      return {
        pid: 50,
        poll: () => ({ exited: true, code: 0, reason: "operator_stop" }),
        heartbeatAtMs: () => null,
        requestStop: () => release(),
        stopped: () => { release(); return stopped; },
      };
    };
    const result = await runDemoCollectionSupervisor({
      outputRoot,
      storePath: join(outputRoot, "absent.jsonl"),
      env: {
        TRADEXA_DEMO_COLLECTION_AUTHORIZED: "true",
        TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
        TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
        JFOREX_DEMO_USERNAME: "demo-user",
        JFOREX_DEMO_PASSWORD: "not-a-real-password",
      },
      collectors: () => [],
      probe: () => ({ state: "dead" }),
      spawn,
      now: () => NOW + 1000,
      sleep: async () => undefined,
    });
    expect(result.ordersEnabled).toBe(false);
    expect(result.liveTradingEnabled).toBe(false);
    expect(calls).toHaveLength(1);
    const recorded = readResumeRequest(outputRoot);
    expect(recorded?.resultRunId).toBe(calls[0]);
    expect(recorded?.ordersEnabled).toBe(false);
    const again = settleResumeRequest(outputRoot, {
      nowMs: NOW + 2000,
      holdActive: false,
      sightings: [],
      selfPid: 9,
      lock: "absent",
      identityReady: true,
    });
    expect(again).toEqual({ blocked: false, consumed: false });
    const view = describeCollectorControl({
      nowMs: NOW + 2000,
      request: recorded,
      collectorProcess: "alive",
      brokerProcess: "alive",
      supervisorProcess: "stopped",
      holdActive: false,
      health: "COLLECTING",
      runId: recorded?.resultRunId ?? null,
      heartbeatAt: "2026-12-03T12:00:00.000Z",
      h1EpochId: "e-2",
      h4EpochId: "e-1",
      h1AcceptedAt: null,
      h4AcceptedAt: null,
      continuityStatus: "H1 gap",
      identityReady: true,
    });
    expect(view.state).toBe("COLLECTING_WARMUP");
    expect(view.epochInterrupted).toBe(true);
    expect(view.ordersEnabled).toBe(false);
  });
});

function fail(): never {
  throw new Error("request was not created");
}
