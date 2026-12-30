import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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

function directory(): string {
  const dir = mkdtempSync(join(tmpdir(), "tradexa-pair-"));
  dirs.push(dir);
  return dir;
}

describe("pairing security", () => {
  it("issues a 64-bit code, expires it, and keeps the code out of the audit log", () => {
    const root = directory();
    const store = createAgentStore(root);
    const codes = new Set<string>();
    for (let index = 0; index < 32; index += 1) codes.add(store.issuePairing(1_000 + index));
    expect(codes.size).toBe(32);
    for (const code of codes) expect(code).toMatch(/^[0-9a-f]{16}$/);
    const code = store.issuePairing(5_000);
    expect(store.claimPairing(code, 5_000 + 10 * 60_000 + 1).ok).toBe(false);
    store.claimPairing("not-the-code", 5_000, "127.0.0.1");
    const attempts = readFileSync(join(root, "attempt-limits.json"), "utf8");
    expect(attempts).not.toContain(code);
    expect(attempts).not.toContain("not-the-code");
  });

  it("limits one source without locking another, then lifts the lockout", () => {
    const root = directory();
    const store = createAgentStore(root);
    const code = store.issuePairing(1_000);
    for (let index = 0; index < 5; index += 1) {
      expect(store.claimPairing("0000", 1_000, "100.64.1.2").reason).toBe("pairing_rejected");
    }
    expect(store.claimPairing(code, 1_000, "100.64.1.2").reason).toBe("pairing_limited");
    expect(store.claimPairing("0000", 1_000, "100.64.1.3").reason).toBe("pairing_rejected");
    const later = 1_000 + 15 * 60_000 + 1;
    const renewed = store.issuePairing(later);
    expect(store.claimPairing(renewed, later, "100.64.1.2").ok).toBe(true);
    expect(store.claimPairing(renewed, later, "100.64.1.3").reason).toBe("pairing_rejected");
  });

  it("stops a global flood and lets only one claim hold the lock", () => {
    const root = directory();
    const store = createAgentStore(root);
    const code = store.issuePairing(2_000);
    for (let source = 0; source < 4; source += 1) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        expect(store.claimPairing("ffff", 2_000, `100.64.2.${source}`).reason).toBe("pairing_rejected");
      }
    }
    expect(store.claimPairing(code, 2_000, "100.64.9.9").reason).toBe("pairing_limited");
    writeFileSync(join(root, "pairing.claim.lock"), "1");
    const fresh = createAgentStore(directory());
    const freshCode = fresh.issuePairing(3_000);
    writeFileSync(join(fresh.root, "pairing.claim.lock"), JSON.stringify({ pid: 999999, token: "dead-owner" }));
    expect(fresh.claimPairing(freshCode, 3_000).ok).toBe(true);
    expect(fresh.claimPairing(freshCode, 3_000).reason).toBe("pairing_rejected");
    expect(existsSync(join(fresh.root, "pairing.claim.lock"))).toBe(false);
  });

  it("rejects a stranger and a bad request before any resume", async () => {
    const root = directory();
    let resumes = 0;
    const controller = createAgentController({
      root,
      push: notConfiguredTransport("firebase_credentials_missing"),
      resume: async () => {
        resumes += 1;
        return { status: "finished", report: "ran" };
      },
    });
    const malformed = await controller.handle({ authorization: null, body: "{", nowMs: 1_000, head: "abc" });
    expect(malformed.body.error).toBe("invalid_request");
    const foreign = await controller.handle({
      authorization: null,
      body: JSON.stringify({ pairingCode: "abcdefabcdefabcd" }),
      nowMs: 1_000,
      head: "abc",
      remoteAddress: "8.8.8.8",
      allowedPeer: "100.64.1.2",
    });
    expect(foreign.body.error).toBe("peer_rejected");
    const unauthenticated = await controller.handle({
      authorization: "Bearer not-a-device",
      body: JSON.stringify({ action: "continue", continuationToken: "abcd" }),
      nowMs: 1_000,
      head: "abc",
    });
    expect(unauthenticated.body.error).toBe("device_rejected");
    expect(resumes).toBe(0);
    expect(() => startAgentControllerServer(controller, "0.0.0.0", 0, () => "abc")).toThrow("public_bind_rejected");
    const server = startAgentControllerServer(controller, "127.0.0.1", 0, () => "abc");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const oversized = await post(port, "x".repeat(9_000));
    server.close();
    expect(oversized.error).toBe("body_too_large");
  });

  it("keeps an active claim past five seconds and recovers a dead owner", () => {
    const root = directory();
    const store = createAgentStore(root);
    const code = store.issuePairing(4_000);
    const first = store.claimPairing(code, 4_000, "127.0.0.1", () => {
      const lockPath = join(root, "pairing.claim.lock");
      const old = new Date(Date.now() - 10_000);
      utimesSync(lockPath, old, old);
      expect(store.claimPairing(code, 4_000).reason).toBe("pairing_busy");
    });
    expect(first.ok).toBe(true);
    expect(store.claimPairing(code, 4_000).reason).toBe("pairing_rejected");
    expect(existsSync(join(root, "pairing.claim.lock"))).toBe(false);

    const crashed = createAgentStore(directory());
    const crashedCode = crashed.issuePairing(5_000);
    writeFileSync(join(crashed.root, "pairing.claim.lock"), JSON.stringify({ pid: 999999, token: "crashed" }));
    expect(crashed.claimPairing(crashedCode, 5_000).ok).toBe(true);

    const failed = createAgentStore(directory());
    const failedCode = failed.issuePairing(6_000);
    expect(failed.claimPairing(failedCode, 6_000, "127.0.0.1", () => {
      throw new Error("claim failed");
    }).reason).toBe("pairing_rejected");
    expect(existsSync(join(failed.root, "pairing.claim.lock"))).toBe(false);
    expect(failed.claimPairing(failedCode, 6_000).ok).toBe(true);

    const expiring = createAgentStore(directory());
    const expiringCode = expiring.issuePairing(7_000);
    expect(expiring.claimPairing(expiringCode, 7_000, "127.0.0.1", () => {
      writeFileSync(join(expiring.root, "pairing.json"), `${JSON.stringify({ codeHash: "ab", expiresAtMs: 1, claimed: false })}\n`);
    }).reason).toBe("pairing_rejected");
    expect(readFileSync(join(expiring.root, "pairing.json"), "utf8")).toContain("\"claimed\":false");
  });
});

function post(port: number, body: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const client = httpRequest({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: "/agent",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>));
    });
    client.on("error", reject);
    client.end(body);
  });
}
