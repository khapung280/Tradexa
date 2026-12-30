import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateHandoffPackage } from "../src/agentController/chatgptHandoff.ts";
import { connectionChecklist, connectionDiagnostic } from "../src/agentController/policy.ts";
import { cursorKeyReadiness, runAuthorizedResume } from "../src/agentController/cursorBridge.ts";
import { createEngineeringLoop } from "../src/agentController/engineeringLoop.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("setup readiness", () => {
  it("reports the Cursor key without revealing it or starting a resume", async () => {
    let calls = 0;
    const missing = cursorKeyReadiness({});
    const invalid = cursorKeyReadiness({ CURSOR_API_KEY: "unit test key" });
    const configured = cursorKeyReadiness({ CURSOR_API_KEY: "unit-test-key" });
    expect(missing.status).toBe("MISSING");
    expect(invalid.status).toBe("INVALID_CONFIGURATION");
    expect(configured.status).toBe("CONFIGURED");
    expect(JSON.stringify(configured)).not.toContain("unit-test-key");
    expect(configured.setup).toContain("Do not paste the key into chat");
    const blocked = await runAuthorizedResume(
      { taskId: "task", agentId: "local-1", status: "blocked", expectedHead: "abc", prompt: "continue the engineering queue", report: "", updatedAtMs: 1 },
      {},
      process.cwd(),
      { currentHead: "abc", loadSdk: async () => { calls += 1; throw new Error("called"); } },
    );
    expect(blocked.report).toBe("cursor_api_key_missing");
    expect(calls).toBe(0);
  });

  it("keeps phone state separate from the PC and lists every connection state", () => {
    const base = { privateUrlConfigured: true, pcOnline: true as boolean | null, phoneOnline: true as boolean | null, controllerReachable: true as boolean | null, paired: true, revoked: false, authenticated: true, liveTestCompleted: true };
    expect(connectionDiagnostic({ ...base, privateUrlConfigured: false })).toBe("PRIVATE_URL_NOT_CONFIGURED");
    expect(connectionDiagnostic({ ...base, pcOnline: false, phoneOnline: true })).toBe("PC_TAILSCALE_OFFLINE");
    expect(connectionDiagnostic({ ...base, phoneOnline: false })).toBe("PHONE_TAILSCALE_OFFLINE");
    expect(connectionDiagnostic({ ...base, phoneOnline: null, controllerReachable: false })).toBe("CONTROLLER_NOT_RUNNING");
    expect(connectionDiagnostic({ ...base, revoked: true })).toBe("DEVICE_REVOKED");
    expect(connectionDiagnostic({ ...base, paired: false })).toBe("PAIRING_REQUIRED");
    expect(connectionDiagnostic({ ...base, authenticated: false })).toBe("AUTHENTICATION_REQUIRED");
    expect(connectionDiagnostic({ ...base, phoneOnline: null, liveTestCompleted: false })).toBe("PHONE_TAILSCALE_LIVE_TEST_PENDING");
    expect(connectionDiagnostic(base)).toBe("CONNECTED");
    expect(connectionChecklist()).toContain("does not mean the phone is online");
  });

  it("rejects an incomplete handoff and accepts a complete local one", () => {
    expect(validateHandoffPackage({ taskId: "one" }).ok).toBe(false);
    expect(validateHandoffPackage({
      status: "CHATGPT_HANDOFF_NOT_CONFIGURED",
      taskId: "one",
      objective: "engineering queue",
      report: "done",
      filesChanged: [],
      tests: "passed",
      git: { head: "abc" },
      nextTaskRequest: "Review the engineering queue.",
      safetyBoundaries: ["No collector start", "No broker login", "No orders or live trading", "No public bind", "No git writes", "No credential disclosure"],
    }).ok).toBe(true);
    expect(validateHandoffPackage({
      status: "CHATGPT_HANDOFF_NOT_CONFIGURED",
      taskId: "one",
      objective: "engineering queue",
      report: "bearer secret-value",
      filesChanged: [],
      tests: "passed",
      git: { head: "abc" },
      nextTaskRequest: "Review the engineering queue.",
      safetyBoundaries: ["No collector start", "No broker login", "No orders or live trading", "No public bind", "No git writes", "No credential disclosure"],
    })).toEqual({ ok: false, reason: "credential_exposure" });
  });

  it("blocks credential and phone tasks, still runs an independent task, and requeues only on request", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tradexa-setup-"));
    dirs.push(directory);
    const gate: { cursorKey: "CONFIGURED" | "MISSING" | "INVALID_CONFIGURATION"; phoneOnline: boolean | null } = { cursorKey: "MISSING", phoneOnline: false };
    let workers = 0;
    const loop = createEngineeringLoop({
      root: directory,
      now: () => 1_000,
      head: () => "abc",
      git: () => ({ head: "abc", dirtyCount: 0 }),
      prerequisites: () => gate,
      chatgpt: async () => ({ status: "CHATGPT_HANDOFF_NOT_CONFIGURED", detail: "missing_api_key" }),
      worker: async () => {
        workers += 1;
        return { status: "finished", report: "ran", filesChanged: ["src/agentController/engineeringLoop.ts"] };
      },
      runTests: async () => ({ passed: true, summary: "passed" }),
    });
    expect(loop.enqueue({ id: "key", title: "cursor sdk", prompt: "Check cursor sdk resume readiness for the engineering queue.", requires: "cursor_api_key" }).ok).toBe(true);
    expect(loop.enqueue({ id: "phone", title: "android status", prompt: "Show the android status for the tailscale engineering queue.", requires: "phone_tailscale" }).ok).toBe(true);
    expect(loop.enqueue({ id: "safe", title: "engineering queue", prompt: "Record the engineering queue checkpoint." }).ok).toBe(true);
    loop.setContinuous(true);
    const run = await loop.advance();
    expect(run.steps).toBe(1);
    expect(workers).toBe(1);
    expect(loop.snapshot().completed).toBe(1);
    expect(loop.snapshot().systemComplete).toBe(false);
    expect(loop.snapshot().externalBlocker).toBe("cursor_api_key_missing");
    expect(loop.requeue("key")).toEqual({ ok: false, conflict: "cursor_api_key_missing" });
    gate.cursorKey = "CONFIGURED";
    expect((await loop.advance()).steps).toBe(0);
    expect(workers).toBe(1);
    expect(loop.requeue("key").ok).toBe(true);
    const saved = readFileSync(join(directory, "engineering-state.json"), "utf8");
    expect(saved).toContain("cursor_api_key_missing");
    expect((await loop.advance()).steps).toBe(1);
    expect(workers).toBe(2);
    const handoff = JSON.parse(readFileSync(join(directory, "chatgpt-handoff-safe.json"), "utf8")) as unknown;
    expect(validateHandoffPackage(handoff).ok).toBe(true);
  });
});
