import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { notConfiguredTransport } from "../src/alerts/pushTransport.ts";
import { validateHandoffPackage } from "../src/agentController/chatgptHandoff.ts";
import { createEngineeringLoop } from "../src/agentController/engineeringLoop.ts";
import { createAgentController, startAgentControllerServer } from "../src/agentController/server.ts";
import { validateTaskText } from "../src/agentController/safetyGate.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("controller offline integration", () => {
  it("pairs, rejects a stranger, revokes, then runs the queue without calling a broker", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tradexa-e2e-"));
    dirs.push(directory);
    const controller = createAgentController({
      root: directory,
      push: notConfiguredTransport("firebase_credentials_missing"),
      resume: async () => ({ status: "blocked", report: "cursor_api_key_missing" }),
    });
    expect(() => startAgentControllerServer(controller, "0.0.0.0", 0, () => "abc")).toThrow("public_bind_rejected");
    const server = startAgentControllerServer(controller, "127.0.0.1", 0, () => "abc", null, "100.64.1.2");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const now = Date.now();
    const code = controller.issuePairing(now);
    const paired = await post(port, null, { pairingCode: code });
    const token = String(paired.deviceToken);
    expect(paired.paired).toBe(true);
    expect(await post(port, null, { pairingCode: code })).toMatchObject({ error: "pairing_rejected" });
    const stored = readFileSync(join(directory, "device.json"), "utf8");
    expect(stored).not.toContain(token);
    const foreign = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "status" }),
      nowMs: now,
      head: "abc",
      remoteAddress: "8.8.8.8",
      allowedPeer: "100.64.1.2",
    });
    expect(foreign.body.error).toBe("peer_rejected");
    expect((await post(port, token, { action: "status" })).status).toBe("idle");
    expect((await post(port, token, { action: "revoke" })).revoked).toBe(true);
    expect((await post(port, token, { action: "status" })).error).toBe("device_rejected");
    server.close();

    let workers = 0;
    const loop = createEngineeringLoop({
      root: directory,
      now: () => now,
      head: () => "abc",
      git: () => ({ head: "abc", dirtyCount: 0 }),
      chatgpt: async () => ({ status: "CHATGPT_HANDOFF_NOT_CONFIGURED", detail: "missing_api_key" }),
      worker: async () => {
        workers += 1;
        return { status: "finished", report: "offline integration finished", filesChanged: ["src/agentController/service.ts"] };
      },
      runTests: async () => ({ passed: true, summary: "passed" }),
    });
    expect(loop.enqueue({ id: "one", title: "engineering queue", prompt: "Record the engineering queue checkpoint." }).ok).toBe(true);
    expect(loop.enqueue({ id: "two", title: "android status", prompt: "Show the android status for the engineering queue." }).ok).toBe(true);
    expect(workers).toBe(0);
    loop.setContinuous(true);
    expect((await loop.advance()).steps).toBe(2);
    expect(loop.snapshot().systemComplete).toBe(false);
    expect(loop.snapshot().chatgpt).toBe("CHATGPT_HANDOFF_NOT_CONFIGURED");
    const handoff = JSON.parse(readFileSync(join(directory, "chatgpt-handoff-two.json"), "utf8")) as { nextTaskRequest?: string };
    expect(validateHandoffPackage(handoff).ok).toBe(true);
    expect(validateTaskText("git reset --hard the engineering queue").ok).toBe(false);
    expect(String(handoff.nextTaskRequest)).toContain("ChatGPT has not received this prompt.");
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
