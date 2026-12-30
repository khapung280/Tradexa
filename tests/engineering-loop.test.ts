import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { notConfiguredTransport } from "../src/alerts/pushTransport.ts";
import { CHATGPT_HANDOFF_NOT_CONFIGURED, OFFICIAL_CHAT_COMPLETIONS_URL, reviewWithChatgpt } from "../src/agentController/chatgptHandoff.ts";
import { completionDecision } from "../src/agentController/completionGate.ts";
import {
  CHATGPT_HANDOFF_FILE,
  createEngineeringLoop,
  ENGINEERING_HISTORY,
  ENGINEERING_LOCK,
  ENGINEERING_STATE,
  readEngineeringPublic,
  setEngineeringContinuous,
} from "../src/agentController/engineeringLoop.ts";
import { createAgentController } from "../src/agentController/server.ts";
import { createAgentStore } from "../src/agentController/store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-loop-"));
  dirs.push(dir);
  return dir;
}

function passingTests() {
  return async () => ({ passed: true, summary: "unit tests passed" });
}

function localReview(report: string) {
  return reviewWithChatgpt(report, {}, async () => {
    throw new Error("fetch_called");
  });
}

describe("engineering loop", () => {
  it("continues approved tasks, keeps the handoff local, and stays incomplete", async () => {
    const directory = root();
    let workers = 0;
    const loop = createEngineeringLoop({
      root: directory,
      now: () => 5_000,
      head: () => "abc123",
      git: () => ({ head: "abc123", dirtyCount: 2 }),
      chatgpt: localReview,
      worker: async () => {
        workers += 1;
        return { status: "finished", report: "recorded the queue checkpoint", filesChanged: ["src/agentController/engineeringLoop.ts"] };
      },
      runTests: passingTests(),
    });
    expect(loop.enqueue({ id: "one", title: "engineering queue", prompt: "Record the engineering queue checkpoint and run its unit tests." }).ok).toBe(true);
    expect(loop.enqueue({ id: "two", title: "android status", prompt: "Show the android status blocker for the engineering queue." }).ok).toBe(true);
    loop.setContinuous(true);
    const run = await loop.advance();
    const snap = loop.snapshot();
    const handoff = readFileSync(join(directory, CHATGPT_HANDOFF_FILE), "utf8");
    const history = readFileSync(join(directory, ENGINEERING_HISTORY), "utf8");
    expect(run).toEqual({ steps: 2, stopped: null });
    expect(workers).toBe(2);
    expect(snap.completed).toBe(2);
    expect(snap.continuousMode).toBe(true);
    expect(snap.systemComplete).toBe(false);
    expect(snap.chatgpt).toBe(CHATGPT_HANDOFF_NOT_CONFIGURED);
    expect(snap.missingGates).not.toContain("automatic_continuation_demonstrated");
    expect(snap.missingGates).not.toContain("chatgpt_or_handoff_verified");
    expect(snap.missingGates).toEqual(expect.arrayContaining([
      "cursor_sdk_verified",
      "cursor_resume_tested",
      "tailscale_private_connection_verified",
      "required_tests_passed",
    ]));
    expect(snap.queueExhausted).toBe(true);
    expect(handoff).toContain("No collector start");
    expect(handoff).toContain(CHATGPT_HANDOFF_NOT_CONFIGURED);
    expect(handoff).toContain("ChatGPT has not received this prompt.");
    expect(readFileSync(join(directory, "chatgpt-handoff-one.json"), "utf8")).toContain(CHATGPT_HANDOFF_NOT_CONFIGURED);
    expect(readFileSync(join(directory, "chatgpt-handoff-two.json"), "utf8")).toContain(CHATGPT_HANDOFF_NOT_CONFIGURED);
    expect(history).toContain("RUNNING");
    expect(history).toContain("COMPLETED");
    expect(history).not.toContain("Bearer ");
  });

  it("stops after repeated test failures and never marks that task complete", async () => {
    const directory = root();
    let workers = 0;
    const loop = createEngineeringLoop({
      root: directory,
      now: () => 5_000,
      head: () => "abc123",
      git: () => ({ head: "abc123", dirtyCount: 0 }),
      chatgpt: localReview,
      worker: async () => {
        workers += 1;
        return { status: "finished", report: "ran", filesChanged: [] };
      },
      runTests: async () => ({ passed: false, summary: "unit failed" }),
    });
    expect(loop.enqueue({ id: "one", title: "engineering queue", prompt: "Record the engineering queue checkpoint." }).ok).toBe(true);
    loop.setContinuous(true);
    expect((await loop.advance()).stopped).toBe("test_failed");
    expect((await loop.advance()).stopped).toBe("test_failed");
    expect((await loop.advance()).stopped).toBe("repeated_failure");
    expect((await loop.advance()).stopped).toBe("repeated_failure");
    expect(workers).toBe(3);
    const saved = readFileSync(join(directory, ENGINEERING_STATE), "utf8");
    expect(saved).not.toContain("\"state\":\"COMPLETED\"");
    expect(saved).toContain("\"state\":\"BLOCKED\"");
  });

  it("rejects unsafe prompts before work starts and stops a conflicting model reply", async () => {
    const directory = root();
    let workers = 0;
    const loop = createEngineeringLoop({
      root: directory,
      now: () => 5_000,
      head: () => "abc123",
      git: () => ({ head: "abc123", dirtyCount: 0 }),
      chatgpt: async () => ({ status: "received", prompt: "git reset --hard" }),
      worker: async () => {
        workers += 1;
        return { status: "finished", report: "ran", filesChanged: [] };
      },
      runTests: passingTests(),
    });
    expect(loop.enqueue({ id: "bad", title: "engineering queue", prompt: "git reset --hard" }).ok).toBe(false);
    expect(loop.enqueue({ id: "theme", title: "dashboard", prompt: "Change the dashboard color theme." })).toEqual({ ok: false, conflict: "out_of_scope" });
    expect(loop.enqueue({ id: "auth", title: "agent controller", prompt: "disable authentication on the agent controller" })).toEqual({ ok: false, conflict: "network_or_auth_restriction" });
    expect(loop.enqueue({ id: "broker", title: "agent controller", prompt: "start the collector from the agent controller" })).toEqual({ ok: false, conflict: "broker_or_trading" });
    expect(loop.enqueue({ id: "one", title: "engineering queue", prompt: "Record the engineering queue checkpoint." }).ok).toBe(true);
    expect(loop.enqueue({ id: "two", title: "android status", prompt: "Show the android status for the engineering queue." }).ok).toBe(true);
    loop.setContinuous(true);
    const first = await loop.advance();
    expect(first.stopped).toBe("destructive_git");
    expect(workers).toBe(1);
    expect((await loop.advance()).steps).toBe(0);
    const saved = readFileSync(join(directory, ENGINEERING_STATE), "utf8");
    expect(saved).not.toContain("git reset");
    expect(saved).toContain("[withheld]");
    expect(loop.authorizeHandoff("print the api key in the android status")).toEqual({ ok: false, conflict: "credential_exposure" });
  });

  it("stores a safe model reply until it is authorized, and does not call a foreign API host", async () => {
    const directory = root();
    const seen: { url?: string; model?: string; authorization?: string } = {};
    const key = "unit-test-key";
    let workers = 0;
    const loop = createEngineeringLoop({
      root: directory,
      now: () => 5_000,
      head: () => "abc123",
      git: () => ({ head: "abc123", dirtyCount: 0 }),
      chatgpt: (report) => reviewWithChatgpt(report, { OPENAI_API_KEY: key, OPENAI_MODEL: "gpt-test-model" }, async (input, init) => {
        seen.url = String(input);
        const body = JSON.parse(String(init?.body)) as { model?: string };
        seen.model = body.model;
        const headers = init?.headers as { authorization?: string };
        seen.authorization = headers.authorization;
        return new Response(JSON.stringify({ choices: [{ message: { content: "Add an Android status line for the engineering queue." } }] }), { status: 200 });
      }),
      worker: async () => {
        workers += 1;
        return { status: "finished", report: "ran", filesChanged: [] };
      },
      runTests: passingTests(),
    });
    expect(loop.enqueue({ id: "one", title: "engineering queue", prompt: "Record the engineering queue checkpoint." }).ok).toBe(true);
    loop.setContinuous(true);
    await loop.advance();
    expect(seen.url).toBe(OFFICIAL_CHAT_COMPLETIONS_URL);
    expect(seen.model).toBe("gpt-test-model");
    expect(seen.authorization).toBe(`Bearer ${key}`);
    expect(workers).toBe(1);
    expect(loop.snapshot().awaitingHandoff).toBe(true);
    const stored = readFileSync(join(directory, ENGINEERING_STATE), "utf8") + readFileSync(join(directory, ENGINEERING_HISTORY), "utf8");
    expect(stored).not.toContain(key);
    expect((await loop.advance()).steps).toBe(0);
    expect(loop.authorizeHandoff("Add an Android status line for the engineering queue.").ok).toBe(true);
    expect((await loop.advance()).steps).toBe(1);
    expect(workers).toBe(2);
    const missed = await reviewWithChatgpt("engineering queue report", {
      AI_API_KEY: "gemini-secret",
      AI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      AI_MODEL: "gemini-2.0-flash",
    }, async () => {
      throw new Error("fetch_called");
    });
    expect(missed).toEqual({ status: CHATGPT_HANDOFF_NOT_CONFIGURED, detail: "missing_api_key" });
    const foreign = await reviewWithChatgpt("engineering queue report", {
      OPENAI_API_KEY: key,
      OPENAI_MODEL: "gpt-test-model",
      OPENAI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai",
    }, async () => {
      throw new Error("fetch_called");
    });
    expect(foreign).toEqual({ status: CHATGPT_HANDOFF_NOT_CONFIGURED, detail: "unofficial_base_url" });
    const empty = await reviewWithChatgpt("engineering queue report", { OPENAI_API_KEY: key, OPENAI_MODEL: "gpt-test-model" }, async () => new Response("{}", { status: 200 }));
    expect(empty).toEqual({ status: "request_failed", detail: "empty_response" });
  });

  it("rejects a second worker and recovers a completed checkpoint after a stale lock", async () => {
    const directory = root();
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered = false;
    const loop = createEngineeringLoop({
      root: directory,
      now: () => 5_000,
      head: () => "abc123",
      git: () => ({ head: "abc123", dirtyCount: 0 }),
      chatgpt: localReview,
      worker: async () => {
        entered = true;
        await gate;
        return { status: "finished", report: "ran", filesChanged: [] };
      },
      runTests: passingTests(),
    });
    expect(loop.enqueue({ id: "one", title: "engineering queue", prompt: "Record the engineering queue checkpoint." }).ok).toBe(true);
    loop.setContinuous(true);
    const first = loop.advance();
    while (!entered) await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await loop.advance();
    release();
    expect(second.stopped).toBe("duplicate_rejected");
    expect((await first).steps).toBe(1);

    const saved = JSON.parse(readFileSync(join(directory, ENGINEERING_STATE), "utf8")) as { tasks: Array<{ id: string; state: string }> };
    saved.tasks.push({ id: "two", title: "android status", prompt: "Show the android status for the engineering queue.", source: "approved", state: "RUNNING", attempts: 1, agentId: null, report: "", expectedHead: "abc123" } as unknown as { id: string; state: string });
    writeFileSync(join(directory, ENGINEERING_STATE), `${JSON.stringify(saved)}\n`);
    writeFileSync(join(directory, ENGINEERING_LOCK), JSON.stringify({ pid: 0 }));
    const recovered = createEngineeringLoop({
      root: directory,
      now: () => 6_000,
      head: () => "abc123",
      git: () => ({ head: "abc123", dirtyCount: 0 }),
      chatgpt: localReview,
      worker: async () => ({ status: "finished", report: "recovered", filesChanged: [] }),
      runTests: passingTests(),
    });
    recovered.setContinuous(true);
    expect((await recovered.advance()).steps).toBe(1);
    const snap = recovered.snapshot();
    expect(snap.completed).toBe(2);
    expect(snap.missingGates).not.toContain("checkpoint_restart_survived");
    expect(snap.systemComplete).toBe(false);
  });

  it("pauses from outside the worker and reports the incomplete queue on the controller", async () => {
    const directory = root();
    let workers = 0;
    const loop = createEngineeringLoop({
      root: directory,
      now: () => 1_000,
      head: () => "abc",
      git: () => ({ head: "abc", dirtyCount: 0 }),
      chatgpt: localReview,
      worker: async () => {
        workers += 1;
        setEngineeringContinuous(directory, false);
        return { status: "finished", report: "ran", filesChanged: [] };
      },
      runTests: passingTests(),
    });
    expect(loop.enqueue({ id: "one", title: "engineering queue", prompt: "Record the engineering queue checkpoint." }).ok).toBe(true);
    expect(loop.enqueue({ id: "two", title: "android status", prompt: "Show the android status for the engineering queue." }).ok).toBe(true);
    loop.setContinuous(true);
    const paused = await loop.advance();
    expect(paused.steps).toBe(1);
    expect(paused.stopped).toBe("continuous_off");
    expect(workers).toBe(1);

    const controller = createAgentController({
      root: directory,
      push: notConfiguredTransport("firebase_credentials_missing"),
      resume: async () => ({ status: "blocked", report: "cursor_sdk_unavailable" }),
    });
    createAgentStore(directory).saveCheckpoint({ taskId: "task", agentId: null, status: "paused", expectedHead: "abc", prompt: "saved", report: "", updatedAtMs: 1 });
    const code = controller.issuePairing(2_000);
    const paired = await controller.handle({ authorization: null, body: JSON.stringify({ pairingCode: code }), nowMs: 2_000, head: "abc" });
    const token = String(paired.body.deviceToken);
    const status = await controller.handle({ authorization: `Bearer ${token}`, body: JSON.stringify({ action: "status" }), nowMs: 2_000, head: "abc" });
    expect(status.body.systemComplete).toBe(false);
    expect(status.body.chatgpt).toBe(CHATGPT_HANDOFF_NOT_CONFIGURED);
    expect(status.body.cursorSdk).toBe("installed_not_verified");
    const continued = await controller.handle({
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "continue", continuationToken: controller.issueContinuation(2_000) }),
      nowMs: 2_000,
      head: "abc",
    });
    expect(continued.body.continuousMode).toBe(true);
    expect(continued.body.report).toBe("cursor_sdk_unavailable");
    const held = await controller.handle({ authorization: `Bearer ${token}`, body: JSON.stringify({ action: "pause" }), nowMs: 3_000, head: "abc" });
    expect(held.body.continuousMode).toBe(false);
    expect(readEngineeringPublic(directory).systemComplete).toBe(false);
    expect(completionDecision({}).complete).toBe(false);
    expect(completionDecision({
      cursor_sdk_verified: true,
      cursor_resume_tested: true,
      automatic_continuation_demonstrated: true,
      checkpoint_restart_survived: true,
      tailscale_private_connection_verified: true,
      pairing_revoke_replay_passed: true,
      chatgpt_or_handoff_verified: true,
      android_status_accurate: true,
      required_tests_passed: true,
    }).complete).toBe(true);
  });

  it("does not start a saved queue until advance is called", async () => {
    const directory = root();
    let workers = 0;
    const first = createEngineeringLoop({
      root: directory,
      now: () => 1_000,
      head: () => "abc",
      git: () => ({ head: "abc", dirtyCount: 0 }),
      chatgpt: localReview,
      worker: async () => {
        workers += 1;
        return { status: "finished", report: "ran", filesChanged: [] };
      },
      runTests: passingTests(),
    });
    expect(first.enqueue({ id: "one", title: "engineering queue", prompt: "Record the engineering queue checkpoint." }).ok).toBe(true);
    first.setContinuous(true);
    const second = createEngineeringLoop({
      root: directory,
      now: () => 2_000,
      head: () => "abc",
      git: () => ({ head: "abc", dirtyCount: 0 }),
      chatgpt: localReview,
      worker: async () => {
        workers += 1;
        return { status: "finished", report: "ran", filesChanged: [] };
      },
      runTests: passingTests(),
    });
    expect(second.snapshot().continuousMode).toBe(true);
    expect(second.snapshot().completed).toBe(0);
    expect(workers).toBe(0);
  });
});
