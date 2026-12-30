/**
 * Official OpenAI Chat Completions API.
 * POST https://api.openai.com/v1/chat/completions
 * Authorization: Bearer OPENAI_API_KEY
 * The model is taken only from OPENAI_MODEL. This repo's AI_BASE_URL is a different service and is ignored.
 * OpenAI bills that endpoint by input and output tokens for the selected model.
 * No request is sent unless both OPENAI_API_KEY and OPENAI_MODEL are set.
 */

export const CHATGPT_HANDOFF_NOT_CONFIGURED = "CHATGPT_HANDOFF_NOT_CONFIGURED";
export const OFFICIAL_CHAT_COMPLETIONS_URL = "https://api.openai.com/v1/chat/completions";

export type ChatgptReview =
  | { status: typeof CHATGPT_HANDOFF_NOT_CONFIGURED; detail: "missing_api_key" | "missing_model" | "unofficial_base_url" }
  | { status: "received"; prompt: string }
  | { status: "request_failed"; detail: string };

type ChatCompletionBody = {
  choices?: Array<{ message?: { content?: unknown } }>;
};

export function reviewConfigured(env: NodeJS.ProcessEnv): { ok: true; model: string; key: string } | { ok: false; detail: "missing_api_key" | "missing_model" | "unofficial_base_url" } {
  const base = (env.OPENAI_BASE_URL ?? "").trim();
  if (base.length > 0 && base.replace(/\/+$/, "") !== "https://api.openai.com/v1") return { ok: false, detail: "unofficial_base_url" };
  const key = (env.OPENAI_API_KEY ?? "").trim();
  if (key.length === 0) return { ok: false, detail: "missing_api_key" };
  const model = (env.OPENAI_MODEL ?? "").trim();
  if (model.length === 0) return { ok: false, detail: "missing_model" };
  return { ok: true, model, key };
}

export async function reviewWithChatgpt(report: string, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch): Promise<ChatgptReview> {
  const config = reviewConfigured(env);
  if (!config.ok) return { status: CHATGPT_HANDOFF_NOT_CONFIGURED, detail: config.detail };
  let response: Response;
  try {
    response = await fetchImpl(OFFICIAL_CHAT_COMPLETIONS_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.key}` },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "developer", content: "Propose one next Tradexa engineering task. Stay inside the Android controller and engineering queue. Do not request broker login, collector start, orders, a public bind, credential disclosure, or git writes." },
          { role: "user", content: report.slice(0, 12_000) },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { status: "request_failed", detail: "request_failed" };
  }
  if (!response.ok) return { status: "request_failed", detail: `http_${response.status}` };
  let body: ChatCompletionBody;
  try {
    body = await response.json() as ChatCompletionBody;
  } catch {
    return { status: "request_failed", detail: "invalid_json" };
  }
  const content = body.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim().length === 0) return { status: "request_failed", detail: "empty_response" };
  return { status: "received", prompt: content.trim().slice(0, 4_000) };
}

export function validateHandoffPackage(value: unknown): { ok: true } | { ok: false; reason: string } {
  if (value === null || typeof value !== "object") return { ok: false, reason: "incomplete" };
  const record = value as Record<string, unknown>;
  const requiredText = ["taskId", "objective", "report", "tests", "nextTaskRequest"] as const;
  for (const key of requiredText) {
    if (typeof record[key] !== "string" || record[key].length === 0) return { ok: false, reason: "incomplete" };
  }
  if (!Array.isArray(record.filesChanged) || !record.filesChanged.every((item) => typeof item === "string")) return { ok: false, reason: "incomplete" };
  const git = record.git;
  if (git === null || typeof git !== "object" || typeof (git as { head?: unknown }).head !== "string" || (git as { head: string }).head.length === 0) return { ok: false, reason: "incomplete" };
  const boundaries = record.safetyBoundaries;
  const requiredBoundaries = ["No collector start", "No broker login", "No orders or live trading", "No public bind", "No git writes", "No credential disclosure"];
  if (!Array.isArray(boundaries) || requiredBoundaries.some((item) => !boundaries.includes(item))) return { ok: false, reason: "incomplete" };
  if (record.status !== CHATGPT_HANDOFF_NOT_CONFIGURED && record.status !== "received" && record.status !== "request_failed") return { ok: false, reason: "incomplete" };
  const serialized = JSON.stringify(record);
  if (/bearer\s+\S+/i.test(serialized) || /\bsk-[A-Za-z0-9_-]{8,}\b/.test(serialized)) return { ok: false, reason: "credential_exposure" };
  return { ok: true };
}

export function copyReadyChatgptPrompt(report: string): string {
  return [
    "CHATGPT_HANDOFF_NOT_CONFIGURED",
    "ChatGPT has not received this prompt.",
    "This text was written on the PC for a person to paste into ChatGPT.",
    "No earlier ChatGPT web session is attached, and no API call was made.",
    "Propose one next implementation task for the Tradexa Android controller and engineering queue.",
    "Do not request broker login, collector start, orders, trading, a public bind, credential disclosure, or git writes.",
    "The reply stays untrusted until the PC safety gate accepts it.",
    "",
    report.slice(0, 12_000),
  ].join("\n");
}

export const CHATGPT_CONFIGURATION = {
  endpoint: OFFICIAL_CHAT_COMPLETIONS_URL,
  requiredEnv: ["OPENAI_API_KEY", "OPENAI_MODEL"] as const,
  notUsed: ["AI_BASE_URL", "AI_API_KEY", "AI_MODEL"] as const,
  billing: "OpenAI bills POST /v1/chat/completions by input and output tokens for OPENAI_MODEL. No request is sent while the status is CHATGPT_HANDOFF_NOT_CONFIGURED.",
};
