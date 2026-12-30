import { mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { notConfiguredTransport } from "../src/alerts/pushTransport.ts";
import { createAgentController, startAgentControllerServer } from "../src/agentController/server.ts";
import { createAgentStore } from "../src/agentController/store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-agent-"));
  dirs.push(dir);
  return dir;
}

describe("agent controller", () => {
  it("pairs once, rejects shell actions, and continues a checkpoint only once", async () => {
    const directory = root();
    let resumes = 0;
    const controller = createAgentController({
      root: directory,
      push: notConfiguredTransport("firebase_credentials_missing"),
      resume: async () => {
        resumes += 1;
        return { status: "finished", report: "offline checkpoint resumed" };
      },
    });
    createAgentStore(directory).saveCheckpoint({
      taskId: "task-1",
      agentId: "local-1",
      status: "blocked",
      expectedHead: "abc",
      prompt: "continue the saved task",
      report: "needs input",
      updatedAtMs: 1,
    });
    const code = controller.issuePairing(1_000);
    const paired = await controller.handle({ authorization: null, body: JSON.stringify({ pairingCode: code }), nowMs: 1_000, head: "abc" });
    expect(paired.status).toBe(200);
    const token = String(paired.body.deviceToken);
    const again = await controller.handle({ authorization: null, body: JSON.stringify({ pairingCode: code }), nowMs: 1_000, head: "abc" });
    expect(again.body.error).toBe("pairing_rejected");
    const shell = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "powershell", command: "whoami" }),
      nowMs: 2_000,
      head: "abc",
    });
    expect(shell.body.error).toBe("action_rejected");
    const continuation = controller.issueContinuation(2_000);
    const moved = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "continue", continuationToken: continuation }),
      nowMs: 2_000,
      head: "different",
    });
    expect(moved.body.error).toBe("checkpoint_rejected");
    expect(resumes).toBe(0);
    const fresh = controller.issueContinuation(3_000);
    const continued = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "continue", continuationToken: fresh }),
      nowMs: 3_000,
      head: "abc",
    });
    expect(continued.body.status).toBe("finished");
    expect(continued.body.push).toBe("NOT_CONFIGURED");
    const replay = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "continue", continuationToken: fresh }),
      nowMs: 3_100,
      head: "abc",
    });
    expect(replay.body.error).toBe("continuation_rejected");
    expect(resumes).toBe(1);
    const running = createAgentStore(directory);
    const current = running.checkpoint();
    expect(current).not.toBeNull();
    running.saveCheckpoint({ ...current!, status: "running" });
    const second = controller.issueContinuation(4_000);
    const duplicate = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "continue", continuationToken: second }),
      nowMs: 4_000,
      head: "abc",
    });
    expect(duplicate.body.error).toBe("duplicate_rejected");
    expect(resumes).toBe(1);
  });

  it("rejects an expired token, a foreign peer, and a public address", async () => {
    const directory = root();
    const controller = createAgentController({
      root: directory,
      push: notConfiguredTransport("firebase_credentials_missing"),
      resume: async () => ({ status: "finished", report: "done" }),
    });
    createAgentStore(directory).saveCheckpoint({
      taskId: "task-3",
      agentId: "local-3",
      status: "blocked",
      expectedHead: "abc",
      prompt: "saved",
      report: "",
      updatedAtMs: 1,
    });
    const { tailscaleAddress, bindAddressAllowed } = await import("../src/agentController/policy.ts");
    expect(tailscaleAddress(["100.64.1.2"])).toBe("100.64.1.2");
    expect(tailscaleAddress(["0.0.0.0", "8.8.8.8"])).toBeNull();
    expect(bindAddressAllowed("0.0.0.0", "100.64.1.2")).toBe(false);
    expect(bindAddressAllowed("100.64.1.2", "100.64.1.2")).toBe(true);
    const code = controller.issuePairing(5_000);
    const paired = await controller.handle({ authorization: null, body: JSON.stringify({ pairingCode: code }), nowMs: 5_000, head: "abc" });
    const token = String(paired.body.deviceToken);
    const foreign = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "status" }),
      nowMs: 5_000,
      head: "abc",
      remoteAddress: "8.8.8.8",
      allowedPeer: "100.64.1.2",
    });
    expect(foreign.body.error).toBe("peer_rejected");
    const stale = controller.issueContinuation(5_000);
    const expired = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "continue", continuationToken: stale }),
      nowMs: 5_000 + 121_000,
      head: "abc",
    });
    expect(expired.body.error).toBe("continuation_rejected");
    const registered = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "register_push", pushToken: "fcm-device-token-value-not-logged" }),
      nowMs: 6_000,
      head: "abc",
    });
    expect(registered.body.push).toBe("registered");
    const { readFileSync } = await import("node:fs");
    const audit = readFileSync(join(directory, "audit.jsonl"), "utf8");
    expect(audit).not.toContain("fcm-device-token-value-not-logged");
    expect(audit).not.toContain(code);
    const revoked = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "revoke" }),
      nowMs: 7_000,
      head: "abc",
    });
    expect(revoked.body.revoked).toBe(true);
    const after = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "status" }),
      nowMs: 7_000,
      head: "abc",
    });
    expect(after.body.error).toBe("device_rejected");
  });

  it("refuses a public bind and serves continue on loopback", async () => {
    const directory = root();
    const controller = createAgentController({
      root: directory,
      push: notConfiguredTransport("firebase_credentials_missing"),
      resume: async () => ({ status: "blocked", report: "cursor_sdk_unavailable" }),
    });
    expect(() => startAgentControllerServer(controller, "0.0.0.0", 0, () => "abc")).toThrow("public_bind_rejected");
    createAgentStore(directory).saveCheckpoint({
      taskId: "task-2",
      agentId: null,
      status: "blocked",
      expectedHead: "abc",
      prompt: "saved",
      report: "",
      updatedAtMs: 1,
    });
    const server = startAgentControllerServer(controller, "127.0.0.1", 0, () => "abc");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const now = Date.now();
    const code = controller.issuePairing(now);
    const paired = await post(port, null, { pairingCode: code });
    const token = String(paired.deviceToken);
    const continuation = controller.issueContinuation(now);
    const body = await post(port, token, { action: "continue", continuationToken: continuation });
    server.close();
    expect(body.status).toBe("blocked");
    expect(body.report).toBe("cursor_sdk_unavailable");
  });
});

function post(port: number, token: string | null, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const client = httpRequest({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: "/agent",
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(payload),
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>));
    });
    client.on("error", reject);
    client.end(payload);
  });
}
