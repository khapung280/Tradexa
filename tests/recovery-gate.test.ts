import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ProcessObservation } from "../src/jforex/processIdentity.ts";
import {
  MANUAL_AUTHORIZATION_NAME,
  RECOVERY_LOCK_NAME,
  collectorBlockedByRecovery,
  digest,
  nonceMatches,
  runRecoveryCommand,
  type OwnedChild,
  type RecoveryDeps,
} from "../src/jforex/recoveryGate.ts";
import { runAuthorizedDemoCollection } from "../src/jforex/demoCollectionRun.ts";

const tempDirs: string[] = [];
const NOW = Date.parse("2026-12-05T08:00:00.000Z");

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-gate-"));
  tempDirs.push(dir);
  return dir;
}

function deps(outputRoot: string, extras: Partial<RecoveryDeps> = {}): RecoveryDeps {
  return {
    outputRoot,
    nowMs: NOW,
    selfPid: 100,
    processes: () => [],
    identify: (pid) => pid === 100 || pid === 200 ? { state: "alive", creationFileTime: "1" } : { state: "dead" },
    ...extras,
  };
}

function hold(dir: string, body = "{\"alert\":\"restart_limit\",\"ordersEnabled\":false}\n"): void {
  writeFileSync(join(dir, "supervisor.hold.json"), body);
}

describe("recovery gate", () => {
  it("keeps an active hold and refuses a scheduled start when the hold is gone", async () => {
    const dir = root();
    hold(dir);
    const active = await runRecoveryCommand([], deps(dir));
    expect(active).toMatchObject({ alert: "supervisor_hold_active", started: false, holdCleared: false, exitCode: 0 });
    expect(readFileSync(join(dir, "supervisor.hold.json"), "utf8")).toContain("restart_limit");

    const absentDir = root();
    const absent = await runRecoveryCommand([], deps(absentDir));
    expect(absent).toMatchObject({ alert: "start_not_authorized", started: false, exitCode: 0 });
    expect(readdirSync(dir).some((name) => name.startsWith("recovery.lock"))).toBe(false);
    expect(readdirSync(absentDir).some((name) => name.startsWith("recovery.lock"))).toBe(false);
  });

  it("clears only after a matching audit copy and leaves the hold on audit failure", async () => {
    const dir = root();
    const body = "{\"alert\":\"restart_limit\",\"ordersEnabled\":false}\n";
    hold(dir, body);
    const cleared = await runRecoveryCommand(["--clear-hold-only"], deps(dir));
    expect(cleared).toMatchObject({ alert: "hold_cleared", holdCleared: true, started: false });
    expect(readFileSync(join(dir, `supervisor.hold.audit-20261205T080000Z-100.json`), "utf8")).toBe(body);

    const collision = root();
    hold(collision, body);
    writeFileSync(join(collision, "supervisor.hold.audit-20261205T080000Z-100.json"), "existing");
    const blocked = await runRecoveryCommand(["--clear-hold"], deps(collision));
    expect(blocked.alert).toBe("audit_exists");
    expect(readFileSync(join(collision, "supervisor.hold.json"), "utf8")).toBe(body);

    const corrupt = root();
    hold(corrupt, body);
    const mismatched = await runRecoveryCommand(["--clear-hold-only"], deps(corrupt, {
      writeAuditFile: (path) => writeFileSync(path, "corrupt", { flag: "wx" }),
    }));
    expect(mismatched.alert).toBe("audit_hash_mismatch");
    expect(readFileSync(join(corrupt, "supervisor.hold.json"), "utf8")).toBe(body);
  });

  it("refuses a clear when process ownership is active or unknown", async () => {
    const running = root();
    hold(running);
    const active = await runRecoveryCommand(["--clear-hold-only"], deps(running, {
      processes: () => [{ pid: 9, command: "java com.tradexa.jforexdemo.DemoAdapterMain" }],
    }));
    expect(active.alert).toBe("collector_already_running");
    expect(readFileSync(join(running, "supervisor.hold.json"), "utf8")).toContain("restart_limit");

    const unknown = root();
    hold(unknown);
    const unverified = await runRecoveryCommand(["--clear-hold-only"], deps(unknown, { processes: () => "unknown" }));
    expect(unverified.alert).toBe("process_probe_unverified");
    expect(readFileSync(join(unknown, "supervisor.hold.json"), "utf8")).toContain("restart_limit");
  });

  it("verifies a manual nonce from the caller and does not accept a nonce stored in the file", async () => {
    const dir = root();
    const prepared = await runRecoveryCommand(["--prepare-manual-authorization"], deps(dir));
    expect(prepared.alert).toBe("manual_authorization_prepared");
    const nonce = prepared.nonce ?? "";
    const file = readFileSync(join(dir, MANUAL_AUTHORIZATION_NAME), "utf8");
    expect(file).not.toContain(nonce);
    expect(file).toContain(digest(nonce));
    expect(nonceMatches("wrong-nonce-value", digest(nonce))).toBe(false);
    expect(nonceMatches(nonce, digest(nonce))).toBe(true);

    writeFileSync(join(dir, MANUAL_AUTHORIZATION_NAME), `${JSON.stringify({ v: 1, mode: "manual", nonce, nonceHash: digest(nonce), expiresAt: "2026-12-05T08:10:00.000Z", ordersEnabled: false })}\n`);
    const planted = await runRecoveryCommand(["--manual-start"], deps(dir), { readNonce: async () => nonce });
    expect(planted.alert).toBe("start_not_authorized");
    expect(readFileSync(join(dir, MANUAL_AUTHORIZATION_NAME), "utf8")).toContain(nonce);

    const expiredDir = root();
    const expiredPrep = await runRecoveryCommand(["--prepare-manual-authorization"], deps(expiredDir));
    const expired = await runRecoveryCommand(["--manual-start"], deps(expiredDir, { nowMs: NOW + 11 * 60 * 1000 }), {
      readNonce: async () => expiredPrep.nonce ?? "",
    });
    expect(expired.alert).toBe("start_not_authorized");
    expect(existsSync(join(expiredDir, MANUAL_AUTHORIZATION_NAME))).toBe(true);
  });

  it("consumes a matching manual authorization once and ignores it from the scheduled entry", async () => {
    const dir = root();
    const prepared = await runRecoveryCommand(["--prepare-manual-authorization"], deps(dir));
    const nonce = prepared.nonce ?? "";
    const before = readFileSync(join(dir, MANUAL_AUTHORIZATION_NAME), "utf8");
    const scheduled = await runRecoveryCommand([], deps(dir));
    expect(scheduled.alert).toBe("start_not_authorized");
    expect(readFileSync(join(dir, MANUAL_AUTHORIZATION_NAME), "utf8")).toBe(before);

    const mismatch = await runRecoveryCommand(["--manual-start"], deps(dir), { readNonce: async () => "not-the-nonce" });
    expect(mismatch.alert).toBe("start_not_authorized");
    expect(readFileSync(join(dir, MANUAL_AUTHORIZATION_NAME), "utf8")).toBe(before);

    let spawned = 0;
    const started = await runRecoveryCommand(["--manual-start"], deps(dir), {
      readNonce: async () => nonce,
      now: () => NOW,
      sleep: async () => undefined,
      spawnOwned: () => {
        spawned += 1;
        mkdirSync(join(dir, "collector.lock"));
        writeFileSync(join(dir, "collector.lock", "record.json"), JSON.stringify({ v: 1, token: "child", pid: 200, ordersEnabled: false }));
        return { pid: 200, hasExited: () => false };
      },
    });
    expect(started).toMatchObject({ alert: "manual_session_started", started: true });
    expect(spawned).toBe(1);
    expect(existsSync(join(dir, MANUAL_AUTHORIZATION_NAME))).toBe(false);
    const consumed = readFileSync(join(dir, `supervisor.start-authorized.consumed-${digest(nonce).slice(0, 12)}.json`), "utf8");
    expect(consumed).not.toContain(nonce);
    const reuse = await runRecoveryCommand(["--manual-start"], deps(dir), { readNonce: async () => nonce });
    expect(reuse.alert).toBe("start_not_authorized");
  });

  it("does not reuse a consumed authorization and leaves the recovery lock when handoff fails", async () => {
    const dir = root();
    const prepared = await runRecoveryCommand(["--prepare-manual-authorization"], deps(dir));
    const nonce = prepared.nonce ?? "";
    const failed = await runRecoveryCommand(["--manual-start"], deps(dir), {
      readNonce: async () => nonce,
      now: () => NOW,
      sleep: async () => undefined,
      handoffTimeoutMs: 0,
      spawnOwned: () => ({ pid: 200, hasExited: () => true }),
    });
    expect(failed.alert).toBe("handoff_failed");
    expect(readFileSync(join(dir, RECOVERY_LOCK_NAME, "record.json"), "utf8")).toContain("manual-start");
    const again = await runRecoveryCommand(["--manual-start"], deps(dir), { readNonce: async () => nonce });
    expect(again.alert).toBe("recovery_lock_held");
  });

  it("does not delete a stale lock until the explicit release command sees a dead owner", async () => {
    const dir = root();
    mkdirSync(join(dir, RECOVERY_LOCK_NAME));
    writeFileSync(join(dir, RECOVERY_LOCK_NAME, "record.json"), JSON.stringify({
      v: 1, token: "old", pid: 404, purpose: "manual-start", acquiredAtMs: NOW, creationFileTime: "1", ordersEnabled: false,
    }));
    hold(dir);
    const identify = (pid: number): ProcessObservation => pid === 404 ? { state: "dead" } : { state: "alive", creationFileTime: "1" };
    const stale = await runRecoveryCommand(["--clear-hold-only"], deps(dir, { identify }));
    expect(stale.alert).toBe("recovery_lock_stale");
    expect(readFileSync(join(dir, "supervisor.hold.json"), "utf8")).toContain("restart_limit");
    const released = await runRecoveryCommand(["--release-stale-recovery-lock"], deps(dir, { identify }));
    expect(released.alert).toBe("recovery_lock_inspected");
    expect(readFileSync(join(dir, "supervisor.hold.json"), "utf8")).toContain("restart_limit");
    expect(readFileSync(join(dir, RECOVERY_LOCK_NAME, "record.json"), "utf8")).toContain("\"pid\":404");

    const reused = root();
    mkdirSync(join(reused, RECOVERY_LOCK_NAME));
    writeFileSync(join(reused, RECOVERY_LOCK_NAME, "record.json"), JSON.stringify({
      v: 1, token: "old", pid: 404, purpose: "clear", acquiredAtMs: NOW, creationFileTime: "original", ordersEnabled: false,
    }));
    const reusedResult = await runRecoveryCommand(["--release-stale-recovery-lock"], deps(reused, {
      identify: (pid) => pid === 404 ? { state: "alive", creationFileTime: "reused" } : { state: "dead" },
    }));
    expect(reusedResult.alert).toBe("recovery_lock_unverified");
    expect(existsSync(join(reused, RECOVERY_LOCK_NAME, "record.json"))).toBe(true);
  });

  it("lets a live recovery lock block both clear and startup", async () => {
    const dir = root();
    hold(dir);
    mkdirSync(join(dir, RECOVERY_LOCK_NAME));
    writeFileSync(join(dir, RECOVERY_LOCK_NAME, "record.json"), JSON.stringify({
      v: 1, token: "held", pid: 100, purpose: "clear", acquiredAtMs: NOW, ordersEnabled: false,
    }));
    const blockedClear = await runRecoveryCommand(["--clear-hold-only"], deps(dir));
    const blockedStart = await runRecoveryCommand(["--manual-start"], deps(dir), { readNonce: async () => "x" });
    expect(blockedClear.alert).toBe("recovery_lock_held");
    expect(blockedStart.alert).toBe("recovery_lock_held");
    expect(readFileSync(join(dir, "supervisor.hold.json"), "utf8")).toContain("restart_limit");
  });

  it("rejects an unknown child probe before releasing the recovery lock", async () => {
    const dir = root();
    const prepared = await runRecoveryCommand(["--prepare-manual-authorization"], deps(dir));
    const nonce = prepared.nonce ?? "";
    const result = await runRecoveryCommand(["--manual-start"], deps(dir, {
      identify: (pid) => pid === 200 ? { state: "unknown" } : { state: "alive", creationFileTime: "1" },
    }), {
      readNonce: async () => nonce,
      now: () => NOW,
      sleep: async () => undefined,
      spawnOwned: () => {
        mkdirSync(join(dir, "collector.lock"));
        writeFileSync(join(dir, "collector.lock", "record.json"), JSON.stringify({ v: 1, token: "child", pid: 200, ordersEnabled: false }));
        const child: OwnedChild = { pid: 200, hasExited: () => false };
        return child;
      },
    });
    expect(result.alert).toBe("handoff_unverified");
    expect(readFileSync(join(dir, RECOVERY_LOCK_NAME, "record.json"), "utf8")).toContain("manual-start");
  });

  it("refuses to prepare a nonce when the terminal is not interactive and blocks a collector during a clear lock", async () => {
    const quiet = root();
    const refused = await runRecoveryCommand(["--prepare-manual-authorization"], deps(quiet), { interactive: false });
    expect(refused).toMatchObject({ alert: "nonce_output_refused" });
    expect(refused.nonce).toBeUndefined();
    expect(existsSync(join(quiet, MANUAL_AUTHORIZATION_NAME))).toBe(false);

    const dir = root();
    mkdirSync(join(dir, RECOVERY_LOCK_NAME));
    writeFileSync(join(dir, RECOVERY_LOCK_NAME, "record.json"), JSON.stringify({
      v: 1, token: "clearing", pid: 100, purpose: "clear", acquiredAtMs: NOW, creationFileTime: "1", ordersEnabled: false,
    }));
    expect(collectorBlockedByRecovery(dir)).toBe(true);
    const forged = root();
    mkdirSync(join(forged, RECOVERY_LOCK_NAME));
    writeFileSync(join(forged, RECOVERY_LOCK_NAME, "record.json"), JSON.stringify({
      v: 1, token: "forged", pid: 100, purpose: "manual-start", acquiredAtMs: NOW, creationFileTime: "1", capabilityHash: null, ordersEnabled: false,
    }));
    expect(collectorBlockedByRecovery(forged, "anything")).toBe(true);
    let started = false;
    const code = await runAuthorizedDemoCollection({
      env: {
        TRADEXA_DEMO_COLLECTION_AUTHORIZED: "true",
        TRADEXA_DEMO_COLLECTION_RUN_ID: "gate-run",
        TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
        TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
        JFOREX_DEMO_USERNAME: "demo-user",
        JFOREX_DEMO_PASSWORD: "demo-secret-value",
      },
      outputRoot: dir,
      storePath: join(dir, "store.jsonl"),
      log() {
        return undefined;
      },
      startClient: () => {
        started = true;
        return Promise.reject(new Error("started"));
      },
    });
    expect(code).toBe(2);
    expect(started).toBe(false);
  });

  it("does not use the production hold path", () => {
    const source = readFileSync("src/jforex/recoveryGate.ts", "utf8");
    expect(source).not.toContain("output/demo-collection/supervisor.hold.json");
    expect(source).not.toContain("output\\\\demo-collection");
  });
});
