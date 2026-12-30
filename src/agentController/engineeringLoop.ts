import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHATGPT_CONFIGURATION, CHATGPT_HANDOFF_NOT_CONFIGURED, copyReadyChatgptPrompt, reviewWithChatgpt, type ChatgptReview } from "./chatgptHandoff.js";
import { COMPLETION_GATES, completionDecision, type CompletionGate } from "./completionGate.js";
import { cursorKeyReadiness, cursorSdkPackagePresent } from "./cursorBridge.js";
import { validateTaskText } from "./safetyGate.js";

export const ENGINEERING_STATE = "engineering-state.json";
export const ENGINEERING_HISTORY = "engineering-history.jsonl";
export const ENGINEERING_LOCK = "engineering.lock";
export const CHATGPT_HANDOFF_FILE = "chatgpt-handoff.json";

const TASK_STATES = ["PENDING", "RUNNING", "TESTING", "REPORTING", "CHATGPT_REVIEW_PENDING", "READY_FOR_NEXT_TASK", "BLOCKED", "COMPLETED"] as const;
type TaskState = (typeof TASK_STATES)[number];
const MAX_ATTEMPTS = 3;
const MAX_TASKS = 50;

type TaskRequirement = "cursor_api_key" | "phone_tailscale";

type Task = {
  id: string;
  title: string;
  prompt: string;
  source: "approved" | "handoff";
  state: TaskState;
  attempts: number;
  agentId: string | null;
  report: string;
  expectedHead: string | null;
  requires: TaskRequirement | null;
  blockerReason: string | null;
};

type LoopState = {
  version: 1;
  continuousMode: boolean;
  modeUpdatedAtMs: number;
  tasks: Task[];
  blocker: string | null;
  lastTestResult: { passed: boolean; summary: string } | null;
  lastChatgptReview: { status: string; atMs: number } | null;
  awaitingHandoff: string | null;
  evidence: Partial<Record<CompletionGate, boolean>>;
};

export type EngineeringPublic = {
  continuousMode: boolean;
  queuePhase: string;
  completed: number;
  currentTask: string | null;
  nextTask: string | null;
  blocker: string | null;
  chatgpt: string;
  systemComplete: boolean;
  missingGates: CompletionGate[];
  cursorSdk: "cursor_sdk_unavailable" | "installed_not_verified";
  queueExhausted: boolean;
  externalBlocker: string | null;
};

type WorkerResult = { status: "finished" | "blocked"; report: string; filesChanged: string[] };

export type EngineeringLoop = {
  enqueue(task: { id: string; title: string; prompt: string; agentId?: string | null; requires?: TaskRequirement }): { ok: true } | { ok: false; conflict: string };
  advance(): Promise<{ steps: number; stopped: string | null }>;
  authorizeHandoff(text: string): { ok: true } | { ok: false; conflict: string };
  requeue(id: string): { ok: true } | { ok: false; conflict: string };
  setContinuous(on: boolean): void;
  snapshot(): EngineeringPublic & { awaitingHandoff: boolean; lastTestResult: { passed: boolean; summary: string } | null };
};

export function createEngineeringLoop(input: {
  root: string;
  worker: (task: { id: string; prompt: string; agentId: string | null; expectedHead: string | null }) => Promise<WorkerResult>;
  runTests: (task: { id: string }) => Promise<{ passed: boolean; summary: string }>;
  chatgpt?: (report: string) => Promise<ChatgptReview>;
  now?: () => number;
  head?: () => string;
  git?: () => { head: string; dirtyCount: number | null };
  maxSteps?: number;
  prerequisites?: () => { cursorKey: "CONFIGURED" | "MISSING" | "INVALID_CONFIGURATION"; phoneOnline: boolean | null };
}): EngineeringLoop {
  mkdirSync(input.root, { recursive: true });
  const now = input.now ?? (() => Date.now());
  const head = input.head ?? (() => "unknown");
  const git = input.git ?? (() => readGitCheckpoint(process.cwd()));
  const chatgpt = input.chatgpt ?? ((report: string) => reviewWithChatgpt(report, process.env, fetch));
  const prerequisites = input.prerequisites ?? (() => ({ cursorKey: cursorKeyReadiness(process.env).status, phoneOnline: null }));
  const maxSteps = input.maxSteps ?? 4;
  const loaded = load(input.root);
  let corrupt = !loaded.ok;
  let state = loaded.ok ? loaded.state : fresh();
  let active = false;

  const persist = () => {
    const disk = load(input.root);
    if (disk.ok && disk.state.modeUpdatedAtMs > state.modeUpdatedAtMs) {
      state.continuousMode = disk.state.continuousMode;
      state.modeUpdatedAtMs = disk.state.modeUpdatedAtMs;
    }
    writeJson(input.root, ENGINEERING_STATE, state);
  };
  const note = (task: Task, detail: string) => {
    const line = JSON.stringify({ atMs: now(), taskId: task.id, state: task.state, detail: redact(detail).slice(0, 500) });
    appendFileSync(join(input.root, ENGINEERING_HISTORY), `${line}\n`);
  };

  return {
    enqueue(task) {
      if (corrupt) return { ok: false, conflict: "state_unreadable" };
      if (!/^[a-z0-9-]{1,64}$/.test(task.id)) return { ok: false, conflict: "invalid_task" };
      if (state.tasks.some((item) => item.id === task.id)) return { ok: false, conflict: "duplicate_task" };
      if (state.tasks.length >= MAX_TASKS) return { ok: false, conflict: "queue_full" };
      const decision = validateTaskText(`${task.title}\n${task.prompt}`);
      if (!decision.ok) return decision;
      const stored: Task = {
        id: task.id,
        title: task.title.slice(0, 180),
        prompt: task.prompt.slice(0, 4_000),
        source: "approved",
        state: "PENDING",
        attempts: 0,
        agentId: task.agentId ?? null,
        report: "",
        expectedHead: null,
        requires: task.requires === "cursor_api_key" || task.requires === "phone_tailscale" ? task.requires : null,
        blockerReason: null,
      };
      state.tasks.push(stored);
      note(stored, "queued");
      persist();
      return { ok: true };
    },
    setContinuous(on) {
      if (corrupt) return;
      state.continuousMode = on;
      state.modeUpdatedAtMs = now();
      writeJson(input.root, ENGINEERING_STATE, state);
    },
    authorizeHandoff(text) {
      if (corrupt) return { ok: false, conflict: "state_unreadable" };
      const decision = validateTaskText(text);
      if (!decision.ok) {
        state.blocker = decision.conflict;
        state.tasks.push(blockedTask(`rejected-${state.tasks.length}`, decision.conflict));
        note(state.tasks[state.tasks.length - 1] ?? blockedTask("rejected", decision.conflict), decision.conflict);
        persist();
        return decision;
      }
      if (state.tasks.length >= MAX_TASKS) return { ok: false, conflict: "queue_full" };
      const stored: Task = {
        id: `handoff-${state.tasks.length}`,
        title: "chatgpt handoff",
        prompt: text.trim().slice(0, 4_000),
        source: "handoff",
        state: "PENDING",
        attempts: 0,
        agentId: null,
        report: "",
        expectedHead: null,
        requires: null,
        blockerReason: null,
      };
      state.tasks.push(stored);
      state.awaitingHandoff = null;
      note(stored, "authorized_handoff");
      persist();
      return { ok: true };
    },
    async advance() {
      if (corrupt) return { steps: 0, stopped: "state_unreadable" };
      if (active) return { steps: 0, stopped: "duplicate_rejected" };
      active = true;
      const lockPath = join(input.root, ENGINEERING_LOCK);
      let locked = false;
      try {
      recoverStale(input.root, state, note);
      const disk = load(input.root);
      if (disk.ok && disk.state.modeUpdatedAtMs > state.modeUpdatedAtMs) {
        state.continuousMode = disk.state.continuousMode;
        state.modeUpdatedAtMs = disk.state.modeUpdatedAtMs;
      }
      if (!state.continuousMode) return { steps: 0, stopped: "continuous_off" };
      const safetyStop = state.tasks.find((task) => task.state === "BLOCKED" && !externalBlock(task.blockerReason));
      if (safetyStop !== undefined) return { steps: 0, stopped: safetyStop.blockerReason ?? state.blocker ?? "blocked" };
      const runnable = state.tasks.some((task) => task.state === "PENDING" || task.state === "READY_FOR_NEXT_TASK");
      if (!runnable) return { steps: 0, stopped: null };
      if (existsSync(lockPath)) return { steps: 0, stopped: "duplicate_rejected" };
      try {
        writeFileSync(lockPath, JSON.stringify({ pid: process.pid }), { flag: "wx" });
        locked = true;
      } catch {
        return { steps: 0, stopped: existsSync(lockPath) ? "duplicate_rejected" : "lock_failed" };
      }
      let steps = 0;
      let stopped: string | null = null;
      {
        while (steps < maxSteps) {
          const latest = load(input.root);
          if (latest.ok && latest.state.modeUpdatedAtMs > state.modeUpdatedAtMs) {
            state.continuousMode = latest.state.continuousMode;
            state.modeUpdatedAtMs = latest.state.modeUpdatedAtMs;
          }
          if (!state.continuousMode) {
            stopped = "continuous_off";
            break;
          }
          const task = state.tasks.find((item) => item.state === "PENDING" || item.state === "READY_FOR_NEXT_TASK");
          if (task === undefined) break;
          const prerequisite = missingPrerequisite(task, prerequisites());
          if (prerequisite !== null) {
            task.state = "BLOCKED";
            task.blockerReason = prerequisite;
            if (task.report.length === 0) task.report = prerequisite;
            note(task, prerequisite);
            persist();
            continue;
          }
          const decision = validateTaskText(`${task.title}\n${task.prompt}`);
          if (!decision.ok) {
            task.state = "BLOCKED";
            task.blockerReason = decision.conflict;
            state.blocker = decision.conflict;
            stopped = decision.conflict;
            note(task, decision.conflict);
            persist();
            break;
          }
          const currentHead = head();
          if (task.expectedHead !== null && task.expectedHead !== currentHead) {
            task.state = "BLOCKED";
            task.blockerReason = "checkpoint_rejected";
            state.blocker = "checkpoint_rejected";
            stopped = "checkpoint_rejected";
            note(task, "checkpoint_rejected");
            persist();
            break;
          }
          task.expectedHead = currentHead;
          task.attempts += 1;
          task.state = "RUNNING";
          note(task, "running");
          persist();
          const outcome = await input.worker(task).catch(() => ({ status: "blocked" as const, report: "cursor_sdk_unavailable", filesChanged: [] }));
          if (outcome.status !== "finished") {
            task.state = "BLOCKED";
            task.blockerReason = redact(outcome.report).slice(0, 180) || "blocked";
            task.report = redact(outcome.report).slice(0, 4_000);
            state.blocker = task.report.length > 0 ? task.report : "blocked";
            stopped = state.blocker;
            note(task, "worker_blocked");
            persist();
            break;
          }
          task.state = "TESTING";
          note(task, "testing");
          persist();
          const tests = await input.runTests(task);
          state.lastTestResult = { passed: tests.passed, summary: redact(tests.summary).slice(0, 500) };
          if (!tests.passed) {
            const exhausted = task.attempts >= MAX_ATTEMPTS;
            task.state = exhausted ? "BLOCKED" : "PENDING";
            task.blockerReason = exhausted ? "repeated_failure" : null;
            state.blocker = exhausted ? "repeated_failure" : "test_failed";
            stopped = state.blocker;
            note(task, state.blocker);
            persist();
            break;
          }
          task.state = "REPORTING";
          note(task, "reporting");
          const checkpoint = git();
          const following = state.tasks.find((item) => item !== task && (item.state === "PENDING" || item.state === "READY_FOR_NEXT_TASK"));
          const draft = JSON.stringify({
            taskCompleted: task.id,
            filesChanged: cleanFiles(Array.isArray(outcome.filesChanged) ? outcome.filesChanged : []),
            implementation: redact(outcome.report).slice(0, 2_000),
            tests: state.lastTestResult,
            git: { head: checkpoint.head, dirtyCount: checkpoint.dirtyCount, checkpointHead: task.expectedHead },
            recommendedNextTask: following === undefined
              ? "No further approved task is queued. ChatGPT has not been given a new task to run."
              : following.title,
          });
          const review = await chatgpt(draft).catch(() => ({ status: "request_failed" as const, detail: "request_failed" }));
          state.lastChatgptReview = { status: review.status, atMs: now() };
          const report = JSON.stringify({
            ...JSON.parse(draft) as Record<string, unknown>,
            remainingDefects: [],
            blockers: review.status === "request_failed" ? [review.detail] : [],
            chatgpt: review.status,
          });
          task.report = report;
          task.state = "CHATGPT_REVIEW_PENDING";
          note(task, review.status);
          persist();
          if (review.status === CHATGPT_HANDOFF_NOT_CONFIGURED) {
            writeHandoff(input.root, { status: review.status, detail: review.detail, report, taskId: task.id, objective: task.title, head: checkpoint.head, pending: following ?? null, awaiting: null });
            state.evidence.chatgpt_or_handoff_verified = true;
          } else if (review.status === "received") {
            const gate = validateTaskText(review.prompt);
            if (!gate.ok) {
              state.blocker = gate.conflict;
              state.tasks.push(blockedTask(`rejected-${state.tasks.length}`, gate.conflict));
              stopped = gate.conflict;
              task.state = "COMPLETED";
              note(task, "completed");
              persist();
              steps += 1;
              break;
            }
            state.awaitingHandoff = review.prompt;
            writeHandoff(input.root, { status: "received", detail: "awaiting_authorization", report, taskId: task.id, objective: task.title, head: checkpoint.head, pending: following ?? null, awaiting: review.prompt });
            state.evidence.chatgpt_or_handoff_verified = true;
          } else {
            task.state = "BLOCKED";
            task.blockerReason = review.detail;
            state.blocker = review.detail;
            stopped = review.detail;
            note(task, review.detail);
            persist();
            break;
          }
          task.state = "READY_FOR_NEXT_TASK";
          note(task, "ready");
          task.state = "COMPLETED";
          task.blockerReason = null;
          state.blocker = null;
          note(task, "completed");
          persist();
          steps += 1;
        }
        if (steps >= 2) state.evidence.automatic_continuation_demonstrated = true;
        persist();
        return { steps, stopped };
      }
      } finally {
        active = false;
        if (locked && existsSync(lockPath)) unlinkSync(lockPath);
      }
    },
    requeue(id) {
      if (corrupt) return { ok: false, conflict: "state_unreadable" };
      const task = state.tasks.find((item) => item.id === id);
      if (task === undefined || task.state !== "BLOCKED" || !externalBlock(task.blockerReason)) return { ok: false, conflict: "not_requeueable" };
      const still = missingPrerequisite(task, prerequisites());
      if (still !== null) return { ok: false, conflict: still };
      task.state = "PENDING";
      task.blockerReason = null;
      note(task, "requeued");
      persist();
      return { ok: true };
    },
    snapshot() {
      return publicView(corrupt ? null : state);
    },
  };
}

export function readEngineeringPublic(root: string): EngineeringPublic {
  const loaded = load(root);
  const view = publicView(loaded.ok ? loaded.state : existsSync(join(root, ENGINEERING_STATE)) ? null : fresh());
  return {
    continuousMode: view.continuousMode,
    queuePhase: view.queuePhase,
    completed: view.completed,
    currentTask: view.currentTask,
    nextTask: view.nextTask,
    blocker: existsSync(join(root, ENGINEERING_STATE)) && !loaded.ok ? "state_unreadable" : view.blocker,
    chatgpt: view.chatgpt,
    systemComplete: view.systemComplete,
    missingGates: view.missingGates,
    cursorSdk: view.cursorSdk,
    queueExhausted: view.queueExhausted,
    externalBlocker: view.externalBlocker,
  };
}

export function setEngineeringContinuous(root: string, on: boolean): void {
  mkdirSync(root, { recursive: true });
  const loaded = load(root);
  if (!loaded.ok && existsSync(join(root, ENGINEERING_STATE))) return;
  const state = loaded.ok ? loaded.state : fresh();
  state.continuousMode = on;
  state.modeUpdatedAtMs = Date.now();
  writeJson(root, ENGINEERING_STATE, state);
}

export function readGitCheckpoint(cwd: string): { head: string; dirtyCount: number | null } {
  try {
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
    const porcelain = execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" });
    return { head, dirtyCount: porcelain.split("\n").filter((line) => line.trim().length > 0).length };
  } catch {
    return { head: "unknown", dirtyCount: null };
  }
}

function recoverStale(root: string, state: LoopState, note: (task: Task, detail: string) => void): void {
  const lockPath = join(root, ENGINEERING_LOCK);
  if (!existsSync(lockPath)) return;
  let pid = process.pid;
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown };
    pid = typeof parsed.pid === "number" ? parsed.pid : -1;
  } catch {
    pid = -1;
  }
  if (pid === process.pid) return;
  const preserved = state.tasks.some((task) => task.state === "COMPLETED");
  for (const task of state.tasks) {
    if (task.state === "RUNNING" || task.state === "TESTING") {
      task.state = "PENDING";
      note(task, "recovered");
    }
  }
  if (preserved) state.evidence.checkpoint_restart_survived = true;
  unlinkSync(lockPath);
  writeJson(root, ENGINEERING_STATE, state);
}

function publicView(state: LoopState | null): EngineeringPublic & { awaitingHandoff: boolean; lastTestResult: { passed: boolean; summary: string } | null } {
  const decision = completionDecision(state?.evidence ?? {});
  const tasks = state?.tasks ?? [];
  const active = tasks.find((task) => task.state !== "PENDING" && task.state !== "COMPLETED");
  const next = tasks.find((task) => task.state === "PENDING" || task.state === "READY_FOR_NEXT_TASK");
  return {
    continuousMode: state?.continuousMode ?? false,
    queuePhase: active?.state ?? (tasks.length === 0 ? "IDLE" : next?.state ?? "IDLE"),
    completed: tasks.filter((task) => task.state === "COMPLETED").length,
    currentTask: active?.id ?? null,
    nextTask: next?.id ?? null,
    blocker: state?.blocker ?? null,
    chatgpt: state?.lastChatgptReview?.status ?? CHATGPT_HANDOFF_NOT_CONFIGURED,
    systemComplete: decision.complete,
    missingGates: decision.missing,
    cursorSdk: cursorSdkPackagePresent() ? "installed_not_verified" : "cursor_sdk_unavailable",
    queueExhausted: tasks.length > 0 && !tasks.some((task) => task.state === "PENDING" || task.state === "READY_FOR_NEXT_TASK" || task.state === "RUNNING" || task.state === "TESTING" || task.state === "REPORTING" || task.state === "CHATGPT_REVIEW_PENDING" || task.state === "BLOCKED"),
    externalBlocker: tasks.find((task) => task.state === "BLOCKED" && externalBlock(task.blockerReason))?.blockerReason ?? null,
    awaitingHandoff: state?.awaitingHandoff !== null && state?.awaitingHandoff !== undefined,
    lastTestResult: state?.lastTestResult ?? null,
  };
}

function writeHandoff(root: string, input: { status: string; detail: string; report: string; taskId: string; objective: string; head: string; pending: Task | null; awaiting: string | null }): void {
  let filesChanged: string[] = [];
  let tests = "not_recorded";
  try {
    const parsed = JSON.parse(input.report) as { filesChanged?: unknown; tests?: unknown };
    if (Array.isArray(parsed.filesChanged)) filesChanged = parsed.filesChanged.filter((item): item is string => typeof item === "string");
    tests = typeof parsed.tests === "string" && parsed.tests.length > 0 ? parsed.tests : JSON.stringify(parsed.tests ?? "not_recorded");
  } catch {
    tests = "not_recorded";
  }
  const nextTaskRequest = input.status === CHATGPT_HANDOFF_NOT_CONFIGURED ? copyReadyChatgptPrompt(input.report) : "A model reply is waiting for local safety authorization. It has not been started.";
  const payload = {
    status: input.status,
    detail: input.detail,
    taskId: input.taskId,
    objective: input.objective,
    report: input.report,
    filesChanged,
    tests,
    git: { head: input.head },
    checkpoint: { head: input.head, taskId: input.taskId },
    pendingTask: input.pending === null ? null : { id: input.pending.id, title: input.pending.title },
    awaitingPrompt: input.awaiting,
    nextTaskRequest,
    copyReadyPrompt: nextTaskRequest,
    safetyBoundaries: ["No collector start", "No broker login", "No orders or live trading", "No public bind", "No git writes", "No credential disclosure"],
    configuration: CHATGPT_CONFIGURATION,
  };
  writeJson(root, CHATGPT_HANDOFF_FILE, payload);
  if (/^[a-z0-9-]{1,64}$/.test(input.taskId)) writeJson(root, `chatgpt-handoff-${input.taskId}.json`, payload);
}

function blockedTask(id: string, conflict: string): Task {
  return { id, title: "rejected handoff", prompt: "[withheld]", source: "handoff", state: "BLOCKED", attempts: 0, agentId: null, report: conflict, expectedHead: null, requires: null, blockerReason: conflict };
}

function cleanFiles(files: string[]): string[] {
  return files.filter((file) => typeof file === "string" && file.length > 0 && file.length < 180 && !file.includes("..")).slice(0, 20);
}

function externalBlock(reason: string | null): boolean {
  return reason === "cursor_api_key_missing" || reason === "INVALID_CONFIGURATION" || reason === "PHONE_TAILSCALE_LIVE_TEST_PENDING";
}

function missingPrerequisite(task: Task, check: { cursorKey: "CONFIGURED" | "MISSING" | "INVALID_CONFIGURATION"; phoneOnline: boolean | null }): string | null {
  if (task.requires === "cursor_api_key" && check.cursorKey === "MISSING") return "cursor_api_key_missing";
  if (task.requires === "cursor_api_key" && check.cursorKey === "INVALID_CONFIGURATION") return "INVALID_CONFIGURATION";
  if (task.requires === "phone_tailscale" && check.phoneOnline !== true) return "PHONE_TAILSCALE_LIVE_TEST_PENDING";
  return null;
}

function redact(value: string): string {
  return value.replace(/bearer\s+\S+/gi, "bearer [redacted]").replace(/\b[0-9a-f]{64}\b/gi, "[redacted]").replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted]");
}

function fresh(): LoopState {
  return { version: 1, continuousMode: false, modeUpdatedAtMs: 0, tasks: [], blocker: null, lastTestResult: null, awaitingHandoff: null, lastChatgptReview: null, evidence: {} };
}

function load(root: string): { ok: true; state: LoopState } | { ok: false } {
  const path = join(root, ENGINEERING_STATE);
  if (!existsSync(path)) return { ok: true, state: fresh() };
  try {
    const state = parseState(JSON.parse(readFileSync(path, "utf8")) as unknown);
    return state === null ? { ok: false } : { ok: true, state };
  } catch {
    return { ok: false };
  }
}

function parseState(value: unknown): LoopState | null {
  if (value === null || typeof value !== "object") return null;
  const record = value as Partial<LoopState>;
  if (record.version !== 1 || typeof record.continuousMode !== "boolean" || typeof record.modeUpdatedAtMs !== "number" || !Array.isArray(record.tasks)) return null;
  const tasks: Task[] = [];
  for (const item of record.tasks) {
    const task = parseTask(item);
    if (task === null) return null;
    tasks.push(task);
  }
  const evidence: Partial<Record<CompletionGate, boolean>> = {};
  if (record.evidence !== undefined && record.evidence !== null && typeof record.evidence === "object") {
    for (const gate of COMPLETION_GATES) {
      if ((record.evidence as Partial<Record<CompletionGate, boolean>>)[gate] === true) evidence[gate] = true;
    }
  }
  return {
    version: 1,
    continuousMode: record.continuousMode,
    modeUpdatedAtMs: record.modeUpdatedAtMs,
    tasks,
    blocker: typeof record.blocker === "string" ? record.blocker : null,
    lastTestResult: parseTest(record.lastTestResult),
    lastChatgptReview: parseReview(record.lastChatgptReview),
    awaitingHandoff: typeof record.awaitingHandoff === "string" ? record.awaitingHandoff : null,
    evidence,
  };
}

function parseTask(value: unknown): Task | null {
  if (value === null || typeof value !== "object") return null;
  const task = value as Partial<Task>;
  if (typeof task.id !== "string" || typeof task.title !== "string" || typeof task.prompt !== "string" || typeof task.report !== "string") return null;
  if (task.source !== "approved" && task.source !== "handoff") return null;
  if (typeof task.state !== "string" || !TASK_STATES.includes(task.state as TaskState)) return null;
  if (typeof task.attempts !== "number" || (task.agentId !== null && typeof task.agentId !== "string")) return null;
  if (task.expectedHead !== null && typeof task.expectedHead !== "string") return null;
  return {
    id: task.id,
    title: task.title,
    prompt: task.prompt,
    source: task.source,
    state: task.state as TaskState,
    attempts: task.attempts,
    agentId: task.agentId ?? null,
    report: task.report,
    expectedHead: task.expectedHead ?? null,
    requires: task.requires === "cursor_api_key" || task.requires === "phone_tailscale" ? task.requires : null,
    blockerReason: typeof task.blockerReason === "string" ? task.blockerReason : null,
  };
}

function parseTest(value: unknown): { passed: boolean; summary: string } | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return null;
  const record = value as { passed?: unknown; summary?: unknown };
  if (typeof record.passed !== "boolean" || typeof record.summary !== "string") return null;
  return { passed: record.passed, summary: record.summary };
}

function parseReview(value: unknown): { status: string; atMs: number } | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return null;
  const record = value as { status?: unknown; atMs?: unknown };
  if (typeof record.status !== "string" || typeof record.atMs !== "number") return null;
  return { status: record.status, atMs: record.atMs };
}

function writeJson(root: string, name: string, value: unknown): void {
  mkdirSync(root, { recursive: true });
  const path = join(root, name);
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value)}\n`);
  renameSync(temporary, path);
}
