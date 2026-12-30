import { createHash, createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export type PushMessage = {
  token: string;
  title: string;
  body: string;
  data: Record<string, string>;
};

export type PushSendResult =
  | { status: "sent"; messageName: string }
  | { status: "NOT_CONFIGURED"; reason: string }
  | { status: "rejected"; reason: string };

export type PushTransport = {
  status: () => "CONFIGURED" | "NOT_CONFIGURED";
  send: (message: PushMessage) => Promise<PushSendResult>;
};

export function tokenRef(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 12);
}

export function deliveryLog(input: { token: string; kind: string; result: string }): string {
  const line = `push result=${input.result} kind=${input.kind} tokenRef=${tokenRef(input.token)}`;
  if (line.includes(input.token)) {
    throw new Error("push log included a device token");
  }
  return line;
}

export function validatePushMessage(message: PushMessage): string | null {
  if (message.token.trim().length < 20 || /\s/.test(message.token)) return "invalid_device_token";
  if (message.title.trim().length === 0 || message.body.trim().length === 0) return "invalid_notification_payload";
  if (message.title.length > 120 || message.body.length > 500) return "invalid_notification_payload";
  for (const [key, value] of Object.entries(message.data)) {
    if (key.trim().length === 0 || typeof value !== "string" || value.length > 500) return "invalid_notification_payload";
  }
  return null;
}

export function notConfiguredTransport(reason: string): PushTransport {
  return {
    status: () => "NOT_CONFIGURED",
    send: async () => ({ status: "NOT_CONFIGURED", reason }),
  };
}

export function readPushConfig(env: NodeJS.ProcessEnv, repoRoot = process.cwd()): { status: "CONFIGURED"; file: string } | { status: "NOT_CONFIGURED"; reason: string } {
  const file = env.FCM_SERVICE_ACCOUNT_FILE?.trim() ?? "";
  if (file.length === 0) return { status: "NOT_CONFIGURED", reason: "firebase_credentials_missing" };
  if (!isAbsolute(file)) return { status: "NOT_CONFIGURED", reason: "firebase_credentials_path_not_absolute" };
  const root = resolve(repoRoot);
  const target = resolve(file);
  const fromRoot = relative(root, target);
  if (fromRoot === "" || (!fromRoot.startsWith(`..${sep}`) && fromRoot !== ".." && !isAbsolute(fromRoot))) {
    return { status: "NOT_CONFIGURED", reason: "firebase_credentials_inside_source_tree" };
  }
  return { status: "CONFIGURED", file: target };
}

export function createPushTransport(env: NodeJS.ProcessEnv, repoRoot = process.cwd(), fetchImpl: typeof fetch = fetch): PushTransport {
  const config = readPushConfig(env, repoRoot);
  if (config.status === "NOT_CONFIGURED") return notConfiguredTransport(config.reason);
  let parsed: ServiceAccount | null;
  try {
    parsed = parseServiceAccount(readFileSync(config.file, "utf8"));
  } catch {
    return notConfiguredTransport("firebase_credentials_unreadable");
  }
  if (parsed === null) return notConfiguredTransport("firebase_credentials_rejected");
  return httpV1Transport(parsed, fetchImpl);
}

export function parseServiceAccount(raw: string): ServiceAccount | null {
  try {
    const value = JSON.parse(raw) as { project_id?: unknown; client_email?: unknown; private_key?: unknown };
    if (typeof value.project_id !== "string" || typeof value.client_email !== "string" || typeof value.private_key !== "string") return null;
    if (value.project_id.trim().length === 0 || !value.client_email.includes("@") || !value.private_key.includes("BEGIN PRIVATE KEY")) return null;
    return { projectId: value.project_id, clientEmail: value.client_email, privateKey: value.private_key };
  } catch {
    return null;
  }
}

type ServiceAccount = { projectId: string; clientEmail: string; privateKey: string };

export function httpV1Transport(account: ServiceAccount, fetchImpl: typeof fetch, nowMs = () => Date.now()): PushTransport {
  return {
    status: () => "CONFIGURED",
    send: async (message) => {
      const invalid = validatePushMessage(message);
      if (invalid !== null) return { status: "rejected", reason: invalid };
      const token = signServiceAccountJwt(account, nowMs());
      const response = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ message: { token: message.token, notification: { title: message.title, body: message.body }, data: message.data } }),
      });
      if (!response.ok) return { status: "rejected", reason: `fcm_http_${response.status}` };
      const payload = await response.json() as { name?: unknown };
      return typeof payload.name === "string" ? { status: "sent", messageName: payload.name } : { status: "rejected", reason: "fcm_response_rejected" };
    },
  };
}

export function signServiceAccountJwt(account: ServiceAccount, nowMs: number): string {
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64Url(JSON.stringify({
    iss: account.clientEmail,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: Math.floor(nowMs / 1000),
    exp: Math.floor(nowMs / 1000) + 3600,
  }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claim}`);
  signer.end();
  return `${header}.${claim}.${base64Url(signer.sign(account.privateKey))}`;
}

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

export async function deliverTestNotification(input: { testEnabled: boolean; transport: PushTransport; token: string }): Promise<PushSendResult> {
  if (!input.testEnabled) return { status: "NOT_CONFIGURED", reason: "test_push_disabled" };
  if (input.transport.status() !== "CONFIGURED") return { status: "NOT_CONFIGURED", reason: "firebase_credentials_missing" };
  return input.transport.send({
    token: input.token,
    title: "Tradexa test",
    body: "Test notification. This is not a collector event.",
    data: { kind: "LOCAL_TEST", severity: "INFORMATION", observed: "test", explanation: "Operator test.", nextAction: "No process was changed.", atMs: "0" },
  });
}
