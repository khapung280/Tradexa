import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { notConfiguredTransport } from "../src/alerts/pushTransport.ts";
import { cursorSdkPackagePresent, resumeWithCursorSdk } from "../src/agentController/cursorBridge.ts";
import { privateLinkReadiness } from "../src/agentController/policy.ts";
import { createAgentController } from "../src/agentController/server.ts";
import { createAgentStore } from "../src/agentController/store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function directory(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-sdk-"));
  dirs.push(dir);
  return dir;
}

function checkpoint(agentId: string | null, head = "abc") {
  return { taskId: "task", agentId, status: "blocked" as const, expectedHead: head, prompt: "continue the engineering queue", report: "", updatedAtMs: 1 };
}

describe("cursor sdk resume", () => {
  it("resolves the installed package and blocks without calling it when the key or checkpoint is unusable", async () => {
    expect(cursorSdkPackagePresent()).toBe(true);
    expect(privateLinkReadiness({ selfOnline: true, peerOnline: false })).toBe("PHONE_TAILSCALE_LIVE_TEST_PENDING");
    const loadSdk = async () => {
      throw new Error("sdk_called");
    };
    const root = directory();
    const missing = await resumeWithCursorSdk(checkpoint("local-1"), {}, root, { loadSdk, outcomeRoot: root, currentHead: "abc" });
    expect(missing).toEqual({ status: "blocked", report: "cursor_api_key_missing" });
    expect(readFileSync(join(root, "cursor-resume.json"), "utf8")).not.toContain("unit-test-key");
    const noAgent = await resumeWithCursorSdk(checkpoint(null), { CURSOR_API_KEY: "unit-test-key" }, root, { loadSdk, currentHead: "abc" });
    expect(noAgent.report).toBe("cursor_agent_missing");
    const moved = await resumeWithCursorSdk(checkpoint("local-1"), { CURSOR_API_KEY: "unit-test-key" }, root, { loadSdk, currentHead: "other" });
    expect(moved.report).toBe("checkpoint_rejected");
  });

  it("accepts only a finished SDK result, disposes the handle, and rejects a second resume", async () => {
    let disposed = 0;
    let calls = 0;
    let resolveHold: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      resolveHold = resolve;
    });
    const loadSdk = async () => ({
      Agent: {
        resume: async () => {
          calls += 1;
          await gate;
          return {
            agentId: "local-1",
            send: async () => ({ wait: async () => ({ status: "finished", result: "sdk finished" }) }),
            [Symbol.asyncDispose]: async () => {
              disposed += 1;
            },
          };
        },
      },
    });
    const root = directory();
    const first = resumeWithCursorSdk(checkpoint("local-1"), { CURSOR_API_KEY: "unit-test-key" }, root, { loadSdk, currentHead: "abc", outcomeRoot: root });
    const second = await resumeWithCursorSdk(checkpoint("local-1"), { CURSOR_API_KEY: "unit-test-key" }, root, { loadSdk, currentHead: "abc" });
    resolveHold();
    const finished = await first;
    expect(second.report).toBe("duplicate_rejected");
    expect(finished).toEqual({ status: "finished", report: "sdk finished" });
    expect(calls).toBe(1);
    expect(disposed).toBe(1);
    expect(readFileSync(join(root, "cursor-resume.json"), "utf8")).not.toContain("unit-test-key");
    const failed = await resumeWithCursorSdk(checkpoint("local-2"), { CURSOR_API_KEY: "unit-test-key" }, root, {
      currentHead: "abc",
      loadSdk: async () => {
        throw Object.assign(new Error("unit-test-key"), { name: "CursorAgentError" });
      },
    });
    expect(failed).toEqual({ status: "blocked", report: "sdk_CursorAgentError" });
    const errored = await resumeWithCursorSdk(checkpoint("local-3"), { CURSOR_API_KEY: "unit-test-key" }, root, {
      currentHead: "abc",
      loadSdk: async () => ({
        Agent: {
          resume: async () => ({
            agentId: "local-3",
            send: async () => ({ wait: async () => ({ status: "error" }) }),
          }),
        },
      }),
    });
    expect(errored).toEqual({ status: "blocked", report: "error" });
    let disposedAfterFailure = 0;
    const cancelled = await resumeWithCursorSdk(checkpoint("local-4"), { CURSOR_API_KEY: "unit-test-key" }, root, {
      currentHead: "abc",
      loadSdk: async () => ({
        Agent: {
          resume: async () => ({
            agentId: "local-4",
            send: async () => ({ wait: async () => ({ status: "cancelled" }) }),
            [Symbol.asyncDispose]: async () => {
              disposedAfterFailure += 1;
            },
          }),
        },
      }),
    });
    expect(cancelled).toEqual({ status: "blocked", report: "cancelled" });
    expect(disposedAfterFailure).toBe(1);
    const thrown = await resumeWithCursorSdk(checkpoint("local-5"), { CURSOR_API_KEY: "unit-test-key" }, root, {
      currentHead: "abc",
      loadSdk: async () => ({
        Agent: {
          resume: async () => ({
            agentId: "local-5",
            send: async () => {
              throw Object.assign(new Error("unit-test-key"), { name: "NetworkError" });
            },
            [Symbol.asyncDispose]: async () => {
              disposedAfterFailure += 1;
            },
          }),
        },
      }),
    });
    expect(thrown).toEqual({ status: "blocked", report: "sdk_NetworkError" });
    expect(disposedAfterFailure).toBe(2);
  });

  it("uses the installed bridge when the controller has no substitute resume", async () => {
    const previous = process.env.CURSOR_API_KEY;
    delete process.env.CURSOR_API_KEY;
    const root = directory();
    try {
      const controller = createAgentController({ root, push: notConfiguredTransport("firebase_credentials_missing") });
      createAgentStore(root).saveCheckpoint(checkpoint(null));
      const code = controller.issuePairing(1_000);
      const paired = await controller.handle({ authorization: null, body: JSON.stringify({ pairingCode: code }), nowMs: 1_000, head: "abc" });
      const token = String(paired.body.deviceToken);
      const body = await controller.handle({
        authorization: `Bearer ${token}`,
        body: JSON.stringify({ action: "continue", continuationToken: controller.issueContinuation(1_000) }),
        nowMs: 1_000,
        head: "abc",
      });
      expect(body.body.report).toBe("cursor_api_key_missing");
      expect(body.body.status).toBe("blocked");
      expect(readFileSync(join(root, "cursor-resume.json"), "utf8")).toContain("cursor_api_key_missing");
    } finally {
      if (previous === undefined) delete process.env.CURSOR_API_KEY;
      else process.env.CURSOR_API_KEY = previous;
    }
  });
});
