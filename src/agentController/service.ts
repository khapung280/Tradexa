import type { PushTransport } from "../alerts/pushTransport.js";
import { resumeWithCursorSdk } from "./cursorBridge.js";
import { readEngineeringPublic, setEngineeringContinuous } from "./engineeringLoop.js";
import { bindAddressAllowed, continuationAllowed, parseAgentAction, peerAllowed } from "./policy.js";
import { createAgentStore, type AgentCheckpoint } from "./store.js";

export type CursorResume = (checkpoint: AgentCheckpoint) => Promise<{ status: "finished" | "blocked"; report: string }>;

export type AgentController = {
  issuePairing: (nowMs: number) => string;
  issueContinuation: (nowMs: number) => string;
  handle: (input: { authorization: string | null; body: string; nowMs: number; head: string; remoteAddress?: string; allowedPeer?: string | null }) => Promise<{ status: number; body: Record<string, unknown> }>;
};

export function createAgentController(input: {
  root: string;
  resume?: CursorResume;
  push: PushTransport;
  pushToken?: string | null;
}): AgentController {
  const store = createAgentStore(input.root);
  const resume = input.resume ?? ((checkpoint: AgentCheckpoint) => resumeWithCursorSdk(checkpoint, process.env, process.cwd(), {
    outcomeRoot: input.root,
    currentHead: checkpoint.expectedHead,
  }));
  return {
    issuePairing: (nowMs) => store.issuePairing(nowMs),
    issueContinuation: (nowMs) => store.issueContinuation(nowMs),
    async handle(request) {
      const remote = request.remoteAddress ?? "127.0.0.1";
      if (!peerAllowed(remote, request.allowedPeer ?? null)) return json(403, { error: "peer_rejected" });
      let parsed: { action?: unknown; pairingCode?: unknown; continuationToken?: unknown; pushToken?: unknown };
      try {
        parsed = JSON.parse(request.body) as typeof parsed;
      } catch {
        return json(400, { error: "invalid_request" });
      }
      if (typeof parsed.pairingCode === "string") {
        const claimed = store.claimPairing(parsed.pairingCode, request.nowMs, remote);
        store.audit("pair", claimed.ok ? "claimed" : claimed.reason);
        if (!claimed.ok) return json(403, { error: claimed.reason });
        return json(200, { paired: true, deviceToken: claimed.deviceToken });
      }
      if (store.authLimited(remote, request.nowMs)) return json(429, { error: "device_limited" });
      const device = bearer(request.authorization);
      if (device === null || !store.deviceAccepted(device)) {
        store.noteAuthFailure(remote, request.nowMs);
        store.audit("auth", "device_rejected");
        return json(401, { error: "device_rejected" });
      }
      const action = parseAgentAction(parsed.action);
      if (action === null) return json(400, { error: "action_rejected" });
      if (action === "revoke") {
        store.revokeDevice();
        store.audit("revoke", "device");
        return json(200, { revoked: true });
      }
      if (action === "register_push") {
        const pushToken = typeof parsed.pushToken === "string" ? parsed.pushToken.trim() : "";
        if (pushToken.length < 20 || /\s/.test(pushToken)) return json(400, { error: "invalid_device_token" });
        store.savePushToken(pushToken);
        store.audit("register_push", "stored");
        return json(200, { push: "registered" });
      }
      const checkpoint = store.checkpoint();
      if (action === "status" || action === "report") {
        return json(200, publicStatus(checkpoint, input.root));
      }
      if (action === "pause") {
        setEngineeringContinuous(input.root, false);
        if (checkpoint === null) return json(409, { error: "no_checkpoint" });
        const next = { ...checkpoint, status: "paused" as const, updatedAtMs: request.nowMs };
        store.saveCheckpoint(next);
        store.audit("pause", checkpoint.taskId);
        const push = await notify(input.push, store.pushToken(), "paused", checkpoint.taskId);
        return json(200, { ...publicStatus(next, input.root), push });
      }
      if (action === "prepare_continue") {
        if (checkpoint === null) return json(409, { error: "no_checkpoint" });
        if (checkpoint.status === "running") return json(409, { error: "duplicate_rejected" });
        if (checkpoint.expectedHead !== request.head) return json(409, { error: "checkpoint_rejected" });
        const continuationToken = store.issueContinuation(request.nowMs);
        store.audit("prepare_continue", checkpoint.taskId);
        return json(200, { continuationToken, expiresInMs: 120_000 });
      }
      const gate = checkpoint === null
        ? "no_checkpoint"
        : continuationAllowed({
          status: checkpoint.status,
          headMatches: checkpoint.expectedHead === request.head,
          tokenAccepted: false,
        });
      if (checkpoint === null || gate === "duplicate_rejected" || gate === "checkpoint_rejected") {
        store.audit("continue", gate ?? "no_checkpoint");
        return json(409, { error: gate });
      }
      const accepted = typeof parsed.continuationToken === "string" && store.consumeContinuation(parsed.continuationToken, request.nowMs);
      if (!accepted) {
        store.audit("continue", "continuation_rejected");
        return json(409, { error: "continuation_rejected" });
      }
      setEngineeringContinuous(input.root, true);
      const running = { ...checkpoint, status: "running" as const, updatedAtMs: request.nowMs };
      store.saveCheckpoint(running);
      const result = await resume(running);
      const finished = { ...running, status: result.status, report: result.report.slice(0, 4_000), updatedAtMs: request.nowMs };
      store.saveCheckpoint(finished);
      store.audit(result.status, checkpoint.taskId);
      const push = await notify(input.push, store.pushToken() ?? input.pushToken ?? null, result.status, checkpoint.taskId);
      return json(200, { ...publicStatus(finished, input.root), push });
    },
  };
}

export function listenHostAllowed(host: string, tailscale: string | null = null): boolean {
  return bindAddressAllowed(host, tailscale);
}

function publicStatus(checkpoint: AgentCheckpoint | null, root: string): Record<string, unknown> {
  const engineering = readEngineeringPublic(root);
  const base = checkpoint === null
    ? { status: "idle", report: "", taskId: null }
    : { status: checkpoint.status, report: checkpoint.report, taskId: checkpoint.taskId, expectedHead: checkpoint.expectedHead };
  return { ...base, ...engineering };
}

function bearer(header: string | null): string | null {
  if (header === null || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return /^[0-9a-f]{64}$/.test(token) ? token : null;
}

function json(status: number, body: Record<string, unknown>) {
  return { status, body };
}

async function notify(push: PushTransport, token: string | null, status: string, taskId: string): Promise<string> {
  if (token === null || push.status() !== "CONFIGURED") return "NOT_CONFIGURED";
  const result = await push.send({
    token,
    title: "Tradexa agent",
    body: status === "finished" ? "The agent finished. Open the report." : "The agent needs a decision.",
    data: { kind: "agent_controller", status, taskId },
  });
  return result.status === "sent" ? "sent" : result.status;
}
