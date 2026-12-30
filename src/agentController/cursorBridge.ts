import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentCheckpoint } from "./store.js";

const requireFromHere = createRequire(import.meta.url);

const inflight = new Set<string>();

type ResumeHandle = {
  agentId: string;
  send: (prompt: string) => Promise<{ wait: () => Promise<{ status: string; result?: string }> }>;
  [Symbol.asyncDispose]?: () => Promise<void>;
};

type CursorSdkModule = {
  Agent: {
    resume: (id: string, options: { apiKey: string; local: { cwd: string } }) => Promise<ResumeHandle>;
  };
};

export type CursorResumeDeps = {
  currentHead?: string;
  outcomeRoot?: string;
  loadSdk?: () => Promise<CursorSdkModule>;
};

export function cursorKeyReadiness(env: NodeJS.ProcessEnv): { status: "CONFIGURED" | "MISSING" | "INVALID_CONFIGURATION"; setup: string } {
  const setup = "Set CURSOR_API_KEY in the Windows user environment. Do not paste the key into chat. A real Agent.resume stays a separate explicit action and is not started by this check.";
  const raw = env.CURSOR_API_KEY;
  if (raw === undefined || raw.trim().length === 0) return { status: "MISSING", setup };
  if (/\s/.test(raw)) return { status: "INVALID_CONFIGURATION", setup };
  return { status: "CONFIGURED", setup };
}

/** Explicit local action. The readiness check does not call this. */
export function runAuthorizedResume(checkpoint: AgentCheckpoint, env: NodeJS.ProcessEnv, cwd: string, deps: CursorResumeDeps = {}): Promise<{ status: "finished" | "blocked"; report: string }> {
  return resumeWithCursorSdk(checkpoint, env, cwd, deps);
}

/** True only when the installed @cursor/sdk package can be resolved. Presence is not a successful resume. */
export function cursorSdkPackagePresent(): boolean {
  try {
    requireFromHere.resolve("@cursor/sdk");
    return true;
  } catch {
    return false;
  }
}

/**
 * Official package @cursor/sdk 1.5.5.
 * Agent.resume(agentId, options?: Partial<AgentOptions>) is the installed and documented signature.
 * apiKey and local.cwd are fields of AgentOptions. This function never starts a shell and never calls Agent.create.
 */
export async function resumeWithCursorSdk(checkpoint: AgentCheckpoint, env: NodeJS.ProcessEnv, cwd: string, deps: CursorResumeDeps = {}): Promise<{ status: "finished" | "blocked"; report: string }> {
  const key = (env.CURSOR_API_KEY ?? "").trim();
  const agentId = checkpoint.agentId?.trim() ?? "";
  if (key.length === 0) return record(deps, checkpoint, "blocked", "cursor_api_key_missing", false);
  if (agentId.length === 0) return record(deps, checkpoint, "blocked", "cursor_agent_missing", false);
  if (checkpoint.prompt.trim().length === 0) return record(deps, checkpoint, "blocked", "empty_prompt", false);
  if (deps.currentHead !== undefined && deps.currentHead !== checkpoint.expectedHead) return record(deps, checkpoint, "blocked", "checkpoint_rejected", false);
  if (inflight.has(agentId)) return record(deps, checkpoint, "blocked", "duplicate_rejected", false);
  inflight.add(agentId);
  let agent: ResumeHandle | undefined;
  try {
    const sdk = await (deps.loadSdk ?? loadInstalledSdk)();
    agent = await sdk.Agent.resume(agentId, { apiKey: key, local: { cwd } });
    const result = await (await agent.send(checkpoint.prompt)).wait();
    if (result.status !== "finished") return record(deps, checkpoint, "blocked", result.status, true);
    const report = typeof result.result === "string" && result.result.trim().length > 0 ? result.result : result.status;
    return record(deps, checkpoint, "finished", report, true);
  } catch (error) {
    const name = error instanceof Error && /^[A-Za-z0-9_]+$/.test(error.name) && error.name.endsWith("Error") ? `sdk_${error.name}` : "cursor_sdk_unavailable";
    return record(deps, checkpoint, "blocked", name, agent !== undefined);
  } finally {
    inflight.delete(agentId);
    await agent?.[Symbol.asyncDispose]?.().catch(() => undefined);
  }
}

async function loadInstalledSdk(): Promise<CursorSdkModule> {
  return await import("@cursor/sdk") as CursorSdkModule;
}

function record(deps: CursorResumeDeps, checkpoint: AgentCheckpoint, status: "finished" | "blocked", report: string, resumedExisting: boolean): { status: "finished" | "blocked"; report: string } {
  if (deps.outcomeRoot !== undefined) {
    mkdirSync(deps.outcomeRoot, { recursive: true });
    const safe = report.replace(/bearer\s+\S+/gi, "bearer [redacted]").replace(/\b[0-9a-f]{64}\b/gi, "[redacted]").replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted]").slice(0, 500);
    writeFileSync(join(deps.outcomeRoot, "cursor-resume.json"), `${JSON.stringify({ agentId: checkpoint.agentId, status, report: safe, resumedExisting, head: checkpoint.expectedHead })}\n`);
  }
  return { status, report: report.slice(0, 4_000) };
}
